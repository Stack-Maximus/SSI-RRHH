-- =====================================================================
-- 0038 · Un solo trabajador por RUT (une duplicados + formato 12.345.678-9)
-- =====================================================================
-- Dic. 2026. Al importar el Excel de trabajadores se creaban duplicados:
-- el importador reconocía al trabajador aunque el RUT viniera escrito
-- distinto ("12.345.678-9", "12345678-9", "12345678-K" con k minúscula...),
-- pero al guardar mandaba el RUT tal cual venía en la planilla, y la base
-- (único por el texto exacto de `rut`) lo creaba como otra persona.
--
-- Este archivo:
--   1) rut_clave(rut)   -> solo dígitos + DV, sin ceros a la izquierda ("12345678K")
--      rut_formato(rut) -> formato oficial del sistema: "12.345.678-K"
--   2) Une los duplicados que ya existen (mismo rut_clave):
--      - se queda el registro con más historial (solicitudes, contrataciones
--        y cualquier otra tabla que apunte al trabajador); a igualdad, el más
--        antiguo;
--      - los datos (nombre, profesión, cargo, centro, contrato) se toman de la
--        copia más reciente (la que creó la última importación); lo que esa
--        copia tenga vacío se completa con las otras;
--      - "activo" es el del registro que se queda (ahí caen las
--        desvinculaciones y reactivaciones);
--      - todo lo que apuntaba a las copias pasa al que se queda, y las copias
--        se borran.
--   3) Deja todos los RUT con el formato oficial.
--   4) Trigger: todo RUT que se guarde (importador, marcar_contratado, edición
--      a mano) queda en el formato oficial ANTES de comparar con los
--      existentes -> el upsert por RUT ya no puede crear un duplicado.
--
-- Se corre en DOS PASOS en el SQL Editor:
--   PASO 1 (hasta la marca "FIN PASO 1"): crea las funciones y MUESTRA qué se
--           va a unir. No cambia ningún dato.
--   PASO 2 (desde "PASO 2"): une, da formato y crea el trigger. Es todo o
--           nada: si algo falla no queda nada a medias.
-- Idempotente: se puede volver a correr (si ya no hay duplicados, el paso 1
-- no muestra filas y el paso 2 solo revisa el formato).
-- =====================================================================


-- =====================================================================
-- PASO 1
-- =====================================================================

-- 1) Formato de RUT --------------------------------------------------------
create or replace function public.rut_clave(p_rut text)
returns text
language sql
immutable
as $$
  select case when length(x) >= 2 then ltrim(left(x, -1), '0') || right(x, 1) end
  from (select regexp_replace(upper(coalesce(p_rut, '')), '[^0-9K]', '', 'g') as x) s
$$;

comment on function public.rut_clave(text) is
  'RUT reducido a dígitos + dígito verificador, sin puntos, guion, espacios ni ceros a la izquierda ("12345678K"). Dos RUT con la misma clave son la misma persona.';

create or replace function public.rut_formato(p_rut text)
returns text
language sql
immutable
as $$
  select case
           when c is null or left(c, -1) !~ '^[0-9]+$' then nullif(btrim(p_rut), '')
           else regexp_replace(left(c, -1), '([0-9])(?=([0-9]{3})+$)', '\1.', 'g') || '-' || right(c, 1)
         end
  from (select public.rut_clave(p_rut) as c) s
$$;

comment on function public.rut_formato(text) is
  'RUT en el formato oficial del sistema: "12.345.678-K". Si el texto no parece un RUT, lo devuelve tal cual (sin espacios a los lados).';

-- 2) Columnas que apuntan a un trabajador (FK o columna trabajador_id) -----
create or replace function public._columnas_ref_trabajadores()
returns table (tabla text, columna text)
language sql
stable
set search_path = public
as $$
  select format('%I.%I', n.nspname, cl.relname), a.attname::text
  from pg_constraint c
  join pg_class cl on cl.oid = c.conrelid
  join pg_namespace n on n.oid = cl.relnamespace
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.contype = 'f'
    and c.confrelid = 'public.trabajadores'::regclass
    and array_length(c.conkey, 1) = 1
  union
  select format('%I.%I', col.table_schema, col.table_name), col.column_name::text
  from information_schema.columns col
  join information_schema.tables tb
    on tb.table_schema = col.table_schema and tb.table_name = col.table_name
   and tb.table_type = 'BASE TABLE'
  where col.table_schema = 'public'
    and col.column_name = 'trabajador_id'
    and col.data_type = 'uuid'
    and col.table_name <> 'trabajadores'
$$;

-- 3) Plan de unión (no cambia nada) ----------------------------------------
create or replace function public._trabajadores_duplicados()
returns table (
  clave text, trabajador_id uuid, rut_actual text, rut_final text, nombre text, cargo text,
  centro_costo_id uuid, activo boolean, referencias int, queda boolean, reciente int, queda_id uuid
)
language plpgsql
set search_path = public
as $$
declare
  r record;
  v_creado boolean;
begin
  drop table if exists pg_temp._refs_trab;
  create temp table _refs_trab (id uuid, n int);
  for r in select * from public._columnas_ref_trabajadores() loop
    execute format('insert into _refs_trab select %I, count(*) from %s where %I is not null group by %I',
                   r.columna, r.tabla, r.columna, r.columna);
  end loop;

  select exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'trabajadores' and column_name = 'created_at')
    into v_creado;

  return query execute format($q$
    with base as (
      select public.rut_clave(t.rut) as clave, t.id, t.rut, t.nombre, t.cargo, t.centro_costo_id, t.activo,
             coalesce((select sum(x.n) from _refs_trab x where x.id = t.id), 0)::int as refs,
             %s as creado
      from public.trabajadores t
      where public.rut_clave(t.rut) is not null
    ),
    dup as (
      select b.*,
             count(*) over (partition by b.clave) as copias,
             row_number() over (partition by b.clave order by b.refs desc, b.creado asc nulls last, b.id) as rk_queda,
             row_number() over (partition by b.clave order by b.creado desc nulls last, b.refs asc, b.id desc) as rk_reciente
      from base b
    )
    select d.clave, d.id, d.rut, public.rut_formato(d.rut), d.nombre, d.cargo, d.centro_costo_id, d.activo,
           d.refs, d.rk_queda = 1, d.rk_reciente::int,
           first_value(d.id) over (partition by d.clave order by d.rk_queda)
    from dup d
    where d.copias > 1
    order by d.clave, d.rk_queda
  $q$, case when v_creado then 't.created_at' else 'null::timestamptz' end);
end;
$$;

revoke all on function public._columnas_ref_trabajadores() from public, anon, authenticated;
revoke all on function public._trabajadores_duplicados() from public, anon, authenticated;

-- 4) Muestra lo que hará el paso 2 -----------------------------------------
with d as (select * from public._trabajadores_duplicados())
select d.rut_final as rut,
       case when d.queda then 'SE QUEDA' else 'se une al que queda y se borra' end as accion,
       d.nombre,
       d.cargo,
       cc.codigo as centro,
       case when d.activo then 'activo' else 'inactivo' end as estado,
       d.referencias as historial,
       case when d.reciente = 1 then 'sí' else '' end as datos_de_esta_copia,
       case when (select count(distinct x.activo) from d x where x.clave = d.clave) > 1
            then 'revisar: no todas las copias están activas' else '' end as aviso
from d
left join public.centros_costo cc on cc.id = d.centro_costo_id
order by d.rut_final, d.queda desc, d.reciente;

-- ============================ FIN PASO 1 ==============================


-- =====================================================================
-- PASO 2
-- =====================================================================

-- 5) Une los duplicados -----------------------------------------------------
create or replace function public._unir_trabajadores_duplicados()
returns table (grupos int, copias_borradas int)
language plpgsql
set search_path = public
as $$
declare
  g record;
  r record;
  v_otros uuid[];
  v_grupos int := 0;
  v_borradas int := 0;
  v_nombres text; v_ap text; v_am text; v_hay_nombre boolean;
  v_tc text; v_ftc date; v_ind boolean; v_anexo boolean; v_hay_contrato boolean;
begin
  drop table if exists pg_temp._plan_trab;
  create temp table _plan_trab as select * from public._trabajadores_duplicados();

  for g in select distinct p.clave, p.queda_id from _plan_trab p loop
    select array_agg(p.trabajador_id) into v_otros
      from _plan_trab p where p.clave = g.clave and not p.queda;

    -- Nombre (las 3 partes juntas) de la copia más reciente que lo tenga
    select t.nombres, t.apellido_paterno, t.apellido_materno
      into v_nombres, v_ap, v_am
      from _plan_trab p join public.trabajadores t on t.id = p.trabajador_id
     where p.clave = g.clave
       and coalesce(t.nombres, t.apellido_paterno, t.apellido_materno) is not null
     order by p.reciente limit 1;
    v_hay_nombre := found;

    -- Contrato (los 4 campos juntos) de la copia más reciente que lo tenga
    select t.tipo_contrato, t.fecha_termino_contrato, t.contrato_indefinido, t.requiere_anexo_renovacion
      into v_tc, v_ftc, v_ind, v_anexo
      from _plan_trab p join public.trabajadores t on t.id = p.trabajador_id
     where p.clave = g.clave
       and (t.tipo_contrato is not null or t.fecha_termino_contrato is not null or t.contrato_indefinido)
     order by p.reciente limit 1;
    v_hay_contrato := found;

    update public.trabajadores k set
      nombre = coalesce((select t.nombre from _plan_trab p join public.trabajadores t on t.id = p.trabajador_id
                          where p.clave = g.clave and nullif(btrim(t.nombre), '') is not null
                          order by p.reciente limit 1), k.nombre),
      nombres          = case when v_hay_nombre then v_nombres else k.nombres end,
      apellido_paterno = case when v_hay_nombre then v_ap else k.apellido_paterno end,
      apellido_materno = case when v_hay_nombre then v_am else k.apellido_materno end,
      profesion = coalesce((select t.profesion from _plan_trab p join public.trabajadores t on t.id = p.trabajador_id
                             where p.clave = g.clave and t.profesion is not null
                             order by p.reciente limit 1), k.profesion),
      cargo = coalesce((select t.cargo from _plan_trab p join public.trabajadores t on t.id = p.trabajador_id
                         where p.clave = g.clave and t.cargo is not null
                         order by p.reciente limit 1), k.cargo),
      centro_costo_id = coalesce((select t.centro_costo_id from _plan_trab p join public.trabajadores t on t.id = p.trabajador_id
                                   where p.clave = g.clave and t.centro_costo_id is not null
                                   order by p.reciente limit 1), k.centro_costo_id),
      tipo_contrato             = case when v_hay_contrato then v_tc else k.tipo_contrato end,
      fecha_termino_contrato    = case when v_hay_contrato then v_ftc else k.fecha_termino_contrato end,
      contrato_indefinido       = case when v_hay_contrato then v_ind else k.contrato_indefinido end,
      requiere_anexo_renovacion = case when v_hay_contrato then v_anexo else k.requiere_anexo_renovacion end
    where k.id = g.queda_id;

    -- Todo lo que apuntaba a las copias pasa al que se queda
    for r in select * from public._columnas_ref_trabajadores() loop
      begin
        execute format('update %s set %I = $1 where %I = any ($2)', r.tabla, r.columna, r.columna)
          using g.queda_id, v_otros;
      exception when unique_violation then
        raise exception 'No se pudo pasar el historial del RUT % (tabla %): el registro que se queda ya tiene uno igual. No se cambió nada.',
          public.rut_formato(g.clave), r.tabla;
      end;
    end loop;

    delete from public.trabajadores where id = any (v_otros);

    v_grupos := v_grupos + 1;
    v_borradas := v_borradas + coalesce(cardinality(v_otros), 0);
  end loop;

  return query select v_grupos, v_borradas;
end;
$$;

revoke all on function public._unir_trabajadores_duplicados() from public, anon, authenticated;

drop table if exists pg_temp._res_0038;
create temp table _res_0038 as select * from public._unir_trabajadores_duplicados();

-- 6) Todos los RUT al formato oficial ---------------------------------------
alter table pg_temp._res_0038 add column rut_reformateados int;
with u as (
  update public.trabajadores
     set rut = public.rut_formato(rut)
   where rut is distinct from public.rut_formato(rut)
  returning 1
)
update pg_temp._res_0038 set rut_reformateados = (select count(*) from u);

-- 7) Trigger: el RUT se guarda siempre con el formato oficial ---------------
--    (BEFORE INSERT corre antes de que Postgres busque el RUT existente en un
--    INSERT ... ON CONFLICT (rut), así el upsert del importador y el de
--    marcar_contratado() encuentran al trabajador aunque el RUT venga escrito
--    distinto.)
create or replace function public.normalizar_rut_trabajador()
returns trigger
language plpgsql
as $$
begin
  new.rut := public.rut_formato(new.rut);
  return new;
end;
$$;

drop trigger if exists trg_00_normalizar_rut_trabajador on public.trabajadores;
create trigger trg_00_normalizar_rut_trabajador
  before insert or update of rut on public.trabajadores
  for each row execute function public.normalizar_rut_trabajador();

-- 8) Asegura que el RUT sea único (el upsert por RUT lo necesita) -----------
do $$
begin
  if not exists (
    select 1
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.trabajadores'::regclass
      and i.indisunique and i.indnatts = 1 and a.attname = 'rut'
  ) then
    create unique index trabajadores_rut_unico on public.trabajadores (rut);
  end if;
end $$;

-- 9) Limpieza de las funciones de un solo uso --------------------------------
drop function if exists public._unir_trabajadores_duplicados();
drop function if exists public._trabajadores_duplicados();
drop function if exists public._columnas_ref_trabajadores();

notify pgrst, 'reload schema';

-- 10) Resultado --------------------------------------------------------------
select r.grupos as ruts_unidos,
       r.copias_borradas,
       r.rut_reformateados,
       (select count(*) from (select public.rut_clave(rut) from public.trabajadores
                               where public.rut_clave(rut) is not null
                               group by 1 having count(*) > 1) x) as duplicados_que_quedan,
       (select count(*) from public.trabajadores) as trabajadores_en_el_maestro
from pg_temp._res_0038 r;

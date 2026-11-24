-- =====================================================================
-- 16_cambiar_solicitante.sql   (nov. 2026) -- reutilizable
--
-- Pasa una solicitud a nombre de otra persona (solicitudes.solicitante_id).
-- La nueva persona la ve en "Mis solicitudes" con todo lo que eso trae:
-- los CV que RRHH cargó en Reclutamiento (y elegir candidato), el
-- seguimiento y los correos que van a quien solicitó. Quien la tenía deja
-- de verla en "Mis solicitudes".
--
-- No toca aprobadores, estado, folio, fechas, obra ni el detalle.
--
-- Los CV que se adjuntaron al CREAR un Ingreso quedan en la carpeta de
-- quien la creó: para que la persona nueva los pueda abrir hace falta la
-- migración 0032 (una sola vez). El resultado avisa si falta.
--
-- Cómo usarlo (SQL Editor, proyecto "SSI - RRHH"), cambiando las 3 líneas
-- de abajo:
--   1. Con el código VACÍO: solo MUESTRA a las 2 personas y las solicitudes
--      de quien la tiene hoy. No cambia nada.
--   2. Con el código (o el folio) de la solicitud: la pasa. Si algo no
--      calza, no cambia nada y dice por qué.
-- Nombres sin importar tildes ni mayúsculas; si hay dos parecidos, usa el
-- correo.
-- =====================================================================
select set_config('cambio.de', 'Franklin Bratta', false);   -- <<< quién la tiene hoy (nombre o correo)
select set_config('cambio.a', 'Nataly Davila', false);      -- <<< a quién pasa (nombre o correo)
select set_config('cambio.codigo', '', false);              -- <<< vacío = solo mostrar; ej. SSI-RRHH-2026-0015

create temp table if not exists _cs_personas (papel text, id uuid, nombre text, email text, rol text, activo boolean, obra text);
truncate _cs_personas;
create temp table if not exists _cs_salida (
  orden int, fila text, solicitud_o_persona text, tipo_o_rol text, estado text, creada text,
  obra text, cargo_o_trabajador text, cv_al_crear int, cv_reclutamiento int, nota text
);
truncate _cs_salida;

-- Las 2 personas (por correo, o por nombre: todas las palabras, sin tildes)
insert into _cs_personas
select x.papel, p.id, p.nombre, p.email, p.rol::text, coalesce(p.activo, true),
       (select cc.codigo || ' ' || cc.nombre from public.centros_costo cc where cc.id = p.centro_costo_id)
from (values ('de', trim(coalesce(current_setting('cambio.de', true), ''))),
             ('a',  trim(coalesce(current_setting('cambio.a', true), '')))) as x(papel, busca)
join public.perfiles p
  on x.busca <> ''
 and case
       when position('@' in x.busca) > 0 then lower(p.email) = lower(x.busca)
       else not exists (
         select 1
         from regexp_split_to_table(translate(lower(x.busca), 'áéíóúüñ', 'aeiouun'), '\s+') w
         where w <> ''
           and position(w in translate(lower(coalesce(p.nombre, '')), 'áéíóúüñ', 'aeiouun')) = 0
       )
     end;

do $$
declare
  v_busca_de text := trim(coalesce(current_setting('cambio.de', true), ''));
  v_busca_a  text := trim(coalesce(current_setting('cambio.a', true), ''));
  v_codigo   text := trim(coalesce(current_setting('cambio.codigo', true), ''));
  n_de int;
  n_a int;
  v_de _cs_personas%rowtype;
  v_a  _cs_personas%rowtype;
  v_n int;
  v_lista text;
  v_sol record;
  v_cv int;
  v_rc int;
  v_regla_0032 boolean;
  r record;
begin
  select count(*) into n_de from _cs_personas where papel = 'de';
  select count(*) into n_a  from _cs_personas where papel = 'a';

  -- Filas de las personas encontradas
  insert into _cs_salida (orden, fila, solicitud_o_persona, tipo_o_rol, estado, obra, nota)
  select case papel when 'de' then 1 else 2 end,
         case papel when 'de' then 'De' else 'Para' end,
         nombre || coalesce(' <' || email || '>', ''),
         rol,
         case when activo then 'activo' else 'INACTIVO' end,
         obra,
         case
           when papel = 'de' and n_de > 1 then 'Hay ' || n_de || ' parecidos: escribe el correo en cambio.de.'
           when papel = 'a'  and n_a  > 1 then 'Hay ' || n_a  || ' parecidos: escribe el correo en cambio.a.'
           when papel = 'a' and not activo then 'Cuenta inactiva: actívala en Usuarios antes de pasarle la solicitud.'
           when papel = 'a' and rol = 'rrhh' then 'Es RRHH: ya ve todas las solicitudes y los CV, no hace falta pasársela.'
           when papel = 'a' and rol not in ('solicitante', 'admin') then
             'Con rol "' || rol || '" no tiene "Mis solicitudes": cámbiale el rol a solicitante en Usuarios.'
         end
  from _cs_personas;

  -- Si no se encontró a alguien, sugerencias por cualquiera de las palabras
  if n_de = 0 or n_a = 0 then
    for r in
      select x.papel, x.busca from (values ('de', v_busca_de, n_de), ('a', v_busca_a, n_a)) as x(papel, busca, n) where x.n = 0
    loop
      select string_agg(p.nombre || ' <' || coalesce(p.email, '') || '>', ' | ' order by p.nombre) into v_lista
      from public.perfiles p
      where exists (
        select 1 from regexp_split_to_table(translate(lower(r.busca), 'áéíóúüñ', 'aeiouun'), '\s+') w
        where length(w) >= 4
          and position(w in translate(lower(coalesce(p.nombre, '')), 'áéíóúüñ', 'aeiouun')) > 0
      );
      insert into _cs_salida (orden, fila, solicitud_o_persona, nota)
      values (case r.papel when 'de' then 1 else 2 end,
              case r.papel when 'de' then 'De' else 'Para' end,
              'NO ENCONTRADO: "' || r.busca || '"',
              coalesce('Parecidos: ' || v_lista, 'Nadie parecido: revisa el nombre o usa el correo.'));
    end loop;
  end if;

  -- Solicitudes de quien la tiene hoy (lista, o solo la elegida)
  if n_de = 1 then
    select * into v_de from _cs_personas where papel = 'de';
  end if;

  if v_codigo = '' then
    if n_de = 1 then
      insert into _cs_salida
      select 10 + (row_number() over (order by s.created_at desc))::int,
             'Solicitud',
             coalesce(s.codigo, '(sin código)') || coalesce(' · ' || s.folio, ''),
             s.tipo::text, s.estado::text,
             to_char(s.created_at at time zone 'America/Santiago', 'DD-MM-YYYY'),
             (select cc.codigo || ' ' || cc.nombre from public.centros_costo cc where cc.id = s.centro_origen_id),
             coalesce(t.nombre, s.detalle ->> 'cargo'),
             case when jsonb_typeof(s.detalle -> 'cvs') = 'array' then jsonb_array_length(s.detalle -> 'cvs') else 0 end,
             (select count(*) from public.reclutamientos rr
                join public.reclutamiento_candidatos rc on rc.reclutamiento_id = rr.id
              where rr.solicitud_id = s.id and rc.cv_storage_path is not null)::int,
             (select 'Reclutamiento: ' || string_agg(distinct rr.estado, ', ') from public.reclutamientos rr where rr.solicitud_id = s.id)
      from public.solicitudes s
      left join public.trabajadores t on t.id = s.trabajador_id
      where s.solicitante_id = v_de.id;
      get diagnostics v_n = row_count;
      if v_n = 0 then
        insert into _cs_salida (orden, fila, nota) values (10, 'Solicitud', v_de.nombre || ' no tiene solicitudes a su nombre.');
      end if;
    end if;
    insert into _cs_salida (orden, fila, nota)
    values (0, 'SOLO VISTA', 'No se cambió nada. Escribe el código de la solicitud en cambio.codigo y vuelve a correrlo.');
    return;
  end if;

  -- ===== Pasar la solicitud =====
  if n_de <> 1 then
    raise exception 'Quién la tiene hoy ("%"): se encontraron %. Corre el script con el código vacío para ver los parecidos.', v_busca_de, n_de;
  end if;
  if n_a <> 1 then
    raise exception 'A quién pasa ("%"): se encontraron %. Corre el script con el código vacío para ver los parecidos.', v_busca_a, n_a;
  end if;
  select * into v_a from _cs_personas where papel = 'a';
  if v_a.id = v_de.id then
    raise exception 'Las dos personas son la misma (%).', v_a.nombre;
  end if;
  if not v_a.activo then
    raise exception '% tiene la cuenta inactiva: actívala en Usuarios antes de pasarle la solicitud.', v_a.nombre;
  end if;
  if v_a.rol = 'rrhh' then
    raise exception '% es RRHH: ya ve todas las solicitudes y los CV, no hace falta pasársela.', v_a.nombre;
  end if;
  if v_a.rol not in ('solicitante', 'admin') then
    raise exception '% tiene rol "%" y ese rol no tiene "Mis solicitudes": cámbiale el rol a solicitante en Usuarios y vuelve a correrlo.', v_a.nombre, v_a.rol;
  end if;

  -- La solicitud: por código o folio (o solo el número final, entre las de quien la tiene)
  select count(*), string_agg(s.codigo, ', ') into v_n, v_lista
  from public.solicitudes s
  where upper(s.codigo) = upper(v_codigo) or upper(s.folio) = upper(v_codigo);
  if v_n = 0 and v_codigo ~ '^[0-9]+$' then
    select count(*), string_agg(s.codigo, ', ') into v_n, v_lista
    from public.solicitudes s
    where s.solicitante_id = v_de.id and s.codigo like '%-' || lpad(v_codigo, 4, '0');
  end if;
  if v_n <> 1 then
    raise exception 'Solicitud "%": se encontraron % (%).', v_codigo, v_n, coalesce(v_lista, 'ninguna');
  end if;

  select s.id, s.codigo, s.folio, s.tipo::text as tipo, s.estado::text as estado, s.created_at,
         s.centro_origen_id, s.solicitante_id, s.detalle, t.nombre as trabajador
    into v_sol
  from public.solicitudes s
  left join public.trabajadores t on t.id = s.trabajador_id
  where upper(s.codigo) = upper(v_codigo) or upper(s.folio) = upper(v_codigo)
     or (v_codigo ~ '^[0-9]+$' and s.solicitante_id = v_de.id and s.codigo like '%-' || lpad(v_codigo, 4, '0'))
  limit 1;

  if v_sol.solicitante_id = v_a.id then
    raise exception 'La solicitud % ya está a nombre de %: no se cambió nada.', v_sol.codigo, v_a.nombre;
  end if;
  if v_sol.solicitante_id is distinct from v_de.id then
    select p.nombre into v_lista from public.perfiles p where p.id = v_sol.solicitante_id;
    raise exception 'La solicitud % está a nombre de %, no de %: no se cambió nada.', v_sol.codigo, coalesce(v_lista, '(nadie)'), v_de.nombre;
  end if;

  update public.solicitudes set solicitante_id = v_a.id where id = v_sol.id;

  v_cv := case when jsonb_typeof(v_sol.detalle -> 'cvs') = 'array' then jsonb_array_length(v_sol.detalle -> 'cvs') else 0 end;
  select count(*) into v_rc
  from public.reclutamientos rr join public.reclutamiento_candidatos rc on rc.reclutamiento_id = rr.id
  where rr.solicitud_id = v_sol.id and rc.cv_storage_path is not null;
  select coalesce(bool_or(p.prosrc ilike '%solicitante_id = auth.uid()%'), false) into v_regla_0032
  from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname = 'puede_ver_adjunto_solicitud';

  insert into _cs_salida
  values (0, 'LISTO',
          v_sol.codigo || coalesce(' · ' || v_sol.folio, ''),
          v_sol.tipo, v_sol.estado,
          to_char(v_sol.created_at at time zone 'America/Santiago', 'DD-MM-YYYY'),
          (select cc.codigo || ' ' || cc.nombre from public.centros_costo cc where cc.id = v_sol.centro_origen_id),
          coalesce(v_sol.trabajador, v_sol.detalle ->> 'cargo'),
          v_cv, v_rc,
          'Ahora está a nombre de ' || v_a.nombre || ' (antes ' || v_de.nombre || '). Que recargue la app (Ctrl+Shift+R).'
          || case when v_cv > 0 and not v_regla_0032
                  then ' FALTA: corre la migración 0032 para que pueda abrir los ' || v_cv || ' CV adjuntos al crear.'
                  else '' end
          || case when v_sol.estado = 'pendiente' then ' Los aprobadores no cambian.' else '' end);
end $$;

select fila, solicitud_o_persona, tipo_o_rol, estado, creada, obra, cargo_o_trabajador,
       cv_al_crear, cv_reclutamiento, nota
from _cs_salida
order by orden, fila;

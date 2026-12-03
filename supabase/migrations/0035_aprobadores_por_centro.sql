-- =====================================================================
-- 0035_aprobadores_por_centro.sql   (dic. 2026, a pedido)
--
-- Quién aprueba, según el centro de costo de la solicitud:
--
--   * OBRAS: el administrador de obra y después el GERENTE DE OPERACIONES DE
--     ESA OBRA. Ya no hay un solo gerente de operaciones para todo: cada
--     centro tiene el suyo (centros_costo.gerente_operaciones_id). Alejandro
--     Piña en sus obras, Jesús Jeanty en el resto.
--   * CASA MATRIZ (oficina central, gerencias, jefaturas y áreas de apoyo;
--     centros_costo.es_casa_matriz): el gerente de operaciones (Jesús) y al
--     final el GERENTE GENERAL (perfiles.es_gerente_general: Franklin
--     Bratta). Ahí no aprueba un administrador de obra.
--   * TRASLADO: los administradores de obra de origen y destino, después el
--     gerente de operaciones de cada obra (si son distintos, los dos), y si
--     una de las dos es casa matriz, al final el gerente general.
--   * Aumento de sueldo, cambio de cargo, cambio de turno, renovación y
--     desvinculación: mismo flujo que ingreso, según el centro del
--     trabajador (antes aprobaba solo el administrador de obra).
--
-- Si una misma persona cae en dos etapas (ej. Alejandro es administrador y
-- gerente de operaciones de su obra), aprueba una sola vez. Si un centro no
-- tiene gerente de operaciones asignado, aprueba el que tiene la marca
-- "Gerente Op." en Usuarios (como antes).
--
-- Las solicitudes que ya existen NO cambian de aprobadores: esto vale para
-- las que se creen desde ahora. Se configura en Administración -> Centros de
-- costo (gerente de operaciones y "Casa matriz") y Usuarios ("Gerente
-- General").
--
-- SQL Editor (proyecto "SSI - RRHH"): pegar y Run. O:
--   node supabase\mantencion\sql.mjs supabase\migrations\0035_aprobadores_por_centro.sql --aplicar
-- Se puede correr más de una vez (no pisa lo que se haya cambiado a mano).
-- =====================================================================

-- 1. Columnas -----------------------------------------------------------
alter table public.centros_costo
  add column if not exists gerente_operaciones_id uuid references public.perfiles(id),
  add column if not exists es_casa_matriz boolean not null default false;
comment on column public.centros_costo.gerente_operaciones_id is
  'Gerente de operaciones que aprueba las solicitudes de este centro (después del administrador de obra). Vacío = el perfil marcado es_gerente_operaciones. Ver 0035.';
comment on column public.centros_costo.es_casa_matriz is
  'Oficina central / gerencias / jefaturas / áreas de apoyo: aprueban el gerente de operaciones y después el gerente general; no hay administrador de obra. Ver 0035.';

alter table public.perfiles
  add column if not exists es_gerente_general boolean not null default false;
comment on column public.perfiles.es_gerente_general is
  'Gerente General: último aprobador de las solicitudes de casa matriz (centros_costo.es_casa_matriz). Solo la cambia un admin. Ver 0035.';

-- Solo un admin marca o desmarca al Gerente General (mismo criterio que 0028)
create or replace function public.proteger_gerente_general()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.es_gerente_general is not distinct from old.es_gerente_general then
    return new;
  end if;
  if tg_op = 'INSERT' and not coalesce(new.es_gerente_general, false) then
    return new;
  end if;
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and public.rol_actual() is distinct from 'admin' then
    raise exception 'Solo un administrador puede cambiar quién es el Gerente General.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_proteger_gerente_general on public.perfiles;
create trigger trg_proteger_gerente_general
  before insert or update of es_gerente_general on public.perfiles
  for each row execute function public.proteger_gerente_general();

-- 2. Configuración inicial (solo lo que todavía no está configurado) -------
--    Gerente General: Franklin Bratta, si nadie tiene la marca.
update public.perfiles
   set es_gerente_general = true
 where lower(nombre) = 'franklin bratta' and activo
   and not exists (select 1 from public.perfiles where es_gerente_general);

--    Casa matriz: todo lo que no es obra ni el taller (organigrama
--    RRH-FOR-ORG-001 / anexo OPE: las obras son 14, 17, 19, 24, 25, 28, 29,
--    30, 31 y 32). Solo la primera vez: después se cambia en Centros de costo.
do $$
begin
  if not exists (select 1 from public.centros_costo where es_casa_matriz) then
    update public.centros_costo
       set es_casa_matriz = true
     where codigo not in ('14', '17', '19', '24', '25', '28', '29', '30', '31', '32');
  end if;
end $$;

--    Gerente de operaciones por centro: Alejandro Piña en 17 Sótero del Río,
--    19 Cordillera, 24 Metro Refuerzos de Andenes, 25 Refuerzos Andenes
--    Grupo 2 y 32 PML Pajaritos; Jesús Jeanty (marca "Gerente Op.") en el
--    resto. Solo donde todavía no hay uno asignado.
update public.centros_costo c
   set gerente_operaciones_id = p.id
  from public.perfiles p
 where c.gerente_operaciones_id is null
   and c.codigo in ('17', '19', '24', '25', '32')
   and lower(p.nombre) = 'alejandro piña' and p.activo;

update public.centros_costo c
   set gerente_operaciones_id = (select id from public.perfiles where es_gerente_operaciones and activo order by nombre limit 1)
 where c.gerente_operaciones_id is null;

-- 3. Quién aprueba (una sola regla para todos los tipos) -----------------
create or replace function public.agregar_aprobadores(p_solicitud_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sol public.solicitudes;
  v_ori record;
  v_des record;
  v_go_general uuid;
  v_gg uuid;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_orden int := 0;
begin
  select * into v_sol from public.solicitudes where id = p_solicitud_id;
  if not found then
    return;
  end if;

  select c.id, c.admin_obra_id, c.gerente_operaciones_id, coalesce(c.es_casa_matriz, false) as casa_matriz
    into v_ori from public.centros_costo c where c.id = v_sol.centro_origen_id;
  -- destino solo en traslado (si no, queda todo en null)
  select c.id, c.admin_obra_id, c.gerente_operaciones_id, coalesce(c.es_casa_matriz, false) as casa_matriz
    into v_des from public.centros_costo c
   where c.id = case when v_sol.tipo::text = 'traslado' then v_sol.centro_destino_id end;

  select id into v_go_general from public.perfiles where es_gerente_operaciones and activo order by nombre limit 1;
  select id into v_gg from public.perfiles where es_gerente_general and activo order by nombre limit 1;

  -- 1) administradores de obra (las obras; en casa matriz no hay)
  if v_ori.id is not null and not coalesce(v_ori.casa_matriz, false) then v_ids := v_ids || v_ori.admin_obra_id; end if;
  if v_des.id is not null and not coalesce(v_des.casa_matriz, false) then v_ids := v_ids || v_des.admin_obra_id; end if;
  -- 2) gerente de operaciones de cada centro
  if v_ori.id is not null then v_ids := v_ids || coalesce(v_ori.gerente_operaciones_id, v_go_general); end if;
  if v_des.id is not null then v_ids := v_ids || coalesce(v_des.gerente_operaciones_id, v_go_general); end if;
  -- 3) casa matriz: gerente general al final
  if coalesce(v_ori.casa_matriz, false) or coalesce(v_des.casa_matriz, false) then
    v_ids := v_ids || v_gg;
  end if;

  foreach v_id in array v_ids loop
    continue when v_id is null;
    continue when exists (select 1 from public.aprobaciones a where a.solicitud_id = p_solicitud_id and a.aprobador_id = v_id);
    v_orden := v_orden + 1;
    insert into public.aprobaciones (solicitud_id, aprobador_id, orden)
    values (p_solicitud_id, v_id, v_orden)
    on conflict (solicitud_id, aprobador_id) do nothing;
  end loop;
end;
$$;
revoke all on function public.agregar_aprobadores(uuid) from public, anon, authenticated;

-- 4. Ingreso y traslado: misma función de siempre, aprobadores con la regla nueva
create or replace function public.crear_solicitud(
  p_tipo public.tipo_solicitud,
  p_trabajador_id uuid,
  p_centro_origen_id uuid,
  p_centro_destino_id uuid default null,
  p_motivo text default null,
  p_detalle jsonb default '{}'::jsonb
)
returns public.solicitudes
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.solicitudes;
begin
  insert into public.solicitudes (tipo, solicitante_id, trabajador_id, centro_origen_id, centro_destino_id, motivo, detalle)
  values (p_tipo, auth.uid(), p_trabajador_id, p_centro_origen_id, p_centro_destino_id, p_motivo, coalesce(p_detalle, '{}'::jsonb))
  returning * into s;

  perform public.agregar_aprobadores(s.id);
  return s;
end;
$$;

-- 5. Aumento, cambio de cargo/turno, renovación, desvinculación ----------
--    (mismas validaciones y mensajes de 0025; cambia quién aprueba)
create or replace function public.crear_solicitud_cambio(
  p_tipo public.tipo_solicitud,
  p_trabajador_id uuid,
  p_detalle jsonb default '{}'::jsonb
)
returns public.solicitudes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rol public.user_role;
  v_trab record;
  v_centro record;
  v_nombre text;
  v_solicitud public.solicitudes;
begin
  select rol into v_rol from public.perfiles where id = auth.uid();
  if v_rol is null or v_rol not in ('solicitante', 'admin') then
    raise exception 'No tienes permiso para levantar este tipo de solicitud.';
  end if;

  if p_tipo::text = 'bono' then
    raise exception 'Las solicitudes de Bono ya no se crean desde el sistema.';
  end if;

  if p_tipo::text not in ('aumento_sueldo', 'cambio_cargo', 'cambio_turno', 'renovacion', 'desvinculacion') then
    raise exception 'Tipo de solicitud no válido para crear_solicitud_cambio().';
  end if;

  if p_tipo::text = 'cambio_turno' and coalesce(trim(p_detalle ->> 'turno_nuevo'), '') = '' then
    raise exception 'Falta el turno nuevo.';
  end if;

  if p_trabajador_id is null then
    raise exception 'Falta el trabajador.';
  end if;

  select t.* into v_trab from public.trabajadores t where t.id = p_trabajador_id;
  if not found then
    raise exception 'El trabajador seleccionado ya no existe en el maestro de Trabajadores. Recarga la página e inténtalo de nuevo.';
  end if;
  v_nombre := coalesce(nullif(trim(v_trab.nombre), ''), concat_ws(' ', v_trab.nombres, v_trab.apellido_paterno, v_trab.apellido_materno), 'seleccionado');

  if v_trab.centro_costo_id is null then
    raise exception 'El trabajador % (RUT %) no tiene obra (centro de costo) en el maestro de Trabajadores. Pídele al administrador del sistema que se la asigne en Trabajadores.',
      v_nombre, coalesce(v_trab.rut, 's/i');
  end if;

  select c.id, c.codigo, c.nombre, c.admin_obra_id, coalesce(c.es_casa_matriz, false) as casa_matriz into v_centro
  from public.centros_costo c where c.id = v_trab.centro_costo_id;
  -- En una obra el administrador de obra es el primer aprobador: tiene que estar.
  if not v_centro.casa_matriz and v_centro.admin_obra_id is null then
    raise exception 'La obra % (%) del trabajador % no tiene administrador de obra asignado, y es quien debe aprobar. Pídele al administrador del sistema que lo asigne en Centros de costo.',
      v_centro.codigo, left(coalesce(v_centro.nombre, ''), 60), v_nombre;
  end if;

  insert into public.solicitudes (tipo, solicitante_id, trabajador_id, centro_origen_id, detalle)
  values (p_tipo, auth.uid(), p_trabajador_id, v_trab.centro_costo_id, coalesce(p_detalle, '{}'::jsonb))
  returning * into v_solicitud;

  perform public.agregar_aprobadores(v_solicitud.id);
  return v_solicitud;
end;
$$;

notify pgrst, 'reload schema';

-- Resultado: cómo queda cada centro
select c.codigo,
       left(c.nombre, 45) as centro,
       case when c.es_casa_matriz then 'Casa matriz' else 'Obra' end as tipo,
       case when c.es_casa_matriz
            then concat_ws(' -> ', (select nombre from public.perfiles where id = c.gerente_operaciones_id),
                                   (select nombre from public.perfiles where es_gerente_general and activo order by nombre limit 1))
            else concat_ws(' -> ', (select nombre from public.perfiles where id = c.admin_obra_id),
                                   nullif((select nombre from public.perfiles where id = c.gerente_operaciones_id),
                                          (select nombre from public.perfiles where id = c.admin_obra_id)))
       end as aprueban
from public.centros_costo c
where c.activo
order by c.es_casa_matriz, nullif(regexp_replace(c.codigo, '\D', '', 'g'), '')::int nulls last, c.codigo;

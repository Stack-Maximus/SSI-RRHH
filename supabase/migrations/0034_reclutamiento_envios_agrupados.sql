-- =====================================================================
-- 0034_reclutamiento_envios_agrupados.sql   (nov. 2026, a pedido)
--
-- "Agrupa los envíos de CV por solicitud": si para un Ingreso RRHH manda
-- primero 3 CV y después 2 más, los 2 nuevos van al MISMO proceso (y quien
-- solicitó los ve en el mismo cuadro, marcados NUEVO), no como un proceso
-- aparte.
--
-- Hasta ahora no se podía mandar otra tanda mientras quedaran candidatos
-- sin decidir, así que RRHH abría un segundo proceso para la misma vacante.
--
--   1. reclutamiento_agregar_candidatos (0018): RRHH puede sumar CV al
--      proceso en cualquier momento mientras no tenga un candidato elegido.
--      Cada envío queda como una tanda nueva (así se sabe cuáles son los
--      nuevos y cuándo llegaron).
--   2. reclutamiento_decidir_candidato (0018): quien solicitó puede elegir o
--      rechazar a cualquier candidato pendiente del proceso, de cualquier
--      envío. Al elegir uno, los demás pendientes del proceso quedan como no
--      elegidos y el proceso se cierra. Si rechaza a todos los pendientes,
--      el proceso queda "todos rechazados" (RRHH manda más).
--   3. Junta los procesos duplicados que ya existen: en las solicitudes de
--      1 vacante, los procesos abiertos del mismo tipo de trabajador pasan a
--      ser uno solo (el más antiguo), con sus candidatos y CV, ordenados por
--      fecha de envío. Los CV no se mueven de lugar en Storage.
--
-- SQL Editor (proyecto "SSI - RRHH"): pegar y Run. O:
--   node supabase\mantencion\sql.mjs supabase\migrations\0034_reclutamiento_envios_agrupados.sql --aplicar
-- Se puede correr más de una vez.
-- =====================================================================

-- 1. Sumar CV al mismo proceso ------------------------------------------
create or replace function public.reclutamiento_agregar_candidatos(
  p_reclutamiento_id uuid,
  p_candidatos jsonb
)
returns setof public.reclutamiento_candidatos
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rol public.user_role;
  v_tanda integer;
  v_item jsonb;
begin
  select rol into v_rol from public.perfiles where id = auth.uid();
  if v_rol is null or v_rol not in ('admin', 'rrhh') then
    raise exception 'Solo RRHH o el administrador pueden agregar candidatos.';
  end if;

  if not exists (select 1 from public.reclutamientos where id = p_reclutamiento_id) then
    raise exception 'El proceso de reclutamiento no existe.';
  end if;

  if jsonb_typeof(p_candidatos) is distinct from 'array' or jsonb_array_length(p_candidatos) = 0 then
    raise exception 'Agrega al menos un candidato.';
  end if;

  -- 0034: se puede sumar CV aunque queden candidatos sin decidir; solo no
  -- se puede si el proceso ya cerró con un elegido.
  if exists (
    select 1 from public.reclutamientos where id = p_reclutamiento_id and estado = 'candidato_elegido'
  ) then
    raise exception 'Este proceso ya tiene un candidato elegido.';
  end if;

  -- Cada envío es una tanda nueva
  perform 1 from public.reclutamientos where id = p_reclutamiento_id for update;
  select coalesce(max(tanda), 0) + 1 into v_tanda
  from public.reclutamiento_candidatos where reclutamiento_id = p_reclutamiento_id;

  for v_item in select * from jsonb_array_elements(p_candidatos)
  loop
    if coalesce(trim(v_item->>'nombres'), '') = '' or coalesce(trim(v_item->>'apellido_paterno'), '') = '' then
      raise exception 'Cada candidato necesita al menos nombres y apellido paterno.';
    end if;
    insert into public.reclutamiento_candidatos
      (reclutamiento_id, tanda, nombres, apellido_paterno, apellido_materno, cv_storage_path, cv_nombre_archivo)
    values (
      p_reclutamiento_id, v_tanda,
      trim(v_item->>'nombres'), trim(v_item->>'apellido_paterno'), nullif(trim(v_item->>'apellido_materno'), ''),
      v_item->>'cv_storage_path', v_item->>'cv_nombre_archivo'
    );
  end loop;

  update public.reclutamientos set estado = 'esperando_seleccion' where id = p_reclutamiento_id;

  return query select * from public.reclutamiento_candidatos
    where reclutamiento_id = p_reclutamiento_id and tanda = v_tanda;
end;
$$;

grant execute on function public.reclutamiento_agregar_candidatos(uuid, jsonb) to authenticated;

-- 2. Elegir o rechazar a cualquier pendiente del proceso -----------------
create or replace function public.reclutamiento_decidir_candidato(
  p_candidato_id uuid,
  p_decision text
)
returns uuid -- id de la contratación creada (solo si p_decision = 'elegido'), null en rechazo
language plpgsql
security definer
set search_path = public
as $$
declare
  v_candidato public.reclutamiento_candidatos;
  v_reclutamiento public.reclutamientos;
  v_solicitud public.solicitudes;
  v_pendientes integer;
  v_contratacion_id uuid;
begin
  if p_decision not in ('elegido', 'rechazado') then
    raise exception 'Decisión inválida.';
  end if;

  select * into v_candidato from public.reclutamiento_candidatos where id = p_candidato_id for update;
  if v_candidato.id is null then
    raise exception 'El candidato no existe.';
  end if;

  select * into v_reclutamiento from public.reclutamientos where id = v_candidato.reclutamiento_id for update;
  select * into v_solicitud from public.solicitudes where id = v_reclutamiento.solicitud_id;

  if v_solicitud.solicitante_id <> auth.uid() then
    raise exception 'Esta decisión no te corresponde.';
  end if;
  if v_reclutamiento.estado <> 'esperando_seleccion' then
    raise exception 'Este proceso ya no está esperando una selección.';
  end if;
  if v_candidato.decision <> 'pendiente' then
    raise exception 'Ya se decidió sobre este candidato.';
  end if;

  if p_decision = 'elegido' then
    update public.reclutamiento_candidatos
      set decision = 'elegido', decidido_at = now()
      where id = p_candidato_id;

    -- 0034: el resto de los pendientes del proceso (de cualquier envío)
    -- queda como no elegido -- el proceso se cierra con este candidato.
    update public.reclutamiento_candidatos
      set decision = 'rechazado', decidido_at = now()
      where reclutamiento_id = v_reclutamiento.id
        and id <> p_candidato_id and decision = 'pendiente';

    insert into public.contrataciones
      (solicitud_id, nombres_candidato, apellido_paterno_candidato, apellido_materno_candidato,
       canal, tipo_trabajador, creada_por)
    values (
      v_reclutamiento.solicitud_id, v_candidato.nombres, v_candidato.apellido_paterno, v_candidato.apellido_materno,
      'reclutamiento_seleccion', v_reclutamiento.tipo_trabajador, v_reclutamiento.creado_por
    )
    returning id into v_contratacion_id;

    update public.reclutamientos
      set estado = 'candidato_elegido', contratacion_id = v_contratacion_id
      where id = v_reclutamiento.id;

    return v_contratacion_id;
  else
    update public.reclutamiento_candidatos
      set decision = 'rechazado', decidido_at = now()
      where id = p_candidato_id;

    -- 0034: "todos rechazados" cuando no queda ningún pendiente en el
    -- proceso (de ningún envío).
    select count(*) into v_pendientes
    from public.reclutamiento_candidatos
    where reclutamiento_id = v_reclutamiento.id and decision = 'pendiente';

    if v_pendientes = 0 then
      update public.reclutamientos set estado = 'todos_rechazados' where id = v_reclutamiento.id;
    end if;

    return null;
  end if;
end;
$$;

grant execute on function public.reclutamiento_decidir_candidato(uuid, text) to authenticated;

-- 3. Juntar los procesos duplicados que ya existen -----------------------
--    Solicitudes de 1 vacante: los procesos abiertos (sin elegido) del mismo
--    tipo de trabajador pasan al más antiguo.
drop table if exists pg_temp._recl_juntar;
create temp table _recl_juntar as
with abiertos as (
  select r.id, r.solicitud_id, r.tipo_trabajador, r.created_at,
         first_value(r.id) over (partition by r.solicitud_id, r.tipo_trabajador order by r.created_at, r.id) as destino,
         count(*) over (partition by r.solicitud_id, r.tipo_trabajador) as n
  from public.reclutamientos r
  join public.solicitudes s on s.id = r.solicitud_id
  where r.estado <> 'candidato_elegido'
    and coalesce(nullif(s.detalle ->> 'cantidad', ''), '1') = '1'
)
select id as origen, destino, solicitud_id from abiertos where n > 1 and id <> destino;

-- candidatos al proceso destino
update public.reclutamiento_candidatos rc
   set reclutamiento_id = j.destino
  from _recl_juntar j
 where rc.reclutamiento_id = j.origen;

-- tandas = envíos, en orden de llegada (cada envío se guarda con la misma hora)
with numeradas as (
  select rc.id, dense_rank() over (partition by rc.reclutamiento_id order by rc.created_at) as tanda
  from public.reclutamiento_candidatos rc
  where rc.reclutamiento_id in (select distinct destino from _recl_juntar)
)
update public.reclutamiento_candidatos rc
   set tanda = n.tanda
  from numeradas n
 where rc.id = n.id and rc.tanda is distinct from n.tanda;

-- estado del proceso que queda
update public.reclutamientos r
   set estado = case
     when exists (select 1 from public.reclutamiento_candidatos rc where rc.reclutamiento_id = r.id and rc.decision = 'pendiente')
       then 'esperando_seleccion'
     when exists (select 1 from public.reclutamiento_candidatos rc where rc.reclutamiento_id = r.id)
       then 'todos_rechazados'
     else 'esperando_seleccion'
   end
 where r.id in (select distinct destino from _recl_juntar);

-- procesos que quedaron vacíos
delete from public.reclutamientos r
 using _recl_juntar j
 where r.id = j.origen
   and not exists (select 1 from public.reclutamiento_candidatos rc where rc.reclutamiento_id = r.id);

notify pgrst, 'reload schema';

select 'Envíos de CV agrupados por solicitud' as resultado,
       (select count(distinct solicitud_id) from _recl_juntar) as solicitudes_juntadas,
       (select count(*) from _recl_juntar) as procesos_duplicados_quitados;

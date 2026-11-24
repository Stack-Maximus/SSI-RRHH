-- =====================================================================
-- 17_eliminar_desvinculacion.sql   (nov. 2026) -- reutilizable
--
-- Elimina una solicitud de DESVINCULACIÓN (pendiente, aprobada o
-- rechazada) cuando se arrepintieron, y deshace lo que hizo la aprobación:
-- el trabajador vuelve a quedar ACTIVO (al aprobarse quedó inactivo, ver
-- 0014), salvo que tenga otra desvinculación aprobada.
--
-- Borra la solicitud con sus etapas de aprobación y recordatorios. Si
-- encuentra cualquier otra cosa colgando de la solicitud, no borra nada y
-- dice qué es.
--
-- Lo que NO se deshace: los correos que ya salieron (avísale a RRHH), y
-- el número (código y folio RRH-DES-...) queda sin usar: no se reutiliza
-- para no repetir el folio de un comprobante que ya se envió. La carta
-- adjunta (si tenía) queda guardada en Storage, privada.
--
-- Cómo usarlo (SQL Editor, proyecto "SSI - RRHH"):
--   1. Con el código VACÍO: solo MUESTRA las últimas desvinculaciones. No
--      cambia nada.
--   2. Con el código (o el folio) de la solicitud: la elimina. Si algo no
--      calza, no cambia nada y dice por qué.
-- =====================================================================
select set_config('eliminar.codigo', '', false);   -- <<< vacío = solo mostrar; ej. SSI-RRHH-2026-0021 o RRH-DES-000006

create temp table if not exists _ed_salida (
  orden int, fila text, solicitud text, estado text, trabajador text, trabajador_activo text,
  obra text, solicitante text, creada text, aprobada text, procesada_rrhh text, nota text
);
truncate _ed_salida;

do $$
declare
  v_codigo text := trim(coalesce(current_setting('eliminar.codigo', true), ''));
  v_n int;
  v_lista text;
  v_sol record;
  v_trab record;
  r record;
  v_cnt int;
  v_otras text := '';
  v_apr int := 0;
  v_rec int := 0;
  v_reactivado text;
begin
  -- 1. Solo mostrar --------------------------------------------------------
  if v_codigo = '' then
    insert into _ed_salida
    select row_number() over (order by s.created_at desc)::int + 10,
           'Desvinculación',
           s.codigo || coalesce(' · ' || s.folio, ''),
           s.estado::text,
           t.nombre || coalesce(' (' || t.rut || ')', ''),
           case when t.activo then 'sí' else 'no' end,
           (select cc.codigo || ' ' || cc.nombre from public.centros_costo cc where cc.id = coalesce(s.centro_origen_id, t.centro_costo_id)),
           (select p.nombre from public.perfiles p where p.id = s.solicitante_id),
           to_char(s.created_at at time zone 'America/Santiago', 'DD-MM-YYYY'),
           (select to_char(max(a.decidido_at) at time zone 'America/Santiago', 'DD-MM-YYYY')
              from public.aprobaciones a where a.solicitud_id = s.id and s.estado::text = 'aprobada'),
           case when s.procesado_rrhh_at is not null
                then to_char(s.procesado_rrhh_at at time zone 'America/Santiago', 'DD-MM-YYYY') end,
           s.detalle ->> 'causal'
    from public.solicitudes s
    left join public.trabajadores t on t.id = s.trabajador_id
    where s.tipo::text = 'desvinculacion'
    order by s.created_at desc
    limit 20;
    get diagnostics v_n = row_count;
    insert into _ed_salida (orden, fila, nota)
    values (0, 'SOLO VISTA',
            case when v_n = 0 then 'No hay solicitudes de desvinculación.'
                 else 'No se cambió nada. Escribe el código de la que quieres eliminar en eliminar.codigo y vuelve a correrlo.' end);
    return;
  end if;

  -- 2. Eliminar ------------------------------------------------------------
  select count(*), string_agg(s.codigo, ', ') into v_n, v_lista
  from public.solicitudes s
  where upper(s.codigo) = upper(v_codigo) or upper(s.folio) = upper(v_codigo);
  if v_n <> 1 then
    raise exception 'Solicitud "%": se encontraron % (%). No se cambió nada.', v_codigo, v_n, coalesce(v_lista, 'ninguna');
  end if;

  select s.id, s.codigo, s.folio, s.tipo::text as tipo, s.estado::text as estado, s.trabajador_id,
         s.created_at, s.procesado_rrhh_at, s.centro_origen_id, s.solicitante_id
    into v_sol
  from public.solicitudes s
  where upper(s.codigo) = upper(v_codigo) or upper(s.folio) = upper(v_codigo);

  if v_sol.tipo <> 'desvinculacion' then
    raise exception 'La solicitud % es de tipo "%", no una desvinculación: este script no la toca.', v_sol.codigo, v_sol.tipo;
  end if;

  -- ¿Algo más cuelga de la solicitud (fuera de aprobaciones y recordatorios)?
  for r in
    select c.conrelid::regclass::text as tabla, a.attname as columna
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.solicitudes'::regclass
      and array_length(c.conkey, 1) = 1
      and c.conrelid <> 'public.aprobaciones'::regclass
      and c.conrelid::regclass::text not in ('recordatorios_aprobacion', 'public.recordatorios_aprobacion')
  loop
    execute format('select count(*) from %s where %I = $1', r.tabla, r.columna) into v_cnt using v_sol.id;
    if v_cnt > 0 then
      v_otras := v_otras || r.tabla || ' (' || v_cnt || ') ';
    end if;
  end loop;
  if v_otras <> '' then
    raise exception 'La solicitud % tiene registros en: %. No se cambió nada (avísame para revisarlo).', v_sol.codigo, trim(v_otras);
  end if;

  -- Borrar
  if to_regclass('public.recordatorios_aprobacion') is not null then
    delete from public.recordatorios_aprobacion where solicitud_id = v_sol.id;
    get diagnostics v_rec = row_count;
  end if;
  delete from public.aprobaciones where solicitud_id = v_sol.id;
  get diagnostics v_apr = row_count;
  delete from public.solicitudes where id = v_sol.id;

  -- Reactivar al trabajador (si no tiene otra desvinculación aprobada)
  select t.id, t.nombre, t.rut, t.activo into v_trab from public.trabajadores t where t.id = v_sol.trabajador_id;
  if v_trab.id is null then
    v_reactivado := 'sin trabajador';
  elsif v_trab.activo then
    v_reactivado := 'ya estaba activo';
  elsif exists (
    select 1 from public.solicitudes s2
    where s2.trabajador_id = v_trab.id and s2.tipo::text = 'desvinculacion' and s2.estado::text = 'aprobada'
  ) then
    v_reactivado := 'NO: tiene otra desvinculación aprobada';
  else
    update public.trabajadores set activo = true where id = v_trab.id;
    v_reactivado := 'sí (reactivado)';
  end if;

  insert into _ed_salida values (
    0, 'ELIMINADA',
    v_sol.codigo || coalesce(' · ' || v_sol.folio, ''),
    v_sol.estado,
    coalesce(v_trab.nombre || coalesce(' (' || v_trab.rut || ')', ''), '-'),
    v_reactivado,
    (select cc.codigo || ' ' || cc.nombre from public.centros_costo cc where cc.id = v_sol.centro_origen_id),
    (select p.nombre from public.perfiles p where p.id = v_sol.solicitante_id),
    to_char(v_sol.created_at at time zone 'America/Santiago', 'DD-MM-YYYY'),
    null,
    case when v_sol.procesado_rrhh_at is not null
         then to_char(v_sol.procesado_rrhh_at at time zone 'America/Santiago', 'DD-MM-YYYY') end,
    'Se borraron ' || v_apr || ' etapa(s) de aprobación y ' || v_rec || ' recordatorio(s).'
    || case when v_sol.estado = 'aprobada' then ' Avísale a RRHH: ya le había llegado el correo de aprobada.' else '' end
    || case when v_sol.procesado_rrhh_at is not null then ' RRHH ya la había marcado como procesada: revisen si alcanzaron a hacer el finiquito.' else '' end
  );
end $$;

select fila, solicitud, estado, trabajador, trabajador_activo, obra, solicitante, creada, aprobada, procesada_rrhh, nota
from _ed_salida
order by orden;

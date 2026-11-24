-- =====================================================================
-- 0033_marcar_contratado.sql   (nov. 2026, a pedido)
--
-- Arregla "new row violates row-level security policy for table
-- trabajadores" al apretar "Marcar como contratado" en Contratación.
--
-- La app creaba/actualizaba el trabajador directo en la tabla trabajadores,
-- y esa tabla solo deja escribir al admin (política trab_admin): para RRHH
-- fallaba. Ahora lo hace la función marcar_contratado(contratación), que
-- corre en la base y:
--   - solo la puede usar RRHH o admin;
--   - toma los datos de la propia contratación y su solicitud de Ingreso
--     (RUT, nombres, apellidos, cargo, obra, tipo de contrato), no de lo
--     que mande el navegador;
--   - crea el trabajador o, si el RUT ya existe (recontratación), lo
--     actualiza y lo deja ACTIVO;
--   - marca la contratación como contratada y la vincula, todo junto: si
--     algo falla, no queda nada a medias.
--
-- RRHH NO gana permiso para editar el maestro de trabajadores por su
-- cuenta: eso sigue siendo solo del admin.
--
-- SQL Editor (proyecto "SSI - RRHH"): pegar y Run. O:
--   node supabase\mantencion\sql.mjs supabase\migrations\0033_marcar_contratado.sql --aplicar
-- Se puede correr más de una vez.
-- =====================================================================

create or replace function public.marcar_contratado(p_contratacion_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.contrataciones%rowtype;
  v_detalle jsonb;
  v_centro uuid;
  v_rut text;
  v_trabajador uuid;
begin
  if public.rol_actual() is null or public.rol_actual()::text not in ('admin', 'rrhh') then
    raise exception 'Solo RRHH o un administrador puede marcar una contratación como contratada.';
  end if;

  select * into v_c from public.contrataciones where id = p_contratacion_id for update;
  if not found then
    raise exception 'No se encontró la contratación.';
  end if;
  if v_c.estado::text = 'contratado' then
    raise exception 'Esta contratación ya estaba marcada como contratada.';
  end if;
  if v_c.estado::text = 'anulada' then
    raise exception 'Esta contratación está anulada: no se puede marcar como contratada.';
  end if;

  v_rut := nullif(trim(v_c.rut_candidato), '');
  if v_rut is null then
    raise exception 'Ingresa el RUT del candidato antes de marcarlo como contratado.';
  end if;

  select s.detalle, s.centro_origen_id into v_detalle, v_centro
  from public.solicitudes s where s.id = v_c.solicitud_id;

  -- Crea o actualiza (por RUT). El nombre completo lo arma el trigger
  -- trg_armar_nombre_trabajador con nombres + apellidos.
  insert into public.trabajadores
    (rut, nombre, nombres, apellido_paterno, apellido_materno, cargo, centro_costo_id, tipo_contrato, activo)
  values
    (v_rut, coalesce(nullif(trim(v_c.nombre_candidato), ''), v_rut),
     v_c.nombres_candidato, v_c.apellido_paterno_candidato, v_c.apellido_materno_candidato,
     nullif(trim(v_detalle ->> 'cargo'), ''), v_centro, nullif(trim(v_detalle ->> 'tipo_contrato'), ''), true)
  on conflict (rut) do update set
    nombres          = coalesce(excluded.nombres, public.trabajadores.nombres),
    apellido_paterno = coalesce(excluded.apellido_paterno, public.trabajadores.apellido_paterno),
    apellido_materno = coalesce(excluded.apellido_materno, public.trabajadores.apellido_materno),
    cargo            = coalesce(excluded.cargo, public.trabajadores.cargo),
    centro_costo_id  = coalesce(excluded.centro_costo_id, public.trabajadores.centro_costo_id),
    tipo_contrato    = coalesce(excluded.tipo_contrato, public.trabajadores.tipo_contrato),
    activo           = true
  returning id into v_trabajador;

  update public.contrataciones
     set trabajador_id = v_trabajador, estado = 'contratado', completada_at = now()
   where id = p_contratacion_id;

  return v_trabajador;
end;
$$;

comment on function public.marcar_contratado(uuid) is
  'Cierra una contratación: crea o actualiza (por RUT) el trabajador con los datos de la contratación y su solicitud, lo deja activo y vincula la contratación como contratada. Solo RRHH/admin. Ver 0033.';

revoke all on function public.marcar_contratado(uuid) from public, anon;
grant execute on function public.marcar_contratado(uuid) to authenticated;

notify pgrst, 'reload schema';

select 'Marcar como contratado listo (RRHH ya puede cerrar contrataciones)' as resultado;

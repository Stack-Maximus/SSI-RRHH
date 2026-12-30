-- =====================================================================
-- 0039 · "Hace solicitudes": permiso por persona, aparte del rol
-- =====================================================================
-- Dic. 2026, a pedido: poder habilitar a una persona puntual (por ejemplo un
-- Aprobador) para que además haga solicitudes, sin que eso dependa de su rol
-- (no todos los aprobadores pueden solicitar: solo los que se marquen).
--
--   1) perfiles.puede_solicitar (false por defecto). Se marca en Usuarios,
--      columna "Hace solicitudes". Solicitante y Administrador ya hacen
--      solicitudes por su rol; la marca sirve para los demás roles.
--   2) puede_hacer_solicitudes(): la regla única (rol Solicitante /
--      Administrador, o la marca). La usan crear_solicitud_cambio() y la
--      subida de adjuntos (carta de renuncia, CV), que antes miraban solo el
--      rol.
--   3) nombres_perfiles(ids): nombre de las personas relacionadas con las
--      solicitudes que uno ve (sus aprobadores, quien la pidió), para que en
--      Mis solicitudes, la Bandeja y el comprobante aparezcan los nombres.
--      Antes solo RRHH y el administrador podían leer perfiles ajenos, y la
--      obra veía "Aprobador 1", "Aprobador 2". Solo entrega id y nombre.
--
-- Ingreso y traslado (crear_solicitud) no miran el rol: no cambian.
-- Idempotente: se puede correr más de una vez.
-- =====================================================================

-- 1) Marca por persona ------------------------------------------------------
alter table public.perfiles
  add column if not exists puede_solicitar boolean not null default false;

comment on column public.perfiles.puede_solicitar is
  'true = además de lo que permite su rol, puede hacer solicitudes (Nueva solicitud y Mis solicitudes). Solicitante y Administrador ya pueden por su rol. Lo marca el administrador en Usuarios (0039).';

-- 2) Regla única: ¿puede esta persona hacer solicitudes? --------------------
create or replace function public.puede_hacer_solicitudes()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.perfiles p
    where p.id = auth.uid()
      and coalesce(p.activo, true)
      and (p.rol::text in ('solicitante', 'admin') or p.puede_solicitar)
  )
$$;

revoke all on function public.puede_hacer_solicitudes() from public, anon;
grant execute on function public.puede_hacer_solicitudes() to authenticated;

-- 3) Aumento, cambio de cargo/turno, renovación, desvinculación -------------
--    (mismo cuerpo que 0035; solo cambia quién puede)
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
  v_trab record;
  v_centro record;
  v_nombre text;
  v_solicitud public.solicitudes;
begin
  -- 0039: puede quien tiene rol Solicitante o Administrador, o la marca
  -- "Hace solicitudes" (perfiles.puede_solicitar), sea cual sea su rol.
  if not public.puede_hacer_solicitudes() then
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

grant execute on function public.crear_solicitud_cambio(public.tipo_solicitud, uuid, jsonb) to authenticated;

-- 4) Subida de adjuntos de la solicitud (carta de renuncia, CV) -------------
drop policy if exists storage_solicitud_adjuntos_insert on storage.objects;
create policy storage_solicitud_adjuntos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'solicitud-adjuntos'
    and split_part(name, '/', 1) = auth.uid()::text
    and public.puede_hacer_solicitudes()
  );

-- 5) Nombres de las personas de mis solicitudes -----------------------------
create or replace function public.nombres_perfiles(p_ids uuid[])
returns table (id uuid, nombre text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.nombre
  from public.perfiles p
  where p.id = any (p_ids)
    and (
      p.id = auth.uid()
      or public.rol_actual() in ('admin', 'rrhh', 'prevencionista')
      or exists (
        select 1
        from public.solicitudes s
        where (s.solicitante_id = auth.uid()
               or exists (select 1 from public.aprobaciones m
                          where m.solicitud_id = s.id and m.aprobador_id = auth.uid()))
          and (s.solicitante_id = p.id
               or exists (select 1 from public.aprobaciones a
                          where a.solicitud_id = s.id and a.aprobador_id = p.id))
      )
    )
$$;

revoke all on function public.nombres_perfiles(uuid[]) from public, anon;
grant execute on function public.nombres_perfiles(uuid[]) to authenticated;

notify pgrst, 'reload schema';

-- Resultado: quiénes hacen solicitudes y por qué
select p.nombre,
       p.rol::text as rol,
       case when p.rol::text in ('solicitante', 'admin') then 'por su rol'
            when p.puede_solicitar then 'por la marca "Hace solicitudes"'
       end as hace_solicitudes
from public.perfiles p
where coalesce(p.activo, true)
  and (p.rol::text in ('solicitante', 'admin') or p.puede_solicitar)
order by (p.rol::text in ('solicitante', 'admin')), p.nombre;

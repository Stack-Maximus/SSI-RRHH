-- =====================================================================
-- 0037 · Motivo obligatorio al rechazar + documentos del candidato desde la obra
-- =====================================================================
-- Dic. 2026. Dos cambios pedidos por RRHH:
--
-- 1) Rechazo con motivo obligatorio (Bandeja de aprobación).
--    Hasta ahora un aprobador podía rechazar sin escribir nada y la obra no
--    sabía qué corregir. La app ya pide el motivo; este trigger lo exige
--    también en la BD (un UPDATE directo sin comentario se rechaza).
--    Homologación SST ya pedía el motivo (0016); acá además la obra pasa a
--    poder LEER esos rechazos de sus propias solicitudes.
--
-- 2) La obra sube la documentación del candidato.
--    documentos_checklist.carga = 'obra' | 'rrhh' dice quién sube cada
--    documento. La primera vez queda todo en 'obra' salvo el Contrato de
--    Trabajo y el Anexo de contrato (los hace RRHH); el admin lo cambia en
--    "Checklist documentos".
--    Se agrega el ítem opcional "Currículum vitae (CV)" (lo sube la obra).
--    El solicitante de la solicitud de ingreso:
--      - ve las contrataciones de SUS solicitudes y qué documentos hay;
--      - sube / reemplaza solo los documentos con carga = 'obra', mientras
--        la contratación esté en proceso y SST no haya autorizado el ingreso;
--      - descarga solo esos mismos documentos (el contrato lo ve RRHH);
--      - completa RUT, correo y teléfono del candidato con
--        obra_actualizar_candidato() (no tiene UPDATE directo).
--    RRHH y admin siguen pudiendo subir y reemplazar cualquier documento.
--
-- Idempotente: se puede correr más de una vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Motivo obligatorio al rechazar una aprobación
-- ---------------------------------------------------------------------
create or replace function public.exigir_motivo_rechazo()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.decision = 'rechazado'
     and old.decision is distinct from 'rechazado' then
    new.comentario := nullif(btrim(coalesce(new.comentario, '')), '');
    if new.comentario is null then
      raise exception 'Para rechazar la solicitud debes escribir el motivo.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_exigir_motivo_rechazo on public.aprobaciones;
create trigger trg_exigir_motivo_rechazo
  before update on public.aprobaciones
  for each row execute function public.exigir_motivo_rechazo();

-- ---------------------------------------------------------------------
-- 2a) Quién sube cada documento del checklist
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'documentos_checklist' and column_name = 'carga'
  ) then
    alter table public.documentos_checklist
      add column carga text not null default 'rrhh'
      constraint documentos_checklist_carga_check check (carga in ('obra', 'rrhh'));
    -- Solo la primera vez: todo a la obra menos contrato y anexo
    update public.documentos_checklist
       set carga = 'obra'
     where codigo not in ('contrato_trabajo', 'anexo_contrato');
  end if;
end $$;

-- CV del candidato: opcional, lo sube la obra. Solo si no existe (el admin
-- puede desactivarlo o hacerlo obligatorio en "Checklist documentos").
insert into public.documentos_checklist
  (codigo, nombre, aplica_administrativo, aplica_operativo, obligatorio, requerido_homologacion, orden, activo, carga)
select 'curriculum_vitae', 'Currículum vitae (CV)', true, true, false, false, 7, true, 'obra'
where not exists (select 1 from public.documentos_checklist where codigo = 'curriculum_vitae');

comment on column public.documentos_checklist.carga is
  'Quién sube el documento: obra (el solicitante, desde Mis solicitudes) o rrhh (desde Contratación). RRHH y admin pueden subir/reemplazar cualquiera.';

-- ---------------------------------------------------------------------
-- 2b) Funciones de apoyo (SECURITY DEFINER: no dependen del RLS de quien llama)
-- ---------------------------------------------------------------------

-- ¿La contratación es de una solicitud mía?
create or replace function public.soy_solicitante_contratacion(p_contratacion_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.contrataciones c
    join public.solicitudes s on s.id = c.solicitud_id
    where c.id = p_contratacion_id and s.solicitante_id = auth.uid()
  );
$$;

-- ¿Puedo (como obra) ver el ARCHIVO de este documento? Solo los de carga 'obra'.
create or replace function public.obra_puede_ver_documento(p_contratacion_id uuid, p_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.soy_solicitante_contratacion(p_contratacion_id)
     and exists (select 1 from public.documentos_checklist dc where dc.id = p_item_id and dc.carga = 'obra');
$$;

-- ¿Puedo (como obra) subir o reemplazar este documento ahora?
create or replace function public.obra_puede_cargar(p_contratacion_id uuid, p_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.contrataciones c
    join public.solicitudes s on s.id = c.solicitud_id
    join public.documentos_checklist dc on dc.id = p_item_id
    where c.id = p_contratacion_id
      and s.solicitante_id = auth.uid()
      and c.estado in ('en_proceso', 'documentos_completos')
      and c.homologacion_aprobada_at is null
      and dc.activo
      and dc.carga = 'obra'
  );
$$;

-- Lo mismo, a partir de la ruta del archivo en Storage:
-- {contratacion_id}/{checklist_item_id}/{archivo}
create or replace function public.obra_ruta_documento(p_name text, p_para_subir boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_partes text[] := string_to_array(p_name, '/');
begin
  if coalesce(array_length(v_partes, 1), 0) <> 3 then
    return false;
  end if;
  if p_para_subir then
    return public.obra_puede_cargar(v_partes[1]::uuid, v_partes[2]::uuid);
  end if;
  return public.obra_puede_ver_documento(v_partes[1]::uuid, v_partes[2]::uuid);
exception
  when invalid_text_representation then
    return false;
end;
$$;

revoke all on function public.soy_solicitante_contratacion(uuid) from public, anon;
revoke all on function public.obra_puede_ver_documento(uuid, uuid) from public, anon;
revoke all on function public.obra_puede_cargar(uuid, uuid) from public, anon;
revoke all on function public.obra_ruta_documento(text, boolean) from public, anon;
grant execute on function public.soy_solicitante_contratacion(uuid) to authenticated;
grant execute on function public.obra_puede_ver_documento(uuid, uuid) to authenticated;
grant execute on function public.obra_puede_cargar(uuid, uuid) to authenticated;
grant execute on function public.obra_ruta_documento(text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 2c) Políticas para el solicitante (la obra)
-- ---------------------------------------------------------------------

-- Ve las contrataciones de sus solicitudes (solo lectura)
drop policy if exists contrataciones_solicitante_select on public.contrataciones;
create policy contrataciones_solicitante_select on public.contrataciones
  for select to authenticated
  using (public.soy_solicitante(solicitud_id));

-- Ve qué documentos hay cargados (nombre y fecha) de esas contrataciones
drop policy if exists documentos_contratacion_solicitante_select on public.documentos_contratacion;
create policy documentos_contratacion_solicitante_select on public.documentos_contratacion
  for select to authenticated
  using (public.soy_solicitante_contratacion(contratacion_id));

-- Sube un documento de carga 'obra' (queda a su nombre)
drop policy if exists documentos_contratacion_obra_insert on public.documentos_contratacion;
create policy documentos_contratacion_obra_insert on public.documentos_contratacion
  for insert to authenticated
  with check (
    subido_por = auth.uid()
    and public.obra_puede_cargar(contratacion_id, checklist_item_id)
  );

-- Reemplaza un documento de carga 'obra' (aunque lo haya subido RRHH)
drop policy if exists documentos_contratacion_obra_update on public.documentos_contratacion;
create policy documentos_contratacion_obra_update on public.documentos_contratacion
  for update to authenticated
  using (public.obra_puede_cargar(contratacion_id, checklist_item_id))
  with check (
    subido_por = auth.uid()
    and public.obra_puede_cargar(contratacion_id, checklist_item_id)
  );

-- Storage: sube archivos solo en la carpeta de un documento que le toca
drop policy if exists storage_contratacion_obra_insert on storage.objects;
create policy storage_contratacion_obra_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'contratacion-documentos'
    and public.obra_ruta_documento(name, true)
  );

-- Storage: descarga solo los archivos de documentos de carga 'obra'
drop policy if exists storage_contratacion_obra_select on storage.objects;
create policy storage_contratacion_obra_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'contratacion-documentos'
    and public.obra_ruta_documento(name, false)
  );

-- Rechazos de homologación SST: la obra ve el motivo y los documentos
-- marcados de sus propias solicitudes (ingreso y traslado)
drop policy if exists homologacion_rechazos_solicitante_select on public.homologacion_rechazos;
create policy homologacion_rechazos_solicitante_select on public.homologacion_rechazos
  for select to authenticated
  using (
    (contratacion_id is not null and public.soy_solicitante_contratacion(contratacion_id))
    or (solicitud_id is not null and public.soy_solicitante(solicitud_id))
  );

drop policy if exists homologacion_rechazo_documentos_solicitante_select on public.homologacion_rechazo_documentos;
create policy homologacion_rechazo_documentos_solicitante_select on public.homologacion_rechazo_documentos
  for select to authenticated
  using (
    exists (
      select 1 from public.homologacion_rechazos hr
      where hr.id = rechazo_id
        and (
          (hr.contratacion_id is not null and public.soy_solicitante_contratacion(hr.contratacion_id))
          or (hr.solicitud_id is not null and public.soy_solicitante(hr.solicitud_id))
        )
    )
  );

-- ---------------------------------------------------------------------
-- 2d) La obra completa RUT, correo y teléfono del candidato
-- ---------------------------------------------------------------------
create or replace function public.obra_actualizar_candidato(
  p_contratacion_id uuid,
  p_rut text,
  p_email text,
  p_telefono text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.contrataciones%rowtype;
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  select c.* into v_c
  from public.contrataciones c
  join public.solicitudes s on s.id = c.solicitud_id
  where c.id = p_contratacion_id and s.solicitante_id = auth.uid();

  if not found then
    raise exception 'No tienes acceso a esta contratación.' using errcode = 'insufficient_privilege';
  end if;
  if v_c.estado not in ('en_proceso', 'documentos_completos') or v_c.homologacion_aprobada_at is not null then
    raise exception 'Esta contratación ya no se puede modificar desde la obra.' using errcode = 'check_violation';
  end if;
  if v_email is not null and v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'El correo no es válido.' using errcode = 'check_violation';
  end if;

  update public.contrataciones
     set rut_candidato      = nullif(btrim(coalesce(p_rut, '')), ''),
         email_candidato    = v_email,
         telefono_candidato = nullif(btrim(coalesce(p_telefono, '')), '')
   where id = p_contratacion_id;
end;
$$;

revoke all on function public.obra_actualizar_candidato(uuid, text, text, text) from public, anon;
grant execute on function public.obra_actualizar_candidato(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';

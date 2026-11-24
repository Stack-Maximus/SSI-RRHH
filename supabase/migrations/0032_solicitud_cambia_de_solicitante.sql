-- =====================================================================
-- 0032_solicitud_cambia_de_solicitante.sql   (nov. 2026, a pedido)
--
-- Para cuando una solicitud se pasa a nombre de otra persona (script
-- supabase/mantencion/16_cambiar_solicitante.sql). Los archivos que se
-- adjuntaron al crearla (CV de candidatos de un Ingreso, carta de una
-- Desvinculación) quedan en Storage en la carpeta de quien la CREÓ:
--
--   1. puede_ver_adjunto_solicitud (0022): además de lo de antes, quien
--      figura HOY como solicitante puede abrir los archivos que trae su
--      solicitud (detalle.adjunto y detalle.cvs). Es la misma regla que ya
--      usa la app para mostrar los botones de los CV.
--   2. validar_adjunto_solicitud (0026): al editar una solicitud, los
--      archivos que ya traía siguen siendo válidos aunque estén en la
--      carpeta de otra persona. Los archivos NUEVOS se siguen exigiendo en
--      la carpeta de quien solicita.
--
-- No cambia nada más (RRHH, admin y aprobadores ven lo mismo que antes).
--
-- SQL Editor (proyecto "SSI - RRHH"): pegar y Run. O:
--   node supabase\mantencion\sql.mjs supabase\migrations\0032_solicitud_cambia_de_solicitante.sql --aplicar
-- Se puede correr más de una vez.
-- =====================================================================

-- 1. Quién puede abrir un archivo del bucket 'solicitud-adjuntos' --------
create or replace function public.puede_ver_adjunto_solicitud(p_path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    split_part(p_path, '/', 1) = auth.uid()::text
    or public.rol_actual() in ('admin', 'rrhh')
    or exists (
      select 1
      from public.solicitudes s
      join public.aprobaciones a on a.solicitud_id = s.id
      where s.detalle -> 'adjunto' ->> 'path' = p_path
        and a.aprobador_id = auth.uid()
    )
    -- 0032: quien figura hoy como solicitante (aunque se la hayan pasado)
    or exists (
      select 1
      from public.solicitudes s
      where s.solicitante_id = auth.uid()
        and (s.detalle -> 'adjunto' ->> 'path' = p_path
             or s.detalle -> 'cvs' @> jsonb_build_array(jsonb_build_object('path', p_path)))
    );
$$;

grant execute on function public.puede_ver_adjunto_solicitud(text) to authenticated;

-- 2. Revisión de adjuntos al guardar (0026, con lo ya adjuntado aceptado) -
create or replace function public.validar_adjunto_solicitud()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_path text;
  v_cv jsonb;
  v_cv_path text;
begin
  -- Un UPDATE que no toca el detalle (aprobar, marcar procesado...) no se
  -- revisa: las desvinculaciones antiguas sin adjunto siguen su curso.
  if tg_op = 'UPDATE' and new.detalle is not distinct from old.detalle then
    return new;
  end if;

  v_path := nullif(trim(new.detalle -> 'adjunto' ->> 'path'), '');

  if new.tipo::text = 'desvinculacion'
     and new.detalle ->> 'causal' = 'Renuncia voluntaria'
     and v_path is null
  then
    raise exception 'Para una desvinculación por Renuncia voluntaria es obligatorio adjuntar la carta de renuncia firmada.';
  end if;

  if v_path is not null then
    if split_part(v_path, '/', 1) is distinct from new.solicitante_id::text
       -- 0032: el que ya traía la solicitud sigue valiendo
       and not (tg_op = 'UPDATE' and old.detalle -> 'adjunto' ->> 'path' is not distinct from v_path)
    then
      raise exception 'El documento adjunto no es válido (no lo subió quien crea la solicitud).';
    end if;
    if not exists (
      select 1 from storage.objects where bucket_id = 'solicitud-adjuntos' and name = v_path
    ) then
      raise exception 'No se encontró el documento adjunto. Vuelve a adjuntarlo.';
    end if;
  end if;

  -- CV de candidatos (Ingreso, nov. 2026)
  if jsonb_typeof(new.detalle -> 'cvs') = 'array' then
    if jsonb_array_length(new.detalle -> 'cvs') > 20 then
      raise exception 'Se pueden adjuntar como máximo 20 CV por solicitud.';
    end if;
    for v_cv in select value from jsonb_array_elements(new.detalle -> 'cvs') loop
      v_cv_path := nullif(trim(v_cv ->> 'path'), '');
      if v_cv_path is null then
        raise exception 'Uno de los CV adjuntos no es válido (no trae el archivo). Vuelve a adjuntarlo.';
      end if;
      if split_part(v_cv_path, '/', 1) is distinct from new.solicitante_id::text
         -- 0032: los CV que ya traía la solicitud siguen valiendo
         and not (tg_op = 'UPDATE'
                  and coalesce(old.detalle -> 'cvs', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('path', v_cv_path)))
      then
        raise exception 'El CV "%" no es válido (no lo subió quien crea la solicitud).', coalesce(v_cv ->> 'nombre', v_cv_path);
      end if;
      if not exists (
        select 1 from storage.objects where bucket_id = 'solicitud-adjuntos' and name = v_cv_path
      ) then
        raise exception 'No se encontró el CV "%". Vuelve a adjuntarlo.', coalesce(v_cv ->> 'nombre', v_cv_path);
      end if;
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validar_adjunto_solicitud on public.solicitudes;
create trigger trg_validar_adjunto_solicitud
  before insert or update of detalle on public.solicitudes
  for each row execute function public.validar_adjunto_solicitud();

select 'Solicitudes que cambian de solicitante: la persona nueva abre los CV y adjuntos' as resultado;

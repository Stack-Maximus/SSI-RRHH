-- =====================================================================
-- 18_cargos_organigrama.sql   (dic. 2026, a pedido)
--
-- Deja el módulo Cargos igual a los organigramas oficiales:
--   RRH-FOR-ORG-001      Organigrama General (gerencias y jefaturas)
--   RRH-FOR-ORG-001-OPE  Anexo del personal operativo (oficios de obra)
-- (69 cargos). Muestra validada antes de aplicarla.
--
--   1. Renombra 7 cargos que ya existían con otra forma de escribirse
--      (ej. "Maestro Montaje" -> "Maestro de Montaje") y pasa a los
--      trabajadores que tenían ese cargo al nombre nuevo.
--   2. Agrega los cargos del organigrama que no estaban.
--   3. Deja activos todos los del organigrama.
--   4. Desactiva los que no están en el organigrama: dejan de ofrecerse en
--      las solicitudes nuevas, pero no se borran ni se toca a los
--      trabajadores que los tienen.
--
-- SQL Editor (proyecto "SSI - RRHH"): pegar todo y Run. Si algo falla, no se
-- guarda nada. Se puede correr más de una vez.
-- =====================================================================

create temp table if not exists _cargos_oficiales (nombre text primary key, area text);
truncate _cargos_oficiales;
insert into _cargos_oficiales (nombre, area) values
  ('Gerente General', 'Gerencia General'),
  ('Administradora General', 'Gerencia General'),
  ('Analista General', 'Gerencia General'),
  ('Asesor de Bienestar y Crecimiento', 'Gerencia General'),
  ('Gerente de Ingeniería', 'Gerencia de Ingeniería'),
  ('Jefe de Oficina Técnica', 'Gerencia de Ingeniería'),
  ('Ingeniero Oficina Técnica', 'Gerencia de Ingeniería / Operaciones'),
  ('Asistente Oficina Técnica', 'Gerencia de Ingeniería / Operaciones'),
  ('Ingeniero de Calidad', 'Gerencia de Ingeniería / Operaciones'),
  ('Jefe de Licitaciones', 'Gerencia de Ingeniería'),
  ('Analista de Presupuesto', 'Gerencia de Ingeniería'),
  ('Jefe de Ingeniería', 'Gerencia de Ingeniería'),
  ('Arquitecto Coordinador', 'Gerencia de Ingeniería / Operaciones'),
  ('Arquitecto Modelador', 'Gerencia de Ingeniería / Operaciones'),
  ('Coordinador BIM', 'Gerencia de Ingeniería / Operaciones'),
  ('Modelador', 'Gerencia de Ingeniería / Operaciones'),
  ('Gerente de Finanzas Corporativas', 'Gerencia de Finanzas Corporativas'),
  ('Jefe de Finanzas Corporativas', 'Gerencia de Finanzas Corporativas'),
  ('Encargado de Administración', 'Gerencia de Finanzas Corporativas'),
  ('Encargado de Contabilidad', 'Gerencia de Finanzas Corporativas'),
  ('Analista Contable', 'Gerencia de Finanzas Corporativas'),
  ('Gerente de Operaciones', 'Gerencia de Operaciones'),
  ('Coordinador de Operaciones', 'Gerencia de Operaciones'),
  ('Planificador de Obras', 'Gerencia de Operaciones'),
  ('Administrador de Obras', 'Gerencia de Operaciones'),
  ('Administrativo de Obra', 'Gerencia de Operaciones / Logística / RRHH'),
  ('Jefe de Terreno / Coordinador Civil de Terreno', 'Gerencia de Operaciones'),
  ('Supervisor', 'Gerencia de Operaciones'),
  ('Asesor en Prevención de Riesgos', 'Gerencia SST / Operaciones'),
  ('Ingeniero Ambiental', 'Gerencia SST / Operaciones'),
  ('Paramédico', 'Gerencia SST / Operaciones'),
  ('Jefe de Taller', 'Gerencia de Operaciones'),
  ('Supervisor de Taller', 'Gerencia de Operaciones'),
  ('Gerente SST', 'Gerencia SST'),
  ('Jefe SST', 'Gerencia SST'),
  ('Gerente de Operaciones Logísticas', 'Gerencia de Operaciones Logísticas'),
  ('Jefe de Operaciones Logísticas', 'Gerencia de Operaciones Logísticas'),
  ('Encargado de Compras y Logística', 'Gerencia de Operaciones Logísticas'),
  ('Analista de Compras', 'Gerencia de Operaciones Logísticas'),
  ('Chofer Logístico', 'Gerencia de Operaciones Logísticas'),
  ('Encargado de Bodega y Activos', 'Gerencia de Operaciones Logísticas'),
  ('Bodeguero', 'Gerencia de Operaciones Logísticas / Obras'),
  ('Jefe de Recursos Humanos', 'Jefatura de Recursos Humanos'),
  ('Analista de Recursos Humanos', 'Jefatura de Recursos Humanos'),
  ('Analista de Remuneraciones', 'Jefatura de Recursos Humanos'),
  ('Asistente de Recursos Humanos', 'Jefatura de Recursos Humanos'),
  ('Jefe de Desarrollo Estratégico', 'Jefatura de Desarrollo Estratégico'),
  ('Analista TI', 'Jefatura de Desarrollo Estratégico'),
  ('Analista de Marketing', 'Jefatura de Desarrollo Estratégico'),
  ('Encargado de Redes Sociales', 'Jefatura de Desarrollo Estratégico'),
  ('Capataz de Obra', 'Obras (personal operativo)'),
  ('Topógrafo', 'Obras (personal operativo)'),
  ('Maestro Albañil', 'Obras (personal operativo)'),
  ('Maestro Carpintero', 'Obras (personal operativo)'),
  ('Maestro Estructura Metálica', 'Obras (personal operativo)'),
  ('Maestro Soldador', 'Obras (personal operativo)'),
  ('Maestro de Montaje', 'Obras (personal operativo)'),
  ('Soldador', 'Obras (personal operativo)'),
  ('Carpintero', 'Obras (personal operativo)'),
  ('Albañil', 'Obras (personal operativo)'),
  ('Maestro Pintor', 'Obras (personal operativo)'),
  ('Trazador', 'Obras (personal operativo)'),
  ('Maestro Electricista', 'Obras (personal operativo)'),
  ('Maestro Gasfiter', 'Obras (personal operativo)'),
  ('Enfierrador', 'Obras (personal operativo)'),
  ('Instalador Sanitario', 'Obras (personal operativo)'),
  ('Ayudante', 'Obras (personal operativo)'),
  ('Jornal', 'Obras (personal operativo)'),
  ('Operador de Máquina', 'Obras (personal operativo)');

create temp table if not exists _cargos_equivalentes (antes text primary key, despues text);
truncate _cargos_equivalentes;
insert into _cargos_equivalentes (antes, despues) values
  ('Analista de Presupuestos', 'Analista de Presupuesto'),
  ('Coordinador de operaciones', 'Coordinador de Operaciones'),
  ('Planificadora de Obras', 'Planificador de Obras'),
  ('Modelador / Proyectista', 'Modelador'),
  ('Analista de RR.HH.', 'Analista de Recursos Humanos'),
  ('Asistente RR.HH.', 'Asistente de Recursos Humanos'),
  ('Maestro Montaje', 'Maestro de Montaje');

create temp table if not exists _cargos_resultado (paso text, cargo text, detalle text);
truncate _cargos_resultado;

do $$
declare
  r record;
  n int;
begin
  -- 1. Renombres (y los trabajadores con ese cargo)
  for r in select * from _cargos_equivalentes loop
    if exists (select 1 from public.cargos where lower(nombre) = lower(r.antes) and nombre <> r.despues)
       or exists (select 1 from public.trabajadores where lower(trim(cargo)) = lower(r.antes) and cargo <> r.despues) then
      if exists (select 1 from public.cargos where nombre = r.despues) and lower(r.antes) <> lower(r.despues) then
        -- ya existe con el nombre nuevo: el antiguo solo se desactiva
        update public.cargos set activo = false where lower(nombre) = lower(r.antes);
      else
        update public.cargos set nombre = r.despues, activo = true where lower(nombre) = lower(r.antes) and nombre <> r.despues;
      end if;
      update public.trabajadores set cargo = r.despues where lower(trim(cargo)) = lower(r.antes) and cargo <> r.despues;
      get diagnostics n = row_count;
      insert into _cargos_resultado values ('Renombrado', r.despues, 'antes "' || r.antes || '" · ' || n || ' trabajador(es) actualizado(s)');
    end if;
  end loop;

  -- 2. Nuevos
  for r in select o.* from _cargos_oficiales o
           where not exists (select 1 from public.cargos c where lower(c.nombre) = lower(o.nombre)) loop
    insert into public.cargos (nombre, activo) values (r.nombre, true);
    insert into _cargos_resultado values ('Nuevo', r.nombre, r.area);
  end loop;

  -- 3. Todos los del organigrama activos y con el nombre exacto
  for r in select c.id, c.nombre as actual, o.nombre as oficial, c.activo from public.cargos c
           join _cargos_oficiales o on lower(o.nombre) = lower(c.nombre)
           where c.nombre <> o.nombre or not c.activo loop
    update public.cargos set nombre = r.oficial, activo = true where id = r.id;
    insert into _cargos_resultado values ('Corregido/reactivado', r.oficial,
      case when r.actual <> r.oficial then 'antes "' || r.actual || '"' else 'estaba inactivo' end);
  end loop;

  -- 4. Desactivar lo que no está en el organigrama
  for r in select c.id, c.nombre from public.cargos c
           where c.activo and not exists (select 1 from _cargos_oficiales o where lower(o.nombre) = lower(c.nombre)) loop
    update public.cargos set activo = false where id = r.id;
    select count(*) into n from public.trabajadores t where t.activo and lower(trim(t.cargo)) = lower(r.nombre);
    insert into _cargos_resultado values ('Desactivado', r.nombre, n || ' trabajador(es) activo(s) lo siguen teniendo');
  end loop;
end $$;

select paso, cargo, detalle from _cargos_resultado
union all
select 'TOTAL', (select count(*) from public.cargos where activo)::text || ' cargos activos',
       (select count(*) from _cargos_oficiales)::text || ' en el organigrama'
order by 1, 2;

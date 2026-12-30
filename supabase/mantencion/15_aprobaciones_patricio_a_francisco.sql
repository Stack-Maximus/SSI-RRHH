-- =====================================================================
-- 15_aprobaciones_patricio_a_francisco.sql   (dic. 2026, a pedido)
--
-- Patricio Muñoz tiene rol Solicitante (no ve la Bandeja) pero tenía
-- aprobaciones asignadas. Sus aprobaciones PENDIENTES pasan a Francisco
-- Montesinos. Las que Patricio ya decidió quedan como están (historial).
-- Si Francisco ya era aprobador de esa misma solicitud, esa no se mueve y
-- aparece en el resultado para revisarla.
-- A Francisco no le llega correo por este cambio: si le toca, usar
-- "Recordar al aprobador".
-- El resultado también muestra los centros de costo donde Patricio sigue
-- asignado (ahí las solicitudes nuevas lo volverían a poner): se cambian en
-- Centros de costo.
-- =====================================================================
do $$
declare
  v_de uuid;
  v_a  uuid;
  n int;
begin
  select count(*) into n from public.perfiles where nombre ilike 'patricio mu_oz';
  if n <> 1 then raise exception 'Se esperaba 1 perfil "Patricio Muñoz" y hay %. No se cambió nada.', n; end if;
  select id into v_de from public.perfiles where nombre ilike 'patricio mu_oz';

  select count(*) into n from public.perfiles where nombre ilike 'francisco montesinos' and coalesce(activo, true);
  if n <> 1 then raise exception 'Se esperaba 1 perfil activo "Francisco Montesinos" y hay %. No se cambió nada.', n; end if;
  select id into v_a from public.perfiles where nombre ilike 'francisco montesinos' and coalesce(activo, true);

  update public.aprobaciones ap
     set aprobador_id = v_a
   where ap.aprobador_id = v_de
     and ap.decision::text = 'pendiente'
     and not exists (select 1 from public.aprobaciones x
                     where x.solicitud_id = ap.solicitud_id and x.aprobador_id = v_a);
end $$;

with de as (select id from public.perfiles where nombre ilike 'patricio mu_oz'),
     fm as (select id from public.perfiles where nombre ilike 'francisco montesinos' and coalesce(activo, true))
select 'Pendiente de Francisco Montesinos' as estado, s.codigo, s.folio, 'etapa ' || ap.orden as detalle
from public.aprobaciones ap
join public.solicitudes s on s.id = ap.solicitud_id
where ap.aprobador_id = (select id from fm) and ap.decision::text = 'pendiente' and s.estado::text = 'pendiente'
union all
select 'Sigue pendiente de Patricio Muñoz', s.codigo, s.folio, 'Francisco ya es aprobador de esta solicitud: revisar'
from public.aprobaciones ap
join public.solicitudes s on s.id = ap.solicitud_id
where ap.aprobador_id = (select id from de) and ap.decision::text = 'pendiente' and s.estado::text = 'pendiente'
union all
select 'Patricio sigue asignado en Centros de costo', c.codigo::text, c.nombre,
       case when c.admin_obra_id = (select id from de) then 'administrador de obra' else 'gerente de operaciones' end
from public.centros_costo c
where c.admin_obra_id = (select id from de) or c.gerente_operaciones_id = (select id from de)
order by 1, 2;

-- =====================================================================
-- 0036_traslado_go_destino.sql   (dic. 2026, a pedido)
--
-- Ajuste a la 0035: en un TRASLADO aprueba un solo gerente de operaciones,
-- el de la obra de DESTINO (la que recibe al trabajador). Antes (0035)
-- aprobaban los dos cuando las obras eran de distinto gerente.
--
--   Traslado:  adm. de obra origen -> adm. de obra destino -> GO del destino
--              (+ Gerente General al final si uno de los dos centros es
--              casa matriz; en casa matriz no hay adm. de obra).
--   Ingreso y los demás tipos: sin cambios (adm. de obra -> GO de esa obra;
--              casa matriz: GO -> Gerente General).
--
-- Ej.: 14 Liray (Jesús) -> 19 Cordillera (Alejandro):
--      Francisco Aguilera -> Christopher Saavedra -> Alejandro Piña.
--
-- Las solicitudes que ya existen NO cambian de aprobadores.
--
-- SQL Editor (proyecto "SSI - RRHH"): pegar y Run. Requiere la 0035.
-- Se puede correr más de una vez.
-- =====================================================================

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
  -- 2) UN gerente de operaciones: en traslado el del destino; si no, el del centro
  if v_des.id is not null then
    v_ids := v_ids || coalesce(v_des.gerente_operaciones_id, v_go_general);
  elsif v_ori.id is not null then
    v_ids := v_ids || coalesce(v_ori.gerente_operaciones_id, v_go_general);
  end if;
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

notify pgrst, 'reload schema';

-- Resultado: quién aprobaría un traslado entre obras de distinto gerente
select o.codigo || ' -> ' || d.codigo as traslado,
       concat_ws(' -> ',
         (select nombre from public.perfiles where id = o.admin_obra_id),
         (select nombre from public.perfiles where id = d.admin_obra_id),
         (select nombre from public.perfiles where id = d.gerente_operaciones_id)) as aprueban
from public.centros_costo o
join public.centros_costo d on d.codigo = '19'
where o.codigo = '14'
union all
select o.codigo || ' -> ' || d.codigo,
       concat_ws(' -> ',
         (select nombre from public.perfiles where id = o.admin_obra_id),
         (select nombre from public.perfiles where id = d.admin_obra_id),
         (select nombre from public.perfiles where id = d.gerente_operaciones_id))
from public.centros_costo o
join public.centros_costo d on d.codigo = '14'
where o.codigo = '19';

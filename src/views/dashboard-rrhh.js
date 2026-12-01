/**
 * Vista "SLA Contratación" (RRHH / admin) · mide cuánto se demora RRHH en
 * cerrar su parte de CUALQUIER solicitud (todos los tipos), desde que la
 * solicitud queda totalmente aprobada hasta que RRHH cierra su trámite:
 *
 *   - ingreso: se sube el Contrato de Trabajo de cada contratación (puede
 *     haber varias por solicitud si pide más de una vacante; las vacantes
 *     sin iniciar todavía cuentan como "en curso" desde el día de la
 *     aprobación, para no perder de vista contrataciones que ni siquiera
 *     han arrancado).
 *   - traslado: se completan los 3 documentos requeridos (Contrato de
 *     Trabajo, Anexo de Contrato, Cédula) para que Prevención homologue.
 *   - aumento de sueldo / bono / cambio de cargo / cambio de turno /
 *     renovación / desvinculación: RRHH marca la solicitud como procesada
 *     (no tienen documento propio).
 *
 * Meta: 3 días hábiles por proceso (ver src/utils/dias-habiles.js).
 *
 * Reclutamiento y selección (oct. 2026): tiene su propia meta, 6 días
 * hábiles por tanda para enviar candidatos, que se reinicia con cada
 * rechazo total (ver ui/reclutamiento-sla.js) -- va en una tabla aparte.
 * Por eso, en ingreso, una contratación que salió de un reclutamiento mide
 * los 3 días del contrato desde que el solicitante ELIGIÓ al candidato (no
 * desde la aprobación), y las vacantes con un reclutamiento en curso no
 * cuentan como "sin iniciar".
 */

import { Data } from '../db/data.js';
import { Toast } from '../ui/toast.js';
import { escapeHtml } from '../ui/utils.js';
import { fechaCorta, tipoLabel } from '../ui/solicitud-format.js';
import { diasHabilesEntre } from '../utils/dias-habiles.js';
import { pct, barras, slaBadge, prioridadFila, fechaAprobacionCompleta, agregarPorClave } from '../ui/sla-format.js';
import { progresoDocumentosTraslado } from '../ui/traslado-format.js';
import { TIPOS_SOLICITUD_SIN_DOCUMENTO, DIAS_HABILES_PROCESO_RRHH } from '../config.js';
import { ciclosReclutamiento, resumenReclutamiento, SLA_RECLUTAMIENTO } from '../ui/reclutamiento-sla.js';
import { canalLabel, tipoTrabajadorLabel } from '../ui/contratacion-format.js';
import { ESTADO_CONTRATACION_LABELS, TIPO_SOLICITUD_META } from '../config.js';
import { nombreAmable } from '../../supabase/functions/_shared/nombres-amables.js';

// Mismo valor que el aviso "hasta 3 días hábiles" de Traslado / Cambio de cargo.
const SLA_DIAS = DIAS_HABILES_PROCESO_RRHH;
const TIPOS_GENERICOS = TIPOS_SOLICITUD_SIN_DOCUMENTO;
const TODOS_LOS_TIPOS = ['ingreso', 'traslado', ...TIPOS_GENERICOS];
const SIN_INICIAR = '— (sin iniciar)';

export async function renderDashboardRRHH(container) {
  container.innerHTML = '<div class="view-loading">Calculando tiempos de RRHH...</div>';

  let sols, contrataciones, centros, checklist, fechasContrato, docsTraslado, reclutMap, candMap;
  try {
    [sols, contrataciones, centros, checklist] = await Promise.all([
      Data.solicitudesAprobadasPorTipo(TODOS_LOS_TIPOS),
      Data.listContrataciones(),
      Data.listCentrosAdmin(),
      Data.checklistDocumentos()
    ]);
    const trasladoIds = sols.filter(s => s.tipo === 'traslado').map(s => s.id);
    const ingresoIds = sols.filter(s => s.tipo === 'ingreso').map(s => s.id);
    [fechasContrato, docsTraslado, reclutMap] = await Promise.all([
      Data.fechasContratoSubido(contrataciones.map(c => c.id)),
      Data.documentosTrasladoPorSolicitud(trasladoIds),
      Data.reclutamientosPorSolicitud(ingresoIds)
    ]);
    candMap = await Data.candidatosDeReclutamiento([...reclutMap.values()].flat().map(r => r.id));
  } catch (e) {
    console.error('[dashboard-rrhh]', e);
    Toast.error('Error', 'No se pudieron calcular los tiempos de RRHH.');
    container.innerHTML = '<div class="empty-state">No se pudieron cargar los tiempos de RRHH.</div>';
    return;
  }

  const centrosMap = new Map(centros.map(c => [c.id, c]));
  const solPorTipo = new Map(TODOS_LOS_TIPOS.map(t => [t, []]));
  sols.forEach(s => solPorTipo.get(s.tipo)?.push(s));

  const contratMap = new Map();
  contrataciones.filter(c => c.estado !== 'anulada').forEach(c => {
    if (!contratMap.has(c.solicitud_id)) contratMap.set(c.solicitud_id, []);
    contratMap.get(c.solicitud_id).push(c);
  });

  const ahora = new Date();
  const filas = [];
  const responsableIds = new Set();

  // ---- ingreso: 1 fila por contratación real + placeholders "sin iniciar"
  //      por cada vacante de la solicitud que todavía no tiene contratación ----
  solPorTipo.get('ingreso').forEach(s => {
    const inicio = fechaAprobacionCompleta(s);
    if (!inicio) return; // dato inconsistente -- no debería pasar con estado='aprobada'
    const centro = centrosMap.get(s.centro_origen_id)?.nombre || '—';
    const cantidad = s.detalle?.cantidad || 1;
    const propias = contratMap.get(s.id) || [];

    const reclutamientos = reclutMap.get(s.id) || [];
    propias.forEach(c => {
      const fin = fechasContrato.get(c.id) || null;
      if (c.creada_por) responsableIds.add(c.creada_por);
      // Salió de un reclutamiento: el plazo del contrato corre desde que el
      // solicitante eligió al candidato (antes corría el de reclutamiento).
      const desdeEleccion = reclutamientos.some(r => r.contratacion_id === c.id) && c.created_at;
      filas.push({
        tipo: 'ingreso', titulo: c.nombre_candidato, centro, inicio: desdeEleccion || inicio,
        fin, finalizado: !!fin, iniciado: true, responsableId: c.creada_por || null,
        sol: s, contratacion: c, aprobada: inicio
      });
    });

    // Vacantes con un reclutamiento todavía sin candidato elegido: se miden
    // en la tabla de reclutamiento, no como "sin iniciar".
    const reclAbiertos = reclutamientos.filter(r => r.estado !== 'candidato_elegido').length;
    const faltan = Math.max(0, cantidad - propias.length - reclAbiertos);
    for (let i = 0; i < faltan; i++) {
      filas.push({
        tipo: 'ingreso', titulo: `${s.detalle?.cargo || 'Cargo'} (vacante sin iniciar)`, centro, inicio,
        fin: null, finalizado: false, iniciado: false, responsableId: null,
        sol: s, contratacion: null, aprobada: inicio
      });
    }
  });

  // ---- traslado: 1 fila por solicitud, cierre = 3 documentos completos ----
  solPorTipo.get('traslado').forEach(s => {
    const inicio = fechaAprobacionCompleta(s);
    if (!inicio) return;
    const centro = centrosMap.get(s.centro_origen_id)?.nombre || '—';
    const docs = docsTraslado.get(s.id) || [];
    const prog = progresoDocumentosTraslado(checklist, docs);
    if (prog.ultimoResponsable) responsableIds.add(prog.ultimoResponsable);
    filas.push({
      tipo: 'traslado', titulo: s.detalle?.cargo ? `Traslado · ${s.detalle.cargo}` : 'Traslado', centro, inicio,
      fin: prog.fechaCompleto, finalizado: prog.completo, iniciado: docs.length > 0,
      responsableId: prog.ultimoResponsable, sol: s
    });
  });

  // ---- 4 tipos genéricos: 1 fila por solicitud, cierre = botón "Marcar como procesado" ----
  TIPOS_GENERICOS.forEach(tipo => {
    solPorTipo.get(tipo).forEach(s => {
      const inicio = fechaAprobacionCompleta(s);
      if (!inicio) return;
      const centro = centrosMap.get(s.centro_origen_id)?.nombre || '—';
      if (s.procesado_rrhh_por) responsableIds.add(s.procesado_rrhh_por);
      filas.push({
        tipo, titulo: tipoLabel(tipo), centro, inicio,
        fin: s.procesado_rrhh_at || null, finalizado: !!s.procesado_rrhh_at,
        iniciado: !!s.procesado_rrhh_at, responsableId: s.procesado_rrhh_por || null, sol: s
      });
    });
  });

  if (!filas.length) {
    container.innerHTML = `<div class="empty-state">
      <div class="placeholder-icon">⏱️</div>
      <p>Todavía no hay solicitudes aprobadas para medir.</p>
    </div>`;
    return;
  }

  // ---- Reclutamiento y selección: 1 fila por ciclo (tanda) de búsqueda ----
  const solIngresoMap = new Map(solPorTipo.get('ingreso').map(s => [s.id, s]));
  const filasRecl = [];
  [...reclutMap.values()].flat().forEach(r => {
    const s = solIngresoMap.get(r.solicitud_id);
    const cands = candMap.get(r.id) || [];
    const res = resumenReclutamiento(r, cands, ahora);
    ciclosReclutamiento(r, cands, ahora).forEach(c => {
      if (r.creado_por) responsableIds.add(r.creado_por);
      filasRecl.push({
        ...c,
        folio: s?.folio || s?.codigo || '—',
        cargo: s?.detalle?.cargo || '—',
        centro: centrosMap.get(s?.centro_origen_id)?.nombre || '—',
        etapa: c.finalizado ? `Tanda ${c.tanda} enviada` : res.etapa,
        responsableId: r.creado_por || null,
        sol: s
      });
    });
  });

  sols.forEach(s => s.solicitante_id && responsableIds.add(s.solicitante_id));   // solicitantes, para el Excel
  const perfiles = await Data.perfilesPorId([...responsableIds]).catch(() => new Map());
  filas.forEach(f => {
    f.dias = diasHabilesEntre(f.inicio, f.fin || ahora);
    f.responsable = f.responsableId ? (perfiles.get(f.responsableId)?.nombre || '—') : SIN_INICIAR;
  });

  const finalizadas = filas.filter(f => f.finalizado);
  const enCurso = filas.filter(f => !f.finalizado);
  const atrasadas = enCurso.filter(f => f.dias > SLA_DIAS);
  const cumplidas = finalizadas.filter(f => f.dias <= SLA_DIAS);
  const tasaCumplimiento = pct(cumplidas.length, finalizadas.length);
  const promedioDias = finalizadas.length
    ? Math.round((finalizadas.reduce((acc, f) => acc + f.dias, 0) / finalizadas.length) * 10) / 10
    : null;

  const porCentro = new Map();
  filas.forEach(f => porCentro.set(f.centro, (porCentro.get(f.centro) || 0) + 1));
  const topCentros = [...porCentro.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value).slice(0, 8);

  const tablaTipos = agregarPorClave(filas, SLA_DIAS, f => f.tipo, tipoLabel);
  const tablaResponsables = agregarPorClave(filas.filter(f => f.iniciado), SLA_DIAS, f => f.responsable, k => k);

  const ordenadas = [...filas].sort((a, b) => {
    const pa = prioridadFila(a, SLA_DIAS), pb = prioridadFila(b, SLA_DIAS);
    return pa !== pb ? pa - pb : b.dias - a.dias;
  });

  const filaAgregada = (r) => `
    <tr>
      <td>${escapeHtml(r.label)}</td>
      <td>${r.total}</td>
      <td>${r.enCurso}</td>
      <td>${r.atrasadas > 0 ? `<span class="badge badge-danger">${r.atrasadas}</span>` : '0'}</td>
      <td>${r.promedio != null ? r.promedio : '—'}</td>
      <td>${r.cumplimiento != null ? r.cumplimiento + '%' : '—'}</td>
    </tr>`;

  const estadoTexto = (f) => {
    if (f.finalizado) return f.tipo === 'ingreso' ? 'Contrato subido' : f.tipo === 'traslado' ? 'Documentos completos' : 'Procesado';
    return f.iniciado ? 'En curso' : 'Sin iniciar';
  };

  container.innerHTML = `
    <div class="sol-toolbar">
      <span class="muted">Contrataciones, traslados y demás solicitudes aprobadas, con sus tiempos.</span>
      <button class="btn btn-primary" id="btn-sla-excel" title="Descarga un Excel con las contrataciones (y el resto del detalle) para cotejar">📥 Exportar Excel</button>
    </div>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Solicitudes</div><div class="kpi-value">${filas.length}</div><div class="kpi-meta">todos los tipos, ya aprobadas</div></div>
      <div class="kpi-card"><div class="kpi-label">En curso</div><div class="kpi-value">${enCurso.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Atrasadas</div><div class="kpi-value">${atrasadas.length}</div><div class="kpi-meta">más de ${SLA_DIAS} días hábiles</div></div>
      <div class="kpi-card"><div class="kpi-label">Cumplimiento SLA</div><div class="kpi-value">${finalizadas.length ? tasaCumplimiento + '%' : '—'}</div><div class="kpi-meta">sobre ${finalizadas.length} finalizada(s)</div></div>
      <div class="kpi-card"><div class="kpi-label">Promedio días hábiles</div><div class="kpi-value">${promedioDias != null ? promedioDias : '—'}</div><div class="kpi-meta">meta: ${SLA_DIAS} días hábiles</div></div>
    </div>

    <div class="dash-cols">
      <div class="card">
        <h3>Solicitudes por centro de costo</h3>
        ${topCentros.length ? barras(topCentros) : '<span class="muted">Sin datos.</span>'}
      </div>
      <div class="card">
        <h3>¿Qué se mide?</h3>
        <p class="hint">Desde que la solicitud queda totalmente aprobada hasta que RRHH cierra su parte: en <b>ingreso</b> al subir el Contrato de Trabajo (si el candidato salió de un reclutamiento, desde que el solicitante lo eligió), en <b>traslado</b> al completar Contrato + Anexo de Contrato + Cédula, y en el resto de los tipos al marcarla como procesada. Meta: máximo ${SLA_DIAS} días hábiles (no cuenta fines de semana ni feriados de Chile).</p>
      </div>
    </div>

    <div class="card">
      <h3>Tiempos por tipo de solicitud</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Tipo</th><th>Solicitudes</th><th>En curso</th><th>Atrasadas</th><th>Promedio días hábiles</th><th>Cumplimiento SLA</th></tr></thead>
          <tbody>${tablaTipos.map(filaAgregada).join('')}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Tiempos por integrante de RRHH</h3>
      <p class="hint">Responsable = quien creó la contratación (ingreso), quien subió el último documento (traslado) o quien marcó la solicitud como procesada (el resto). Los casos aún sin iniciar no se atribuyen a nadie todavía y no entran en esta tabla, pero sí cuentan en los KPIs y en el detalle de abajo.</p>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>RRHH</th><th>Solicitudes</th><th>En curso</th><th>Atrasadas</th><th>Promedio días hábiles</th><th>Cumplimiento SLA</th></tr></thead>
          <tbody>${tablaResponsables.map(filaAgregada).join('')}</tbody>
        </table>
      </div>
    </div>

    ${tablaReclutamiento(filasRecl, perfiles)}

    <div class="card">
      <h3>Detalle por solicitud</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Tipo</th><th>Persona / cargo</th><th>Centro de costo</th><th>Responsable</th><th>Inicio</th><th>Estado</th><th>SLA</th></tr></thead>
          <tbody>${ordenadas.map(f => `
            <tr>
              <td>${tipoLabel(f.tipo)}</td>
              <td>${escapeHtml(f.titulo)}</td>
              <td>${escapeHtml(f.centro)}</td>
              <td>${escapeHtml(f.responsable)}</td>
              <td>${fechaCorta(f.inicio)}</td>
              <td>${estadoTexto(f)}</td>
              <td>${slaBadge(f.dias, f.finalizado, SLA_DIAS)}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;

  container.querySelector('#btn-sla-excel')?.addEventListener('click', (e) => exportarExcel(e.currentTarget, {
    filas, filasRecl, contrataciones, sols, centrosMap, perfiles, fechasContrato, reclutMap, candMap
  }));
}

// =====================================================================
// Exportable (nov. 2026, a pedido: "un exportable en donde poder traer las
// solicitudes de contrataciones para poder después cotejar"). Excel con el
// mismo diseño (ui/xlsx-sgc.js), como documento de Control Interno; 3 hojas:
//   1. Contrataciones: una fila por contratación (también las anuladas, para
//      cotejar) y por vacante sin iniciar, con RUT, canal, estado, fechas y SLA.
//   2. Detalle SLA: lo mismo que la tabla "Detalle por solicitud" (todos los tipos).
//   3. Reclutamiento: una fila por tanda.
// Usa los datos ya cargados en pantalla (no vuelve a consultar la base).
// =====================================================================
const FECHA_CHILE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' });
const dmy = (iso) => (iso ? fechaCorta(iso) : '');
const textoSla = (dias, finalizado, meta) => {
  if (finalizado) return dias <= meta ? 'Cumplió' : 'Fuera de plazo';
  if (dias > meta) return 'Atrasado';
  return dias === meta ? 'Vence hoy' : 'En curso';
};

// Dic. 2026, a pedido: es un registro de CONTROL INTERNO, no del Sistema de
// Gestión de Calidad -- sin código ni revisión, y el encabezado dice
// "Control Interno" (sin la sigla SGC).
function docSla(nombre, fichasExtra, tituloTabla) {
  const fecha = FECHA_CHILE.format(new Date()).split('-').reverse().join('/');
  return {
    encabezado: { titulo: nombre, fecha, sistema: 'CONTROL INTERNO', sigla: '', sinCodificacion: true },
    pie: { codigo: '', nombre },
    secciones: [
      { titulo: 'Identificación del registro', fichas: [
        { etiqueta: 'Registro', valor: nombre, icono: 'file-text' },
        { etiqueta: 'Fecha del documento', valor: fecha, icono: 'calendar-days' },
        ...fichasExtra
      ] },
      { titulo: tituloTabla, tabla: true }
    ]
  };
}

async function exportarExcel(btn, { filas, filasRecl, contrataciones, sols, centrosMap, perfiles, fechasContrato, reclutMap, candMap }) {
  const textoBtn = btn.textContent;
  btn.disabled = true; btn.textContent = 'Generando...';
  try {
    const { nuevoLibroSgc, hojaSgc, descargarLibroSgc } = await import('../ui/xlsx-sgc.js');
    const nombre = (id) => (id ? (perfiles.get(id)?.nombre || '') : '');
    const cc = (s) => centrosMap.get(s?.centro_origen_id);
    const ccCodigo = (s) => (cc(s)?.codigo != null ? String(cc(s).codigo) : '');
    const ccNombre = (s) => nombreAmable(cc(s)?.nombre || '');
    const solPorId = new Map(sols.map(s => [s.id, s]));
    // Nombre del trabajador (traslados y demás tipos), para cotejar
    const trabMap = await Data.trabajadoresPorId(sols.map(s => s.trabajador_id)).catch(() => new Map());
    const personaCargo = (f) => {
      if (f.tipo === 'ingreso') return f.titulo;
      const t = trabMap.get(f.sol?.trabajador_id)?.nombre || '';
      const cargo = f.sol?.detalle?.cargo || '';
      return [t, cargo].filter(Boolean).join(' · ') || (TIPO_SOLICITUD_META[f.tipo]?.label || f.tipo);
    };

    // ---- Hoja 1: Contrataciones ----
    const anuladas = contrataciones.filter(c => c.estado === 'anulada' && solPorId.has(c.solicitud_id))
      .map(c => ({ tipo: 'ingreso', sol: solPorId.get(c.solicitud_id), contratacion: c, anulada: true,
        inicio: null, fin: fechasContrato.get(c.id) || null, aprobada: fechaAprobacionCompleta(solPorId.get(c.solicitud_id)) }));
    // Vacantes con un proceso de Reclutamiento y selección abierto (su plazo va en la hoja Reclutamiento)
    const enReclutamiento = [...reclutMap.values()].flat()
      .filter(r => r.estado !== 'candidato_elegido' && solPorId.has(r.solicitud_id))
      .map(r => ({ tipo: 'ingreso', sol: solPorId.get(r.solicitud_id), contratacion: null, reclutamiento: r,
        pendientes: (candMap.get(r.id) || []).filter(c => c.decision === 'pendiente').length,
        aprobada: fechaAprobacionCompleta(solPorId.get(r.solicitud_id)) }));
    const ingresos = [...filas.filter(f => f.tipo === 'ingreso'), ...anuladas, ...enReclutamiento]
      .sort((a, b) => String(b.sol?.codigo || '').localeCompare(String(a.sol?.codigo || '')) || String(a.contratacion?.created_at || 'z').localeCompare(String(b.contratacion?.created_at || 'z')));
    const filasContr = ingresos.map((f, i) => {
      const s = f.sol || {}, c = f.contratacion, d = s.detalle || {};
      const homol = c?.homologacion_aprobada_at ? `Autorizada ${dmy(c.homologacion_aprobada_at)}` : (c && !f.anulada ? 'Pendiente' : '');
      if (f.reclutamiento) {
        const r = f.reclutamiento;
        return [
          i + 1, s.folio || '', s.codigo || '', nombre(s.solicitante_id), ccCodigo(s), ccNombre(s),
          d.cargo || '', Number(d.cantidad) || 1, dmy(d.fecha_ingreso), dmy(f.aprobada),
          `Vacante en reclutamiento (${f.pendientes} candidato${f.pendientes === 1 ? '' : 's'} por revisar)`, '',
          canalLabel('reclutamiento_seleccion'), tipoTrabajadorLabel(r.tipo_trabajador), 'En reclutamiento',
          dmy(r.created_at), '', '', 'Ver hoja Reclutamiento', nombre(r.creado_por), '', ''
        ];
      }
      return [
        i + 1, s.folio || '', s.codigo || '', nombre(s.solicitante_id), ccCodigo(s), ccNombre(s),
        d.cargo || '', Number(d.cantidad) || 1, dmy(d.fecha_ingreso), dmy(f.aprobada),
        c ? c.nombre_candidato : 'Vacante sin iniciar', c?.rut_candidato || '',
        c ? canalLabel(c.canal) : '', c ? tipoTrabajadorLabel(c.tipo_trabajador) : '',
        c ? (ESTADO_CONTRATACION_LABELS[c.estado] || c.estado) : 'Sin iniciar',
        f.anulada ? '' : dmy(f.inicio), dmy(f.fin), f.anulada ? '' : f.dias,
        f.anulada ? 'No aplica (anulada)' : textoSla(f.dias, f.finalizado, SLA_DIAS),
        c ? nombre(c.creada_por) : '', homol,
        c?.estado === 'contratado' ? dmy(c.completada_at) : ''
      ];
    });
    const enCursoC = ingresos.filter(f => !f.anulada && !f.reclutamiento && !f.finalizado).length;
    const atrasC = ingresos.filter(f => !f.anulada && !f.reclutamiento && !f.finalizado && f.dias > SLA_DIAS).length;

    const wb = nuevoLibroSgc();
    await hojaSgc(wb, {
      nombreHoja: 'Contrataciones',
      doc: docSla('SLA de Contratación', [
        { etiqueta: 'Total de registros', valor: `${filasContr.length} contratación(es) / vacante(s)`, icono: 'database' },
        { etiqueta: 'Meta', valor: `${SLA_DIAS} días hábiles desde la aprobación (o la elección del candidato)`, icono: 'timer' },
        { etiqueta: 'En curso', valor: `${enCursoC} (${atrasC} atrasada(s))`, icono: 'clock' },
        { etiqueta: 'Solicitudes de ingreso', valor: `${new Set(ingresos.map(f => f.sol?.id)).size} solicitud(es) aprobada(s)`, icono: 'clipboard-list' },
      ], 'Contrataciones por solicitud de ingreso'),
      columnas: [
        { titulo: 'N°', px: 46, alinear: 'centro', estilo: 'numero' },
        { titulo: 'Folio', icono: 'hash', px: 130, estilo: 'fuerte' },
        { titulo: 'N° de solicitud', icono: 'clipboard-list', px: 140, estilo: 'normal' },
        { titulo: 'Solicitante', icono: 'user', px: 160, estilo: 'normal' },
        { titulo: 'Código CC', icono: 'hash', px: 85, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Centro de costo', icono: 'building-2', px: 220, estilo: 'normal' },
        { titulo: 'Cargo', icono: 'briefcase', px: 190, estilo: 'normal' },
        { titulo: 'Vacantes', icono: 'users', px: 80, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Ingreso solicitado', icono: 'calendar-days', px: 120, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Aprobada el', icono: 'calendar-clock', px: 110, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Candidato', icono: 'hard-hat', px: 200, estilo: 'fuerte' },
        { titulo: 'RUT', icono: 'id-card', px: 110, estilo: 'normal' },
        { titulo: 'Canal', icono: 'tag', px: 170, estilo: 'normal' },
        { titulo: 'Tipo de trabajador', icono: 'users', px: 130, estilo: 'normal' },
        { titulo: 'Estado contratación', icono: 'circle-check', px: 150, estilo: 'pildora' },
        { titulo: 'Inicio plazo RRHH', icono: 'calendar-clock', px: 120, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Contrato subido', icono: 'file-signature', px: 120, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Días hábiles', icono: 'timer', px: 90, alinear: 'centro', estilo: 'normal' },
        { titulo: 'SLA', icono: 'badge-check', px: 130, estilo: 'pildora' },
        { titulo: 'Responsable RRHH', icono: 'user-check', px: 160, estilo: 'normal' },
        { titulo: 'Homologación SST', icono: 'shield-check', px: 150, estilo: 'normal' },
        { titulo: 'Contratado el', icono: 'calendar-days', px: 110, alinear: 'centro', estilo: 'normal' },
      ],
      filas: filasContr,
      vacia: 'No hay contrataciones.'
    });

    // ---- Hoja 2: Detalle SLA (todos los tipos) ----
    const estadoTxt = (f) => (f.finalizado
      ? (f.tipo === 'ingreso' ? 'Contrato subido' : f.tipo === 'traslado' ? 'Documentos completos' : 'Procesado')
      : (f.iniciado ? 'En curso' : 'Sin iniciar'));
    const detalle = [...filas].sort((a, b) => {
      const pa = prioridadFila(a, SLA_DIAS), pb = prioridadFila(b, SLA_DIAS);
      return pa !== pb ? pa - pb : b.dias - a.dias;
    });
    await hojaSgc(wb, {
      nombreHoja: 'Detalle SLA',
      doc: docSla('SLA de Contratación · detalle', [
        { etiqueta: 'Total de registros', valor: `${detalle.length} registro(s), todos los tipos`, icono: 'database' },
        { etiqueta: 'Meta', valor: `${SLA_DIAS} días hábiles`, icono: 'timer' },
      ], 'Detalle por solicitud'),
      columnas: [
        { titulo: 'N°', px: 46, alinear: 'centro', estilo: 'numero' },
        { titulo: 'Tipo', icono: 'tag', px: 140, estilo: 'normal' },
        { titulo: 'Folio', icono: 'hash', px: 130, estilo: 'fuerte' },
        { titulo: 'N° de solicitud', icono: 'clipboard-list', px: 140, estilo: 'normal' },
        { titulo: 'Persona / cargo', icono: 'hard-hat', px: 230, estilo: 'normal' },
        { titulo: 'Código CC', icono: 'hash', px: 85, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Centro de costo', icono: 'building-2', px: 220, estilo: 'normal' },
        { titulo: 'Responsable RRHH', icono: 'user-check', px: 160, estilo: 'normal' },
        { titulo: 'Inicio', icono: 'calendar-clock', px: 105, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Cierre', icono: 'calendar-days', px: 105, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Días hábiles', icono: 'timer', px: 90, alinear: 'centro', estilo: 'normal' },
        { titulo: 'Estado', icono: 'circle-check', px: 150, estilo: 'normal' },
        { titulo: 'SLA', icono: 'badge-check', px: 130, estilo: 'pildora' },
      ],
      filas: detalle.map((f, i) => [
        i + 1, (TIPO_SOLICITUD_META[f.tipo]?.label || f.tipo), f.sol?.folio || '', f.sol?.codigo || '', personaCargo(f),
        ccCodigo(f.sol), ccNombre(f.sol), f.responsable === SIN_INICIAR ? 'Sin iniciar' : f.responsable,
        dmy(f.inicio), dmy(f.fin), f.dias, estadoTxt(f), textoSla(f.dias, f.finalizado, SLA_DIAS)
      ]),
      vacia: 'No hay solicitudes aprobadas.'
    });

    // ---- Hoja 3: Reclutamiento y selección ----
    if (filasRecl.length) {
      const recl = [...filasRecl].sort((a, b) => String(b.folio).localeCompare(String(a.folio)) || a.tanda - b.tanda);
      await hojaSgc(wb, {
        nombreHoja: 'Reclutamiento',
        doc: docSla('SLA de Reclutamiento y selección', [
          { etiqueta: 'Total de registros', valor: `${recl.length} tanda(s)`, icono: 'database' },
          { etiqueta: 'Meta', valor: `${SLA_RECLUTAMIENTO} días hábiles por tanda`, icono: 'timer' },
        ], 'Tandas de candidatos'),
        columnas: [
          { titulo: 'N°', px: 46, alinear: 'centro', estilo: 'numero' },
          { titulo: 'Folio', icono: 'hash', px: 130, estilo: 'fuerte' },
          { titulo: 'N° de solicitud', icono: 'clipboard-list', px: 140, estilo: 'normal' },
          { titulo: 'Cargo', icono: 'briefcase', px: 200, estilo: 'normal' },
          { titulo: 'Código CC', icono: 'hash', px: 85, alinear: 'centro', estilo: 'normal' },
          { titulo: 'Centro de costo', icono: 'building-2', px: 220, estilo: 'normal' },
          { titulo: 'Tanda', icono: 'layers', px: 70, alinear: 'centro', estilo: 'normal' },
          { titulo: 'Responsable RRHH', icono: 'user-check', px: 160, estilo: 'normal' },
          { titulo: 'Inicio', icono: 'calendar-clock', px: 105, alinear: 'centro', estilo: 'normal' },
          { titulo: 'Envío', icono: 'calendar-days', px: 105, alinear: 'centro', estilo: 'normal' },
          { titulo: 'Días hábiles', icono: 'timer', px: 90, alinear: 'centro', estilo: 'normal' },
          { titulo: 'Estado', icono: 'circle-check', px: 190, estilo: 'normal' },
          { titulo: 'SLA', icono: 'badge-check', px: 130, estilo: 'pildora' },
        ],
        filas: recl.map((f, i) => [
          i + 1, f.sol?.folio || '', f.sol?.codigo || '', f.cargo, ccCodigo(f.sol), ccNombre(f.sol), f.tanda,
          nombre(f.responsableId), dmy(f.inicio), dmy(f.fin), f.dias, f.etapa, textoSla(f.dias, f.finalizado, SLA_RECLUTAMIENTO)
        ]),
      });
    }

    await descargarLibroSgc(wb, `SLA_Contratacion_${FECHA_CHILE.format(new Date())}.xlsx`);
    Toast.success('Excel descargado', `${filasContr.length} contratación(es) y ${detalle.length} registro(s) de SLA.`);
  } catch (e) {
    console.error('[dashboard-rrhh] exportar', e);
    Toast.error('Error', 'No se pudo generar el Excel.');
  } finally {
    btn.disabled = false; btn.textContent = textoBtn;
  }
}

/** Tabla de ciclos de Reclutamiento y selección (meta: SLA_RECLUTAMIENTO días hábiles por tanda). */
function tablaReclutamiento(filas, perfiles) {
  if (!filas.length) return '';
  const enCurso = filas.filter(f => !f.finalizado);
  const atrasados = enCurso.filter(f => f.dias > SLA_RECLUTAMIENTO);
  const cerrados = filas.filter(f => f.finalizado);
  const cumplidos = cerrados.filter(f => f.dias <= SLA_RECLUTAMIENTO);
  const promedio = cerrados.length
    ? Math.round((cerrados.reduce((a, f) => a + f.dias, 0) / cerrados.length) * 10) / 10
    : null;
  const ordenadas = [...filas].sort((a, b) => {
    const pa = prioridadFila(a, SLA_RECLUTAMIENTO), pb = prioridadFila(b, SLA_RECLUTAMIENTO);
    return pa !== pb ? pa - pb : b.dias - a.dias;
  });
  return `
    <div class="card">
      <h3>Reclutamiento y selección <span class="muted">· ${filas.length} tanda(s)</span></h3>
      <p class="hint">Desde que RRHH crea el proceso (o desde que el solicitante rechaza a todos los candidatos de una tanda) hasta que RRHH envía la tanda siguiente. Meta: máximo ${SLA_RECLUTAMIENTO} días hábiles por tanda; el plazo se reinicia con cada rechazo total. Mientras el solicitante revisa candidatos, el reloj de RRHH no corre.</p>
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Buscando ahora</div><div class="kpi-value">${enCurso.length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Atrasadas</div><div class="kpi-value">${atrasados.length}</div><div class="kpi-meta">más de ${SLA_RECLUTAMIENTO} días hábiles</div></div>
        <div class="kpi-card"><div class="kpi-label">Cumplimiento</div><div class="kpi-value">${cerrados.length ? pct(cumplidos.length, cerrados.length) + '%' : '—'}</div><div class="kpi-meta">sobre ${cerrados.length} tanda(s) enviada(s)</div></div>
        <div class="kpi-card"><div class="kpi-label">Promedio días hábiles</div><div class="kpi-value">${promedio != null ? promedio : '—'}</div><div class="kpi-meta">meta: ${SLA_RECLUTAMIENTO} días hábiles</div></div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Solicitud</th><th>Cargo</th><th>Centro de costo</th><th>Tanda</th><th>Responsable</th><th>Inicio</th><th>Estado</th><th>SLA</th></tr></thead>
          <tbody>${ordenadas.map(f => `
            <tr>
              <td>${escapeHtml(f.folio)}</td>
              <td>${escapeHtml(f.cargo)}</td>
              <td>${escapeHtml(f.centro)}</td>
              <td>${f.tanda}${f.tanda > 1 ? ' <span class="muted">(reinicio)</span>' : ''}</td>
              <td>${escapeHtml(f.responsableId ? (perfiles.get(f.responsableId)?.nombre || '—') : '—')}</td>
              <td>${fechaCorta(f.inicio)}</td>
              <td>${escapeHtml(f.etapa)}</td>
              <td>${slaBadge(f.dias, f.finalizado, SLA_RECLUTAMIENTO)}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;
}

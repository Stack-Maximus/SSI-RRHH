/**
 * Vista "SLA Reclutamiento" (RRHH / admin · dic. 2026).
 *
 * Reclutamiento y Contratación se miden por separado (a pedido de RRHH):
 *   - Reclutamiento (esta vista): RRHH tiene SLA_RECLUTAMIENTO (6) días
 *     hábiles por tanda para enviar candidatos; el plazo se reinicia cada
 *     vez que el solicitante rechaza a todos los de una tanda, y mientras el
 *     solicitante revisa el reloj de RRHH no corre (ver ui/reclutamiento-sla.js).
 *   - Contratación ("SLA Contratación", dashboard-rrhh.js): 3 días hábiles
 *     desde que el solicitante elige al candidato (o desde la aprobación si
 *     la contratación es directa) hasta subir el contrato.
 *
 * Antes la tabla de reclutamiento iba dentro de "SLA Contratación".
 */

import { Data } from '../db/data.js';
import { Toast } from '../ui/toast.js';
import { escapeHtml } from '../ui/utils.js';
import { fechaCorta } from '../ui/solicitud-format.js';
import { pct, barras, slaBadge, prioridadFila, agregarPorClave } from '../ui/sla-format.js';
import { ciclosReclutamiento, resumenReclutamiento, SLA_RECLUTAMIENTO } from '../ui/reclutamiento-sla.js';
import { tipoTrabajadorLabel } from '../ui/contratacion-format.js';
import { nombreAmable } from '../../supabase/functions/_shared/nombres-amables.js';
import { docSla, textoSla } from './dashboard-rrhh.js';
import { DIAS_HABILES_PROCESO_RRHH } from '../config.js';

const FECHA_CHILE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' });
const dmy = (iso) => (iso ? fechaCorta(iso) : '');

export async function renderDashboardReclutamiento(container) {
  container.innerHTML = '<div class="view-loading">Calculando tiempos de reclutamiento...</div>';

  let sols, centros, reclutMap, candMap, perfiles;
  try {
    [sols, centros] = await Promise.all([
      Data.solicitudesAprobadasPorTipo(['ingreso']),
      Data.listCentrosAdmin()
    ]);
    reclutMap = await Data.reclutamientosPorSolicitud(sols.map(s => s.id));
    const procesos = [...reclutMap.values()].flat();
    candMap = await Data.candidatosDeReclutamiento(procesos.map(r => r.id));
    perfiles = await Data.perfilesPorId(procesos.map(r => r.creado_por)).catch(() => new Map());
  } catch (e) {
    console.error('[dashboard-reclutamiento]', e);
    Toast.error('Error', 'No se pudieron calcular los tiempos de reclutamiento.');
    container.innerHTML = '<div class="empty-state">No se pudieron cargar los tiempos de reclutamiento.</div>';
    return;
  }

  const centrosMap = new Map(centros.map(c => [c.id, c]));
  const solMap = new Map(sols.map(s => [s.id, s]));
  const procesos = [...reclutMap.values()].flat();
  const ahora = new Date();

  if (!procesos.length) {
    container.innerHTML = `<div class="empty-state">
      <div class="placeholder-icon">🧑‍💼</div>
      <p>Todavía no hay procesos de Reclutamiento y selección para medir.</p>
    </div>`;
    return;
  }

  // 1 fila por ciclo (tanda) de búsqueda
  const filas = [];
  procesos.forEach(r => {
    const s = solMap.get(r.solicitud_id);
    const cands = candMap.get(r.id) || [];
    const res = resumenReclutamiento(r, cands, ahora);
    ciclosReclutamiento(r, cands, ahora).forEach(c => {
      filas.push({
        ...c,
        folio: s?.folio || s?.codigo || '—',
        cargo: s?.detalle?.cargo || '—',
        centro: centrosMap.get(s?.centro_origen_id)?.nombre || '—',
        etapa: c.finalizado ? `Tanda ${c.tanda} enviada` : res.etapa,
        responsableId: r.creado_por || null,
        responsable: r.creado_por ? (perfiles.get(r.creado_por)?.nombre || '—') : '—',
        tipoTrabajador: r.tipo_trabajador,
        sol: s
      });
    });
  });

  const enCurso = filas.filter(f => !f.finalizado);
  const atrasadas = enCurso.filter(f => f.dias > SLA_RECLUTAMIENTO);
  const enviadas = filas.filter(f => f.finalizado);
  const cumplidas = enviadas.filter(f => f.dias <= SLA_RECLUTAMIENTO);
  const promedio = enviadas.length ? Math.round((enviadas.reduce((a, f) => a + f.dias, 0) / enviadas.length) * 10) / 10 : null;
  const elegidos = procesos.filter(r => r.estado === 'candidato_elegido');
  const esperando = procesos.filter(r => r.estado === 'esperando_seleccion' && (candMap.get(r.id) || []).length);
  const tandasHastaElegir = elegidos.length
    ? Math.round((elegidos.reduce((a, r) => a + new Set((candMap.get(r.id) || []).map(c => c.tanda)).size, 0) / elegidos.length) * 10) / 10
    : null;

  const porCentro = new Map();
  filas.forEach(f => porCentro.set(nombreAmable(f.centro), (porCentro.get(nombreAmable(f.centro)) || 0) + 1));
  const topCentros = [...porCentro.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 8);
  const tablaResp = agregarPorClave(filas, SLA_RECLUTAMIENTO, f => f.responsable, k => k);
  const ordenadas = [...filas].sort((a, b) => {
    const pa = prioridadFila(a, SLA_RECLUTAMIENTO), pb = prioridadFila(b, SLA_RECLUTAMIENTO);
    return pa !== pb ? pa - pb : b.dias - a.dias;
  });

  container.innerHTML = `
    <div class="sol-toolbar">
      <span class="muted">Procesos de Reclutamiento y selección: cuánto demora RRHH en enviar cada tanda de CV.</span>
      <button class="btn btn-primary" id="btn-recl-excel">📥 Exportar Excel</button>
    </div>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Procesos</div><div class="kpi-value">${procesos.length}</div><div class="kpi-meta">${elegidos.length} con candidato elegido</div></div>
      <div class="kpi-card"><div class="kpi-label">Buscando ahora</div><div class="kpi-value">${enCurso.length}</div><div class="kpi-meta">${esperando.length} esperando que el solicitante elija</div></div>
      <div class="kpi-card"><div class="kpi-label">Atrasadas</div><div class="kpi-value">${atrasadas.length}</div><div class="kpi-meta">más de ${SLA_RECLUTAMIENTO} días hábiles</div></div>
      <div class="kpi-card"><div class="kpi-label">Cumplimiento SLA</div><div class="kpi-value">${enviadas.length ? pct(cumplidas.length, enviadas.length) + '%' : '—'}</div><div class="kpi-meta">sobre ${enviadas.length} tanda(s) enviada(s)</div></div>
      <div class="kpi-card"><div class="kpi-label">Promedio días hábiles</div><div class="kpi-value">${promedio != null ? promedio : '—'}</div><div class="kpi-meta">meta: ${SLA_RECLUTAMIENTO} por tanda</div></div>
      <div class="kpi-card"><div class="kpi-label">Tandas hasta elegir</div><div class="kpi-value">${tandasHastaElegir != null ? tandasHastaElegir : '—'}</div><div class="kpi-meta">promedio por proceso cerrado</div></div>
    </div>

    <div class="dash-cols">
      <div class="card">
        <h3>Tandas por centro de costo</h3>
        ${topCentros.length ? barras(topCentros) : '<span class="muted">Sin datos.</span>'}
      </div>
      <div class="card">
        <h3>¿Qué se mide?</h3>
        <p class="hint">Desde que RRHH crea el proceso (o desde que el solicitante rechaza a todos los candidatos de una tanda) hasta que RRHH envía la tanda siguiente. Meta: máximo <b>${SLA_RECLUTAMIENTO} días hábiles por tanda</b>; el plazo se reinicia con cada rechazo total. Mientras el solicitante revisa los CV, el reloj de RRHH no corre.</p>
        <p class="hint">Cuando el solicitante elige a alguien, el proceso termina y empieza el plazo de <a href="#" data-ir="dashboard-rrhh">SLA Contratación</a> (${DIAS_HABILES_PROCESO_RRHH} días hábiles hasta subir el contrato).</p>
      </div>
    </div>

    <div class="card">
      <h3>Tiempos por integrante de RRHH</h3>
      <p class="hint">Responsable = quien creó el proceso de reclutamiento.</p>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>RRHH</th><th>Tandas</th><th>Buscando</th><th>Atrasadas</th><th>Promedio días hábiles</th><th>Cumplimiento SLA</th></tr></thead>
          <tbody>${tablaResp.map(r => `
            <tr>
              <td>${escapeHtml(r.label)}</td><td>${r.total}</td><td>${r.enCurso}</td>
              <td>${r.atrasadas > 0 ? `<span class="badge badge-danger">${r.atrasadas}</span>` : '0'}</td>
              <td>${r.promedio != null ? r.promedio : '—'}</td>
              <td>${r.cumplimiento != null ? r.cumplimiento + '%' : '—'}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>Detalle por tanda <span class="muted">· ${filas.length}</span></h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Solicitud</th><th>Cargo</th><th>Centro de costo</th><th>Tanda</th><th>Responsable</th><th>Inicio</th><th>Envío</th><th>Estado</th><th>SLA</th></tr></thead>
          <tbody>${ordenadas.map(f => `
            <tr>
              <td>${escapeHtml(f.folio)}</td>
              <td>${escapeHtml(nombreAmable(f.cargo))}</td>
              <td>${escapeHtml(nombreAmable(f.centro))}</td>
              <td>${f.tanda}${f.tanda > 1 ? ' <span class="muted">(reinicio)</span>' : ''}</td>
              <td>${escapeHtml(f.responsable)}</td>
              <td>${fechaCorta(f.inicio)}</td>
              <td>${f.fin ? fechaCorta(f.fin) : '—'}</td>
              <td>${escapeHtml(f.etapa)}</td>
              <td>${slaBadge(f.dias, f.finalizado, SLA_RECLUTAMIENTO)}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;

  container.querySelectorAll('[data-ir]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); window.Router.go(a.dataset.ir); }));
  container.querySelector('#btn-recl-excel').addEventListener('click', (e) => exportarExcel(e.currentTarget, filas, centrosMap));
}

/** Excel de Control Interno: una fila por tanda (antes era la 3ª hoja del Excel de SLA Contratación). */
async function exportarExcel(btn, filas, centrosMap) {
  const textoBtn = btn.textContent;
  btn.disabled = true; btn.textContent = 'Generando...';
  try {
    const { nuevoLibroSgc, hojaSgc, descargarLibroSgc } = await import('../ui/xlsx-sgc.js');
    const cc = (s) => centrosMap.get(s?.centro_origen_id);
    const recl = [...filas].sort((a, b) => String(b.folio).localeCompare(String(a.folio)) || a.tanda - b.tanda);
    const wb = nuevoLibroSgc();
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
        { titulo: 'Tipo de trabajador', icono: 'hard-hat', px: 130, estilo: 'normal' },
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
        i + 1, f.sol?.folio || '', f.sol?.codigo || '', nombreAmable(f.cargo),
        f.tipoTrabajador ? tipoTrabajadorLabel(f.tipoTrabajador) : '',
        cc(f.sol)?.codigo != null ? String(cc(f.sol).codigo) : '', nombreAmable(cc(f.sol)?.nombre || ''), f.tanda,
        f.responsable === '—' ? '' : f.responsable, dmy(f.inicio), dmy(f.fin), f.dias, f.etapa,
        textoSla(f.dias, f.finalizado, SLA_RECLUTAMIENTO)
      ]),
      vacia: 'No hay procesos de reclutamiento.'
    });
    await descargarLibroSgc(wb, `SLA_Reclutamiento_${FECHA_CHILE.format(new Date())}.xlsx`);
    Toast.success('Excel descargado', `${recl.length} tanda(s).`);
  } catch (e) {
    console.error('[dashboard-reclutamiento] exportar', e);
    Toast.error('Error', 'No se pudo generar el Excel.');
  } finally {
    btn.disabled = false; btn.textContent = textoBtn;
  }
}

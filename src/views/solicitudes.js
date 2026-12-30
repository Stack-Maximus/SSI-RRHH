/**
 * Vista "Solicitudes" (RRHH / admin) · todas las solicitudes del sistema,
 * con detalle expandible. Dic. 2026: categorías por tipo (con su desglose
 * por estado), filtros por estado, centro de costo, fechas y búsqueda, y
 * Excel/PDF de lo filtrado.
 * Reutilizable para "Historial" (solo finalizadas) vía el parámetro fijo.
 */

import { Data } from '../db/data.js';
import { Toast, Confirm } from '../ui/toast.js';
import { escapeHtml } from '../ui/utils.js';
import { estadoBadge, decisionBadge, tipoLabel, fechaCorta, resumen, detalleHtml, detalleTexto, etapaConNombre, esAprobacionAutomatica, motivoRechazoHtml } from '../ui/solicitud-format.js';
import { nombreCentroAmable } from '../../supabase/functions/_shared/nombres-amables.js';
import { TIPO_SOLICITUD_META, MAESTRO_SOLICITUDES_CODIGO, DOCUMENTO_CODIGOS, TIPOS_SOLICITUD_SIN_DOCUMENTO } from '../config.js';
import { progresoDocumentosTraslado } from '../ui/traslado-format.js';
import { state } from '../core/state.js';
import { renderComprobante } from './comprobante.js';
import { tablaFilas, fila, alternarDetalle } from '../ui/filas.js';
import { descargarMaestroPdf } from '../ui/pdf-solicitudes.js';
import { aprobacionesEnTurno, esperaDesde, esperaBadge, recordar } from '../ui/aprobacion-turno.js';
import { nuevoLibroSgc, hojaSgc, descargarLibroSgc } from '../ui/xlsx-sgc.js';
import { documentoMaestro, fechaHora, duracion } from '../../supabase/functions/_shared/sgc-documentos.js';
import { TIPO_LABELS } from '../../supabase/functions/_shared/solicitud-detalle.ts';

let _todas = [], _sols = [], _centros, _trab, _perfiles, _checklist = [], _docsTraslado = new Map(), _rechazosTraslado = new Map(), _backView, _container;

// Dic. 2026: categorías por tipo + filtros (tipo, estado, centro de costo,
// fechas, búsqueda). Se conservan por vista mientras dure la sesión, así al
// volver de un comprobante quedan igual.
const FILTROS_VACIOS = { tipo: '', estado: '', centro: '', desde: '', hasta: '', q: '' };
const _filtrosPorVista = new Map();
const FECHA_CL = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }); // AAAA-MM-DD
const diaChile = (iso) => (iso ? FECHA_CL.format(new Date(iso)) : '');
const tipoNombre = (t) => TIPO_SOLICITUD_META[t]?.label || t || 'Otros';
const ESTADO_NOMBRE = { pendiente: 'Pendientes', aprobada: 'Aprobadas', rechazada: 'Rechazadas' };

export function renderSolicitudes(container) {
  return cargar(container, { soloFinalizadas: false, titulo: 'Todas las solicitudes', backView: 'solicitudes' });
}
export function renderHistorial(container) {
  return cargar(container, { soloFinalizadas: true, titulo: 'Solicitudes finalizadas', backView: 'historial' });
}

async function cargar(container, opts) {
  _container = container;
  _backView = opts.backView;
  container.innerHTML = '<div class="view-loading">Cargando solicitudes...</div>';
  try {
    const [sols, centros, checklist] = await Promise.all([Data.listTodasSolicitudes(), Data.listCentrosAdmin(), Data.checklistDocumentos()]);
    _todas = sols;
    _sols = opts.soloFinalizadas ? sols.filter(s => s.estado === 'aprobada' || s.estado === 'rechazada') : sols;
    _centros = new Map(centros.map(c => [c.id, c]));
    _checklist = checklist;
    const trasladoAprobadaIds = _sols.filter(s => s.tipo === 'traslado' && s.estado === 'aprobada').map(s => s.id);
    [_trab, _perfiles, _docsTraslado, _rechazosTraslado] = await Promise.all([
      Data.trabajadoresPorId(_sols.map(s => s.trabajador_id)),
      // solicitantes y aprobadores (el detalle muestra quién rechazó y por qué)
      Data.perfilesPorId(_sols.flatMap(s => [s.solicitante_id, ...(s.aprobaciones || []).map(a => a.aprobador_id)])),
      Data.documentosTrasladoPorSolicitud(trasladoAprobadaIds),
      // Solo interesa acá el rechazo con documento(s) marcado(s) (migración
      // 0016) -- lo único que le toca corregir a RRHH; el resto del motivo
      // de rechazo se ve en Homologación SST.
      Data.rechazosPorSolicitudTraslado(trasladoAprobadaIds)
    ]);
  } catch (e) {
    console.error('[solicitudes]', e);
    Toast.error('Error', 'No se pudieron cargar las solicitudes.');
    container.innerHTML = '<div class="empty-state">No se pudieron cargar las solicitudes.</div>';
    return;
  }

  if (!_filtrosPorVista.has(opts.backView)) _filtrosPorVista.set(opts.backView, { ...FILTROS_VACIOS });
  pintarVista(container, opts);
}

function pintarVista(container, opts) {
  const f = _filtrosPorVista.get(opts.backView);
  const estados = opts.soloFinalizadas ? ['aprobada', 'rechazada'] : ['pendiente', 'aprobada', 'rechazada'];
  if (f.estado && !estados.includes(f.estado)) f.estado = '';
  const centrosPresentes = [..._centros.values()]
    .filter(c => _sols.some(s => s.centro_origen_id === c.id || s.centro_destino_id === c.id))
    .sort((a, b) => (Number(a.codigo) || 0) - (Number(b.codigo) || 0));
  const opt = (v, txt, sel) => `<option value="${escapeHtml(v)}" ${v === sel ? 'selected' : ''}>${escapeHtml(txt)}</option>`;

  container.innerHTML = `
    <div class="cat-grid" id="cat-grid" role="tablist" aria-label="Tipos de solicitud"></div>

    <div class="reg-filtros card sol-filtros">
      <div class="reg-campos">
        <label class="reg-campo"><span>Estado</span>
          <select id="f-estado">${opt('', 'Todos los estados', f.estado)}${estados.map(e => opt(e, ESTADO_NOMBRE[e], f.estado)).join('')}</select>
        </label>
        <label class="reg-campo reg-campo-ancho"><span>Centro de costo (obra)</span>
          <select id="f-centro">${opt('', 'Todos los centros', f.centro)}${centrosPresentes.map(c => opt(c.id, nombreCentroAmable(c, { corto: true, max: 42 }), f.centro)).join('')}</select>
        </label>
        <label class="reg-campo"><span>Desde</span><input type="date" id="f-desde" value="${escapeHtml(f.desde)}"></label>
        <label class="reg-campo"><span>Hasta</span><input type="date" id="f-hasta" value="${escapeHtml(f.hasta)}"></label>
        <label class="reg-campo reg-campo-ancho"><span>Buscar</span>
          <input type="search" id="f-q" placeholder="N° de solicitud, folio, solicitante o trabajador" value="${escapeHtml(f.q)}">
        </label>
        <div class="reg-campo sol-limpiar"><button class="link-btn" id="f-limpiar">Limpiar filtros</button></div>
      </div>
    </div>

    <div class="reg-barra">
      <div class="reg-resumen" id="sol-resumen"></div>
      <div class="sol-acciones">
        <button class="btn btn-primary" id="btn-excel" title="Excel con el detalle de las solicitudes filtradas">📥 Exportar Excel</button>
        <button class="btn btn-primary" id="btn-pdf" title="Maestro en PDF de las solicitudes filtradas">⬇️ Exportar PDF</button>
      </div>
    </div>
    <div id="sol-list"></div>`;

  const $ = (id) => container.querySelector('#' + id);
  const leer = () => {
    Object.assign(f, {
      estado: $('f-estado').value, centro: $('f-centro').value,
      desde: $('f-desde').value, hasta: $('f-hasta').value, q: $('f-q').value.trim()
    });
    pintarLista(container, opts);
  };
  ['f-estado', 'f-centro', 'f-desde', 'f-hasta'].forEach(id => $(id).addEventListener('change', leer));
  $('f-q').addEventListener('input', leer);
  $('f-limpiar').addEventListener('click', () => { _filtrosPorVista.set(opts.backView, { ...FILTROS_VACIOS }); pintarVista(container, opts); });
  $('cat-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tipo]');
    if (!b) return;
    f.tipo = b.dataset.tipo;
    pintarLista(container, opts);
  });
  $('btn-excel').addEventListener('click', (e) => exportarMaestro(filtrados(f), f, e.currentTarget));
  $('btn-pdf').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const lista = filtrados(f);
    btn.disabled = true; btn.textContent = 'Generando PDF...';
    try {
      // Nov. 2026: generado en el navegador (ui/pdf-solicitudes.js). Dic. 2026: con lo filtrado.
      await descargarMaestroPdf({ sols: lista, centros: _centros, trab: _trab, perfiles: _perfiles });
    } catch (err) {
      console.error('[solicitudes] maestro pdf', err);
      Toast.error('Error', err.message || 'No se pudo generar el PDF del maestro.');
    } finally {
      btn.disabled = false; btn.textContent = '⬇️ Exportar PDF';
    }
  });

  pintarLista(container, opts);
}

/** Aplica los filtros. sinTipo: ignora el tipo (para contar cada categoría). */
function filtrados(f, { sinTipo = false } = {}) {
  const q = (f.q || '').toLowerCase();
  return _sols.filter(s => {
    if (!sinTipo && f.tipo && s.tipo !== f.tipo) return false;
    if (f.estado && s.estado !== f.estado) return false;
    if (f.centro && s.centro_origen_id !== f.centro && s.centro_destino_id !== f.centro) return false;
    const dia = diaChile(s.created_at);
    if (f.desde && dia < f.desde) return false;
    if (f.hasta && dia > f.hasta) return false;
    if (q) {
      const txt = [s.codigo, s.folio, _perfiles.get(s.solicitante_id)?.nombre, _trab.get(s.trabajador_id)?.nombre]
        .filter(Boolean).join(' ').toLowerCase();
      if (!txt.includes(q)) return false;
    }
    return true;
  });
}

function pintarLista(container, opts) {
  const f = _filtrosPorVista.get(opts.backView);
  const base = filtrados(f, { sinTipo: true });
  const lista = f.tipo ? base.filter(s => s.tipo === f.tipo) : base;

  // Categorías: una tarjeta por tipo que exista, con su desglose por estado
  const tipos = Object.keys(TIPO_SOLICITUD_META).filter(t => _sols.some(s => s.tipo === t));
  const cuenta = (arr) => ({
    total: arr.length,
    pendiente: arr.filter(s => s.estado === 'pendiente').length,
    aprobada: arr.filter(s => s.estado === 'aprobada').length,
    rechazada: arr.filter(s => s.estado === 'rechazada').length
  });
  const tarjeta = (tipo, icono, nombre, c) => `
    <button type="button" class="cat-card ${f.tipo === tipo ? 'activa' : ''} ${c.total ? '' : 'vacia'}" data-tipo="${tipo}" role="tab" aria-selected="${f.tipo === tipo}">
      <span class="cat-top"><span class="cat-ico">${icono}</span><span class="cat-total">${c.total}</span></span>
      <span class="cat-nombre">${escapeHtml(nombre)}</span>
      <span class="cat-estados">
        ${opts.soloFinalizadas ? '' : `<span class="cat-e pend" title="Pendientes">${c.pendiente} pend.</span>`}
        <span class="cat-e apr" title="Aprobadas">${c.aprobada} aprob.</span>
        <span class="cat-e rech" title="Rechazadas">${c.rechazada} rech.</span>
      </span>
    </button>`;
  container.querySelector('#cat-grid').innerHTML =
    tarjeta('', '📋', 'Todas', cuenta(base)) +
    tipos.map(t => tarjeta(t, TIPO_SOLICITUD_META[t].icon, tipoNombre(t), cuenta(base.filter(s => s.tipo === t)))).join('');

  const hayFiltros = Object.entries(f).some(([k, v]) => v && k !== 'tipo');
  container.querySelector('#sol-resumen').innerHTML = `
    <strong>${lista.length}</strong> ${lista.length === 1 ? 'solicitud' : 'solicitudes'}
    ${f.tipo ? `de <strong>${escapeHtml(tipoNombre(f.tipo))}</strong>` : ''}
    ${lista.length !== _sols.length ? `<span class="muted">de ${_sols.length}${hayFiltros ? ' · con filtros' : ''}</span>` : ''}`;
  container.querySelector('#btn-excel').disabled = !lista.length;
  container.querySelector('#btn-pdf').disabled = !lista.length;

  container.querySelector('#sol-list').innerHTML = lista.length ? grid(lista) : '<div class="empty-state">No hay solicitudes que coincidan con los filtros.</div>';
  wireDetalles(opts.backView, container.querySelector('#sol-list'));
  wireAcciones(container.querySelector('#sol-list'));
}

function grid(list) {
  return tablaFilas(list.map(card).join(''));
}

function card(s) {
  const solicitante = _perfiles.get(s.solicitante_id)?.nombre || '—';
  const aprob = (s.aprobaciones || []).filter(a => a.decision === 'aprobado').length;
  const total = (s.aprobaciones || []).length;
  const enTurno = new Set(aprobacionesEnTurno(s));
  const steps = (s.aprobaciones || []).map(a =>
    `<div class="sol-step ${enTurno.has(a) ? 'sol-step-turno' : ''}">${etapaConNombre(a, _perfiles)} ${decisionBadge(a.decision)}${enTurno.has(a) ? ' ' + esperaBadge(esperaDesde(s, a)) : ''}</div>`).join('');
  // Nov. 2026: en filas (ver ui/filas.js) en vez de tarjetas.
  return fila({
    id: s.id,
    codigo: escapeHtml(s.codigo || '—'),
    tipo: tipoLabel(s.tipo),
    descripcion: resumen(s, _centros, _trab),
    sub: `Solicitante: ${escapeHtml(solicitante)} · ${fechaCorta(s.created_at)}`,
    estado: `${estadoBadge(s.estado)}${badgeRechazoTraslado(s)}<span>${aprob}/${total} aprobación(es)</span>`,
    acciones: `<button class="link-btn" data-comprobante="${s.id}">📄 Comprobante</button>`,
    detalle: `
      ${motivoRechazoHtml(s, _perfiles)}
      ${detalleHtml(s)}
      <div class="sol-steps">${steps || '<span class="muted">Sin aprobadores</span>'}</div>
      ${enTurno.size ? `<button class="link-btn btn-recordar" data-recordar="${s.id}" title="Correo personalizado al aprobador al que le toca decidir">🔔 Recordar al aprobador</button>` : ''}
      ${s.motivo ? `<div class="sol-motivo">"${escapeHtml(s.motivo)}"</div>` : ''}
      ${accionesRRHH(s)}`
  });
}

/**
 * Acción de RRHH para cerrar su plazo de SLA en el detalle expandido de la
 * tarjeta (solo si la solicitud ya está aprobada): en traslado, checklist
 * de 3 documentos con subida inline; en los otros 4 tipos sin documento
 * propio, el botón "Marcar como procesado". Ingreso no tiene acción acá --
 * su documento (Contrato de Trabajo) se sube desde "Contratación".
 */
function accionesRRHH(s) {
  if (s.estado !== 'aprobada') return '';
  if (s.tipo === 'traslado') return accionTraslado(s);
  if (TIPOS_SOLICITUD_SIN_DOCUMENTO.includes(s.tipo)) return accionGenerica(s);
  return '';
}

/**
 * Último rechazo de homologación de un traslado que además tiene
 * documento(s) marcado(s) (migración 0016) -- es el único caso en que le
 * toca corregir algo a RRHH; el resto de los rechazos (sin documento
 * marcado) son asunto de Prevención con el solicitante y se ven en
 * Homologación SST, no acá.
 */
function ultimoRechazoDocTraslado(solicitudId) {
  return [...(_rechazosTraslado.get(solicitudId) || [])].reverse().find(r => r.documentos.length > 0) || null;
}

/** Badge chico para el encabezado de la tarjeta, visible sin expandir el detalle. */
function badgeRechazoTraslado(s) {
  if (s.tipo !== 'traslado') return '';
  return ultimoRechazoDocTraslado(s.id)
    ? '<span class="badge badge-danger" title="Prevención marcó un documento en el último rechazo de homologación">⚠️ Revisar documento</span>'
    : '';
}

function accionTraslado(s) {
  const documentos = _docsTraslado.get(s.id) || [];
  const prog = progresoDocumentosTraslado(_checklist, documentos);
  const rechazosS = _rechazosTraslado.get(s.id) || [];
  const ultimoRechazoDoc = ultimoRechazoDocTraslado(s.id);
  const docsConProblema = new Set(ultimoRechazoDoc?.documentos || []);
  const checklistMap = new Map(_checklist.map(i => [i.id, i]));
  const aviso = ultimoRechazoDoc ? `
    <div class="sol-accion" style="border-left:3px solid #dc2626;">
      <h4>⚠️ Prevención rechazó la homologación</h4>
      <p class="hint">El ${fechaCorta(ultimoRechazoDoc.created_at)} se marcó un problema con:
        <b>${ultimoRechazoDoc.documentos.map(id => escapeHtml(checklistMap.get(id)?.nombre || '—')).join(', ')}</b>.
        Revísalo(s) y vuelve a subir el documento corregido.</p>
      <p class="hint">"${escapeHtml(ultimoRechazoDoc.motivo)}"</p>
      ${rechazosS.length > 1 ? `<p class="hint muted">Este traslado lleva ${rechazosS.length} rechazo(s) de homologación en total.</p>` : ''}
    </div>` : '';
  const filas = prog.items.map(item => {
    const doc = prog.docPorItem.get(item.id);
    return `
      <div class="chk-row ${doc ? 'chk-ok' : ''}">
        <div class="chk-info">
          <div class="chk-nombre">${doc ? '✅' : '⬜'} ${escapeHtml(item.nombre)}${docsConProblema.has(item.id) ? ' <span class="badge badge-danger" title="Prevención marcó este documento en el último rechazo">⚠️ Revisar</span>' : ''}</div>
          ${doc
            ? `<div class="muted"><button class="link-btn" data-doc-traslado="${doc.storage_path}">${escapeHtml(doc.nombre_archivo)}</button> · subido ${fechaCorta(doc.created_at)}</div>`
            : '<div class="muted">Sin subir.</div>'}
        </div>
        <label class="btn btn-secondary" style="cursor:pointer;">${doc ? 'Reemplazar' : 'Subir'}
          <input type="file" data-subir-traslado="${s.id}:${item.id}" hidden accept=".pdf,.png,.jpg,.jpeg,.docx,.doc"></label>
      </div>`;
  }).join('');
  return `
    ${aviso}
    <div class="sol-accion">
      <h4>Documentos para homologación (Prevención)</h4>
      <div class="checklist-list">${filas}</div>
    </div>`;
}

function accionGenerica(s) {
  if (s.procesado_rrhh_at) {
    return `<div class="sol-accion"><p class="hint">✅ Procesado por RRHH el ${fechaCorta(s.procesado_rrhh_at)}.</p></div>`;
  }
  return `<div class="sol-accion">
    <button class="btn btn-primary" data-marcar-procesado="${s.id}">Marcar como procesado</button>
  </div>`;
}

/** Reemplaza en el DOM una sola tarjeta ya renderizada (tras una acción de
 * RRHH), dejando su panel de detalle abierto -- evita recargar toda la
 * grilla y perder el resto de los paneles que el usuario tenía abiertos. */
function reRenderCard(s) {
  const old = document.querySelector(`.sol-card[data-sol="${s.id}"]`);
  if (!old) return;
  old.outerHTML = card(s);
  const fresh = document.querySelector(`.sol-card[data-sol="${s.id}"]`);
  if (!fresh) return;
  alternarDetalle(fresh.querySelector('[data-toggle]'), true);
  wireDetalles(_backView, fresh);
  wireAcciones(fresh);
}

/** "Maestro de solicitudes" en Excel, con el diseño del SGC ("Concept 3",
 * el mismo del PDF): encabezado + sección 1 (identificación del registro)
 * como imagen y la sección 2 como tabla real, una fila por solicitud con su
 * detalle y el detalle/tiempos de cada aprobación. Ver ui/xlsx-sgc.js.
 * Dic. 2026: trae solo lo que muestran los filtros (antes, siempre todo) y
 * suma la columna "Motivo del rechazo". */
async function exportarMaestro(lista, f, btn) {
  const textoBtn = btn.textContent;
  btn.disabled = true; btn.textContent = 'Generando...';
  try {
    const sols = [...lista].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const centrosMap = _centros;
    const trab = _trab;
    const perfiles = _perfiles;
    const maxAprob = Math.max(0, ...sols.map(s => (s.aprobaciones || []).length));
    const capital = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');
    const fechaChile = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' });

    // Identificación del registro: la misma del PDF del maestro (sgc-documentos.js)
    const doc = documentoMaestro(
      sols.map(s => ({ creada: s.created_at ? fechaChile.format(new Date(s.created_at)) : '' })),
      { tipoLabels: TIPO_LABELS, codigoMaestro: MAESTRO_SOLICITUDES_CODIGO }
    );

    const columnas = [
      { titulo: 'N°', px: 46, alinear: 'centro', estilo: 'numero' },
      { titulo: 'Folio', icono: 'hash', px: 150, estilo: 'fuerte' },
      { titulo: 'N° de solicitud', icono: 'clipboard-list', px: 140, estilo: 'normal' },
      { titulo: 'Tipo', icono: 'tag', px: 140, estilo: 'normal' },
      { titulo: 'Código de formulario', icono: 'barcode', px: 150, estilo: 'normal' },
      { titulo: 'Estado', icono: 'circle-check', px: 120, estilo: 'pildora' },
      { titulo: 'Solicitante', icono: 'user', px: 175, estilo: 'normal' },
      { titulo: 'Trabajador', icono: 'hard-hat', px: 180, estilo: 'normal' },
      { titulo: 'Centro origen', icono: 'building-2', px: 180, estilo: 'normal' },
      { titulo: 'Centro destino', icono: 'building-2', px: 180, estilo: 'normal' },
      { titulo: 'Fecha de creación', icono: 'calendar-clock', px: 150, alinear: 'centro', estilo: 'normal' },
      { titulo: 'Detalle', icono: 'file-text', px: 380, estilo: 'normal' },
      { titulo: 'Motivo', icono: 'message-square', px: 240, estilo: 'normal' },
      { titulo: 'Motivo del rechazo', icono: 'message-square', px: 260, estilo: 'normal' },
    ];
    for (let i = 1; i <= maxAprob; i++) {
      columnas.push(
        { titulo: `Aprobador ${i}`, icono: 'user-check', px: 175, estilo: 'fuerte' },
        { titulo: `Decisión ${i}`, icono: 'circle-check', px: 125, estilo: 'pildora' },
        { titulo: `Asignado ${i}`, icono: 'calendar-clock', px: 150, alinear: 'centro', estilo: 'normal' },
        { titulo: `Decidido ${i}`, icono: 'calendar-days', px: 150, alinear: 'centro', estilo: 'normal' },
        { titulo: `Tiempo de respuesta ${i}`, icono: 'timer', px: 150, alinear: 'centro', estilo: 'normal' },
      );
    }

    const filas = sols.map((s, idx) => {
      const aprobs = (s.aprobaciones || []).slice().sort((a, b) => a.orden - b.orden);
      const fila = [
        idx + 1,
        s.folio || '',
        s.codigo || '',
        TIPO_LABELS[s.tipo] || s.tipo,
        DOCUMENTO_CODIGOS[s.tipo]?.codigo || '',
        capital(s.estado),
        perfiles.get(s.solicitante_id)?.nombre || '',
        trab.get(s.trabajador_id)?.nombre || '',
        centrosMap.get(s.centro_origen_id)?.nombre || '',
        centrosMap.get(s.centro_destino_id)?.nombre || '',
        s.created_at ? fechaHora(s.created_at) : '',
        detalleTexto(s),
        s.motivo || '',
        aprobs.filter(a => a.decision === 'rechazado').map(a => (a.comentario || '').trim()).filter(Boolean).join(' / '),
      ];
      for (let i = 1; i <= maxAprob; i++) {
        const a = aprobs[i - 1];
        const ms = a?.tiempo_respuesta != null
          ? a.tiempo_respuesta * 1000
          : (a?.decidido_at && a?.asignado_at ? new Date(a.decidido_at) - new Date(a.asignado_at) : null);
        const auto = esAprobacionAutomatica(a);
        fila.push(
          a ? (perfiles.get(a.aprobador_id)?.nombre || '') + (auto ? ' (aprobación automática)' : '') : '',
          a ? capital(a.decision) : '',
          a?.asignado_at ? fechaHora(a.asignado_at) : '',
          a?.decidido_at ? fechaHora(a.decidido_at) : '',
          auto ? 'No requiere' : (a && ms != null ? duracion(ms) : ''),
        );
      }
      return fila;
    });

    const wb = nuevoLibroSgc();
    await hojaSgc(wb, {
      nombreHoja: 'Maestro de solicitudes',
      doc,
      columnas,
      filas,
      vacia: 'No hay solicitudes registradas.',
    });
    const hoy = fechaChile.format(new Date());
    const sufijo = f?.tipo ? '_' + tipoNombre(f.tipo).replace(/[^\wáéíóúñÁÉÍÓÚÑ]+/g, '_') : '';
    await descargarLibroSgc(wb, `Maestro_Solicitudes${sufijo}_${hoy}.xlsx`);

    Toast.success('Maestro exportado', `${filas.length} solicitud(es).`);
  } catch (e) {
    console.error('[solicitudes] exportar maestro', e);
    Toast.error('Error', 'No se pudo generar el maestro de solicitudes.');
  } finally {
    btn.disabled = false; btn.textContent = textoBtn;
  }
}

function wireDetalles(backView, root = document) {
  root.querySelectorAll('[data-toggle]').forEach(btn => {
    btn.addEventListener('click', () => alternarDetalle(btn));
  });
  root.querySelectorAll('[data-comprobante]').forEach(btn => {
    btn.addEventListener('click', () => renderComprobante(_container, btn.dataset.comprobante, backView));
  });
}

/** Wiring de las acciones de RRHH (subir documentos de traslado, marcar
 * como procesado). root acota el querySelectorAll a una sola tarjeta
 * recién reemplazada (ver reRenderCard) o a todo el documento (grilla completa). */
function wireAcciones(root = document) {
  root.querySelectorAll('[data-recordar]').forEach(btn => {
    btn.addEventListener('click', () => recordar(btn));
  });

  root.querySelectorAll('input[type="file"][data-subir-traslado]').forEach(inp => {
    inp.addEventListener('change', async () => {
      const file = inp.files?.[0];
      if (!file) return;
      const [solicitudId, checklistItemId] = inp.dataset.subirTraslado.split(':');
      // ¿Ya estaban los 3 documentos ANTES de esta subida? Si no, y quedan
      // completos DESPUÉS, esta subida es la que cierra el plazo de RRHH.
      const completoAntes = progresoDocumentosTraslado(_checklist, _docsTraslado.get(solicitudId) || []).completo;
      try {
        await Data.subirDocumentoTraslado(solicitudId, checklistItemId, file, state.user.id);
        Toast.success('Documento subido', file.name);
        const map = await Data.documentosTrasladoPorSolicitud([solicitudId]);
        _docsTraslado.set(solicitudId, map.get(solicitudId) || []);
        const completoDespues = progresoDocumentosTraslado(_checklist, _docsTraslado.get(solicitudId) || []).completo;
        if (!completoAntes && completoDespues) Data.notificarEvento('rrhh_cerrado', { solicitud_id: solicitudId }); // fire-and-forget
        const s = _sols.find(x => x.id === solicitudId);
        if (s) reRenderCard(s);
      } catch (e) {
        console.error('[solicitudes] subir documento traslado', e);
        Toast.error('Error', e.message || 'No se pudo subir el documento.');
      }
    });
  });

  root.querySelectorAll('[data-doc-traslado]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        const url = await Data.urlDocumentoTraslado(btn.dataset.docTraslado);
        window.open(url, '_blank');
      } catch (e) {
        console.error('[solicitudes] url documento traslado', e);
        Toast.error('Error', 'No se pudo abrir el documento.');
      }
    });
  });

  root.querySelectorAll('[data-marcar-procesado]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const solicitudId = btn.dataset.marcarProcesado;
      const s = _sols.find(x => x.id === solicitudId);
      if (!s) return;
      const ok = await Confirm.ask({
        title: 'Marcar como procesado',
        text: `¿Confirmas que ya se procesó esta solicitud de ${tipoLabel(s.tipo)}? Esto cierra el plazo de SLA de RRHH.`,
        variant: 'primary', confirmText: 'Marcar como procesado'
      });
      if (!ok) return;
      btn.disabled = true; btn.textContent = 'Guardando...';
      try {
        const at = await Data.marcarProcesadoRRHH(solicitudId, state.user.id);
        Toast.success('Solicitud procesada', '');
        Data.notificarEvento('rrhh_cerrado', { solicitud_id: solicitudId }); // fire-and-forget
        s.procesado_rrhh_at = at || new Date().toISOString();
        s.procesado_rrhh_por = state.user.id;
        reRenderCard(s);
      } catch (e) {
        console.error('[solicitudes] marcar procesado', e);
        Toast.error('Error', e.message || 'No se pudo marcar como procesado.');
        btn.disabled = false; btn.textContent = 'Marcar como procesado';
      }
    });
  });
}

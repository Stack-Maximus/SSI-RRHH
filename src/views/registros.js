/**
 * Módulo "Registros" (dic. 2026, a pedido) · SOLO Administrador.
 *
 * Los registros son los comprobantes codificados de cada solicitud (el mismo
 * PDF que "Ver comprobante" -> "Descargar PDF": Ingreso RRH-FOR-CON-006,
 * Traslado RRH-FOR-TRA-002, etc., con su folio). Se pueden descargar uno por
 * uno o todos juntos en un .zip, con una carpeta por tipo de solicitud. El zip
 * trae lo que muestran los filtros (tipo, estado, centro de costo, fechas y
 * búsqueda); sin filtros, todos.
 *
 * Los PDF se arman en el navegador con los mismos archivos que la vista
 * previa del comprobante (ui/pdf-solicitudes.js); el .zip con JSZip, que se
 * carga recién al apretar "Descargar todo". Nada nuevo en Supabase: el
 * administrador ya lee todas las solicitudes. La puerta del módulo es el menú
 * del rol (config.js -> ROLES.admin) que valida el Router.
 */

import { Data } from '../db/data.js';
import { Toast } from '../ui/toast.js';
import { escapeHtml } from '../ui/utils.js';
import { estadoBadge, fechaCorta } from '../ui/solicitud-format.js';
import { TIPO_SOLICITUD_META, DOCUMENTO_CODIGOS } from '../config.js';
import { nombreCentroAmable } from '../../supabase/functions/_shared/nombres-amables.js';
import { bytesComprobantePdf, descargarComprobantePdf, nombreComprobante, descargarBytes } from '../ui/pdf-solicitudes.js';
import { renderComprobante } from './comprobante.js';

const FILTROS_VACIOS = { tipo: '', estado: '', centro: '', desde: '', hasta: '', q: '' };
// Se conservan al volver desde "Ver" (el comprobante se abre dentro de la misma vista)
let _filtros = { ...FILTROS_VACIOS };
let _sols = [], _centros = new Map(), _perfiles = new Map(), _trab = new Map();
let _generando = null; // { cancelar: boolean } mientras se arma el zip

const FECHA_CL = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }); // AAAA-MM-DD
const diaChile = (iso) => (iso ? FECHA_CL.format(new Date(iso)) : '');
const hoyDMY = () => diaChile(new Date().toISOString()).split('-').reverse().join('-');
const tipoNombre = (t) => TIPO_SOLICITUD_META[t]?.label || t || 'Otros';
const carpetaTipo = (t) => tipoNombre(t).replace(/[\\/:*?"<>|]+/g, '-');

export async function renderRegistros(container) {
  container.innerHTML = '<div class="view-loading">Cargando registros...</div>';
  try {
    const [sols, centros] = await Promise.all([Data.listTodasSolicitudes(), Data.listCentrosAdmin()]);
    _sols = sols;
    _centros = new Map(centros.map(c => [c.id, c]));
    [_perfiles, _trab] = await Promise.all([
      // solicitantes y aprobadores: los dos salen en el comprobante
      Data.perfilesPorId(sols.flatMap(s => [s.solicitante_id, ...(s.aprobaciones || []).map(a => a.aprobador_id)])),
      Data.trabajadoresPorId(sols.map(s => s.trabajador_id))
    ]);
  } catch (e) {
    console.error('[registros]', e);
    Toast.error('Error', 'No se pudieron cargar los registros.');
    container.innerHTML = '<div class="empty-state">No se pudieron cargar los registros.</div>';
    return;
  }
  pintarVista(container);
}

// ------------------------------------------------------------------ vista
function pintarVista(container) {
  const tiposPresentes = Object.keys(TIPO_SOLICITUD_META).filter(t => _sols.some(s => s.tipo === t));
  const centrosPresentes = [..._centros.values()]
    .filter(c => _sols.some(s => s.centro_origen_id === c.id || s.centro_destino_id === c.id))
    .sort((a, b) => (parseInt(a.codigo, 10) || 0) - (parseInt(b.codigo, 10) || 0));
  const f = _filtros;
  const opt = (v, label, sel) => `<option value="${escapeHtml(v)}" ${sel === v ? 'selected' : ''}>${escapeHtml(label)}</option>`;

  container.innerHTML = `
    <div class="reg-filtros card">
      <div class="reg-campos">
        <label class="reg-campo"><span>Tipo</span>
          <select id="f-tipo">${opt('', 'Todos los tipos', f.tipo)}${tiposPresentes.map(t => opt(t, tipoNombre(t), f.tipo)).join('')}</select>
        </label>
        <label class="reg-campo"><span>Estado</span>
          <select id="f-estado">${opt('', 'Todos', f.estado)}${opt('pendiente', 'Pendiente', f.estado)}${opt('aprobada', 'Aprobada', f.estado)}${opt('rechazada', 'Rechazada', f.estado)}</select>
        </label>
        <label class="reg-campo reg-campo-ancho"><span>Centro de costo</span>
          <select id="f-centro">${opt('', 'Todos los centros', f.centro)}${centrosPresentes.map(c => opt(c.id, nombreCentroAmable(c, { corto: true, max: 42 }), f.centro)).join('')}</select>
        </label>
        <label class="reg-campo"><span>Desde</span><input type="date" id="f-desde" value="${escapeHtml(f.desde)}"></label>
        <label class="reg-campo"><span>Hasta</span><input type="date" id="f-hasta" value="${escapeHtml(f.hasta)}"></label>
        <label class="reg-campo reg-campo-ancho"><span>Buscar</span>
          <input type="search" id="f-q" placeholder="Folio, N° de solicitud, solicitante o trabajador" value="${escapeHtml(f.q)}">
        </label>
      </div>
      <button class="link-btn" id="f-limpiar">Limpiar filtros</button>
    </div>

    <div class="reg-barra">
      <div class="reg-resumen" id="reg-resumen"></div>
      <div class="reg-zip">
        <div class="reg-progreso" id="reg-progreso" hidden>
          <div class="reg-progreso-txt" id="reg-progreso-txt"></div>
          <div class="reg-progreso-barra"><span id="reg-progreso-fill"></span></div>
          <button class="link-btn" id="reg-cancelar">Cancelar</button>
        </div>
        <button class="btn btn-primary" id="reg-zip">⬇️ Descargar todo (zip)</button>
      </div>
    </div>

    <div id="reg-lista"></div>
  `;

  const $ = (id) => container.querySelector('#' + id);
  const leer = () => {
    _filtros = {
      tipo: $('f-tipo').value, estado: $('f-estado').value, centro: $('f-centro').value,
      desde: $('f-desde').value, hasta: $('f-hasta').value, q: $('f-q').value.trim()
    };
    pintarLista(container);
  };
  ['f-tipo', 'f-estado', 'f-centro', 'f-desde', 'f-hasta'].forEach(id => $(id).addEventListener('change', leer));
  $('f-q').addEventListener('input', leer);
  $('f-limpiar').addEventListener('click', () => { _filtros = { ...FILTROS_VACIOS }; pintarVista(container); });
  $('reg-zip').addEventListener('click', () => descargarZip(container));
  $('reg-cancelar').addEventListener('click', () => { if (_generando) _generando.cancelar = true; });

  pintarLista(container);
}

function filtrados() {
  const f = _filtros;
  const q = f.q.toLowerCase();
  return _sols.filter(s => {
    if (f.tipo && s.tipo !== f.tipo) return false;
    if (f.estado && s.estado !== f.estado) return false;
    if (f.centro && s.centro_origen_id !== f.centro && s.centro_destino_id !== f.centro) return false;
    const dia = diaChile(s.created_at);
    if (f.desde && dia < f.desde) return false;
    if (f.hasta && dia > f.hasta) return false;
    if (q) {
      const txt = [s.folio, s.codigo, _perfiles.get(s.solicitante_id)?.nombre, _trab.get(s.trabajador_id)?.nombre]
        .filter(Boolean).join(' ').toLowerCase();
      if (!txt.includes(q)) return false;
    }
    return true;
  });
}

function pintarLista(container) {
  const lista = filtrados();
  const porTipo = new Map();
  lista.forEach(s => porTipo.set(s.tipo, (porTipo.get(s.tipo) || 0) + 1));

  container.querySelector('#reg-resumen').innerHTML = `
    <strong>${lista.length}</strong> ${lista.length === 1 ? 'registro' : 'registros'}${lista.length !== _sols.length ? ` <span class="muted">de ${_sols.length}</span>` : ''}
    <span class="reg-chips">${Object.keys(TIPO_SOLICITUD_META).filter(t => porTipo.has(t))
      .map(t => `<span class="reg-chip">${TIPO_SOLICITUD_META[t].icon} ${escapeHtml(tipoNombre(t))} · ${porTipo.get(t)}</span>`).join('')}</span>`;
  const btnZip = container.querySelector('#reg-zip');
  btnZip.disabled = !lista.length || !!_generando;
  btnZip.textContent = `⬇️ Descargar todo (zip) · ${lista.length}`;

  container.querySelector('#reg-lista').innerHTML = lista.length ? `
    <div class="reg-tabla-wrap card">
      <table class="reg-tabla">
        <thead><tr>
          <th>Folio</th><th>Formulario</th><th>Tipo</th><th>Estado</th><th>Centro de costo</th><th>Solicitante</th><th>Fecha</th><th class="reg-acc-th">Registro</th>
        </tr></thead>
        <tbody>${lista.map(filaHtml).join('')}</tbody>
      </table>
    </div>` : '<div class="empty-state">No hay registros con esos filtros.</div>';

  container.querySelectorAll('[data-ver]').forEach(b => b.addEventListener('click', () => {
    renderComprobante(container, b.dataset.ver, () => pintarVista(container));
  }));
  container.querySelectorAll('[data-pdf]').forEach(b => b.addEventListener('click', async () => {
    const sol = _sols.find(s => s.id === b.dataset.pdf);
    if (!sol) return;
    const txt = b.textContent;
    b.disabled = true; b.textContent = 'Generando...';
    try {
      await descargarComprobantePdf(datosDe(sol));
    } catch (err) {
      console.error('[registros] pdf', err);
      Toast.error('Error', err.message || 'No se pudo generar el PDF.');
    } finally {
      b.disabled = false; b.textContent = txt;
    }
  }));
}

function filaHtml(s) {
  const centro = _centros.get(s.centro_origen_id);
  const destino = s.tipo === 'traslado' ? _centros.get(s.centro_destino_id) : null;
  const trab = _trab.get(s.trabajador_id)?.nombre;
  const cargo = s.detalle?.cargo;
  return `
    <tr>
      <td><span class="reg-folio">${escapeHtml(s.folio || '—')}</span><span class="muted reg-sub">${escapeHtml(s.codigo || '')}</span></td>
      <td class="reg-cod">${escapeHtml(DOCUMENTO_CODIGOS[s.tipo]?.codigo || '—')}</td>
      <td>${TIPO_SOLICITUD_META[s.tipo]?.icon || ''} ${escapeHtml(tipoNombre(s.tipo))}${trab || cargo ? `<span class="muted reg-sub">${escapeHtml(trab || cargo)}</span>` : ''}</td>
      <td>${estadoBadge(s.estado)}</td>
      <td>${escapeHtml(nombreCentroAmable(centro, { corto: true, max: 34 }) || '—')}${destino ? `<span class="muted reg-sub">→ ${escapeHtml(nombreCentroAmable(destino, { corto: true, max: 30 }))}</span>` : ''}</td>
      <td>${escapeHtml(_perfiles.get(s.solicitante_id)?.nombre || '—')}</td>
      <td class="reg-fecha">${fechaCorta(s.created_at)}</td>
      <td class="reg-acc">
        <button class="btn btn-secondary btn-sm" data-ver="${s.id}" title="Ver el comprobante">Ver</button>
        <button class="btn btn-primary btn-sm" data-pdf="${s.id}" title="${escapeHtml(nombreComprobante(s))}">⬇️ PDF</button>
      </td>
    </tr>`;
}

function datosDe(sol) {
  return {
    sol,
    cmap: _centros,
    aprs: sol.aprobaciones || [],
    pmap: _perfiles,
    trabNombre: sol.trabajador_id ? (_trab.get(sol.trabajador_id)?.nombre ?? null) : null
  };
}

// ------------------------------------------------------------------ zip
async function descargarZip(container) {
  const lista = filtrados();
  if (!lista.length || _generando) return;
  const $ = (id) => container.querySelector('#' + id);
  const btn = $('reg-zip'), prog = $('reg-progreso'), txt = $('reg-progreso-txt'), fill = $('reg-progreso-fill');
  const avance = (n, total, etapa) => {
    txt.textContent = etapa;
    fill.style.width = `${Math.round((n / total) * 100)}%`;
  };

  _generando = { cancelar: false };
  btn.disabled = true;
  prog.hidden = false;
  const fallidos = [];
  try {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const usados = new Set();
    for (let i = 0; i < lista.length; i++) {
      if (_generando.cancelar) throw new Error('cancelado');
      const sol = lista[i];
      avance(i, lista.length, `Generando PDF ${i + 1} de ${lista.length} · ${sol.folio || sol.codigo || ''}`);
      await new Promise(r => setTimeout(r)); // deja pintar el avance
      try {
        const bytes = await bytesComprobantePdf(datosDe(sol));
        let ruta = `${carpetaTipo(sol.tipo)}/${nombreComprobante(sol)}`;
        for (let n = 2; usados.has(ruta); n++) ruta = `${carpetaTipo(sol.tipo)}/${nombreComprobante(sol).replace(/\.pdf$/, ` (${n}).pdf`)}`;
        usados.add(ruta);
        zip.file(ruta, bytes, { binary: true });
      } catch (err) {
        console.error('[registros] zip', sol.folio, err);
        fallidos.push(`${sol.folio || sol.codigo || sol.id}: ${err.message || err}`);
      }
    }
    if (fallidos.length) {
      zip.file('No generados.txt', 'Registros que no se pudieron generar:\r\n\r\n' + fallidos.join('\r\n') + '\r\n');
    }
    avance(lista.length, lista.length, 'Comprimiendo...');
    const blob = await zip.generateAsync(
      { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
      (m) => { fill.style.width = `${Math.round(m.percent)}%`; }
    );
    descargarBytes(blob, `Registros SSI-RRHH - ${hoyDMY()}.zip`);
    const ok = lista.length - fallidos.length;
    if (fallidos.length) Toast.warning('Zip descargado', `${ok} de ${lista.length} registros. ${fallidos.length} no se pudieron generar (ver "No generados.txt").`);
    else Toast.success('Zip descargado', `${ok} ${ok === 1 ? 'registro' : 'registros'}, una carpeta por tipo.`);
  } catch (err) {
    if (err.message === 'cancelado') Toast.info('Cancelado', 'No se descargó el zip.');
    else {
      console.error('[registros] zip', err);
      Toast.error('Error', err.message || 'No se pudo armar el zip.');
    }
  } finally {
    _generando = null;
    prog.hidden = true;
    fill.style.width = '0%';
    btn.disabled = !filtrados().length;
  }
}

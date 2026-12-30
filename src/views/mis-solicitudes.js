/**
 * Vista "Mis solicitudes" · las solicitudes que creó el usuario, con su estado
 * y el avance de las aprobaciones.
 */

import { state } from '../core/state.js';
import { Data } from '../db/data.js';
import { Toast, Confirm } from '../ui/toast.js';
import { escapeHtml } from '../ui/utils.js';
import { estadoBadge, decisionBadge, tipoLabel, fechaCorta, resumen, detalleHtml, etapaConNombre, motivoRechazoHtml, motivoRechazoCorto } from '../ui/solicitud-format.js';
import { tablaFilas, fila, wireFilas } from '../ui/filas.js';
import { nombreCandidatoRecl } from '../ui/contratacion-format.js';
import { movimientoLabel, nombreCentroAmable, nombreAmable } from '../../supabase/functions/_shared/nombres-amables.js';
import { renderComprobante } from './comprobante.js';
import { TIPOS_SOLICITUD_POR_ROL, TIPO_SOLICITUD_META } from '../config.js';
import { aprobacionesEnTurno, esperaDesde, esperaBadge, recordar } from '../ui/aprobacion-turno.js';
import { montarDocumentosObra } from '../ui/documentos-obra.js';

// Tipos que todavía tienen formulario en "Nueva solicitud" (Bono se quitó en
// oct. 2026): solo esos muestran el botón Editar.
const TIPOS_CON_FORMULARIO = new Set(Object.values(TIPOS_SOLICITUD_POR_ROL).flat());

export async function renderMisSolicitudes(container) {
  container.innerHTML = '<div class="view-loading">Cargando...</div>';

  let sols, centrosMap, trabMap, reclutPendientes, perfMap = new Map();
  try {
    const [misSol, centros, reclut] = await Promise.all([
      Data.misSolicitudes(state.user.id), Data.centros(), Data.misReclutamientosPendientes()
    ]);
    sols = misSol;
    centrosMap = new Map(centros.map(c => [c.id, c]));
    trabMap = await Data.trabajadoresPorId(sols.map(s => s.trabajador_id));
    reclutPendientes = reclut;
    // Nombres de los aprobadores (dic. 2026). Si no se pueden leer, la fila
    // sigue mostrando "Aprobador N".
    perfMap = await Data.perfilesPorId(sols.flatMap(s => (s.aprobaciones || []).map(a => a.aprobador_id))).catch(() => new Map());
  } catch (e) {
    console.error('[mis-solicitudes]', e);
    Toast.error('Error', 'No se pudieron cargar tus solicitudes.');
    container.innerHTML = '<div class="empty-state">No se pudieron cargar las solicitudes.</div>';
    return;
  }

  if (!sols.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="placeholder-icon">📄</div>
        <p>Todavía no creaste solicitudes.</p>
        <button class="btn btn-primary" id="ir-nueva">Crear una solicitud</button>
      </div>`;
    container.querySelector('#ir-nueva')?.addEventListener('click', () => window.Router.go('nueva-solicitud'));
    return;
  }

  // Editable solo mientras siga pendiente y ningún aprobador haya decidido
  // todavía -- el RPC editar_solicitud() (migración 0017) revalida esto
  // mismo server-side, esto es solo para no mostrar el botón de más.
  const puedeEditar = (s) => TIPOS_CON_FORMULARIO.has(s.tipo) && s.estado === 'pendiente' && (s.aprobaciones || []).every(a => a.decision === 'pendiente');

  const solMap = new Map(sols.map(s => [s.id, s]));
  // Nov. 2026: un solo cuadro por solicitud (todos sus envíos de CV juntos).
  const gruposRecl = agruparPorSolicitud(reclutPendientes);
  const panelCandidatos = gruposRecl.length
    ? `<div class="recl-pendientes">${gruposRecl.map(g => panelReclutamiento(g, solMap.get(g.solicitud_id), centrosMap)).join('')}</div>`
    : '';

  // Nov. 2026: en filas (ver ui/filas.js) en vez de tarjetas.
  const cards = sols.map(s => {
    // El paso al que le toca decidir muestra hace cuánto espera (y habilita
    // el botón 🔔 Recordar, que le manda un correo a ese aprobador).
    const enTurno = new Set(aprobacionesEnTurno(s));
    const aprs = s.aprobaciones || [];
    const steps = aprs.map(a =>
      `<div class="sol-step ${enTurno.has(a) ? 'sol-step-turno' : ''}">${etapaConNombre(a, perfMap)} ${decisionBadge(a.decision)}${enTurno.has(a) ? ' ' + esperaBadge(esperaDesde(s, a)) : ''}</div>`
    ).join('');
    const aprobadas = aprs.filter(a => a.decision === 'aprobado').length;
    const turno = [...enTurno][0];
    const motivoCorto = motivoRechazoCorto(s);
    return fila({
      id: s.id,
      codigo: escapeHtml(s.codigo || '—'),
      tipo: tipoLabel(s.tipo),
      descripcion: resumen(s, centrosMap, trabMap),
      sub: `Creada el ${fechaCorta(s.created_at)}${motivoCorto ? `<div class="fila-motivo-rechazo">✖ ${escapeHtml(motivoCorto)}</div>` : ''}`,
      estado: `${estadoBadge(s.estado)}${aprs.length ? `<span>${aprobadas}/${aprs.length} aprobación(es)</span>` : ''}${turno ? esperaBadge(esperaDesde(s, turno)) : ''}`,
      acciones: `
        ${enTurno.size ? `<button class="link-btn btn-recordar" data-recordar="${s.id}" title="Le enviamos un correo al aprobador al que le toca decidir">🔔 Recordar</button>` : ''}
        ${puedeEditar(s) ? `<button class="link-btn" data-editar="${s.id}">✏️ Editar</button>` : ''}
        <button class="link-btn" data-comprobante="${s.id}">📄 Comprobante</button>`,
      detalle: `
        ${motivoRechazoHtml(s, perfMap)}
        <div class="sol-steps">${steps || '<span class="muted">Sin aprobadores asignados</span>'}</div>
        ${detalleHtml(s)}`
    });
  }).join('');

  container.innerHTML = `
    ${panelCandidatos}
    <div id="docs-obra-slot"></div>
    <div class="sol-toolbar">
      <span class="muted">${sols.length} solicitud(es)</span>
      <button class="btn btn-primary" id="ir-nueva">Nueva solicitud</button>
    </div>
    ${tablaFilas(cards)}`;

  container.querySelector('#ir-nueva')?.addEventListener('click', () => window.Router.go('nueva-solicitud'));
  wireFilas(container);
  container.querySelectorAll('[data-comprobante]').forEach(btn => {
    btn.addEventListener('click', () => renderComprobante(container, btn.dataset.comprobante, 'mis-solicitudes'));
  });
  container.querySelectorAll('[data-editar]').forEach(btn => {
    btn.addEventListener('click', () => window.Router.go('nueva-solicitud', { editId: btn.dataset.editar }));
  });
  container.querySelectorAll('[data-recordar]').forEach(btn => {
    btn.addEventListener('click', () => recordar(btn));
  });

  wireReclutamiento(container, reclutPendientes);
  // Dic. 2026: documentos del candidato que sube la obra (se carga aparte)
  montarDocumentosObra(container.querySelector('#docs-obra-slot'), { sols, centrosMap });
}

/**
 * Procesos con candidatos pendientes, agrupados por solicitud (nov. 2026, a
 * pedido: "agrupa los envíos de CV por solicitud"). Una solicitud de 1
 * vacante tiene un solo proceso (los envíos nuevos se suman a él, migración
 * 0034); si pide varias vacantes puede tener uno por vacante.
 */
function agruparPorSolicitud(reclutPendientes) {
  const grupos = new Map();
  reclutPendientes.forEach(r => {
    if (!(r.candidatos || []).length) return;
    if (!grupos.has(r.solicitud_id)) grupos.set(r.solicitud_id, { solicitud_id: r.solicitud_id, procesos: [] });
    grupos.get(r.solicitud_id).procesos.push(r);
  });
  return [...grupos.values()].map(g => {
    g.procesos.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const todos = g.procesos.flatMap(r => r.candidatos);
    // Cada envío de RRHH se guarda con la misma hora: la más reciente es "lo nuevo"
    const envios = [...new Set(todos.map(c => c.created_at))].sort((a, b) => new Date(a) - new Date(b));
    g.total = todos.length;
    g.ultimoEnvio = envios[envios.length - 1];
    g.hayNuevos = envios.length > 1;
    g.nuevos = g.hayNuevos ? todos.filter(c => c.created_at === g.ultimoEnvio).length : 0;
    g.fechasAnteriores = [...new Set(envios.slice(0, -1).map(fechaCorta))];
    g.masReciente = Math.max(...todos.map(c => new Date(c.created_at).getTime()));
    return g;
  }).sort((a, b) => b.masReciente - a.masReciente);
}

/** Cuadro de una solicitud con todos sus candidatos pendientes (los del último envío, marcados NUEVO). */
function panelReclutamiento(g, sol, centrosMap) {
  const d = sol?.detalle || {};
  const tipo = sol?.tipo || 'ingreso';
  const centro = centrosMap?.get(sol?.centro_origen_id);
  const cant = Number(d.cantidad) || 1;
  const icono = TIPO_SOLICITUD_META[tipo]?.icon || '📄';

  const filaCand = (c, r) => {
    const esNuevo = g.hayNuevos && c.created_at === g.ultimoEnvio;
    return `
    <div class="cand-row${esNuevo ? ' es-nuevo' : ''}" data-cand="${c.id}" data-recl="${r.id}">
      <div>
        <b>${escapeHtml(nombreCandidatoRecl(c))}</b>${esNuevo ? '<span class="badge badge-nuevo">NUEVO</span>' : ''}
        ${c.cv_storage_path
          ? `<button class="link-btn" data-ver-cv="${c.cv_storage_path}">📄 ${escapeHtml(c.cv_nombre_archivo || 'CV')}</button>`
          : '<span class="muted">Sin CV</span>'}
        <span class="cand-meta">Enviado el ${fechaCorta(c.created_at)}</span>
      </div>
      <div class="sol-acciones">
        <button class="btn btn-danger" data-decidir="rechazado">Rechazar</button>
        <button class="btn btn-primary" data-decidir="elegido">Elegir</button>
      </div>
    </div>`;
  };
  const ordenar = (lista) => [...lista].sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || nombreCandidatoRecl(a).localeCompare(nombreCandidatoRecl(b)));

  // Varias vacantes con su propio proceso: una lista por vacante (al elegir
  // a alguien se cierra solo esa vacante).
  const listas = g.procesos.length > 1
    ? g.procesos.map((r, i) => `
        <div class="recl-vacante">Vacante ${i + 1}</div>
        <div class="cand-list">${ordenar(r.candidatos).map(c => filaCand(c, r)).join('')}</div>`).join('')
    : `<div class="cand-list">${ordenar(g.procesos[0].candidatos).map(c => filaCand(c, g.procesos[0])).join('')}</div>`;

  const n = (k, s, p) => `${k} ${k === 1 ? s : p}`;
  const anteriores = g.total - g.nuevos;
  const aviso = g.hayNuevos
    ? `RRHH te envió <b>${n(g.total, 'candidato', 'candidatos')}</b>: <b>${n(g.nuevos, 'nuevo', 'nuevos')}</b> el ${fechaCorta(g.ultimoEnvio)}, que se ${g.nuevos === 1 ? 'suma' : 'suman'} a ${anteriores === 1 ? '1 anterior' : `los ${anteriores} anteriores`}${g.fechasAnteriores.length === 1 ? ` (del ${g.fechasAnteriores[0]})` : ''}.`
    : `RRHH te envió <b>${n(g.total, 'candidato', 'candidatos')}</b> el ${fechaCorta(g.ultimoEnvio)}.`;

  const sub = [
    `${cant} vacante${cant === 1 ? '' : 's'}`,
    d.fecha_ingreso ? `Ingreso desde el ${escapeHtml(fechaCorta(d.fecha_ingreso))}` : null,
    sol?.codigo ? `Solicitud ${escapeHtml(sol.codigo)}` : null
  ].filter(Boolean).join(' · ');

  return `
    <div class="card recl-pendiente-card">
      <div class="recl-grupo-head">
        <span class="mov-chip">${icono} ${escapeHtml(movimientoLabel(tipo))}</span>
        ${centro ? `<span class="cc-chip" title="${escapeHtml(centro.nombre || '')}">🏗️ ${escapeHtml(nombreCentroAmable(centro))}</span>` : ''}
      </div>
      <h3 class="recl-grupo-titulo">Candidatos para ${escapeHtml(d.cargo ? nombreAmable(d.cargo) : 'tu solicitud')}</h3>
      <p class="recl-grupo-sub">${sub}</p>
      <div class="recl-grupo-aviso">${aviso} Revisa el CV de cada uno y elige uno${g.procesos.length > 1 ? ' por vacante' : ''}, o recházalos si ninguno calza.</div>
      ${listas}
    </div>`;
}

function wireReclutamiento(container, reclutPendientes) {
  const reclMap = new Map(reclutPendientes.map(r => [r.id, r]));

  container.querySelectorAll('[data-ver-cv]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        const url = await Data.urlCvCandidato(btn.dataset.verCv);
        window.open(url, '_blank');
      } catch (e) {
        console.error('[mis-solicitudes] cv', e);
        Toast.error('Error', 'No se pudo abrir el CV.');
      }
    });
  });

  container.querySelectorAll('.cand-row[data-cand][data-recl]').forEach(row => {
    const candidatoId = row.dataset.cand;
    const reclutamientoId = row.dataset.recl;
    row.querySelectorAll('[data-decidir]').forEach(btn => {
      btn.addEventListener('click', () => decidirCandidato(row, candidatoId, reclutamientoId, btn.dataset.decidir, reclMap, container));
    });
  });
}

async function decidirCandidato(row, candidatoId, reclutamientoId, decision, reclMap, container) {
  const recl = reclMap.get(reclutamientoId);
  const cand = recl?.candidatos.find(c => c.id === candidatoId);
  const nombre = cand ? nombreCandidatoRecl(cand) : 'este candidato';
  const esElegir = decision === 'elegido';

  const ok = await Confirm.ask({
    title: esElegir ? `¿Elegir a ${nombre}?` : `¿Rechazar a ${nombre}?`,
    text: esElegir
      ? 'Se creará la contratación y RRHH va a continuar el proceso desde ahí.'
      : 'Esta decisión no se puede deshacer.',
    variant: esElegir ? 'success' : 'danger',
    confirmText: esElegir ? 'Elegir' : 'Rechazar'
  });
  if (!ok) return;

  // Si este es el único candidato pendiente de la tanda y lo rechazamos, el
  // proceso pasa a 'todos_rechazados' del lado del servidor -- se calcula
  // acá (con la lista ya cargada) para saber qué aviso disparar después, ya
  // que reclutamiento_decidir_candidato() no devuelve el estado resultante.
  const eraElUltimoPendiente = (recl?.candidatos.length || 0) <= 1;

  row.querySelectorAll('button').forEach(b => { b.disabled = true; });
  try {
    await Data.reclutamientoDecidir(candidatoId, decision);
    if (esElegir) {
      Data.notificarEvento('reclutamiento_elegido', { reclutamiento_id: reclutamientoId }); // fire-and-forget
      Toast.success('Candidato elegido', 'Se creó la contratación -- ya avisamos a RRHH.');
    } else if (eraElUltimoPendiente) {
      Data.notificarEvento('reclutamiento_todos_rechazados', { reclutamiento_id: reclutamientoId }); // fire-and-forget
      Toast.info('Candidato rechazado', 'Rechazaste a todos -- avisamos a RRHH para que envíe otra tanda.');
    } else {
      Toast.success('Candidato rechazado', '');
    }
    renderMisSolicitudes(container);
  } catch (e) {
    console.error('[mis-solicitudes] decidir candidato', e);
    Toast.error('Error', e.message || 'No se pudo registrar la decisión.');
    row.querySelectorAll('button').forEach(b => { b.disabled = false; });
  }
}

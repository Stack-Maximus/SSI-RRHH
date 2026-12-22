/**
 * "Documentos de tus candidatos" (Mis solicitudes · dic. 2026, migración 0037).
 *
 * Cuando una solicitud de ingreso ya tiene candidato (elegido en
 * Reclutamiento o cargado por RRHH), la obra que la pidió sube acá la
 * documentación personal del candidato, siguiendo el Checklist documentos:
 *   - los ítems con "Lo sube: Obra" los sube / reemplaza la obra;
 *   - los de "Lo sube: RRHH" (contrato, anexo) solo se ven como estado;
 *   - RUT, correo y teléfono se digitan (RPC obra_actualizar_candidato).
 * Se puede mientras la contratación esté en proceso y SST no haya
 * autorizado el ingreso; después queda de solo lectura.
 *
 * El panel se carga aparte del resto de Mis solicitudes: si falla (por
 * ejemplo, antes de correr la migración 0037) simplemente no aparece.
 */

import { state } from '../core/state.js';
import { Data } from '../db/data.js';
import { Toast } from './toast.js';
import { escapeHtml } from './utils.js';
import { fechaCorta } from './solicitud-format.js';
import { progresoDocumentos, esItemCorreo, emailValido, tipoTrabajadorLabel } from './contratacion-format.js';
import { nombreCentroAmable, nombreAmable } from '../../supabase/functions/_shared/nombres-amables.js';

const ACEPTA = '.pdf,.png,.jpg,.jpeg,.docx,.doc';
const MAX_MB = 20; // límite del bucket contratacion-documentos

let _ctx = null; // { checklist, contrataciones, docs: Map, rechazos: Map, solMap, centrosMap }

/** RUT chileno: cuerpo + dígito verificador (módulo 11). Acepta puntos y guion. */
export function rutValido(rut) {
  const limpio = String(rut || '').replace(/[.\s]/g, '').toUpperCase();
  const m = limpio.match(/^(\d{6,8})-?([\dK])$/);
  if (!m) return false;
  let suma = 0, mult = 2;
  for (let i = m[1].length - 1; i >= 0; i--) { suma += Number(m[1][i]) * mult; mult = mult === 7 ? 2 : mult + 1; }
  const r = 11 - (suma % 11);
  const dv = r === 11 ? '0' : r === 10 ? 'K' : String(r);
  return dv === m[2];
}

/** 12345678k -> 12.345.678-K */
export function formatearRut(rut) {
  const limpio = String(rut || '').replace(/[.\s-]/g, '').toUpperCase();
  if (limpio.length < 2) return String(rut || '').trim();
  const cuerpo = limpio.slice(0, -1), dv = limpio.slice(-1);
  return `${cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${dv}`;
}

const editable = (c) => (c.estado === 'en_proceso' || c.estado === 'documentos_completos') && !c.homologacion_aprobada_at;

/**
 * Carga y pinta el panel dentro de `slot`. sols = mis solicitudes (ya
 * cargadas por la vista), centrosMap = Map id -> centro.
 */
export async function montarDocumentosObra(slot, { sols, centrosMap }) {
  if (!slot) return;
  const ingresos = sols.filter(s => s.tipo === 'ingreso' && s.estado === 'aprobada');
  if (!ingresos.length) { slot.innerHTML = ''; return; }
  try {
    const [checklist, porSol] = await Promise.all([
      Data.checklistDocumentos(),
      Data.contratacionesPorSolicitud(ingresos.map(s => s.id))
    ]);
    const contrataciones = [...porSol.values()].flat()
      .filter(c => c.estado === 'en_proceso' || c.estado === 'documentos_completos');
    if (!contrataciones.length) { slot.innerHTML = ''; return; }
    const ids = contrataciones.map(c => c.id);
    const [docs, rechazos] = await Promise.all([
      Data.documentosDeContrataciones(ids),
      Data.rechazosPorContratacion(ids).catch(() => new Map())
    ]);
    _ctx = { checklist, contrataciones, docs, rechazos, solMap: new Map(sols.map(s => [s.id, s])), centrosMap };
  } catch (e) {
    console.warn('[documentos-obra] no se pudo cargar el panel', e);
    slot.innerHTML = '';
    return;
  }
  pintar(slot);
}

function pintar(slot, abiertos = new Set()) {
  const { contrataciones } = _ctx;
  // Primero los que todavía le deben algo a la obra
  const lista = [...contrataciones].sort((a, b) => pendientesObra(b) - pendientesObra(a) || new Date(a.created_at) - new Date(b.created_at));
  if (lista.length === 1) abiertos.add(lista[0].id);
  const totalPend = lista.reduce((acc, c) => acc + (editable(c) ? pendientesObra(c) : 0), 0);

  slot.innerHTML = `
    <section class="card docs-obra">
      <div class="docs-obra-head">
        <div>
          <h3>📂 Documentos de tus candidatos</h3>
          <p class="hint">Sube la documentación de la persona que va a ingresar. Lo marcado <b>Lo sube RRHH</b>
            (contrato y anexo) lo hace RRHH. Con todo listo, RRHH arma el contrato.</p>
        </div>
        ${totalPend ? `<span class="badge badge-warning">${totalPend} pendiente${totalPend === 1 ? '' : 's'} de tu parte</span>`
                    : '<span class="badge badge-success">Al día</span>'}
      </div>
      <div class="docs-obra-lista">${lista.map(c => tarjeta(c, abiertos.has(c.id))).join('')}</div>
    </section>`;
  wire(slot);
}

/** Obligatorios de la obra que faltan (incluye el correo, que se digita). */
function pendientesObra(c) {
  const prog = progresoDocumentos(_ctx.checklist, _ctx.docs.get(c.id) || [], c.tipo_trabajador, c);
  return prog.items.filter(i => i.carga === 'obra' && i.obligatorio && !prog.subidosIds.has(i.id)).length
    + (String(c.rut_candidato || '').trim() ? 0 : 1);
}

function tarjeta(c, abierto) {
  const sol = _ctx.solMap.get(c.solicitud_id);
  const d = sol?.detalle || {};
  const centro = _ctx.centrosMap.get(sol?.centro_origen_id);
  const docs = _ctx.docs.get(c.id) || [];
  const prog = progresoDocumentos(_ctx.checklist, docs, c.tipo_trabajador, c);
  const docPorItem = new Map(docs.map(x => [x.checklist_item_id, x]));
  const puede = editable(c);
  const faltan = pendientesObra(c);
  const pct = prog.obligTotal ? Math.round(100 * prog.obligCompletos / prog.obligTotal) : 0;

  // Último rechazo de homologación SST: motivo + documentos marcados
  const rech = _ctx.rechazos.get(c.id) || [];
  const ultimo = rech[rech.length - 1];
  const marcados = new Set(ultimo?.documentos || []);
  const nombreItem = new Map(_ctx.checklist.map(i => [i.id, i.nombre]));
  const avisoSst = ultimo && !c.homologacion_aprobada_at ? `
    <div class="docs-aviso-sst">
      <b>⚠️ Prevención (SST) observó la documentación el ${fechaCorta(ultimo.created_at)}</b>
      <div>"${escapeHtml(ultimo.motivo || '')}"</div>
      ${marcados.size ? `<div class="muted">Revisar: ${[...marcados].map(id => escapeHtml(nombreItem.get(id) || '—')).join(', ')}</div>` : ''}
    </div>` : '';

  // Documentos de la obra que SST marcó en su última observación
  const revisarN = puede ? prog.items.filter(i => i.carga === 'obra' && marcados.has(i.id)).length : 0;
  const estadoTxt = c.homologacion_aprobada_at
    ? '<span class="badge badge-success">SST autorizó el ingreso</span>'
    : faltan ? `<span class="badge badge-warning">Te falta${faltan === 1 ? '' : 'n'} ${faltan}</span>`
    : revisarN ? `<span class="badge badge-danger">SST pide revisar ${revisarN}</span>`
             : '<span class="badge badge-success">Tu parte está lista</span>';

  const filas = prog.items.map(item => filaItem(item, docPorItem.get(item.id), c, prog, marcados, puede)).join('');

  return `
    <article class="docs-cand ${abierto ? 'abierto' : ''}" data-c="${c.id}">
      <div class="docs-cand-head">
        <div class="docs-cand-id">
          <strong>${escapeHtml(c.nombre_candidato || 'Candidato')}</strong>
          <span class="muted">${[
            d.cargo ? escapeHtml(nombreAmable(d.cargo)) : null,
            centro ? escapeHtml(nombreCentroAmable(centro, { corto: true, max: 36 })) : null,
            sol?.codigo ? escapeHtml(sol.codigo) : null,
            c.tipo_trabajador ? escapeHtml(tipoTrabajadorLabel(c.tipo_trabajador)) : null
          ].filter(Boolean).join(' · ')}</span>
        </div>
        <div class="docs-cand-prog" title="Documentos obligatorios entregados (de la obra y de RRHH)">
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span>${prog.obligCompletos}/${prog.obligTotal} obligatorios</span>
        </div>
        ${estadoTxt}
        <button type="button" class="btn ${puede && (faltan || revisarN) ? 'btn-primary' : 'btn-secondary'} btn-sm" data-abrir aria-expanded="${abierto}">
          ${abierto ? 'Ocultar ▴' : (puede ? 'Subir documentos ▾' : 'Ver documentos ▾')}
        </button>
      </div>
      <div class="docs-cand-body" ${abierto ? '' : 'hidden'}>
        ${avisoSst}
        ${!puede ? `<p class="hint">${c.homologacion_aprobada_at ? 'SST ya autorizó el ingreso: los documentos quedan de solo lectura.' : 'Esta contratación ya no se puede modificar desde la obra.'}</p>` : ''}
        <div class="docs-datos">
          <label class="reg-campo"><span>RUT del candidato <b class="req">*</b></span>
            <input type="text" data-dato="rut" value="${escapeHtml(c.rut_candidato || '')}" placeholder="12.345.678-9" ${puede ? '' : 'disabled'} autocomplete="off">
            ${c.rut_candidato && !rutValido(c.rut_candidato) ? '<small class="docs-aviso-campo">Este RUT no parece válido: revísalo.</small>' : ''}</label>
          <label class="reg-campo"><span>Correo electrónico</span>
            <input type="email" data-dato="email" value="${escapeHtml(c.email_candidato || '')}" placeholder="nombre@correo.cl" ${puede ? '' : 'disabled'} autocomplete="off"></label>
          <label class="reg-campo"><span>Teléfono</span>
            <input type="tel" data-dato="telefono" value="${escapeHtml(c.telefono_candidato || '')}" placeholder="+56 9 1234 5678" ${puede ? '' : 'disabled'} autocomplete="off"></label>
          ${puede ? '<button type="button" class="btn btn-primary btn-sm" data-guardar-datos>Guardar datos</button>' : ''}
        </div>
        <div class="checklist-list">${filas || '<span class="muted">El checklist no tiene documentos para este tipo de trabajador.</span>'}</div>
      </div>
    </article>`;
}

function filaItem(item, doc, c, prog, marcados, puede) {
  const ok = prog.subidosIds.has(item.id);
  const tags = `
    ${item.obligatorio ? '<span class="badge badge-neutral">Obligatorio</span>' : '<span class="badge badge-neutral">Opcional</span>'}
    ${marcados.has(item.id) ? '<span class="badge badge-danger" title="Prevención marcó este documento en su última observación">⚠️ Revisar</span>' : ''}`;

  if (esItemCorreo(item)) {
    return `
      <div class="chk-row ${ok ? 'chk-ok' : ''}">
        <div class="chk-info">
          <div class="chk-nombre">${ok ? '✅' : (item.obligatorio ? '⬜' : '◽')} ${escapeHtml(item.nombre)} ${tags}
            <span class="badge badge-neutral" title="Se escribe arriba, en los datos del candidato">Se digita</span></div>
          <div class="muted">${emailValido(c.email_candidato) ? escapeHtml(c.email_candidato) : 'Escríbelo arriba, en "Correo electrónico".'}</div>
        </div>
      </div>`;
  }

  if (item.carga !== 'obra') {
    return `
      <div class="chk-row chk-rrhh ${ok ? 'chk-ok' : ''}">
        <div class="chk-info">
          <div class="chk-nombre">${ok ? '✅' : '🕓'} ${escapeHtml(item.nombre)} ${tags}
            <span class="badge badge-info">Lo sube RRHH</span></div>
          <div class="muted">${ok ? `RRHH lo subió el ${fechaCorta(doc.created_at)}.` : 'Pendiente de RRHH.'}</div>
        </div>
      </div>`;
  }

  const mio = doc && doc.subido_por === state.user?.id;
  const revisar = marcados.has(item.id) && puede;
  return `
    <div class="chk-row ${revisar ? 'chk-revisar' : ok ? 'chk-ok' : ''}">
      <div class="chk-info">
        <div class="chk-nombre">${revisar ? '⚠️' : ok ? '✅' : (item.obligatorio ? '⬜' : '◽')} ${escapeHtml(item.nombre)} ${tags}</div>
        ${doc ? `<div class="muted">
            <button type="button" class="link-btn" data-ver-doc="${escapeHtml(doc.storage_path)}">${escapeHtml(doc.nombre_archivo || 'Archivo')}</button>
            · subido ${fechaCorta(doc.created_at)}${mio ? ' por ti' : ' por RRHH'}
          </div>` : '<div class="muted">Sin subir.</div>'}
      </div>
      ${puede ? `<label class="btn ${doc && !revisar ? 'btn-secondary' : 'btn-primary'} btn-sm docs-subir">${doc ? 'Reemplazar' : '⬆️ Subir'}
          <input type="file" data-subir="${item.id}" hidden accept="${ACEPTA}"></label>` : ''}
    </div>`;
}

function abiertosActuales(slot) {
  return new Set([...slot.querySelectorAll('.docs-cand.abierto')].map(el => el.dataset.c));
}

async function recargarContratacion(slot, contratacionId) {
  const [c, docsMap] = await Promise.all([
    Data.contratacionPorId(contratacionId),
    Data.documentosDeContrataciones([contratacionId])
  ]);
  _ctx.contrataciones = _ctx.contrataciones.map(x => (x.id === contratacionId ? c : x));
  _ctx.docs.set(contratacionId, docsMap.get(contratacionId) || []);
  pintar(slot, abiertosActuales(slot));
}

function wire(slot) {
  slot.querySelectorAll('[data-abrir]').forEach(btn => btn.addEventListener('click', () => {
    const art = btn.closest('.docs-cand');
    const body = art.querySelector('.docs-cand-body');
    const abrir = body.hidden;
    body.hidden = !abrir;
    art.classList.toggle('abierto', abrir);
    btn.setAttribute('aria-expanded', String(abrir));
    const c = _ctx.contrataciones.find(x => x.id === art.dataset.c);
    btn.textContent = abrir ? 'Ocultar ▴' : (editable(c) ? 'Subir documentos ▾' : 'Ver documentos ▾');
  }));

  slot.querySelectorAll('[data-ver-doc]').forEach(btn => btn.addEventListener('click', async () => {
    try {
      const url = await Data.urlDocumentoContratacion(btn.dataset.verDoc);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      console.error('[documentos-obra] ver', e);
      Toast.error('Error', 'No se pudo abrir el documento.');
    }
  }));

  slot.querySelectorAll('input[type="file"][data-subir]').forEach(inp => inp.addEventListener('change', async () => {
    const file = inp.files?.[0];
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) { Toast.warning('Archivo muy grande', `El máximo es ${MAX_MB} MB.`); inp.value = ''; return; }
    const contratacionId = inp.closest('.docs-cand').dataset.c;
    const label = inp.closest('label');
    label.classList.add('cargando');
    try {
      await Data.subirDocumentoContratacion(contratacionId, inp.dataset.subir, file, state.user.id);
      Toast.success('Documento subido', file.name);
      await recargarContratacion(slot, contratacionId);
    } catch (e) {
      console.error('[documentos-obra] subir', e);
      Toast.error('Error', /mime|type/i.test(e.message || '') ? 'Formato no permitido: sube PDF, imagen o Word.' : (e.message || 'No se pudo subir el documento.'));
      label.classList.remove('cargando');
      inp.value = '';
    }
  }));

  slot.querySelectorAll('[data-guardar-datos]').forEach(btn => btn.addEventListener('click', async () => {
    const art = btn.closest('.docs-cand');
    const val = (k) => art.querySelector(`[data-dato="${k}"]`).value.trim();
    const rut = val('rut'), email = val('email'), telefono = val('telefono');
    if (rut && !rutValido(rut)) { Toast.warning('RUT inválido', 'Revisa el número y el dígito verificador.'); return; }
    if (email && !emailValido(email)) { Toast.warning('Correo inválido', 'Revisa el correo del candidato.'); return; }
    btn.disabled = true;
    try {
      await Data.obraActualizarCandidato(art.dataset.c, { rut: rut ? formatearRut(rut) : null, email: email || null, telefono: telefono || null });
      Toast.success('Datos guardados', '');
      await recargarContratacion(slot, art.dataset.c);
    } catch (e) {
      console.error('[documentos-obra] datos', e);
      Toast.error('Error', e.message || 'No se pudieron guardar los datos.');
      btn.disabled = false;
    }
  }));
}

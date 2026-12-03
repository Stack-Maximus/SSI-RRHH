/**
 * Vista "Centros de costo" (admin) · listar/crear/editar obras y asignar
 * quién aprueba sus solicitudes (migración 0035, dic. 2026):
 *   - Obra: el administrador de obra y después el gerente de operaciones
 *     de esa obra (cada centro tiene el suyo).
 *   - Casa matriz (oficina central, gerencias, jefaturas): el gerente de
 *     operaciones y después el Gerente General (marca en Usuarios).
 */

import { Data } from '../db/data.js';
import { Toast } from '../ui/toast.js';
import { escapeHtml } from '../ui/utils.js';

const CAMPOS_PERSONA = ['admin_obra_id', 'prevencionista_id', 'gerente_operaciones_id'];

export async function renderCentrosCosto(container) {
  container.innerHTML = '<div class="view-loading">Cargando centros...</div>';

  let centros, usuarios;
  try {
    [centros, usuarios] = await Promise.all([Data.listCentrosAdmin(), Data.listUsuarios()]);
  } catch (e) {
    console.error('[centros]', e);
    Toast.error('Error', 'No se pudieron cargar los centros de costo.');
    container.innerHTML = '<div class="empty-state">No se pudieron cargar los centros.</div>';
    return;
  }

  const optsAdmin = (sel) =>
    `<option value="">— Sin asignar —</option>` +
    usuarios.filter(u => u.activo).map(u =>
      `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${escapeHtml(u.nombre || u.email)}</option>`).join('');

  // El prevencionista responsable de homologar cambia según el centro de
  // costo: se asigna acá, igual que el administrador de obra. Se listan
  // los usuarios con rol prevencionista; si todavía no se creó ninguno,
  // se muestran todos los usuarios activos como respaldo.
  const prevencionistas = usuarios.filter(u => u.activo && u.rol === 'prevencionista');
  const optsPrevencionista = (sel) =>
    `<option value="">— Sin asignar —</option>` +
    (prevencionistas.length ? prevencionistas : usuarios.filter(u => u.activo)).map(u =>
      `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${escapeHtml(u.nombre || u.email)}</option>`).join('');

  // 0035: gerente de operaciones por centro y "Casa matriz". Si la migración
  // todavía no se corre, esas columnas no vienen y no se muestran.
  const con0035 = centros.length === 0 || 'es_casa_matriz' in centros[0];
  const goGeneral = usuarios.find(u => u.activo && u.es_gerente_operaciones);
  const gg = usuarios.find(u => u.activo && u.es_gerente_general);
  const optsGerente = (sel) =>
    `<option value="">— ${goGeneral ? `Por defecto (${escapeHtml(goGeneral.nombre || goGeneral.email)})` : 'Sin asignar'} —</option>` +
    usuarios.filter(u => u.activo && ['aprobador', 'admin'].includes(u.rol)).map(u =>
      `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${escapeHtml(u.nombre || u.email)}</option>`).join('');
  const nombreDe = (id) => usuarios.find(u => u.id === id)?.nombre || '';
  const flujo = (c) => {
    if (!con0035) return '';
    const go = nombreDe(c.gerente_operaciones_id) || goGeneral?.nombre || '¿?';
    const pasos = c.es_casa_matriz
      ? [go, gg?.nombre || 'Gerente General (sin asignar)']
      : [nombreDe(c.admin_obra_id) || 'Adm. de obra (sin asignar)', go];
    return [...new Set(pasos)].map(escapeHtml).join(' → ');
  };

  const rows = centros.map(c => `
    <tr data-id="${c.id}" class="${c.activo ? '' : 'row-inactivo'}">
      <td class="mono">${escapeHtml(c.codigo)}</td>
      <td><input type="text" class="c-input" data-field="nombre" value="${escapeHtml(c.nombre)}"></td>
      ${con0035 ? `<td class="u-center"><input type="checkbox" class="c-input" data-field="es_casa_matriz" ${c.es_casa_matriz ? 'checked' : ''} title="Oficina central, gerencias, jefaturas: aprueban el gerente de operaciones y luego el Gerente General"></td>` : ''}
      <td><select class="c-input" data-field="admin_obra_id" ${con0035 && c.es_casa_matriz ? 'disabled title="En casa matriz no aprueba un administrador de obra"' : ''}>${optsAdmin(c.admin_obra_id)}</select></td>
      ${con0035 ? `<td><select class="c-input" data-field="gerente_operaciones_id">${optsGerente(c.gerente_operaciones_id)}</select></td>` : ''}
      ${con0035 ? `<td class="flujo-aprob muted">${flujo(c)}</td>` : ''}
      <td><select class="c-input" data-field="prevencionista_id">${optsPrevencionista(c.prevencionista_id)}</select></td>
      <td class="u-center"><input type="checkbox" class="c-input" data-field="activo" ${c.activo ? 'checked' : ''}></td>
    </tr>`).join('');

  container.innerHTML = `
    <div class="form-card" style="margin-bottom:18px;">
      <h3 style="margin:0 0 12px;">Nuevo centro de costo</h3>
      <div class="form-grid-3">
        <div class="form-field"><label class="form-label">Código <span class="req">*</span></label>
          <input type="text" id="nc-codigo" placeholder="Ej: 30"></div>
        <div class="form-field"><label class="form-label">Nombre <span class="req">*</span></label>
          <input type="text" id="nc-nombre" placeholder="Ej: OBRA NUEVA"></div>
        <div class="form-field"><label class="form-label">Administrador de obra</label>
          <select id="nc-admin">${optsAdmin('')}</select></div>
      </div>
      <div class="form-grid-3" style="margin-top:10px;">
        <div class="form-field"><label class="form-label">Prevencionista (homologación)</label>
          <select id="nc-prevencionista">${optsPrevencionista('')}</select></div>
        ${con0035 ? `
        <div class="form-field"><label class="form-label">Gerente de operaciones</label>
          <select id="nc-gerente">${optsGerente('')}</select></div>
        <div class="form-field"><label class="form-label">Tipo</label>
          <label style="display:flex;gap:8px;align-items:center;margin-top:8px;"><input type="checkbox" id="nc-casa-matriz"> Casa matriz (oficina central, gerencia o jefatura)</label></div>` : ''}
      </div>
      <div class="form-actions"><button class="btn btn-primary" id="nc-crear">Crear centro</button></div>
    </div>

    <div class="sol-toolbar"><span class="muted">${centros.length} centro(s)</span></div>
    ${con0035 ? `<p class="hint">Quién aprueba: en una <b>obra</b>, el administrador de obra y luego su gerente de operaciones. En <b>casa matriz</b> (oficina central, gerencias, jefaturas), el gerente de operaciones y luego el Gerente General${gg ? ` (${escapeHtml(gg.nombre)})` : ' (márcalo en Usuarios)'}. En un traslado aprueban los administradores de obra de los dos centros y el gerente de operaciones del centro de destino. Los cambios valen para las solicitudes nuevas.</p>` : ''}
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Código</th><th>Nombre</th>${con0035 ? '<th title="Oficina central, gerencias, jefaturas">Casa matriz</th>' : ''}<th>Administrador de obra</th>${con0035 ? '<th>Gerente de operaciones</th><th>Aprueban</th>' : ''}<th>Prevencionista (homologación)</th><th>Activo</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;

  // Crear
  container.querySelector('#nc-crear').addEventListener('click', async () => {
    const codigo = container.querySelector('#nc-codigo').value.trim();
    const nombre = container.querySelector('#nc-nombre').value.trim();
    const admin_obra_id = container.querySelector('#nc-admin').value || null;
    const prevencionista_id = container.querySelector('#nc-prevencionista').value || null;
    const extra = con0035 ? {
      gerente_operaciones_id: container.querySelector('#nc-gerente').value || null,
      es_casa_matriz: container.querySelector('#nc-casa-matriz').checked
    } : {};
    if (!codigo || !nombre) { Toast.warning('Faltan datos', 'Código y nombre son obligatorios.'); return; }
    try {
      await Data.crearCentro({ codigo, nombre, admin_obra_id, prevencionista_id, ...extra });
      Toast.success('Centro creado', '');
      renderCentrosCosto(container);
    } catch (e) {
      console.error('[centros] crear', e);
      Toast.error('Error', e.message?.includes('duplicate') ? 'Ya existe un centro con ese código.' : 'No se pudo crear el centro.');
    }
  });

  // Editar inline (auto-guardar)
  container.querySelectorAll('.c-input').forEach(el => {
    const ev = el.type === 'text' ? 'blur' : 'change';
    el.addEventListener(ev, async () => {
      const tr = el.closest('tr');
      const id = tr.dataset.id;
      const field = el.dataset.field;
      let value;
      if (el.type === 'checkbox') value = el.checked;
      else value = el.value.trim() === '' ? (CAMPOS_PERSONA.includes(field) ? null : el.value) : el.value;
      if (CAMPOS_PERSONA.includes(field) && el.value === '') value = null;

      try {
        await Data.actualizarCentro(id, { [field]: value });
        if (field === 'activo') tr.classList.toggle('row-inactivo', !value);
        Toast.success('Guardado', ['es_casa_matriz', 'admin_obra_id', 'gerente_operaciones_id'].includes(field) ? 'Vale para las solicitudes nuevas.' : '');
        // el flujo "Aprueban" (y el bloqueo del administrador en casa matriz) se recalcula
        if (['es_casa_matriz', 'admin_obra_id', 'gerente_operaciones_id'].includes(field)) renderCentrosCosto(container);
      } catch (e) {
        console.error('[centros] update', e);
        Toast.error('Error', 'No se pudo guardar.');
      }
    });
  });
}

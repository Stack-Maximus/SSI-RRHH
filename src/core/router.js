/**
 * Router · cambia entre vistas dentro de #content.
 * Valida el acceso según rol, actualiza el título del topbar y el item activo.
 * Adaptado de GOL. Varias vistas son placeholders por ahora.
 */

import { state } from './state.js';
import { ROLES } from '../config.js';
import { Toast } from '../ui/toast.js';
import { Shell } from './shell.js';
import { Modal } from '../ui/modal.js';

import { renderInicio } from '../views/inicio.js';
import { renderNuevaSolicitud } from '../views/nueva-solicitud.js';
import { renderMisSolicitudes } from '../views/mis-solicitudes.js';
import { renderBandeja } from '../views/bandeja.js';
import { renderUsuarios } from '../views/usuarios.js';
import { renderCentrosCosto } from '../views/centros-costo.js';
import { renderCargos } from '../views/cargos.js';
import { renderSolicitudes, renderHistorial } from '../views/solicitudes.js';
import { renderDashboard } from '../views/dashboard.js';
import { renderTrabajadores } from '../views/trabajadores.js';
import { renderContrataciones, renderReclutamiento } from '../views/contrataciones.js';
import { renderHomologacion } from '../views/homologacion.js';
import { renderChecklistDocumentos } from '../views/checklist-documentos.js';
import { renderDashboardRRHH } from '../views/dashboard-rrhh.js';
import { renderDashboardReclutamiento } from '../views/dashboard-reclutamiento.js';
import { renderDashboardPrevencion } from '../views/dashboard-prevencion.js';
import { renderAprobacionesPendientes } from '../views/aprobaciones-pendientes.js';
import { renderRegistros } from '../views/registros.js';
import { makePlaceholder } from '../views/placeholder.js';

const VIEWS = {
  'inicio':               renderInicio,
  'nueva-solicitud':      renderNuevaSolicitud,
  'mis-solicitudes':      renderMisSolicitudes,
  'bandeja':              renderBandeja,
  'solicitudes':          renderSolicitudes,
  'historial':            renderHistorial,
  'aprobaciones-pendientes': renderAprobacionesPendientes,
  'reclutamiento':        renderReclutamiento,
  'contrataciones':       renderContrataciones,
  'homologacion':         renderHomologacion,
  'checklist-documentos': renderChecklistDocumentos,
  'dashboard-reclutamiento': renderDashboardReclutamiento,
  'dashboard-rrhh':       renderDashboardRRHH,
  'dashboard-prevencion': renderDashboardPrevencion,
  'usuarios':             renderUsuarios,
  'centros-costo':        renderCentrosCosto,
  'cargos':               renderCargos,
  'trabajadores':         renderTrabajadores,
  'kpis':                 renderDashboard,
  'registros':            renderRegistros
};

const TITLES = {
  'inicio':               ['Inicio', 'Resumen de tu actividad'],
  'nueva-solicitud':      ['Nueva solicitud', 'Elige el tipo de solicitud que necesitas'],
  'mis-solicitudes':      ['Mis solicitudes', 'Solicitudes que creaste y su estado'],
  'bandeja':              ['Bandeja de aprobación', 'Solicitudes pendientes de tu aprobación'],
  'solicitudes':          ['Solicitudes', 'Todas las solicitudes'],
  'historial':            ['Historial', 'Solicitudes finalizadas'],
  'aprobaciones-pendientes': ['Aprobaciones pendientes', 'Quién tiene solicitudes por aprobar y hace cuánto · recordatorios'],
  'reclutamiento':        ['Reclutamiento', 'Envío de CV · meta: 6 días hábiles'],
  'contrataciones':       ['Contratación', 'Hasta el contrato · meta: 3 días hábiles'],
  'homologacion':         ['Homologación SST', 'Documentos de contratación para homologar ante el cliente'],
  'checklist-documentos': ['Checklist de documentos', 'Catálogo de documentos del proceso de contratación'],
  'dashboard-reclutamiento': ['SLA Reclutamiento', 'Envío de CV · meta: 6 días hábiles'],
  'dashboard-rrhh':       ['SLA Contratación', 'Tiempos de armado de contrato · meta: 3 días hábiles'],
  'dashboard-prevencion': ['SLA Homologación', 'Tiempos de homologación SST · meta: 9 días hábiles'],
  'usuarios':             ['Usuarios', 'Gestión de cuentas y roles'],
  'centros-costo':        ['Centros de costo', 'Obras y administradores de obra'],
  'cargos':               ['Cargos', 'Lista de cargos para las solicitudes'],
  'trabajadores':         ['Trabajadores', 'Personal de la empresa'],
  'kpis':                 ['Dashboard', 'Métricas y tiempos de respuesta'],
  'registros':            ['Registros', 'Comprobantes PDF · uno a uno o en zip']
};

export const Router = {
  // `params` es opcional y se reenvía tal cual a la vista (renderFn(content,
  // params)) -- lo usa por ahora "nueva-solicitud" para abrirse en modo
  // edición ({editId}), ver mis-solicitudes.js. Las vistas que no lo
  // necesitan simplemente ignoran el segundo argumento.
  go(view, params) {
    if (!state.user) return;
    Modal.close(); // un modal abierto (ej. Nueva solicitud) no sobrevive al cambio de vista

    const allowed = ROLES[state.user.role].menu;
    if (!allowed.includes(view)) {
      Toast.warning('Acceso denegado', 'Tu rol no tiene acceso a esa vista.');
      view = allowed[0];
      params = undefined;
    }

    state.currentView = view;
    const [title, subtitle] = TITLES[view] || [view, ''];
    Shell.setTitle(title, subtitle);
    Shell.updateNav();

    const content = document.getElementById('content');
    content.innerHTML = '<div class="view-loading">Cargando...</div>';

    try {
      const renderFn = VIEWS[view];
      if (!renderFn) throw new Error(`Vista no registrada: ${view}`);
      renderFn(content, params);
    } catch (e) {
      console.error(`[router] Error en vista ${view}:`, e);
      content.innerHTML = `
        <div class="placeholder error">
          <div class="placeholder-icon">⚠️</div>
          <h2>Error al cargar la vista</h2>
          <p class="lead">${e.message || 'Error desconocido'}</p>
          <p class="hint">Revisa la consola del navegador (F12) para más detalles.</p>
        </div>
      `;
    }
  }
};

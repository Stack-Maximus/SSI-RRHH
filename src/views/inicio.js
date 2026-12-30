/**
 * Vista de inicio: tarjeta de bienvenida + accesos rápidos del rol,
 * agrupados por segmento (dic. 2026, a pedido: "divididos por segmento, lo
 * que es RRHH, SST y lo que corresponda a Administración").
 *
 * Cada segmento muestra solo las vistas que el rol tiene en su menú
 * (ROLES[rol].menu); un segmento sin vistas no aparece. Si algún día se agrega
 * una vista al menú y no está en ningún segmento, cae en "Otros accesos".
 * Estilos: src/styles/inicio.css.
 */

import { state } from '../core/state.js';
import { menuDe, NAV_META, ROLE_LABELS } from '../config.js';
import { escapeHtml } from '../ui/utils.js';

// Orden y color de cada segmento. `color` tiñe el ícono, el borde y la flecha.
const SEGMENTOS = [
  {
    id: 'gestion',
    titulo: 'Mi gestión',
    sub: 'Crear, seguir y aprobar solicitudes',
    icon: '\u{1F4DD}',
    color: '#009BDB',
    vistas: ['nueva-solicitud', 'mis-solicitudes', 'bandeja']
  },
  {
    id: 'rrhh',
    titulo: 'Recursos Humanos',
    sub: 'Procesar solicitudes, contratar y cumplir plazos',
    icon: '\u{1F465}',
    color: '#2563EB',
    vistas: ['solicitudes', 'historial', 'aprobaciones-pendientes', 'reclutamiento', 'contrataciones', 'dashboard-reclutamiento', 'dashboard-rrhh']
  },
  {
    id: 'sst',
    titulo: 'Seguridad y Salud en el Trabajo',
    sub: 'Homologación SST e ingreso a obra',
    icon: '\u{1F9BA}',
    color: '#16A34A',
    vistas: ['homologacion', 'dashboard-prevencion']
  },
  {
    id: 'admin',
    titulo: 'Administración',
    sub: 'Usuarios, maestros y configuración del sistema',
    icon: '⚙️',
    color: '#FFC300',
    vistas: ['usuarios', 'centros-costo', 'cargos', 'trabajadores', 'checklist-documentos', 'kpis', 'registros']
  }
];

// Una línea de ayuda por acceso
const DESCRIPCION = {
  'nueva-solicitud':         'Ingreso, traslado y cambios de un trabajador',
  'mis-solicitudes':         'Sigue el estado de lo que pediste',
  'bandeja':                 'Solicitudes que esperan tu aprobación',
  'solicitudes':             'Todas las solicitudes y su proceso en RRHH',
  'historial':               'Solicitudes cerradas',
  'aprobaciones-pendientes': 'Quién tiene solicitudes por aprobar',
  'reclutamiento':           'Envío de CV para que el solicitante elija',
  'contrataciones':          'Del candidato elegido al contrato',
  'dashboard-reclutamiento': 'Plazo de RRHH: 6 días hábiles por envío',
  'dashboard-rrhh':          'Plazo de RRHH: 3 días hábiles',
  'homologacion':            'Autorizar o rechazar el ingreso a obra',
  'dashboard-prevencion':    'Plazo de Prevención: 9 días hábiles',
  'usuarios':                'Cuentas, roles y permisos',
  'centros-costo':           'Obras, administradores y aprobadores',
  'cargos':                  'Cargos del organigrama',
  'trabajadores':            'Maestro de dotación e importación Excel',
  'checklist-documentos':    'Documentos que se piden al contratar',
  'kpis':                    'Indicadores generales',
  'registros':               'Comprobantes en PDF, uno a uno o en zip'
};

function tarjeta(v) {
  const m = NAV_META[v] || { icon: '•', label: v };
  const desc = DESCRIPCION[v];
  return `
    <button type="button" class="ini-card" data-go="${escapeHtml(v)}">
      <span class="ini-card-ico" aria-hidden="true">${m.icon}</span>
      <span class="ini-card-txt">
        <span class="ini-card-tit">${escapeHtml(m.label)}</span>
        ${desc ? `<span class="ini-card-desc">${escapeHtml(desc)}</span>` : ''}
      </span>
      <span class="ini-card-go" aria-hidden="true">→</span>
    </button>`;
}

function segmento(seg, vistas) {
  const n = vistas.length;
  return `
    <section class="ini-seg ini-seg-${seg.id}" style="--seg:${seg.color}">
      <header class="ini-seg-head">
        <span class="ini-seg-ico" aria-hidden="true">${seg.icon}</span>
        <div class="ini-seg-tit">
          <h3>${escapeHtml(seg.titulo)}</h3>
          <p>${escapeHtml(seg.sub)}</p>
        </div>
        <span class="ini-seg-n">${n} ${n === 1 ? 'acceso' : 'accesos'}</span>
      </header>
      <div class="ini-grid">${vistas.map(tarjeta).join('')}</div>
    </section>`;
}

export function renderInicio(container) {
  const u = state.user;
  const rol = (ROLE_LABELS[u.role] || u.role) + (u.puedeSolicitar && u.role !== 'solicitante' && u.role !== 'admin' ? ' · también hace solicitudes' : '');

  // Accesos rápidos = el resto del menú del rol (sin "inicio"), por segmento
  const menu = menuDe(u).filter(v => v !== 'inicio');
  const usadas = new Set();
  const bloques = SEGMENTOS.map(seg => {
    const vistas = seg.vistas.filter(v => menu.includes(v));
    vistas.forEach(v => usadas.add(v));
    return vistas.length ? segmento(seg, vistas) : '';
  });
  const otras = menu.filter(v => !usadas.has(v));
  if (otras.length) {
    bloques.push(segmento({ id: 'otros', titulo: 'Otros accesos', sub: '', icon: '\u{1F517}', color: '#64748B' }, otras));
  }

  container.innerHTML = `
    <div class="welcome-card">
      <h2>Hola, ${escapeHtml(u.name)}</h2>
      <p class="lead">Sistema de Solicitudes de Ingreso y Traslado · Rol: ${escapeHtml(rol)}</p>
    </div>

    <div class="ini-segs${bloques.filter(Boolean).length > 1 ? ' ini-segs-multi' : ''}">${bloques.join('')}</div>
  `;

  container.querySelectorAll('[data-go]').forEach(btn => {
    btn.addEventListener('click', () => window.Router.go(btn.dataset.go));
  });
}

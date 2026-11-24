// =====================================================================
//  Nombres "amables" para mostrar una solicitud (nov. 2026, a pedido)
//  "que el nombre de la solicitud sea mucho más claro, indique el
//  movimiento de solicitud y a qué centro de costo es".
//
//  Lo usan la app (src/ui/solicitud-format.js, cuadro de candidatos en
//  "Mis solicitudes") y la Edge Function notificar (correo de candidatos),
//  para que digan lo mismo. JS puro, sin dependencias.
// =====================================================================

/** Movimiento de la solicitud en palabras ("Ingreso de personal"). */
export const MOVIMIENTOS = {
  ingreso: 'Ingreso de personal',
  traslado: 'Traslado de personal',
  desvinculacion: 'Desvinculación',
  aumento_sueldo: 'Aumento de sueldo',
  cambio_cargo: 'Cambio de cargo',
  cambio_turno: 'Cambio de turno',
  renovacion: 'Renovación de contrato',
  bono: 'Bono',
};

export function movimientoLabel(tipo) {
  return MOVIMIENTOS[tipo] || (tipo ? String(tipo).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Solicitud');
}

// Siglas que se dejan tal cual
const SIGLAS = new Set(['SPA', 'SA', 'LTDA', 'SST', 'RRHH', 'CC', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'RM', 'MOP', 'CMPC', 'SAG', 'SII', 'TI']);

// Palabras que van en minúscula dentro de un nombre ("Cal y Canto", "Metro de Santiago")
const MINUSCULAS = new Set(['y', 'e', 'o', 'u', 'de', 'del', 'a', 'al', 'en', 'para', 'por', 'con', 'sin']);

/**
 * Nombre de centro de costo más fácil de leer: sin comillas ni el
 * número de contrato del final ("Contrato N° ..."), y si viene TODO EN MAYÚSCULAS, en
 * mayúscula inicial ("INGENIERÍA" -> "Ingeniería"). Las palabras con
 * números (L9-C0600-9) y las siglas cortas se dejan como vienen.
 */
export function nombreAmable(texto) {
  let t = String(texto ?? '')
    .replace(/[“”"«»]/g, '')
    .replace(/\s+(del\s+)?(contrato|comercial)\b.*$/i, '')   // "Contrato N° OB16-5C2", "Comercial N° L9-..."
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,;:–-]+$/, '');
  if (!t) return '';
  const letras = t.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  const esMayuscula = letras.length > 3 && letras === letras.toUpperCase();
  if (!esMayuscula) return sinPuntoFinal(t);
  let primera = true;
  return sinPuntoFinal(t.split(' ').map((w) => {
    let out;
    if (/\d/.test(w)) out = w;                                  // L9-C0600-9, N°12
    else if (SIGLAS.has(w.replace(/[.,;:()]/g, ''))) out = w;   // SpA, RRHH, II...
    else {
      const l = w.toLowerCase();
      out = !primera && MINUSCULAS.has(l) ? l : l.replace(/(^|[-/(])([a-záéíóúüñ])/g, (m, p, c) => p + c.toUpperCase());
    }
    primera = false;
    return out;
  }).join(' '));
}

// "Universidad de Chile." -> sin el punto; "Metro S.A." lo conserva
const sinPuntoFinal = (t) => t.replace(/([a-záéíóúüñ])\.$/, '$1');

/** "Centro de costo 6 · Ingeniería" (o versión corta "CC 6 Ingeniería"). */
export function nombreCentroAmable(centro, { corto = false, max = 0 } = {}) {
  if (!centro) return '';
  let nombre = nombreAmable(centro.nombre);
  if (max && nombre.length > max) {
    let corte = nombre.slice(0, max - 1);
    const esp = corte.lastIndexOf(' ');
    if (esp > max * 0.6) corte = corte.slice(0, esp);     // no cortar a mitad de palabra
    nombre = corte.replace(/[\s,;:–-]+$/, '').replace(/\s+(y|e|o|u|de|del|a|al|en|para|por|con|sin|Dr\.)$/i, '') + '…';
  }
  const cod = centro.codigo != null && String(centro.codigo).trim() !== '' ? String(centro.codigo).trim() : '';
  if (corto) return ['CC', cod, nombre].filter(Boolean).join(' ');
  return cod ? `Centro de costo ${cod}${nombre ? ' · ' + nombre : ''}` : (nombre || '');
}

/**
 * RUT chileno: una sola forma de compararlo y de guardarlo en todo el sistema.
 * Misma regla que las funciones rut_clave() / rut_formato() de la base
 * (migración 0038), que además la aplica un trigger al guardar.
 */

/** Clave para comparar: dígitos + DV, sin puntos, guion, espacios ni ceros a la izquierda. "09.876.543-k" -> "9876543K" */
export function rutClave(rut) {
  const x = String(rut ?? '').toUpperCase().replace(/[^0-9K]/g, '');
  if (x.length < 2) return '';
  return x.slice(0, -1).replace(/^0+/, '') + x.slice(-1);
}

/** Formato oficial del sistema: "12.345.678-K". Si no parece un RUT, lo deja como venía (sin espacios a los lados). */
export function formatearRut(rut) {
  const c = rutClave(rut);
  const cuerpo = c.slice(0, -1);
  if (!c || !/^\d+$/.test(cuerpo)) return String(rut ?? '').trim();
  return `${cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${c.slice(-1)}`;
}

/** RUT con dígito verificador correcto (módulo 11). Acepta puntos y guion. */
export function rutValido(rut) {
  const c = rutClave(rut);
  const m = c.match(/^(\d{6,8})([\dK])$/);
  if (!m) return false;
  let suma = 0, mult = 2;
  for (let i = m[1].length - 1; i >= 0; i--) { suma += Number(m[1][i]) * mult; mult = mult === 7 ? 2 : mult + 1; }
  const r = 11 - (suma % 11);
  const dv = r === 11 ? '0' : r === 10 ? 'K' : String(r);
  return dv === m[2];
}

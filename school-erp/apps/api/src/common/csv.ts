/**
 * CSV compatible Excel (BOM UTF-8, séparateur « ; » courant en français).
 * Protection contre l'injection de formules : une cellule commençant par
 * = + - @ (ou tabulation / retour chariot) est préfixée d'une apostrophe.
 */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

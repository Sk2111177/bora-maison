/**
 * Calculs monétaires exacts : montants en centimes (BigInt), taux USD/CDF en
 * millionièmes (6 décimales, comme la colonne numeric(18,6)). Aucun flottant.
 *
 * Convention de taux : 1 USD = rate CDF.
 */
export type Currency = 'USD' | 'CDF';

const AMOUNT_RE = /^\d{1,16}(\.\d{1,2})?$/;
const RATE_RE = /^\d{1,12}(\.\d{1,6})?$/;

/** "1234.5" → 123450n. Lève une erreur si le format est invalide. */
export function toCents(v: string | number): bigint {
  const s = typeof v === 'number' ? v.toFixed(2) : v.trim();
  if (!AMOUNT_RE.test(s)) throw new Error(`invalid amount: ${v}`);
  const [i, d = ''] = s.split('.');
  return BigInt(i) * 100n + BigInt((d + '00').slice(0, 2));
}

/** 123450n → "1234.50" */
export function fromCents(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}

/** "2850.5" → 2850500000n */
export function toMicro(v: string): bigint {
  const s = v.trim();
  if (!RATE_RE.test(s)) throw new Error(`invalid rate: ${v}`);
  const [i, d = ''] = s.split('.');
  return BigInt(i) * 1_000_000n + BigInt((d + '000000').slice(0, 6));
}

/** Division entière arrondie au plus proche (demi vers le haut), opérandes positifs. */
function divRound(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d);
}

/**
 * Convertit un montant (centimes) d'une devise à l'autre au taux USD/CDF donné,
 * arrondi au centime. Même devise : montant inchangé, taux ignoré.
 */
export function convert(cents: bigint, from: Currency, to: Currency, usdCdfMicro: bigint | null): bigint {
  if (from === to) return cents;
  if (!usdCdfMicro || usdCdfMicro <= 0n) throw new Error('exchange rate required');
  if (from === 'USD' && to === 'CDF') return divRound(cents * usdCdfMicro, 1_000_000n);
  return divRound(cents * 1_000_000n, usdCdfMicro); // CDF → USD
}

export const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** Affichage français : 1 234 567,50 USD */
export function fmtMoney(cents: bigint, ccy: Currency): string {
  const s = fromCents(cents);
  const [i, d] = s.replace('-', '').split('.');
  const grouped = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${cents < 0n ? '-' : ''}${grouped},${d} ${ccy}`;
}

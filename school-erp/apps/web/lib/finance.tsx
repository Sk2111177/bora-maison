'use client';

/**
 * Types et outils partagés des pages Finances (Phase 3).
 * Les montants circulent en CHAÎNES ("1234.50") et ne sont jamais convertis
 * en nombres flottants : l'aperçu de conversion utilise des entiers (BigInt)
 * avec la même règle d'arrondi que le serveur, qui reste seul à faire foi.
 */

export type Currency = 'USD' | 'CDF';

export const METHODS: Record<string, string> = {
  cash: 'Espèces', mobile_money: 'Mobile money', bank_transfer: 'Virement', cheque: 'Chèque', other: 'Autre',
};

export interface Rate { id: string; rate_date: string; rate: string; source: string; note?: string | null; created_at?: string; created_by_name?: string | null; payment_count?: number }
export interface CurrentRate { today: string; rate: Rate | null; ageDays: number | null; usable: boolean; maxAgeDays: number; baseCurrency: Currency }

export interface Charge {
  id: string; label: string; amount: string; currency: Currency; due_date: string | null; status: 'open' | 'cancelled';
  cancel_reason: string | null; year_name: string | null; reduced: string; paid: string; balance: string;
  reductions: { id: string; amount: string; reason: string; status: string; cancel_reason: string | null; created_at: string }[];
}
export interface AccountPayment {
  id: string; receipt_no: string; paid_on: string; amount: string; currency: Currency; method: string; status: 'valid' | 'cancelled';
  cancel_reason: string | null; fx_usd_cdf: string | null; fx_rate_date: string | null; cashier: string | null;
}
export interface Totals { due: string; reduced: string; paid: string; balance: string }
export interface Account {
  student: { id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; status: string };
  charges: Charge[]; payments: AccountPayment[]; totals: Partial<Record<Currency, Totals>>;
}

export interface Payment {
  id: string; receipt_no: string; paid_on: string; amount: string; currency: Currency; method: string; reference: string | null;
  payer_name: string | null; notes: string | null; reference_currency: Currency; amount_reference: string; fx_usd_cdf: string | null;
  fx_rate_date: string | null; fx_rate_source: string | null; status: 'valid' | 'cancelled'; cancel_reason: string | null;
  cancelled_at: string | null; cancelled_by_name: string | null; verify_token: string; print_count: number; created_at: string;
  offline_captured_at?: string | null;
  cashier: string | null; student_id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null;
  class_name: string | null; school_name: string; school_address: string | null; school_phone: string | null;
  allocations: { charge_id: string; amount: string; applied_amount: string; label: string; charge_currency: Currency; balance_now: string }[];
  copy?: 'ORIGINAL' | 'DUPLICATA';
}

/** "196035.5" → "196 035,50" (espaces fines insécables, virgule décimale). */
export function fmtAmount(v: string | null | undefined): string {
  if (v == null || v === '') return '—';
  const neg = v.startsWith('-');
  const [i, d = ''] = (neg ? v.slice(1) : v).split('.');
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${neg ? '−' : ''}${int},${(d + '00').slice(0, 2)}`;
}
export const money = (v: string | null | undefined, c: string) => `${fmtAmount(v)} ${c}`;
export const fmtRate = (r: string) => {
  const [i, d = ''] = r.split('.');
  const dec = d.replace(/0+$/, '');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${dec ? `,${dec}` : ''}`;
};

/** Saisie utilisateur "1 234,5" → "1234.5" (ou null si invalide). */
export function parseAmount(input: string): string | null {
  const s = input.replace(/[\s  ]/g, '').replace(',', '.');
  return /^\d{1,16}(\.\d{1,2})?$/.test(s) && Number(s) > 0 ? s : null;
}

// --- Aperçu de conversion (mêmes règles que apps/api/src/finance/money.ts) ---
const cents = (v: string) => { const [i, d = ''] = v.split('.'); return BigInt(i) * 100n + BigInt((d + '00').slice(0, 2)); };
const micro = (v: string) => { const [i, d = ''] = v.split('.'); return BigInt(i) * 1_000_000n + BigInt((d + '000000').slice(0, 6)); };
const divRound = (n: bigint, d: bigint) => (n * 2n + d) / (2n * d);
const fromCents = (c: bigint) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;

export function convertPreview(amount: string, from: Currency, to: Currency, rate: string | null): string | null {
  if (from === to) return amount;
  if (!rate) return null;
  const c = cents(amount);
  const m = micro(rate);
  return fromCents(from === 'USD' ? divRound(c * m, 1_000_000n) : divRound(c * 1_000_000n, m));
}

export function sumAmounts(values: string[]): string {
  return fromCents(values.reduce((s, v) => s + cents(v), 0n));
}

/** Date du jour décalée de n jours (AAAA-MM-JJ), à partir d'une date serveur. */
export function shiftDay(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

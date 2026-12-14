import { fromCents, toCents } from '../finance/money.js';

/**
 * Calcul d'un bulletin de paie, en centimes (BigInt), sans accès à la base :
 * mêmes entrées → même bulletin. Le service fournit les données de la période
 * et enregistre le résultat ; la validation recalcule et compare.
 */

export interface CalcComponent { code: string; label: string; kind: 'earning' | 'deduction'; amount: string; contributable: boolean; is_tax: boolean }
export interface CalcAdjustment { kind: 'bonus' | 'absence' | 'deduction'; label: string; amount: string; contributable: boolean }
export interface CalcRule { code: string; label: string; kind: 'employee' | 'employer'; rate_percent: string; liability_account_id: string }
export interface CalcAdvance { id: string; advance_no: string; remaining: string; installment: string }
export interface CalcAccounts { salaries: string; payrollTax: string; deductions: string; advances: string }

export interface CalcLine {
  kind: 'earning' | 'deduction' | 'employer';
  source: 'component' | 'adjustment' | 'rule' | 'advance';
  code: string;
  label: string;
  base: string | null;
  rate_percent: string | null;
  amount: string;
  contributable: boolean;
  account_id: string;
  advance_id: string | null;
}

export interface CalcResult {
  gross: string; contributable: string; deductions: string; net: string; employer_cost: string; lines: CalcLine[];
}

export class PayrollCalcError extends Error {
  constructor(public readonly code: 'NEGATIVE_GROSS' | 'NEGATIVE_NET', message: string) { super(message); }
}

/** a × num / den arrondi au centime le plus proche (demi vers le haut ; a peut être négatif). */
export function prorate(a: bigint, num: number, den: number): bigint {
  if (num === den) return a;
  const n = BigInt(num);
  const d = BigInt(den);
  const neg = a < 0n;
  const abs = neg ? -a : a;
  const r = (abs * n * 2n + d) / (2n * d);
  return neg ? -r : r;
}

/** Taux en pourcentage, 4 décimales ("5.0000") → dix-millièmes de pour cent. */
export function rateE4(v: string): bigint {
  const m = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(v.trim());
  if (!m) throw new Error(`invalid rate: ${v}`);
  return BigInt(m[1]) * 10_000n + BigInt(((m[2] ?? '') + '0000').slice(0, 4));
}

/** base × taux % arrondi au centime (demi vers le haut). */
export function applyRate(base: bigint, rate: string): bigint {
  if (base <= 0n) return 0n;
  return (base * rateE4(rate) * 2n + 1_000_000n) / 2_000_000n;
}

/** Nombre de jours de [from, to] (dates AAAA-MM-JJ, bornes incluses). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function computePayslip(input: {
  employeeName: string;
  workedDays: number;
  periodDays: number;
  components: CalcComponent[];
  adjustments: CalcAdjustment[];
  rules: CalcRule[];
  advances: CalcAdvance[];
  accounts: CalcAccounts;
}): CalcResult {
  const lines: CalcLine[] = [];
  const add = (l: Omit<CalcLine, 'amount'> & { cents: bigint }) => {
    if (l.cents === 0n) return;
    const { cents, ...rest } = l;
    lines.push({ ...rest, amount: fromCents(cents) });
  };
  const { accounts: acc } = input;
  const prorata = input.workedDays !== input.periodDays;

  let gross = 0n;
  let contributable = 0n;
  // 1. Gains récurrents, au prorata des jours de présence dans le mois (embauche ou départ en cours de mois).
  for (const c of input.components.filter((x) => x.kind === 'earning')) {
    const cents = prorate(toCents(c.amount), input.workedDays, input.periodDays);
    gross += cents;
    if (c.contributable) contributable += cents;
    add({ kind: 'earning', source: 'component', code: c.code, label: prorata ? `${c.label} (${input.workedDays}/${input.periodDays} j)` : c.label,
      base: prorata ? c.amount : null, rate_percent: null, cents, contributable: c.contributable, account_id: acc.salaries, advance_id: null });
  }
  // 2. Éléments ponctuels du mois : primes (+), retenues pour absence (− sur le brut).
  for (const a of input.adjustments.filter((x) => x.kind !== 'deduction')) {
    const cents = a.kind === 'absence' ? -toCents(a.amount) : toCents(a.amount);
    gross += cents;
    if (a.contributable) contributable += cents;
    add({ kind: 'earning', source: 'adjustment', code: a.kind === 'absence' ? 'ABSENCE' : 'PRIME', label: a.label, base: null, rate_percent: null,
      cents, contributable: a.contributable, account_id: acc.salaries, advance_id: null });
  }
  if (gross < 0n) throw new PayrollCalcError('NEGATIVE_GROSS', `${input.employeeName} : les retenues pour absence dépassent le salaire du mois`);
  if (contributable < 0n) contributable = 0n;

  let deductions = 0n;
  let employer = 0n;
  // 3. Cotisations en pourcentage de la base soumise.
  for (const r of input.rules) {
    const cents = applyRate(contributable, r.rate_percent);
    if (r.kind === 'employee') deductions += cents; else employer += cents;
    add({ kind: r.kind === 'employee' ? 'deduction' : 'employer', source: 'rule', code: r.code, label: r.label, base: fromCents(contributable),
      rate_percent: r.rate_percent, cents, contributable: false, account_id: r.liability_account_id, advance_id: null });
  }
  // 4. Retenues fixes (IPR saisi, cotisations diverses) et retenues ponctuelles.
  for (const c of input.components.filter((x) => x.kind === 'deduction')) {
    const cents = toCents(c.amount);
    deductions += cents;
    add({ kind: 'deduction', source: 'component', code: c.code, label: c.label, base: null, rate_percent: null, cents, contributable: false,
      account_id: c.is_tax ? acc.payrollTax : acc.deductions, advance_id: null });
  }
  for (const a of input.adjustments.filter((x) => x.kind === 'deduction')) {
    const cents = toCents(a.amount);
    deductions += cents;
    add({ kind: 'deduction', source: 'adjustment', code: 'RETENUE', label: a.label, base: null, rate_percent: null, cents, contributable: false,
      account_id: acc.deductions, advance_id: null });
  }
  if (deductions > gross) {
    throw new PayrollCalcError('NEGATIVE_NET', `${input.employeeName} : les retenues (${fromCents(deductions)}) dépassent le brut (${fromCents(gross)})`);
  }
  // 5. Remboursement des avances : mensualité prévue, dans la limite du reste dû et du net disponible.
  for (const a of input.advances) {
    const available = gross - deductions;
    let cents = toCents(a.installment);
    const remaining = toCents(a.remaining);
    if (remaining < cents) cents = remaining;
    if (available < cents) cents = available;
    if (cents <= 0n) continue;
    deductions += cents;
    add({ kind: 'deduction', source: 'advance', code: 'AVANCE', label: `Remboursement avance ${a.advance_no}`, base: null, rate_percent: null,
      cents, contributable: false, account_id: acc.advances, advance_id: a.id });
  }
  return {
    gross: fromCents(gross), contributable: fromCents(contributable), deductions: fromCents(deductions),
    net: fromCents(gross - deductions), employer_cost: fromCents(employer), lines,
  };
}

'use client';

/**
 * Types et libellés des pages Personnel et Paie (Phase 5).
 * Montants en chaînes, jamais en flottants ; chaque bulletin est dans la
 * devise de paie de l'employé, les totaux restent séparés par devise.
 */
import type { Currency } from './finance';

export const DEPARTMENTS: Record<string, string> = { teaching: 'Enseignant', administration: 'Administration', support: "Personnel d'appui" };
export const CONTRACTS: Record<string, string> = { cdi: 'CDI', cdd: 'CDD', part_time: 'Temps partiel', temporary: 'Temporaire / vacataire' };
export const EMPLOYEE_STATUS: Record<string, string> = { active: 'Actif', suspended: 'Suspendu', left: 'Sorti' };
export const PAY_METHODS: Record<string, string> = { cash: 'Espèces', bank_transfer: 'Virement bancaire', mobile_money: 'Mobile money' };
export const RUN_STATUS: Record<string, string> = { draft: 'Brouillon', validated: 'Validée', cancelled: 'Annulée' };
export const ADJ_KINDS: Record<string, string> = { bonus: 'Prime / gain ponctuel', absence: 'Retenue pour absence', deduction: 'Autre retenue' };
export const LINE_KINDS: Record<string, string> = { earning: 'Gain', deduction: 'Retenue', employer: 'Charge patronale' };

export const employeeTone = (s: string) => (s === 'active' ? 'green' : s === 'suspended' ? 'amber' : 'slate') as 'green';
export const runTone = (s: string) => (s === 'validated' ? 'green' : s === 'draft' ? 'amber' : 'red') as 'green';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export function fmtPeriod(p: string) {
  const [y, m] = p.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export interface Employee {
  id: string; employee_no: string; last_name: string; post_name: string | null; first_name: string | null; gender: 'M' | 'F';
  birth_date: string | null; phone: string | null; email: string | null; address: string | null; national_id: string | null;
  social_security_no: string | null; job_title: string; department: string; contract_type: string; hire_date: string; contract_end: string | null;
  pay_currency: Currency; payment_method: string; payment_account: string | null; user_id: string | null; user_name: string | null; user_email: string | null;
  status: 'active' | 'suspended' | 'left'; end_date: string | null; end_reason: string | null; notes: string | null;
}
export interface PayComponent {
  id: string; code: string; label: string; kind: 'earning' | 'deduction'; amount: string; currency: Currency; contributable: boolean; is_tax: boolean;
  effective_from: string; effective_to: string | null; created_by_name: string | null;
}
export interface Advance {
  id: string; advance_no: string; granted_on: string; amount: string; currency: Currency; installment: string; reason: string; status: 'valid' | 'cancelled';
  remaining: string; recovered: string; treasury_code: string; treasury_name: string; cancel_reason: string | null;
  employee_id?: string; employee_no?: string; last_name?: string; post_name?: string | null; first_name?: string | null; created_by_name?: string | null;
}
export interface EmployeePayslip {
  id: string; run_id: string; period: string; label: string; run_status: string; currency: Currency; gross: string; deductions: string; net: string;
  employer_cost: string; worked_days: number; period_days: number; paid: boolean;
}
export interface EmployeeDetail {
  employee: Employee;
  pay: { components: PayComponent[]; advances: Advance[]; payslips: EmployeePayslip[] } | null;
}
export interface RunTotals { currency: Currency; gross: string; net: string; employer_cost: string; paid?: string; deductions?: string; payslips?: number }
export interface RunRow {
  id: string; period: string; label: string; status: string; created_at: string; validated_at: string | null; entry_date: string | null;
  cancel_reason: string | null; created_by_name: string | null; validated_by_name: string | null; payslips: number; totals: RunTotals[];
}
export interface Snapshot {
  employee_no: string; name: string; job_title: string; department: string; contract_type: string; hire_date: string; end_date: string | null;
  payment_method: string; payment_account: string | null; social_security_no: string | null; national_id: string | null;
}
export interface Payslip {
  id: string; employee_id: string; snapshot: Snapshot; currency: Currency; worked_days: number; period_days: number; gross: string;
  contributable: string; deductions: string; net: string; employer_cost: string; payment_id: string | null;
}
export interface RunDetail {
  run: {
    id: string; period: string; label: string; status: string; created_by: string; created_at: string; computed_at: string; validated_by: string | null;
    validated_at: string | null; entry_date: string | null; fx_usd_cdf: string | null; fx_rate_date: string | null; cancel_reason: string | null;
    cancelled_at: string | null; created_by_name: string | null; validated_by_name: string | null; cancelled_by_name: string | null;
    entry_no: string | null; reversal_entry_no: string | null;
  };
  payslips: Payslip[];
  totals: (RunTotals & { deductions: string; payslips: number })[];
  adjustments: { id: string; employee_id: string; kind: string; label: string; amount: string; contributable: boolean; employee_no: string; last_name: string; first_name: string | null; pay_currency: Currency }[];
  payments: { id: string; paid_on: string; amount: string; currency: Currency; status: string; cancel_reason: string | null; treasury_code: string; treasury_name: string; created_by_name: string | null; payslips: number; entry_no: string | null }[];
  contributions: { code: string; label: string; kind: string; currency: Currency; rate_percent: string | null; base: string | null; amount: string }[];
}
export interface Rule {
  id: string; code: string; label: string; kind: 'employee' | 'employer'; rate_percent: string; is_active: boolean; liability_account_id: string;
  account_code: string; account_name: string;
}
export interface TreasuryOption { id: string; code: string; name: string; currency: Currency; treasury_kind: string }

/** "5.0000" → "5" ; "0.2000" → "0,2". */
export const fmtPercent = (v: string) => `${String(Number(v)).replace('.', ',')} %`;

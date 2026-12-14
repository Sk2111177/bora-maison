'use client';

/**
 * Types et libellés partagés des pages Comptabilité, Trésorerie, Dépenses (Phase 4).
 * Montants en chaînes, jamais en flottants. Les états comptables sont en
 * devise de référence de l'école ; les caisses gardent leur propre devise.
 */
import type { Currency } from './finance';

export type TreasuryKind = 'cash' | 'bank' | 'mobile_money';
export const TREASURY_KINDS: Record<TreasuryKind, string> = { cash: 'Caisse', bank: 'Banque', mobile_money: 'Mobile money' };
export const ACCOUNT_KINDS: Record<string, string> = {
  asset: 'Actif', liability: 'Passif', equity: 'Capitaux', income: 'Produit', expense: 'Charge',
};
export const JOURNALS: Record<string, string> = { CA: 'Caisse', BQ: 'Banque', MM: 'Mobile money', VI: 'Virements', OD: 'Opérations diverses', PA: 'Paie' };
export const SOURCES: Record<string, string> = {
  payment: 'Encaissement', payment_cancel: 'Annulation encaissement', expense: 'Dépense', expense_cancel: 'Annulation dépense',
  transfer: 'Virement', transfer_cancel: 'Annulation virement', cash_count: 'Arrêté de caisse', manual: 'Écriture manuelle',
  manual_reversal: 'Contre-passation', payroll: 'Paie', payroll_cancel: 'Annulation paie', payroll_payment: 'Versement salaires',
  payroll_payment_cancel: 'Annulation versement salaires', advance: 'Avance sur salaire', advance_cancel: 'Annulation avance',
};
export const SYSTEM_ROLES: Record<string, string> = {
  fees_income: 'Produits scolaires (par défaut)', fx_gain: 'Gains de change', fx_loss: 'Pertes de change',
  cash_over: 'Excédents de caisse', cash_short: 'Manquants de caisse',
  salaries: 'Salaires bruts', social_charges: 'Charges sociales patronales', payroll_payable: 'Salaires nets dus',
  staff_advances: 'Avances au personnel', payroll_deductions: 'Retenues sur salaires', payroll_tax: 'Impôt retenu (IPR)',
};
export const EXPENSE_STATUS: Record<string, string> = { pending: 'En attente', validated: 'Validée', rejected: 'Rejetée', cancelled: 'Annulée' };
export const expenseTone = (s: string) => (s === 'validated' ? 'green' : s === 'pending' ? 'amber' : s === 'cancelled' ? 'red' : 'slate') as 'green';

export interface LedgerAccount {
  id: string; code: string; name: string; class: number; kind: string; treasury_kind: TreasuryKind | null; currency: Currency | null;
  system_role: string | null; is_default_treasury: boolean; is_active: boolean; debit_base: string; credit_base: string;
  balance_native: string | null; line_count: number;
}

export interface TreasuryAccount {
  id: string; code: string; name: string; currency: Currency; treasury_kind: TreasuryKind; is_default_treasury: boolean; is_active: boolean;
  balance: string; in_today: string; out_today: string; last_count_at: string | null;
}

export interface EntryLine {
  line_no: number; label: string | null; debit: string; credit: string; currency: Currency; fx_usd_cdf: string | null;
  debit_base: string; credit_base: string; account_id: string; account_code: string; account_name: string;
}
export interface Entry {
  id: string; entry_no: string; entry_date: string; journal: string; label: string; base_currency: Currency; source_type: string;
  source_id: string | null; reversal_of: string | null; reversal_of_no: string | null; reversed_by_no: string | null; reason: string | null;
  created_at: string; created_by_name: string | null; lines: EntryLine[];
}

export interface Expense {
  id: string; expense_no: string; expense_date: string; amount: string; currency: Currency; beneficiary: string; reference: string | null;
  description: string; status: string; created_at: string; decided_at: string | null; decision_note: string | null; amount_base: string | null;
  reference_currency: Currency | null; fx_usd_cdf: string | null; cancel_reason: string | null; cancelled_at: string | null;
  requested_by: string; decided_by: string | null; account_id: string; account_code: string; account_name: string;
  treasury_account_id: string; treasury_code: string; treasury_name: string; requested_by_name: string | null;
  decided_by_name: string | null; cancelled_by_name: string | null;
}

/** Premier jour du mois / de l'année d'une date AAAA-MM-JJ. */
export const monthStart = (d: string) => `${d.slice(0, 8)}01`;
export const yearStart = (d: string) => `${d.slice(0, 4)}-01-01`;

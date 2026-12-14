import { BadRequestException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { notFound, one, requireReason } from '../academics/shared.js';
import { fromCents, toCents, type Currency } from '../finance/money.js';
import { schoolToday } from '../finance/rates.service.js';
import { baseCurrency, buildLines, conflict, createEntry, opDate, reverseEntry, signedCents } from './ledger.js';

export const JOURNALS: Record<string, string> = { CA: 'Caisse', BQ: 'Banque', MM: 'Mobile money', VI: 'Virements', OD: 'Opérations diverses' };
export const SOURCE_LABELS: Record<string, string> = {
  payment: 'Encaissement', payment_cancel: 'Annulation encaissement', expense: 'Dépense', expense_cancel: 'Annulation dépense',
  transfer: 'Virement', transfer_cancel: 'Annulation virement', cash_count: 'Arrêté de caisse', manual: 'Écriture manuelle',
  manual_reversal: 'Contre-passation', payroll: 'Paie', payroll_cancel: 'Annulation paie', payroll_payment: 'Versement salaires',
  payroll_payment_cancel: 'Annulation versement salaires', advance: 'Avance sur salaire', advance_cancel: 'Annulation avance',
};

export interface AccountInput {
  code: string;
  name: string;
  kind: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  treasuryKind?: 'cash' | 'bank' | 'mobile_money' | null;
  currency?: Currency | null;
}

export interface ManualEntryInput {
  entryDate?: string;
  label: string;
  currency: Currency;
  lines: { accountId: string; debit?: string; credit?: string; label?: string | null }[];
}

interface Period { from: string; to: string }

/**
 * Comptabilité générale : plan comptable, journal, grand livre, balance,
 * compte de résultat, écritures manuelles et clôture des périodes.
 * Les montants des états sont en devise de référence de l'école
 * (contre-valeurs figées au taux de chaque opération) ; les comptes de
 * trésorerie gardent en plus leur solde dans leur propre devise.
 */
@Injectable()
export class AccountingService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  private async period(c: DbClient, q: Partial<Period>): Promise<Period> {
    const today = await schoolToday(c);
    const to = q.to ?? today;
    const from = q.from ?? `${to.slice(0, 4)}-01-01`;
    if (to < from) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Période invalide' });
    return { from, to };
  }

  // ---------------- Plan comptable ----------------

  accounts(ctx: RequestContext) {
    return this.tx(ctx, async (c) => ({
      baseCurrency: await baseCurrency(c),
      accounts: (await c.query(
        `SELECT a.id, a.code, a.name, a.class, a.kind, a.treasury_kind, a.currency, a.system_role, a.is_default_treasury, a.is_active,
                coalesce(sum(l.debit_base), 0.00)::text AS debit_base, coalesce(sum(l.credit_base), 0.00)::text AS credit_base,
                CASE WHEN a.currency IS NOT NULL THEN (coalesce(sum(l.debit), 0.00) - coalesce(sum(l.credit), 0.00))::text END AS balance_native,
                count(l.id)::int AS line_count
           FROM ledger_accounts a LEFT JOIN journal_lines l ON l.account_id = a.id
          GROUP BY a.id ORDER BY a.code`)).rows,
    }));
  }

  createAccount(ctx: RequestContext, x: AccountInput) {
    return this.tx(ctx, async (c) => {
      const cls = x.code[0];
      const expected: Record<string, string> = { '5': 'asset', '6': 'expense', '7': 'income' };
      if (expected[cls] && expected[cls] !== x.kind) {
        throw new BadRequestException({ code: 'KIND_MISMATCH', message: `Un compte de classe ${cls} doit être de nature « ${expected[cls]} »` });
      }
      if (x.treasuryKind && (!x.currency || cls !== '5')) {
        throw new BadRequestException({ code: 'TREASURY_INVALID', message: 'Une caisse ou un compte de trésorerie est en classe 5 avec une devise' });
      }
      if (cls === '5' && x.kind === 'asset' && !x.treasuryKind && x.currency) {
        throw new BadRequestException({ code: 'TREASURY_INVALID', message: 'Précisez le type de trésorerie (caisse, banque, mobile money)' });
      }
      const row = (await c.query(
        `INSERT INTO ledger_accounts(tenant_id, code, name, kind, treasury_kind, currency)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING id, code, name, kind, treasury_kind, currency`,
        [x.code, x.name, x.kind, x.treasuryKind ?? null, x.treasuryKind ? x.currency : null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.account.created', entityType: 'ledger_account', entityId: row.id, details: { ...x } });
      return row;
    });
  }

  updateAccount(ctx: RequestContext, id: string, x: { name?: string; isActive?: boolean; isDefaultTreasury?: boolean }) {
    return this.tx(ctx, async (c) => {
      const a = await one(c, `SELECT * FROM ledger_accounts WHERE id = $1 FOR UPDATE`, [id], 'Compte');
      if (x.isActive === false && a.system_role) throw conflict('SYSTEM_ACCOUNT', 'Ce compte est utilisé automatiquement et ne peut pas être désactivé');
      if (x.isDefaultTreasury !== undefined && !a.treasury_kind) throw new BadRequestException({ code: 'NOT_TREASURY', message: "Ce compte n'est pas un compte de trésorerie" });
      if (x.isDefaultTreasury) {
        await c.query(`UPDATE ledger_accounts SET is_default_treasury = false WHERE treasury_kind = $1 AND currency = $2 AND id <> $3 AND is_default_treasury`,
          [a.treasury_kind, a.currency, id]);
      }
      const row = (await c.query(
        `UPDATE ledger_accounts SET name = coalesce($2, name), is_active = coalesce($3, is_active), is_default_treasury = coalesce($4, is_default_treasury)
          WHERE id = $1 RETURNING id, code, name, is_active, is_default_treasury`,
        [id, x.name ?? null, x.isActive ?? null, x.isDefaultTreasury ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.account.updated', entityType: 'ledger_account', entityId: id, details: { code: a.code, ...x } });
      return row;
    });
  }

  // ---------------- Journal ----------------

  private async entriesWithLines(c: DbClient, where: string, params: unknown[], limit = 1000) {
    const entries = (await c.query(
      `SELECT e.id, e.entry_no, e.entry_date, e.journal, e.label, e.base_currency, e.source_type, e.source_id, e.reversal_of, e.reason,
              e.created_at, u.full_name AS created_by_name, ro.entry_no AS reversal_of_no,
              (SELECT r.entry_no FROM journal_entries r WHERE r.reversal_of = e.id) AS reversed_by_no
         FROM journal_entries e LEFT JOIN users u ON u.id = e.created_by LEFT JOIN journal_entries ro ON ro.id = e.reversal_of
        WHERE ${where} ORDER BY e.entry_date, e.entry_no LIMIT ${limit}`, params)).rows;
    if (!entries.length) return [];
    const lines = (await c.query(
      `SELECT l.entry_id, l.line_no, l.label, l.debit::text AS debit, l.credit::text AS credit, l.currency, l.fx_usd_cdf::text AS fx_usd_cdf,
              l.debit_base::text AS debit_base, l.credit_base::text AS credit_base, a.id AS account_id, a.code AS account_code, a.name AS account_name
         FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id
        WHERE l.entry_id = ANY($1) ORDER BY l.entry_id, l.line_no`, [entries.map((e) => e.id)])).rows;
    const by = new Map<string, unknown[]>();
    for (const l of lines) (by.get(l.entry_id) ?? by.set(l.entry_id, []).get(l.entry_id)!).push(l);
    return entries.map((e) => ({ ...e, lines: by.get(e.id) ?? [] }));
  }

  journal(ctx: RequestContext, q: Partial<Period> & { journal?: string; search?: string }) {
    return this.tx(ctx, async (c) => {
      const p = await this.period(c, q);
      const entries = await this.entriesWithLines(c,
        `e.entry_date BETWEEN $1 AND $2 AND ($3::text IS NULL OR e.journal = $3)
         AND ($4::text IS NULL OR e.label ILIKE '%' || $4 || '%' OR e.entry_no = $4)`,
        [p.from, p.to, q.journal ?? null, q.search ?? null]);
      let d = 0n;
      let cr = 0n;
      for (const e of entries) for (const l of e.lines as { debit_base: string; credit_base: string }[]) { d += toCents(l.debit_base); cr += toCents(l.credit_base); }
      return { ...p, baseCurrency: await baseCurrency(c), entries, totals: { debit: fromCents(d), credit: fromCents(cr) }, truncated: entries.length >= 1000 };
    });
  }

  entry(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const [e] = await this.entriesWithLines(c, `e.id = $1`, [id]);
      if (!e) throw notFound('Écriture');
      return e;
    });
  }

  async journalCsv(ctx: RequestContext, q: Partial<Period> & { journal?: string }) {
    const r = await this.journal(ctx, q);
    const rows: unknown[][] = [];
    for (const e of r.entries) {
      for (const l of e.lines as any[]) {
        rows.push([e.entry_no, e.entry_date, e.journal, e.label, l.account_code, l.account_name, l.label ?? '', l.debit, l.credit, l.currency,
          l.fx_usd_cdf ?? '', l.debit_base, l.credit_base, r.baseCurrency, SOURCE_LABELS[e.source_type]]);
      }
    }
    return {
      filename: `journal-${r.from}-${r.to}.csv`,
      csv: toCsv(['N° écriture', 'Date', 'Journal', 'Libellé', 'Compte', 'Intitulé', 'Libellé ligne', 'Débit', 'Crédit', 'Devise', 'Taux USD/CDF',
        'Débit (réf.)', 'Crédit (réf.)', 'Devise réf.', 'Origine'], rows),
    };
  }

  // ---------------- Grand livre ----------------

  ledger(ctx: RequestContext, accountId: string, q: Partial<Period>) {
    return this.tx(ctx, async (c) => {
      const p = await this.period(c, q);
      const a = await one(c, `SELECT id, code, name, kind, currency, treasury_kind FROM ledger_accounts WHERE id = $1`, [accountId], 'Compte');
      const o = (await c.query(
        `SELECT (coalesce(sum(l.debit_base), 0.00) - coalesce(sum(l.credit_base), 0.00))::text AS base,
                (coalesce(sum(l.debit), 0.00) - coalesce(sum(l.credit), 0.00))::text AS native
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_id = $1 AND e.entry_date < $2`, [accountId, p.from])).rows[0];
      const rows = (await c.query(
        `SELECT e.id AS entry_id, e.entry_no, e.entry_date, e.journal, e.label AS entry_label, e.source_type, l.label,
                l.debit::text AS debit, l.credit::text AS credit, l.currency, l.fx_usd_cdf::text AS fx_usd_cdf,
                l.debit_base::text AS debit_base, l.credit_base::text AS credit_base
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE l.account_id = $1 AND e.entry_date BETWEEN $2 AND $3 ORDER BY e.entry_date, e.entry_no, l.line_no LIMIT 5000`,
        [accountId, p.from, p.to])).rows;
      let run = signedCents(o.base);
      let runN = signedCents(o.native);
      let d = 0n;
      let cr = 0n;
      for (const r of rows) {
        d += toCents(r.debit_base);
        cr += toCents(r.credit_base);
        run += toCents(r.debit_base) - toCents(r.credit_base);
        r.balance_base = fromCents(run);
        if (a.currency) { runN += toCents(r.debit) - toCents(r.credit); r.balance_native = fromCents(runN); }
      }
      return {
        ...p, account: a, baseCurrency: await baseCurrency(c), rows,
        opening: { base: fromCents(signedCents(o.base)), native: a.currency ? fromCents(signedCents(o.native)) : null },
        totals: { debit: fromCents(d), credit: fromCents(cr) },
        closing: { base: fromCents(run), native: a.currency ? fromCents(runN) : null },
      };
    });
  }

  // ---------------- Balance ----------------

  balance(ctx: RequestContext, q: Partial<Period>) {
    return this.tx(ctx, async (c) => {
      const p = await this.period(c, q);
      const rows = (await c.query(
        `SELECT a.id, a.code, a.name, a.class, a.kind, a.currency,
                coalesce(sum(l.debit_base - l.credit_base) FILTER (WHERE e.entry_date < $1), 0.00)::text AS opening,
                coalesce(sum(l.debit_base) FILTER (WHERE e.entry_date BETWEEN $1 AND $2), 0.00)::text AS debit,
                coalesce(sum(l.credit_base) FILTER (WHERE e.entry_date BETWEEN $1 AND $2), 0.00)::text AS credit,
                coalesce(sum(l.debit_base - l.credit_base) FILTER (WHERE e.entry_date <= $2), 0.00)::text AS closing
           FROM ledger_accounts a
           JOIN journal_lines l ON l.account_id = a.id
           JOIN journal_entries e ON e.id = l.entry_id
          WHERE e.entry_date <= $2
          GROUP BY a.id ORDER BY a.code`, [p.from, p.to])).rows;
      let d = 0n;
      let cr = 0n;
      let closeD = 0n;
      let closeC = 0n;
      for (const r of rows) {
        d += toCents(r.debit);
        cr += toCents(r.credit);
        const cl = signedCents(r.closing);
        if (cl > 0n) closeD += cl; else closeC -= cl;
      }
      return { ...p, baseCurrency: await baseCurrency(c), rows,
        totals: { debit: fromCents(d), credit: fromCents(cr), closingDebit: fromCents(closeD), closingCredit: fromCents(closeC) },
        balanced: d === cr && closeD === closeC };
    });
  }

  async balanceCsv(ctx: RequestContext, q: Partial<Period>) {
    const r = await this.balance(ctx, q);
    const split = (v: string) => { const s = signedCents(v); return s >= 0n ? [fromCents(s), ''] : ['', fromCents(-s)]; };
    return {
      filename: `balance-${r.from}-${r.to}.csv`,
      csv: toCsv(['Compte', 'Intitulé', 'Solde initial débit', 'Solde initial crédit', 'Mouvements débit', 'Mouvements crédit', 'Solde final débit', 'Solde final crédit', 'Devise réf.'],
        r.rows.map((x) => [x.code, x.name, ...split(x.opening), x.debit, x.credit, ...split(x.closing), r.baseCurrency])),
    };
  }

  // ---------------- Compte de résultat ----------------

  incomeStatement(ctx: RequestContext, q: Partial<Period>) {
    return this.tx(ctx, async (c) => {
      const p = await this.period(c, q);
      const rows = (await c.query(
        `SELECT a.id, a.code, a.name, a.kind,
                (coalesce(sum(l.credit_base), 0.00) - coalesce(sum(l.debit_base), 0.00))::text AS net
           FROM ledger_accounts a
           JOIN journal_lines l ON l.account_id = a.id
           JOIN journal_entries e ON e.id = l.entry_id
          WHERE a.kind IN ('income', 'expense') AND e.entry_date BETWEEN $1 AND $2
          GROUP BY a.id ORDER BY a.code`, [p.from, p.to])).rows;
      const income = rows.filter((r) => r.kind === 'income').map((r) => ({ ...r, amount: r.net }));
      const expense = rows.filter((r) => r.kind === 'expense').map((r) => ({ ...r, amount: fromCents(-signedCents(r.net)) }));
      const ti = income.reduce<bigint>((s, r) => s + signedCents(r.amount), 0n);
      const te = expense.reduce<bigint>((s, r) => s + signedCents(r.amount), 0n);
      // Série mensuelle produits / charges (12 derniers mois de la période).
      const monthly = (await c.query(
        `SELECT to_char(date_trunc('month', e.entry_date), 'YYYY-MM') AS month,
                coalesce(sum(l.credit_base - l.debit_base) FILTER (WHERE a.kind = 'income'), 0.00)::text AS income,
                coalesce(sum(l.debit_base - l.credit_base) FILTER (WHERE a.kind = 'expense'), 0.00)::text AS expense
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN ledger_accounts a ON a.id = l.account_id
          WHERE a.kind IN ('income', 'expense') AND e.entry_date BETWEEN greatest($1::date, ($2::date - interval '11 months')::date) AND $2
          GROUP BY 1 ORDER BY 1`, [p.from, p.to])).rows;
      return { ...p, baseCurrency: await baseCurrency(c), income, expense,
        totals: { income: fromCents(ti), expense: fromCents(te), result: fromCents(ti - te) }, monthly };
    });
  }

  // ---------------- Écritures manuelles (OD) ----------------

  manualEntry(ctx: RequestContext, x: ManualEntryInput) {
    return this.tx(ctx, async (c) => {
      const date = await opDate(c, x.entryDate);
      if (x.lines.length < 2) throw new BadRequestException({ code: 'UNBALANCED', message: 'Une écriture comporte au moins deux lignes' });
      let d = 0n;
      let cr = 0n;
      const lines = x.lines.map((l) => {
        const debit = l.debit ? toCents(l.debit) : 0n;
        const credit = l.credit ? toCents(l.credit) : 0n;
        if ((debit > 0n) === (credit > 0n)) throw new BadRequestException({ code: 'LINE_INVALID', message: 'Chaque ligne a soit un débit, soit un crédit' });
        d += debit;
        cr += credit;
        return { accountId: l.accountId, label: l.label ?? null, debit, credit, currency: x.currency };
      });
      if (d !== cr) {
        throw new BadRequestException({ code: 'UNBALANCED', message: `Écriture déséquilibrée : débit ${fromCents(d)} ≠ crédit ${fromCents(cr)} ${x.currency}` });
      }
      const ids = [...new Set(lines.map((l) => l.accountId))];
      const accs = (await c.query(`SELECT id, code, is_active, currency FROM ledger_accounts WHERE id = ANY($1)`, [ids])).rows;
      if (accs.length !== ids.length) throw new BadRequestException({ code: 'INVALID_REFERENCE', message: 'Compte introuvable' });
      const bad = accs.find((a) => !a.is_active || (a.currency && a.currency !== x.currency));
      if (bad) {
        throw new BadRequestException({ code: 'ACCOUNT_INVALID', message: bad.is_active ? `Le compte ${bad.code} est en ${bad.currency}` : `Le compte ${bad.code} est désactivé` });
      }
      const built = await buildLines(c, date, lines);
      const id = await createEntry(c, ctx.userId, { date, journal: 'OD', label: x.label, sourceType: 'manual', sourceId: null, lines: built.lines });
      await audit(c, ctx, { action: 'school.entry.created', entityType: 'journal_entry', entityId: id,
        details: { label: x.label, date, currency: x.currency, total: fromCents(d) } });
      const [e] = await this.entriesWithLines(c, `e.id = $1`, [id]);
      return e;
    });
  }

  /** Contre-passation d'une écriture manuelle. Les écritures générées se corrigent depuis leur origine. */
  reverse(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const e = await one(c, `SELECT id, entry_no, source_type FROM journal_entries WHERE id = $1`, [id], 'Écriture');
      if (e.source_type !== 'manual') {
        throw conflict('SOURCE_MANAGED', `Cette écriture provient d'une opération (${SOURCE_LABELS[e.source_type]}) : annulez l'opération elle-même.`);
      }
      await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7))`, [id]);
      if ((await c.query(`SELECT 1 FROM journal_entries WHERE reversal_of = $1`, [id])).rowCount) {
        throw conflict('ALREADY_REVERSED', 'Cette écriture a déjà été contre-passée');
      }
      const rid = await reverseEntry(c, ctx.userId, id, 'manual_reversal', null, reason);
      await audit(c, ctx, { action: 'school.entry.reversed', entityType: 'journal_entry', entityId: id, reason, details: { entry_no: e.entry_no, reversal_id: rid } });
      const [r] = await this.entriesWithLines(c, `e.id = $1`, [rid]);
      return r;
    });
  }

  // ---------------- Clôture ----------------

  settings(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT s.locked_until, s.updated_at, u.full_name AS updated_by_name, t.base_currency,
              (SELECT min(entry_date) FROM journal_entries) AS first_entry, (SELECT max(entry_date) FROM journal_entries) AS last_entry
         FROM tenants t LEFT JOIN accounting_settings s ON s.tenant_id = t.id LEFT JOIN users u ON u.id = s.updated_by
        WHERE t.id = app_tenant_id()`)).rows[0]);
  }

  /**
   * Clôture jusqu'à une date (incluse) : plus aucune écriture datée de cette
   * période, y compris encaissements, dépenses et annulations. Irréversible
   * depuis l'application : la date ne peut qu'avancer.
   */
  lock(ctx: RequestContext, lockedUntil: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      if (lockedUntil >= today) throw new BadRequestException({ code: 'LOCK_TOO_LATE', message: 'On ne peut clôturer que des jours passés' });
      const cur = (await c.query(`SELECT locked_until FROM accounting_settings WHERE tenant_id = app_tenant_id() FOR UPDATE`)).rows[0];
      if (cur?.locked_until && lockedUntil <= cur.locked_until) {
        throw conflict('LOCK_BACKWARDS', `La comptabilité est déjà clôturée jusqu'au ${cur.locked_until} : une clôture ne peut pas être annulée.`);
      }
      const pending = (await c.query(`SELECT count(*)::int AS n FROM expenses WHERE status = 'pending' AND expense_date <= $1`, [lockedUntil])).rows[0].n;
      if (pending) throw conflict('PENDING_EXPENSES', `${pending} dépense(s) en attente datée(s) de cette période : validez-les ou rejetez-les d'abord.`);
      await c.query(
        `INSERT INTO accounting_settings(tenant_id, locked_until, updated_by, updated_at) VALUES (app_tenant_id(), $1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET locked_until = EXCLUDED.locked_until, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [lockedUntil, ctx.userId]);
      await audit(c, ctx, { action: 'school.accounting.locked', entityType: 'accounting_settings', reason,
        details: { locked_until: lockedUntil, previous: cur?.locked_until ?? null } });
      return { locked_until: lockedUntil };
    });
  }
}

import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';
import { fromCents, toCents, type Currency } from '../finance/money.js';
import { requireRate, schoolToday } from '../finance/rates.service.js';
import {
  baseCurrency, buildLines, conflict, createEntry, entryOf, JOURNAL_OF, lockTreasury, opDate, requireFunds, reverseEntry, roleAccount,
  type LineInput,
} from '../accounting/ledger.js';
import { computePayslip, daysBetween, PayrollCalcError, type CalcAccounts, type CalcResult } from './payroll-calc.js';

export const RUN_STATUS: Record<string, string> = { draft: 'Brouillon', validated: 'Validée', cancelled: 'Annulée' };

/** Taux indicatifs proposés au chargement : à vérifier par l'école avant la première paie. */
export const SUGGESTED_RULES = [
  { code: 'CNSS_SAL', label: 'CNSS — part salariale', kind: 'employee', rate: '5', account: '431' },
  { code: 'CNSS_PAT', label: 'CNSS — part patronale', kind: 'employer', rate: '13', account: '431' },
  { code: 'INPP', label: 'INPP — formation professionnelle', kind: 'employer', rate: '1', account: '433' },
  { code: 'ONEM', label: 'ONEM — emploi', kind: 'employer', rate: '0.2', account: '433' },
] as const;

export interface RuleInput { code: string; label: string; kind: 'employee' | 'employer'; ratePercent: string; liabilityAccountId: string }
export interface AdvanceInput { employeeId: string; grantedOn?: string; amount: string; installment: string; treasuryAccountId: string; reason: string; clientRef?: string }
export interface PayInput { treasuryAccountId: string; paidOn?: string; payslipIds?: string[]; clientRef?: string }
export interface AdjustmentInput { employeeId: string; kind: 'bonus' | 'absence' | 'deduction'; label: string; amount: string; contributable?: boolean }

interface PlannedSlip { employee: Record<string, any>; workedDays: number; periodDays: number; result: CalcResult }

const lastDay = (period: string) => `SELECT (($1::date + interval '1 month') - interval '1 day')::date::text AS d`;

/**
 * Paie mensuelle : préparation (calcul des bulletins) par une personne,
 * validation par une autre, qui passe l'écriture de charges ; versement des
 * nets depuis une caisse ou un compte ; avances sur salaire récupérées par
 * retenue. Tout est en devise de paie de chaque employé, jamais mélangé.
 */
@Injectable()
export class PayrollService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  // ---------------- Règles de cotisation ----------------

  rules(ctx: RequestContext) {
    return this.tx(ctx, async (c) => ({
      rules: (await c.query(
        `SELECT r.id, r.code, r.label, r.kind, r.rate_percent::text AS rate_percent, r.is_active, a.id AS liability_account_id,
                a.code AS account_code, a.name AS account_name
           FROM payroll_rules r JOIN ledger_accounts a ON a.id = r.liability_account_id ORDER BY r.kind, r.code`)).rows,
      liabilityAccounts: (await c.query(
        `SELECT id, code, name FROM ledger_accounts WHERE kind = 'liability' AND is_active ORDER BY code`)).rows,
    }));
  }

  private async liability(c: DbClient, id: string) {
    const a = await one(c, `SELECT kind, is_active FROM ledger_accounts WHERE id = $1`, [id], 'Compte');
    if (a.kind !== 'liability' || !a.is_active) {
      throw new BadRequestException({ code: 'INVALID_ACCOUNT', message: 'Choisissez un compte de dettes (organisme social, État) actif' });
    }
  }

  createRule(ctx: RequestContext, x: RuleInput) {
    return this.tx(ctx, async (c) => {
      await this.liability(c, x.liabilityAccountId);
      const exists = (await c.query(`SELECT 1 FROM payroll_rules WHERE code = $1`, [x.code])).rows[0];
      if (exists) throw conflict('RULE_EXISTS', `Le code ${x.code} existe déjà`);
      const row = (await c.query(
        `INSERT INTO payroll_rules(tenant_id, code, label, kind, rate_percent, liability_account_id)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING id`, [x.code, x.label, x.kind, x.ratePercent, x.liabilityAccountId])).rows[0];
      await audit(c, ctx, { action: 'school.payroll.rule_created', entityType: 'payroll_rule', entityId: row.id,
        details: { code: x.code, kind: x.kind, rate_percent: x.ratePercent } });
      return { id: row.id };
    });
  }

  /** Un changement de taux ne s'applique qu'aux paies calculées ensuite ; les bulletins validés gardent leur taux. */
  updateRule(ctx: RequestContext, id: string, x: { label?: string; ratePercent?: string; liabilityAccountId?: string; isActive?: boolean }) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT code, label, rate_percent::text AS rate_percent, is_active FROM payroll_rules WHERE id = $1 FOR UPDATE`, [id], 'Règle');
      if (x.liabilityAccountId) await this.liability(c, x.liabilityAccountId);
      await c.query(
        `UPDATE payroll_rules SET label = coalesce($2, label), rate_percent = coalesce($3::numeric, rate_percent),
                liability_account_id = coalesce($4, liability_account_id), is_active = coalesce($5, is_active) WHERE id = $1`,
        [id, x.label ?? null, x.ratePercent ?? null, x.liabilityAccountId ?? null, x.isActive ?? null]);
      await audit(c, ctx, { action: 'school.payroll.rule_updated', entityType: 'payroll_rule', entityId: id,
        details: { code: before.code, before: { rate_percent: before.rate_percent, is_active: before.is_active }, after: x } });
      return { id };
    });
  }

  loadSuggestedRules(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      await c.query(`SELECT app_seed_payroll_accounts(app_tenant_id())`);
      let created = 0;
      for (const r of SUGGESTED_RULES) {
        const acc = (await c.query(`SELECT id FROM ledger_accounts WHERE code = $1`, [r.account])).rows[0];
        if (!acc) continue;
        const res = await c.query(
          `INSERT INTO payroll_rules(tenant_id, code, label, kind, rate_percent, liability_account_id)
           VALUES (app_tenant_id(), $1, $2, $3, $4, $5) ON CONFLICT (tenant_id, code) DO NOTHING`, [r.code, r.label, r.kind, r.rate, acc.id]);
        created += res.rowCount ?? 0;
      }
      await audit(c, ctx, { action: 'school.payroll.rules_suggested', entityType: 'payroll_rule', details: { created } });
      return { created };
    });
  }

  // ---------------- Paies ----------------

  runs(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const runs = (await c.query(
        `SELECT r.id, to_char(r.period, 'YYYY-MM') AS period, r.label, r.status, r.created_at, r.validated_at, r.entry_date, r.cancel_reason,
                cu.full_name AS created_by_name, vu.full_name AS validated_by_name,
                (SELECT count(*)::int FROM payslips p WHERE p.run_id = r.id) AS payslips,
                (SELECT coalesce(json_agg(t), '[]') FROM (
                   SELECT p.currency, sum(p.gross)::text AS gross, sum(p.net)::text AS net, sum(p.employer_cost)::text AS employer_cost,
                          coalesce(sum(p.net) FILTER (WHERE EXISTS (SELECT 1 FROM payroll_payment_items i JOIN payroll_payments pp ON pp.id = i.payment_id
                                                                    WHERE i.payslip_id = p.id AND pp.status = 'valid')), 0.00)::text AS paid
                     FROM payslips p WHERE p.run_id = r.id GROUP BY p.currency ORDER BY p.currency) t) AS totals
           FROM payroll_runs r LEFT JOIN users cu ON cu.id = r.created_by LEFT JOIN users vu ON vu.id = r.validated_by
          ORDER BY r.period DESC, r.created_at DESC`)).rows;
      return { runs, today: await schoolToday(c) };
    });
  }

  createRun(ctx: RequestContext, x: { period: string; label?: string | null }) {
    return this.tx(ctx, async (c) => {
      const period = `${x.period}-01`;
      const today = await schoolToday(c);
      if (period > today) throw new BadRequestException({ code: 'PERIOD_IN_FUTURE', message: 'On ne prépare pas la paie d\'un mois qui n\'a pas commencé' });
      const exists = (await c.query(`SELECT 1 FROM payroll_runs WHERE period = $1 AND status <> 'cancelled'`, [period])).rows[0];
      if (exists) throw conflict('RUN_EXISTS', `Une paie existe déjà pour ${x.period}`);
      const label = x.label || `Paie ${monthLabel(x.period)}`;
      const row = (await c.query(
        `INSERT INTO payroll_runs(tenant_id, period, label, created_by) VALUES (app_tenant_id(), $1, $2, $3) RETURNING id`,
        [period, label, ctx.userId])).rows[0];
      const n = await this.store(c, row.id, await this.plan(c, row.id));
      await audit(c, ctx, { action: 'school.payroll.run_created', entityType: 'payroll_run', entityId: row.id, details: { period: x.period, payslips: n } });
      return this.detailIn(c, row.id);
    });
  }

  /** Données de la période et calcul de chaque bulletin (sans écrire). */
  private async plan(c: DbClient, runId: string): Promise<PlannedSlip[]> {
    const run = await one(c, `SELECT period::text AS period FROM payroll_runs WHERE id = $1`, [runId], 'Paie');
    const start: string = run.period;
    const end: string = (await c.query(lastDay(start), [start])).rows[0].d;
    const periodDays = daysBetween(start, end);
    const accounts: CalcAccounts = {
      salaries: await roleAccount(c, 'salaries'), payrollTax: await roleAccount(c, 'payroll_tax'),
      deductions: await roleAccount(c, 'payroll_deductions'), advances: await roleAccount(c, 'staff_advances'),
    };
    const rules = (await c.query(
      `SELECT code, label, kind, rate_percent::text AS rate_percent, liability_account_id FROM payroll_rules WHERE is_active ORDER BY kind, code`)).rows;
    const employees = (await c.query(
      `SELECT id, employee_no, last_name, post_name, first_name, job_title, department, contract_type, hire_date::text AS hire_date,
              end_date::text AS end_date, pay_currency, payment_method, payment_account, social_security_no, national_id
         FROM employees
        WHERE status <> 'suspended' AND hire_date <= $2 AND (end_date IS NULL OR end_date >= $1)
        ORDER BY last_name, first_name, employee_no`, [start, end])).rows;
    const out: PlannedSlip[] = [];
    for (const e of employees) {
      const from = e.hire_date > start ? e.hire_date : start;
      const to = e.end_date && e.end_date < end ? e.end_date : end;
      const workedDays = daysBetween(from, to);
      // Élément en vigueur dans le mois : la version la plus récente commencée au plus tard le dernier jour.
      const components = (await c.query(
        `SELECT DISTINCT ON (code) code, label, kind, amount::text AS amount, contributable, is_tax
           FROM employee_pay_components
          WHERE employee_id = $1 AND effective_from <= $3 AND (effective_to IS NULL OR effective_to >= $2)
          ORDER BY code, effective_from DESC`, [e.id, start, end])).rows;
      const adjustments = (await c.query(
        `SELECT kind, label, amount::text AS amount, contributable FROM payroll_adjustments WHERE run_id = $1 AND employee_id = $2 ORDER BY created_at`,
        [runId, e.id])).rows;
      const advances = (await c.query(
        `SELECT a.id, a.advance_no, a.installment::text AS installment, (a.amount - coalesce((
                  SELECT sum(l.amount) FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id JOIN payroll_runs r ON r.id = p.run_id
                   WHERE l.advance_id = a.id AND r.status = 'validated'), 0))::text AS remaining
           FROM salary_advances a
          WHERE a.employee_id = $1 AND a.status = 'valid' AND a.granted_on <= $2
          ORDER BY a.granted_on, a.advance_no`, [e.id, end])).rows.filter((a) => toCents(a.remaining) > 0n);
      if (components.length === 0 && adjustments.length === 0) continue; // pas d'élément de salaire : pas de bulletin
      try {
        const result = computePayslip({ employeeName: fullName(e), workedDays, periodDays, components, adjustments, rules, advances, accounts });
        out.push({ employee: e, workedDays, periodDays, result });
      } catch (err) {
        if (err instanceof PayrollCalcError) throw conflict(err.code, err.message);
        throw err;
      }
    }
    return out;
  }

  private async store(c: DbClient, runId: string, slips: PlannedSlip[]) {
    await c.query(`DELETE FROM payslip_lines WHERE payslip_id IN (SELECT id FROM payslips WHERE run_id = $1)`, [runId]);
    await c.query(`DELETE FROM payslips WHERE run_id = $1`, [runId]);
    for (const s of slips) {
      const e = s.employee;
      const snapshot = {
        employee_no: e.employee_no, name: fullName(e), job_title: e.job_title, department: e.department, contract_type: e.contract_type,
        hire_date: e.hire_date, end_date: e.end_date, payment_method: e.payment_method, payment_account: e.payment_account,
        social_security_no: e.social_security_no, national_id: e.national_id,
      };
      const p = (await c.query(
        `INSERT INTO payslips(tenant_id, run_id, employee_id, currency, worked_days, period_days, gross, contributable, deductions, net, employer_cost, snapshot)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [runId, e.id, e.pay_currency, s.workedDays, s.periodDays, s.result.gross, s.result.contributable, s.result.deductions, s.result.net,
         s.result.employer_cost, JSON.stringify(snapshot)])).rows[0];
      let n = 0;
      for (const l of s.result.lines) {
        await c.query(
          `INSERT INTO payslip_lines(tenant_id, payslip_id, line_no, kind, source, code, label, base, rate_percent, amount, contributable, account_id, advance_id)
           VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [p.id, ++n, l.kind, l.source, l.code, l.label, l.base, l.rate_percent, l.amount, l.contributable, l.account_id, l.advance_id]);
      }
    }
    await c.query(`UPDATE payroll_runs SET computed_at = now() WHERE id = $1`, [runId]);
    return slips.length;
  }

  private async draft(c: DbClient, runId: string) {
    const r = await one(c, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId], 'Paie');
    if (r.status !== 'draft') throw conflict('RUN_NOT_DRAFT', 'Cette paie est validée ou annulée : elle ne peut plus être modifiée');
    return r;
  }

  /** Recalcul (après un changement de salaire, de taux, une nouvelle avance...). */
  recompute(ctx: RequestContext, runId: string) {
    return this.tx(ctx, async (c) => {
      await this.draft(c, runId);
      const n = await this.store(c, runId, await this.plan(c, runId));
      await audit(c, ctx, { action: 'school.payroll.run_recomputed', entityType: 'payroll_run', entityId: runId, details: { payslips: n } });
      return this.detailIn(c, runId);
    });
  }

  addAdjustment(ctx: RequestContext, runId: string, x: AdjustmentInput) {
    return this.tx(ctx, async (c) => {
      await this.draft(c, runId);
      const e = await one(c, `SELECT employee_no, user_id FROM employees WHERE id = $1`, [x.employeeId], 'Membre du personnel');
      if (e.user_id === ctx.userId) throw new ForbiddenException({ code: 'SELF_EDIT_FORBIDDEN', message: 'Vous ne pouvez pas modifier votre propre paie' });
      await c.query(
        `INSERT INTO payroll_adjustments(tenant_id, run_id, employee_id, kind, label, amount, contributable, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7)`,
        [runId, x.employeeId, x.kind, x.label, fromCents(toCents(x.amount)), x.kind === 'deduction' ? false : (x.contributable ?? true), ctx.userId]);
      await this.store(c, runId, await this.plan(c, runId));
      await audit(c, ctx, { action: 'school.payroll.adjustment_added', entityType: 'payroll_run', entityId: runId,
        details: { employee_no: e.employee_no, kind: x.kind, label: x.label, amount: x.amount } });
      return this.detailIn(c, runId);
    });
  }

  removeAdjustment(ctx: RequestContext, runId: string, adjustmentId: string) {
    return this.tx(ctx, async (c) => {
      await this.draft(c, runId);
      const a = await one(c, `SELECT * FROM payroll_adjustments WHERE id = $1 AND run_id = $2`, [adjustmentId, runId], 'Élément ponctuel');
      await c.query(`DELETE FROM payroll_adjustments WHERE id = $1`, [adjustmentId]);
      await this.store(c, runId, await this.plan(c, runId));
      await audit(c, ctx, { action: 'school.payroll.adjustment_removed', entityType: 'payroll_run', entityId: runId,
        details: { kind: a.kind, label: a.label, amount: a.amount } });
      return this.detailIn(c, runId);
    });
  }

  /**
   * Validation par une autre personne que le préparateur. Les bulletins sont
   * recalculés et comparés : s'ils ne correspondent plus aux données
   * (salaire, taux, avance modifiés depuis), il faut recalculer et revoir.
   * Écriture du jour : charges au débit, net dû et organismes au crédit.
   */
  validate(ctx: RequestContext, runId: string) {
    return this.tx(ctx, async (c) => {
      const run = await this.draft(c, runId);
      if (run.created_by === ctx.userId) {
        throw new ForbiddenException({ code: 'SELF_VALIDATE_FORBIDDEN', message: 'Vous avez préparé cette paie : une autre personne doit la valider.' });
      }
      const fresh = await this.plan(c, runId);
      const stored = (await c.query(
        `SELECT p.employee_id, p.gross::text AS gross, p.deductions::text AS deductions, p.net::text AS net, p.employer_cost::text AS employer_cost,
                (SELECT count(*)::int FROM payslip_lines l WHERE l.payslip_id = p.id) AS lines
           FROM payslips p WHERE p.run_id = $1 ORDER BY p.employee_id`, [runId])).rows;
      const sig = (r: { employee_id: string; gross: string; deductions: string; net: string; employer_cost: string; lines: number }) =>
        [r.employee_id, r.gross, r.deductions, r.net, r.employer_cost, r.lines].join('|');
      const a = stored.map(sig).sort().join('\n');
      const b = fresh.map((s) => sig({ employee_id: s.employee.id, ...s.result, lines: s.result.lines.length })).sort().join('\n');
      if (a !== b) throw conflict('RECOMPUTE_REQUIRED', 'Les données ont changé depuis le calcul (salaire, taux, avance...) : recalculez la paie et vérifiez-la avant de valider.');
      if (stored.length === 0) throw conflict('EMPTY_PAYROLL', 'Aucun bulletin dans cette paie');

      const date = await schoolToday(c);
      const lines = await this.runLines(c, runId);
      const { lines: built, rate } = await buildLines(c, date, lines, 'Écart de change sur avances');
      await c.query(
        `UPDATE payroll_runs SET status = 'validated', validated_by = $2, validated_at = now(), entry_date = $3, fx_usd_cdf = $4, fx_rate_id = $5,
                fx_rate_date = $6 WHERE id = $1`,
        [runId, ctx.userId, date, rate?.rate ?? null, rate?.id ?? null, rate?.rate_date ?? null]);
      await createEntry(c, ctx.userId, { date, journal: 'PA', label: run.label, sourceType: 'payroll', sourceId: runId, lines: built });
      await audit(c, ctx, { action: 'school.payroll.run_validated', entityType: 'payroll_run', entityId: runId,
        details: { period: run.period, payslips: stored.length } });
      return this.detailIn(c, runId);
    });
  }

  /** Lignes de l'écriture de paie, regroupées par compte et devise. */
  private async runLines(c: DbClient, runId: string): Promise<LineInput[]> {
    const salaries = await roleAccount(c, 'salaries');
    const charges = await roleAccount(c, 'social_charges');
    const payable = await roleAccount(c, 'payroll_payable');
    const out: LineInput[] = [];
    const totals = (await c.query(
      `SELECT currency, sum(gross)::text AS gross, sum(net)::text AS net, sum(employer_cost)::text AS employer
         FROM payslips WHERE run_id = $1 GROUP BY currency ORDER BY currency`, [runId])).rows;
    for (const t of totals) {
      if (toCents(t.gross) > 0n) out.push({ accountId: salaries, label: 'Salaires bruts', debit: toCents(t.gross), currency: t.currency });
      if (toCents(t.employer) > 0n) out.push({ accountId: charges, label: 'Charges patronales', debit: toCents(t.employer), currency: t.currency });
      if (toCents(t.net) > 0n) out.push({ accountId: payable, label: 'Salaires nets à payer', credit: toCents(t.net), currency: t.currency });
    }
    const credits = (await c.query(
      `SELECT l.account_id, p.currency, min(l.label) AS label, sum(l.amount)::text AS amount
         FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id
        WHERE p.run_id = $1 AND l.kind IN ('deduction', 'employer') AND l.advance_id IS NULL
        GROUP BY l.account_id, p.currency ORDER BY p.currency, min(l.code)`, [runId])).rows;
    for (const r of credits) out.push({ accountId: r.account_id, label: r.label, credit: toCents(r.amount), currency: r.currency });
    // Avances : créditées au taux de leur octroi, l'écart va en gain/perte de change.
    const adv = (await c.query(
      `SELECT l.account_id, p.currency, a.advance_no, a.fx_usd_cdf::text AS fx, sum(l.amount)::text AS amount
         FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id JOIN salary_advances a ON a.id = l.advance_id
        WHERE p.run_id = $1 GROUP BY l.account_id, p.currency, a.id ORDER BY a.advance_no`, [runId])).rows;
    for (const r of adv) {
      out.push({ accountId: r.account_id, label: `Remboursement avance ${r.advance_no}`, credit: toCents(r.amount), currency: r.currency, fx: r.fx });
    }
    if (out.length === 0) throw conflict('EMPTY_PAYROLL', 'Montants nuls : aucune écriture à passer');
    return out;
  }

  /** Annulation : brouillon abandonné, ou paie validée contre-passée si aucun salaire n'a été versé. */
  cancelRun(ctx: RequestContext, runId: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const run = await one(c, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId], 'Paie');
      if (run.status === 'cancelled') throw conflict('RUN_CANCELLED', 'Cette paie est déjà annulée');
      if (run.status === 'validated') {
        const paid = (await c.query(`SELECT 1 FROM payroll_payments WHERE run_id = $1 AND status = 'valid'`, [runId])).rows[0];
        if (paid) throw conflict('RUN_PAID', 'Des salaires de cette paie ont été versés : annulez d\'abord les versements.');
      }
      await c.query(`UPDATE payroll_runs SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`,
        [runId, reason, ctx.userId]);
      if (run.status === 'validated') await reverseEntry(c, ctx.userId, await entryOf(c, 'payroll', runId), 'payroll_cancel', runId, reason);
      await audit(c, ctx, { action: 'school.payroll.run_cancelled', entityType: 'payroll_run', entityId: runId, reason,
        details: { period: run.period, was: run.status } });
      return this.detailIn(c, runId);
    });
  }

  detail(ctx: RequestContext, runId: string) {
    return this.tx(ctx, (c) => this.detailIn(c, runId));
  }

  private async detailIn(c: DbClient, runId: string) {
    const run = await one(c,
      `SELECT r.id, to_char(r.period, 'YYYY-MM') AS period, r.label, r.status, r.created_by, r.created_at, r.computed_at, r.validated_by,
              r.validated_at, r.entry_date, r.fx_usd_cdf::text AS fx_usd_cdf, r.fx_rate_date, r.cancel_reason, r.cancelled_at,
              cu.full_name AS created_by_name, vu.full_name AS validated_by_name, xu.full_name AS cancelled_by_name,
              (SELECT entry_no FROM journal_entries WHERE source_type = 'payroll' AND source_id = r.id) AS entry_no,
              (SELECT entry_no FROM journal_entries WHERE source_type = 'payroll_cancel' AND source_id = r.id) AS reversal_entry_no
         FROM payroll_runs r LEFT JOIN users cu ON cu.id = r.created_by LEFT JOIN users vu ON vu.id = r.validated_by
         LEFT JOIN users xu ON xu.id = r.cancelled_by WHERE r.id = $1`, [runId], 'Paie');
    const payslips = (await c.query(
      `SELECT p.id, p.employee_id, p.snapshot, p.currency, p.worked_days, p.period_days, p.gross::text AS gross,
              p.contributable::text AS contributable, p.deductions::text AS deductions, p.net::text AS net, p.employer_cost::text AS employer_cost,
              (SELECT pp.id FROM payroll_payment_items i JOIN payroll_payments pp ON pp.id = i.payment_id
                WHERE i.payslip_id = p.id AND pp.status = 'valid' LIMIT 1) AS payment_id
         FROM payslips p WHERE p.run_id = $1 ORDER BY p.snapshot->>'name'`, [runId])).rows;
    const totals = (await c.query(
      `SELECT currency, count(*)::int AS payslips, sum(gross)::text AS gross, sum(deductions)::text AS deductions, sum(net)::text AS net,
              sum(employer_cost)::text AS employer_cost
         FROM payslips WHERE run_id = $1 GROUP BY currency ORDER BY currency`, [runId])).rows;
    const adjustments = (await c.query(
      `SELECT a.id, a.employee_id, a.kind, a.label, a.amount::text AS amount, a.contributable, e.employee_no, e.last_name, e.first_name, e.pay_currency
         FROM payroll_adjustments a JOIN employees e ON e.id = a.employee_id WHERE a.run_id = $1 ORDER BY a.created_at`, [runId])).rows;
    const payments = (await c.query(
      `SELECT pp.id, pp.paid_on, pp.amount::text AS amount, pp.currency, pp.status, pp.cancel_reason, t.code AS treasury_code, t.name AS treasury_name,
              u.full_name AS created_by_name, (SELECT count(*)::int FROM payroll_payment_items i WHERE i.payment_id = pp.id) AS payslips,
              (SELECT entry_no FROM journal_entries WHERE source_type = 'payroll_payment' AND source_id = pp.id) AS entry_no
         FROM payroll_payments pp JOIN ledger_accounts t ON t.id = pp.treasury_account_id LEFT JOIN users u ON u.id = pp.created_by
        WHERE pp.run_id = $1 ORDER BY pp.created_at`, [runId])).rows;
    const contributions = (await c.query(
      `SELECT l.code, min(l.label) AS label, l.kind, p.currency, min(l.rate_percent)::text AS rate_percent,
              sum(l.base)::text AS base, sum(l.amount)::text AS amount
         FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id
        WHERE p.run_id = $1 AND (l.source = 'rule' OR (l.kind = 'deduction' AND l.account_id = acc_role_account(app_tenant_id(), 'payroll_tax')))
        GROUP BY l.code, l.kind, p.currency ORDER BY p.currency, l.kind DESC, l.code`, [runId])).rows;
    return { run, payslips, totals, adjustments, payments, contributions };
  }

  payslip(ctx: RequestContext, payslipId: string) {
    return this.tx(ctx, async (c) => {
      const p = await one(c,
        `SELECT p.id, p.run_id, p.employee_id, p.snapshot, p.currency, p.worked_days, p.period_days, p.gross::text AS gross,
                p.contributable::text AS contributable, p.deductions::text AS deductions, p.net::text AS net, p.employer_cost::text AS employer_cost,
                to_char(r.period, 'YYYY-MM') AS period, r.label AS run_label, r.status AS run_status, r.validated_at,
                t.name AS school_name, t.city AS school_city
           FROM payslips p JOIN payroll_runs r ON r.id = p.run_id JOIN tenants t ON t.id = p.tenant_id WHERE p.id = $1`, [payslipId], 'Bulletin');
      const lines = (await c.query(
        `SELECT line_no, kind, source, code, label, base::text AS base, rate_percent::text AS rate_percent, amount::text AS amount
           FROM payslip_lines WHERE payslip_id = $1 ORDER BY line_no`, [payslipId])).rows;
      const payment = (await c.query(
        `SELECT pp.paid_on, t.name AS treasury_name FROM payroll_payment_items i JOIN payroll_payments pp ON pp.id = i.payment_id
           JOIN ledger_accounts t ON t.id = pp.treasury_account_id WHERE i.payslip_id = $1 AND pp.status = 'valid'`, [payslipId])).rows[0] ?? null;
      return { payslip: p, lines, payment };
    });
  }

  async runCsv(ctx: RequestContext, runId: string) {
    const d = await this.detail(ctx, runId);
    const csv = toCsv(
      ['Matricule', 'Nom', 'Fonction', 'Devise', 'Jours', 'Brut', 'Base cotisations', 'Retenues', 'Net', 'Charges patronales', 'Versé'],
      d.payslips.map((p) => [p.snapshot.employee_no, p.snapshot.name, p.snapshot.job_title, p.currency, `${p.worked_days}/${p.period_days}`,
        p.gross, p.contributable, p.deductions, p.net, p.employer_cost, p.payment_id ? 'oui' : 'non']),
    );
    return { filename: `paie-${d.run.period}.csv`, csv };
  }

  async contributionsCsv(ctx: RequestContext, runId: string) {
    const d = await this.detail(ctx, runId);
    const csv = toCsv(['Code', 'Libellé', 'Part', 'Devise', 'Taux %', 'Base', 'Montant'],
      d.contributions.map((r) => [r.code, r.label, r.kind === 'employer' ? 'patronale' : 'salariale', r.currency, r.rate_percent ?? '', r.base ?? '', r.amount]));
    return { filename: `cotisations-${d.run.period}.csv`, csv };
  }

  /** Masse salariale des 12 dernières paies validées, par devise (jamais additionnées entre devises). */
  summary(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT to_char(r.period, 'YYYY-MM') AS period, p.currency, sum(p.gross)::text AS gross, sum(p.net)::text AS net,
              sum(p.employer_cost)::text AS employer_cost, count(*)::int AS payslips
         FROM payroll_runs r JOIN payslips p ON p.run_id = r.id
        WHERE r.status = 'validated' AND r.period >= (date_trunc('month', now()) - interval '11 months')
        GROUP BY r.period, p.currency ORDER BY r.period, p.currency`)).rows);
  }

  // ---------------- Versement des salaires ----------------

  treasuryOptions(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT id, code, name, currency, treasury_kind FROM ledger_accounts WHERE treasury_kind IS NOT NULL AND is_active ORDER BY code`)).rows);
  }

  /**
   * Versement des nets restant dus d'une paie validée, dans la devise de la
   * caisse choisie. Le net dû (421) est soldé au taux de la paie ; la caisse
   * sort au taux du jour ; l'écart va en gain/perte de change.
   */
  pay(ctx: RequestContext, runId: string, x: PayInput) {
    return this.tx(ctx, async (c) => {
      if (x.clientRef) {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 8))`, [x.clientRef]);
        const prev = (await c.query(`SELECT id, run_id FROM payroll_payments WHERE client_ref = $1`, [x.clientRef])).rows[0];
        if (prev) {
          if (prev.run_id !== runId) throw conflict('CLIENT_REF_REUSED', 'Référence de soumission déjà utilisée');
          return { ...(await this.detailIn(c, runId)), replayed: true };
        }
      }
      const run = await one(c, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId], 'Paie');
      if (run.status !== 'validated') throw conflict('RUN_NOT_VALIDATED', 'Seule une paie validée peut être versée');
      const date = await opDate(c, x.paidOn);
      if (date < run.entry_date) throw new BadRequestException({ code: 'DATE_INVALID', message: 'Le versement ne peut pas précéder la validation de la paie' });
      const t = await lockTreasury(c, x.treasuryAccountId);
      const due = (await c.query(
        `SELECT p.id, p.net::text AS net, p.snapshot->>'name' AS name FROM payslips p
          WHERE p.run_id = $1 AND p.currency = $2 AND p.net > 0
            AND NOT EXISTS (SELECT 1 FROM payroll_payment_items i JOIN payroll_payments pp ON pp.id = i.payment_id
                             WHERE i.payslip_id = p.id AND pp.status = 'valid')`, [runId, t.currency])).rows;
      let chosen = due;
      if (x.payslipIds?.length) {
        const ids = new Set(x.payslipIds);
        chosen = due.filter((p) => ids.has(p.id));
        if (chosen.length !== ids.size) {
          throw conflict('PAYSLIP_NOT_DUE', `Certains bulletins sont déjà payés ou ne sont pas en ${t.currency}`);
        }
      }
      if (chosen.length === 0) throw conflict('NOTHING_DUE', `Aucun salaire en ${t.currency} restant à verser pour cette paie`);
      const total = chosen.reduce<bigint>((s, p) => s + toCents(p.net), 0n);
      await requireFunds(c, t, total);
      const base = await baseCurrency(c);
      const { lines } = await buildLines(c, date, [
        { accountId: await roleAccount(c, 'payroll_payable'), label: `Salaires nets — ${chosen.length} bulletin(s)`, debit: total,
          currency: t.currency as Currency, fx: t.currency === base ? null : run.fx_usd_cdf },
        { accountId: t.id, label: run.label, credit: total, currency: t.currency },
      ], 'Écart de change sur salaires');
      const pay = (await c.query(
        `INSERT INTO payroll_payments(tenant_id, run_id, paid_on, treasury_account_id, amount, currency, client_ref, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [runId, date, t.id, fromCents(total), t.currency, x.clientRef ?? null, ctx.userId])).rows[0];
      for (const p of chosen) {
        await c.query(`INSERT INTO payroll_payment_items(tenant_id, payment_id, payslip_id, amount) VALUES (app_tenant_id(), $1, $2, $3)`,
          [pay.id, p.id, p.net]);
      }
      await createEntry(c, ctx.userId, { date, journal: JOURNAL_OF[t.treasury_kind], label: `Versement ${run.label}`,
        sourceType: 'payroll_payment', sourceId: pay.id, lines });
      await audit(c, ctx, { action: 'school.payroll.paid', entityType: 'payroll_run', entityId: runId,
        details: { payment_id: pay.id, amount: fromCents(total), currency: t.currency, treasury: t.code, payslips: chosen.length } });
      return { ...(await this.detailIn(c, runId)), replayed: false };
    });
  }

  cancelPayment(ctx: RequestContext, paymentId: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const p = await one(c, `SELECT * FROM payroll_payments WHERE id = $1 FOR UPDATE`, [paymentId], 'Versement');
      if (p.status !== 'valid') throw conflict('PAYMENT_CANCELLED', 'Ce versement est déjà annulé');
      await c.query(`UPDATE payroll_payments SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`,
        [paymentId, reason, ctx.userId]);
      await reverseEntry(c, ctx.userId, await entryOf(c, 'payroll_payment', paymentId), 'payroll_payment_cancel', paymentId, reason);
      await audit(c, ctx, { action: 'school.payroll.payment_cancelled', entityType: 'payroll_run', entityId: p.run_id, reason,
        details: { payment_id: paymentId, amount: p.amount, currency: p.currency } });
      return this.detailIn(c, p.run_id);
    });
  }

  // ---------------- Avances sur salaire ----------------

  advances(ctx: RequestContext, q: { status?: string }) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT a.id, a.advance_no, a.granted_on, a.amount::text AS amount, a.currency, a.installment::text AS installment, a.reason, a.status,
              a.cancel_reason, e.id AS employee_id, e.employee_no, e.last_name, e.post_name, e.first_name,
              t.code AS treasury_code, t.name AS treasury_name, u.full_name AS created_by_name,
              coalesce(r.recovered, 0.00)::text AS recovered, (a.amount - coalesce(r.recovered, 0))::text AS remaining
         FROM salary_advances a JOIN employees e ON e.id = a.employee_id JOIN ledger_accounts t ON t.id = a.treasury_account_id
         LEFT JOIN users u ON u.id = a.created_by
         LEFT JOIN LATERAL (SELECT sum(l.amount) AS recovered FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id
                             JOIN payroll_runs r ON r.id = p.run_id WHERE l.advance_id = a.id AND r.status = 'validated') r ON true
        WHERE ($1::text IS NULL OR a.status = $1)
        ORDER BY a.granted_on DESC, a.advance_no DESC LIMIT 500`, [q.status ?? null])).rows);
  }

  grantAdvance(ctx: RequestContext, x: AdvanceInput) {
    return this.tx(ctx, async (c) => {
      if (x.clientRef) {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 9))`, [x.clientRef]);
        const prev = (await c.query(`SELECT id, amount::text AS amount, employee_id FROM salary_advances WHERE client_ref = $1`, [x.clientRef])).rows[0];
        if (prev) {
          if (prev.employee_id !== x.employeeId || toCents(prev.amount) !== toCents(x.amount)) {
            throw conflict('CLIENT_REF_REUSED', 'Référence de soumission déjà utilisée pour une autre avance');
          }
          return { id: prev.id as string, replayed: true };
        }
      }
      const e = await one(c, `SELECT * FROM employees WHERE id = $1`, [x.employeeId], 'Membre du personnel');
      if (e.status !== 'active') throw conflict('EMPLOYEE_INACTIVE', 'Avance impossible : ce membre du personnel n\'est pas actif');
      if (e.user_id === ctx.userId) throw new ForbiddenException({ code: 'SELF_EDIT_FORBIDDEN', message: 'Vous ne pouvez pas vous accorder une avance' });
      if (toCents(x.installment) > toCents(x.amount)) {
        throw new BadRequestException({ code: 'INSTALLMENT_INVALID', message: 'La mensualité ne peut pas dépasser le montant de l\'avance' });
      }
      const date = await opDate(c, x.grantedOn);
      const t = await lockTreasury(c, x.treasuryAccountId);
      if (t.currency !== e.pay_currency) {
        throw new BadRequestException({ code: 'CURRENCY_MISMATCH', message: `L'avance se verse dans la devise de paie (${e.pay_currency}) : choisissez une caisse en ${e.pay_currency}` });
      }
      const cents = toCents(x.amount);
      await requireFunds(c, t, cents);
      const base = await baseCurrency(c);
      const rate = t.currency === base ? null : await requireRate(c, date);
      const year = date.slice(0, 4);
      const n = (await c.query(`SELECT app_next_counter($1) AS n`, [`advance:${year}`])).rows[0].n;
      const no = `${year}-${String(n).padStart(6, '0')}`;
      const row = (await c.query(
        `INSERT INTO salary_advances(tenant_id, advance_no, employee_id, granted_on, amount, currency, installment, treasury_account_id, reason,
                                     fx_usd_cdf, client_ref, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [no, e.id, date, fromCents(cents), t.currency, fromCents(toCents(x.installment)), t.id, x.reason, rate?.rate ?? null, x.clientRef ?? null, ctx.userId],
      )).rows[0];
      const { lines } = await buildLines(c, date, [
        { accountId: await roleAccount(c, 'staff_advances'), label: `${fullName(e)} — ${x.reason}`, debit: cents, currency: t.currency },
        { accountId: t.id, label: `Avance ${no}`, credit: cents, currency: t.currency },
      ]);
      await createEntry(c, ctx.userId, { date, journal: JOURNAL_OF[t.treasury_kind], label: `Avance sur salaire ${no} — ${fullName(e)}`,
        sourceType: 'advance', sourceId: row.id, lines });
      await audit(c, ctx, { action: 'school.payroll.advance_granted', entityType: 'salary_advance', entityId: row.id,
        details: { advance_no: no, employee_no: e.employee_no, amount: x.amount, currency: t.currency, installment: x.installment } });
      return { id: row.id as string, replayed: false };
    });
  }

  /** Annulation d'une avance non encore retenue sur une paie (l'argent revient en caisse). */
  cancelAdvance(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const a = await one(c, `SELECT * FROM salary_advances WHERE id = $1 FOR UPDATE`, [id], 'Avance');
      if (a.status !== 'valid') throw conflict('ADVANCE_CANCELLED', 'Cette avance est déjà annulée');
      const used = (await c.query(
        `SELECT to_char(r.period, 'YYYY-MM') AS period FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id JOIN payroll_runs r ON r.id = p.run_id
          WHERE l.advance_id = $1 AND r.status <> 'cancelled' LIMIT 1`, [id])).rows[0];
      if (used) throw conflict('ADVANCE_RECOVERED', `Cette avance est déjà retenue sur la paie ${used.period} : elle ne peut plus être annulée`);
      await c.query(`UPDATE salary_advances SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`,
        [id, reason, ctx.userId]);
      await reverseEntry(c, ctx.userId, await entryOf(c, 'advance', id), 'advance_cancel', id, reason);
      await audit(c, ctx, { action: 'school.payroll.advance_cancelled', entityType: 'salary_advance', entityId: id, reason,
        details: { advance_no: a.advance_no, amount: a.amount, currency: a.currency } });
      return { id };
    });
  }
}

function fullName(e: { last_name?: string; post_name?: string | null; first_name?: string | null }) {
  return [e.last_name, e.post_name, e.first_name].filter(Boolean).join(' ');
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export function monthLabel(period: string) {
  const [y, m] = period.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';
import { fromCents, toCents, type Currency } from '../finance/money.js';
import { conflict } from '../accounting/ledger.js';

export interface EmployeeInput {
  lastName: string;
  postName?: string | null;
  firstName?: string | null;
  gender: 'M' | 'F';
  birthDate?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  nationalId?: string | null;
  socialSecurityNo?: string | null;
  jobTitle: string;
  department: 'teaching' | 'administration' | 'support';
  contractType: 'cdi' | 'cdd' | 'part_time' | 'temporary';
  hireDate: string;
  contractEnd?: string | null;
  payCurrency: Currency;
  paymentMethod?: 'cash' | 'bank_transfer' | 'mobile_money';
  paymentAccount?: string | null;
  userId?: string | null;
  notes?: string | null;
}

export interface ComponentInput {
  code: string;
  label: string;
  kind: 'earning' | 'deduction';
  amount: string;
  contributable?: boolean;
  isTax?: boolean;
  effectiveFrom: string;
}

const FIELDS: Record<string, string> = {
  lastName: 'last_name', postName: 'post_name', firstName: 'first_name', gender: 'gender', birthDate: 'birth_date', phone: 'phone',
  email: 'email', address: 'address', nationalId: 'national_id', socialSecurityNo: 'social_security_no', jobTitle: 'job_title',
  department: 'department', contractType: 'contract_type', hireDate: 'hire_date', contractEnd: 'contract_end', payCurrency: 'pay_currency',
  paymentMethod: 'payment_method', paymentAccount: 'payment_account', userId: 'user_id', notes: 'notes',
};

export const DEPARTMENTS: Record<string, string> = { teaching: 'Enseignant', administration: 'Administration', support: 'Personnel d\'appui' };
export const CONTRACTS: Record<string, string> = { cdi: 'CDI', cdd: 'CDD', part_time: 'Temps partiel', temporary: 'Temporaire / vacataire' };
export const EMPLOYEE_STATUS: Record<string, string> = { active: 'Actif', suspended: 'Suspendu', left: 'Sorti' };

const COLUMNS = `e.id, e.employee_no, e.last_name, e.post_name, e.first_name, e.gender, e.birth_date, e.phone, e.email, e.address,
  e.national_id, e.social_security_no, e.job_title, e.department, e.contract_type, e.hire_date, e.contract_end, e.pay_currency,
  e.payment_method, e.payment_account, e.user_id, e.status, e.end_date, e.end_reason, e.notes, e.created_at, e.updated_at,
  u.full_name AS user_name, u.email AS user_email`;

/**
 * Registre du personnel. Les salaires ne sont visibles qu'avec la permission
 * school.payroll.read (un secrétaire voit le registre, pas les salaires).
 */
@Injectable()
export class EmployeesService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  private load(c: DbClient, id: string) {
    return one(c, `SELECT ${COLUMNS} FROM employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = $1`, [id], 'Membre du personnel');
  }

  list(ctx: RequestContext, q: { status?: string; department?: string; search?: string }) {
    return this.tx(ctx, async (c) => {
      const rows = (await c.query(
        `SELECT ${COLUMNS} FROM employees e LEFT JOIN users u ON u.id = e.user_id
          WHERE ($1::text IS NULL OR e.status = $1) AND ($2::text IS NULL OR e.department = $2)
            AND ($3::text IS NULL OR lower(e.last_name || ' ' || coalesce(e.post_name, '') || ' ' || coalesce(e.first_name, '') || ' ' || e.employee_no || ' ' || e.job_title) LIKE '%' || lower($3) || '%')
          ORDER BY e.status = 'left', e.last_name, e.first_name, e.employee_no`,
        [q.status ?? null, q.department ?? null, q.search ?? null],
      )).rows;
      const counts = (await c.query(`SELECT status, count(*)::int AS n FROM employees GROUP BY status`)).rows;
      return { rows, counts: Object.fromEntries(counts.map((r) => [r.status, r.n])) };
    });
  }

  async listCsv(ctx: RequestContext, q: { status?: string; department?: string }) {
    const { rows } = await this.list(ctx, q);
    const csv = toCsv(
      ['Matricule', 'Nom', 'Post-nom', 'Prénom', 'Sexe', 'Fonction', 'Service', 'Contrat', 'Embauche', 'Fin de contrat', 'Téléphone', 'E-mail', 'N° CNSS', 'Statut', 'Sortie', 'Motif de sortie'],
      rows.map((r) => [r.employee_no, r.last_name, r.post_name ?? '', r.first_name ?? '', r.gender, r.job_title, DEPARTMENTS[r.department],
        CONTRACTS[r.contract_type], r.hire_date, r.contract_end ?? '', r.phone ?? '', r.email ?? '', r.social_security_no ?? '',
        EMPLOYEE_STATUS[r.status], r.end_date ?? '', r.end_reason ?? '']),
    );
    return { filename: 'personnel.csv', csv };
  }

  /** Fiche complète ; salaires, avances et bulletins seulement avec la permission paie. */
  get(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const employee = await this.load(c, id);
      if (!ctx.permissions.has('school.payroll.read')) return { employee, pay: null };
      return { employee, pay: await this.payInfo(c, id) };
    });
  }

  private async payInfo(c: DbClient, id: string) {
    const components = (await c.query(
      `SELECT p.id, p.code, p.label, p.kind, p.amount::text AS amount, p.currency, p.contributable, p.is_tax, p.effective_from, p.effective_to,
              p.created_at, cu.full_name AS created_by_name
         FROM employee_pay_components p LEFT JOIN users cu ON cu.id = p.created_by
        WHERE p.employee_id = $1 ORDER BY p.effective_to IS NOT NULL, p.kind, p.code, p.effective_from DESC`, [id])).rows;
    const advances = (await c.query(
      `SELECT a.id, a.advance_no, a.granted_on, a.amount::text AS amount, a.currency, a.installment::text AS installment, a.reason, a.status,
              (a.amount - coalesce(r.recovered, 0))::text AS remaining, coalesce(r.recovered, 0.00)::text AS recovered,
              t.code AS treasury_code, t.name AS treasury_name, a.cancel_reason
         FROM salary_advances a JOIN ledger_accounts t ON t.id = a.treasury_account_id
         LEFT JOIN LATERAL (SELECT sum(l.amount) AS recovered FROM payslip_lines l JOIN payslips p ON p.id = l.payslip_id
                             JOIN payroll_runs r ON r.id = p.run_id WHERE l.advance_id = a.id AND r.status = 'validated') r ON true
        WHERE a.employee_id = $1 ORDER BY a.granted_on DESC, a.advance_no DESC`, [id])).rows;
    const payslips = (await c.query(
      `SELECT p.id, r.id AS run_id, r.period, r.label, r.status AS run_status, p.currency, p.gross::text AS gross, p.deductions::text AS deductions,
              p.net::text AS net, p.employer_cost::text AS employer_cost, p.worked_days, p.period_days,
              EXISTS (SELECT 1 FROM payroll_payment_items i JOIN payroll_payments pp ON pp.id = i.payment_id
                       WHERE i.payslip_id = p.id AND pp.status = 'valid') AS paid
         FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
        WHERE p.employee_id = $1 AND r.status <> 'cancelled' ORDER BY r.period DESC`, [id])).rows;
    return { components, advances, payslips };
  }

  private async checkUser(c: DbClient, userId: string | null | undefined) {
    if (!userId) return;
    const m = (await c.query(`SELECT 1 FROM memberships WHERE user_id = $1 AND tenant_id = app_tenant_id()`, [userId])).rows[0];
    if (!m) throw new BadRequestException({ code: 'USER_NOT_MEMBER', message: "Ce compte utilisateur n'appartient pas à l'école" });
  }

  /** Comptes utilisateurs de l'école pouvant être liés à une fiche (accès futur au bulletin). */
  userOptions(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT u.id, u.full_name, u.email FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.tenant_id = app_tenant_id() AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id)
        ORDER BY u.full_name`)).rows);
  }

  create(ctx: RequestContext, x: EmployeeInput) {
    return this.tx(ctx, async (c) => {
      await this.checkUser(c, x.userId);
      const n = (await c.query(`SELECT app_next_counter('employee') AS n`)).rows[0].n;
      const no = `EMP${String(n).padStart(4, '0')}`;
      const keys = Object.keys(FIELDS).filter((k) => (x as unknown as Record<string, unknown>)[k] !== undefined);
      const cols = keys.map((k) => FIELDS[k]);
      const vals = keys.map((k) => (x as unknown as Record<string, unknown>)[k]);
      const row = (await c.query(
        `INSERT INTO employees(tenant_id, employee_no, created_by, ${cols.join(', ')})
         VALUES (app_tenant_id(), $1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
        [no, ctx.userId, ...vals],
      )).rows[0];
      await audit(c, ctx, { action: 'school.employee.created', entityType: 'employee', entityId: row.id,
        details: { employee_no: no, name: `${x.lastName} ${x.firstName ?? ''}`.trim(), job_title: x.jobTitle } });
      return this.load(c, row.id);
    });
  }

  update(ctx: RequestContext, id: string, x: Partial<EmployeeInput>) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM employees WHERE id = $1 FOR UPDATE`, [id], 'Membre du personnel');
      if (before.status === 'left') throw conflict('EMPLOYEE_LEFT', 'Fiche close : ce membre du personnel a quitté l\'école');
      if ('userId' in x) await this.checkUser(c, x.userId);
      const keys = Object.keys(x).filter((k) => FIELDS[k]);
      if (keys.length === 0) return this.load(c, id);
      await c.query(
        `UPDATE employees SET ${keys.map((k, i) => `${FIELDS[k]} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [id, ...keys.map((k) => (x as Record<string, unknown>)[k])],
      );
      await audit(c, ctx, { action: 'school.employee.updated', entityType: 'employee', entityId: id,
        details: { employee_no: before.employee_no, fields: keys } });
      return this.load(c, id);
    });
  }

  /** Suspension / reprise (une personne suspendue n'est pas payée). */
  setStatus(ctx: RequestContext, id: string, status: 'active' | 'suspended', reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const e = await one(c, `SELECT * FROM employees WHERE id = $1 FOR UPDATE`, [id], 'Membre du personnel');
      if (e.status === 'left') throw conflict('EMPLOYEE_LEFT', 'Fiche close : ce membre du personnel a quitté l\'école');
      if (e.status === status) return this.load(c, id);
      await c.query(`UPDATE employees SET status = $2 WHERE id = $1`, [id, status]);
      await audit(c, ctx, { action: `school.employee.${status === 'active' ? 'reinstated' : 'suspended'}`, entityType: 'employee', entityId: id,
        reason, details: { employee_no: e.employee_no } });
      return this.load(c, id);
    });
  }

  /** Départ : date et motif obligatoires ; les éléments de salaire en cours sont clos à cette date. */
  leave(ctx: RequestContext, id: string, endDate: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const e = await one(c, `SELECT * FROM employees WHERE id = $1 FOR UPDATE`, [id], 'Membre du personnel');
      if (e.status === 'left') throw conflict('EMPLOYEE_LEFT', 'Ce départ est déjà enregistré');
      if (endDate < e.hire_date) throw new BadRequestException({ code: 'DATE_INVALID', message: 'La date de sortie précède la date d\'embauche' });
      const later = (await c.query(
        `SELECT 1 FROM employee_pay_components WHERE employee_id = $1 AND effective_from > $2`, [id, endDate])).rows[0];
      if (later) throw conflict('COMPONENTS_AFTER_END', 'Des éléments de salaire commencent après la date de sortie');
      await c.query(
        `UPDATE employee_pay_components SET effective_to = $2, ended_by = $3
          WHERE employee_id = $1 AND effective_to IS NULL`, [id, endDate, ctx.userId]);
      await c.query(`UPDATE employees SET status = 'left', end_date = $2, end_reason = $3 WHERE id = $1`, [id, endDate, reason]);
      await audit(c, ctx, { action: 'school.employee.left', entityType: 'employee', entityId: id, reason,
        details: { employee_no: e.employee_no, end_date: endDate } });
      return this.load(c, id);
    });
  }

  // ---------------- Éléments de rémunération ----------------

  /**
   * Ajoute un élément, ou en change le montant : l'élément en cours de même
   * code est clos la veille et le nouveau prend effet à la date donnée.
   * Les éléments ne sont jamais modifiés : l'historique des salaires reste exact.
   */
  setComponent(ctx: RequestContext, employeeId: string, x: ComponentInput) {
    return this.tx(ctx, async (c) => {
      const e = await one(c, `SELECT * FROM employees WHERE id = $1 FOR UPDATE`, [employeeId], 'Membre du personnel');
      if (e.status === 'left') throw conflict('EMPLOYEE_LEFT', 'Fiche close : ce membre du personnel a quitté l\'école');
      EmployeesService.assertNotSelf(ctx, e);
      if (x.effectiveFrom < e.hire_date) {
        throw new BadRequestException({ code: 'DATE_INVALID', message: 'Un élément ne peut pas commencer avant l\'embauche' });
      }
      if (x.kind === 'deduction' && x.contributable) {
        throw new BadRequestException({ code: 'INVALID_COMPONENT', message: 'Une retenue n\'est pas soumise aux cotisations' });
      }
      if (x.kind === 'earning' && x.isTax) {
        throw new BadRequestException({ code: 'INVALID_COMPONENT', message: 'Seule une retenue peut être un impôt' });
      }
      await this.assertNotFrozen(c, employeeId, x.effectiveFrom);
      const open = (await c.query(
        `SELECT id, effective_from, effective_to FROM employee_pay_components WHERE employee_id = $1 AND code = $2
          ORDER BY effective_from DESC LIMIT 1`, [employeeId, x.code])).rows[0];
      let ended: string | null = null;
      if (open && open.effective_to === null) {
        if (open.effective_from >= x.effectiveFrom) {
          throw conflict('COMPONENT_DATE', `L'élément ${x.code} en cours commence le ${open.effective_from} : la nouvelle date doit être postérieure`);
        }
        const prev = (await c.query(`SELECT ($1::date - 1)::text AS d`, [x.effectiveFrom])).rows[0].d;
        await c.query(`UPDATE employee_pay_components SET effective_to = $2, ended_by = $3 WHERE id = $1`, [open.id, prev, ctx.userId]);
        ended = open.id;
      }
      const row = (await c.query(
        `INSERT INTO employee_pay_components(tenant_id, employee_id, code, label, kind, amount, currency, contributable, is_tax, effective_from, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [employeeId, x.code, x.label, x.kind, fromCents(toCents(x.amount)), e.pay_currency,
         x.kind === 'earning' ? (x.contributable ?? true) : false, x.kind === 'deduction' ? (x.isTax ?? false) : false, x.effectiveFrom, ctx.userId],
      )).rows[0];
      await audit(c, ctx, { action: 'school.payroll.component_set', entityType: 'employee', entityId: employeeId,
        details: { employee_no: e.employee_no, code: x.code, amount: x.amount, currency: e.pay_currency, from: x.effectiveFrom, replaced: ended } });
      return { id: row.id, replaced: ended };
    });
  }

  /** Arrêt d'un élément (ex. fin d'une prime) au dernier jour donné. */
  endComponent(ctx: RequestContext, componentId: string, effectiveTo: string) {
    return this.tx(ctx, async (c) => {
      const p = await one(c, `SELECT * FROM employee_pay_components WHERE id = $1 FOR UPDATE`, [componentId], 'Élément de salaire');
      EmployeesService.assertNotSelf(ctx, await one(c, `SELECT user_id FROM employees WHERE id = $1`, [p.employee_id], 'Membre du personnel'));
      if (p.effective_to !== null) throw conflict('COMPONENT_ENDED', 'Cet élément est déjà arrêté');
      if (effectiveTo < p.effective_from) throw new BadRequestException({ code: 'DATE_INVALID', message: 'La date de fin précède la date de début' });
      await this.assertNotFrozen(c, p.employee_id, effectiveTo);
      await c.query(`UPDATE employee_pay_components SET effective_to = $2, ended_by = $3 WHERE id = $1`, [componentId, effectiveTo, ctx.userId]);
      await audit(c, ctx, { action: 'school.payroll.component_ended', entityType: 'employee', entityId: p.employee_id,
        details: { code: p.code, effective_to: effectiveTo } });
      return { id: componentId };
    });
  }

  /** Un changement ne peut pas remonter dans un mois déjà payé (paie validée). */
  private async assertNotFrozen(c: DbClient, employeeId: string, date: string) {
    const r = (await c.query(
      `SELECT to_char(max(r.period), 'YYYY-MM') AS m FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
        WHERE p.employee_id = $1 AND r.status = 'validated' AND (r.period + interval '1 month' - interval '1 day')::date >= $2`,
      [employeeId, date])).rows[0];
    if (r?.m) throw conflict('PERIOD_PAID', `La paie de ${r.m} est déjà validée : la date d'effet doit être postérieure`);
  }

  /** Garde-fou : la fiche d'un utilisateur ne peut pas être modifiée par lui-même. */
  static assertNotSelf(ctx: RequestContext, employee: { user_id: string | null }) {
    if (employee.user_id && employee.user_id === ctx.userId) {
      throw new ForbiddenException({ code: 'SELF_EDIT_FORBIDDEN', message: 'Vous ne pouvez pas modifier votre propre fiche de paie' });
    }
  }
}

import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, openYear, requireReason } from '../academics/shared.js';
import { fromCents, toCents, type Currency } from './money.js';

/** Types de frais proposés au départ (modifiables par chaque école). */
export const SUGGESTED_FEE_TYPES: [string, string][] = [
  ['INSCR', 'Frais d\'inscription'], ['MINERVAL', 'Minerval'], ['BULLETIN', 'Frais de bulletin'],
  ['EXAMEN', 'Frais d\'examen'], ['UNIFORME', 'Uniforme'],
];

export interface FeeTypeInput { code: string; name: string; sortOrder?: number; isActive?: boolean; revenueAccountId?: string | null }
export interface ScheduleInput {
  academicYearId: string; feeTypeId: string; levelId?: string | null; sectionId?: string | null;
  label: string; amount: string; currency: Currency; dueDate?: string | null; isActive?: boolean;
}

/**
 * Génère les frais dus d'inscriptions actives à partir des tarifs actifs de
 * leur année (niveau / section correspondants). Idempotent : un tarif n'est
 * appliqué qu'une fois par inscription. Montant et devise sont COPIÉS.
 */
export async function applySchedules(c: DbClient, userId: string, filter: { enrollmentId?: string; yearId?: string }) {
  const r = await c.query(
    `INSERT INTO student_charges(tenant_id, student_id, enrollment_id, academic_year_id, fee_schedule_id, fee_type_id,
                                 label, amount, currency, due_date, created_by)
     SELECT app_tenant_id(), e.student_id, e.id, e.academic_year_id, fs.id, fs.fee_type_id,
            fs.label, fs.amount, fs.currency, fs.due_date, $3
       FROM enrollments e
       JOIN classes cl ON cl.id = e.class_id
       JOIN fee_schedules fs ON fs.academic_year_id = e.academic_year_id AND fs.is_active
            AND (fs.level_id IS NULL OR fs.level_id = cl.level_id)
            AND (fs.section_id IS NULL OR fs.section_id = cl.section_id)
       JOIN fee_types ft ON ft.id = fs.fee_type_id AND ft.is_active
      WHERE e.status = 'active'
        AND ($1::uuid IS NULL OR e.id = $1) AND ($2::uuid IS NULL OR e.academic_year_id = $2)
     ON CONFLICT (tenant_id, enrollment_id, fee_schedule_id) DO NOTHING`,
    [filter.enrollmentId ?? null, filter.yearId ?? null, userId],
  );
  return r.rowCount ?? 0;
}

@Injectable()
export class FeesService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  // ---------------- Types de frais ----------------
  listTypes(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(`SELECT * FROM fee_types ORDER BY sort_order, name`)).rows);
  }

  createType(ctx: RequestContext, x: FeeTypeInput) {
    return this.tx(ctx, async (c) => {
      if (x.revenueAccountId) await assertIncomeAccount(c, x.revenueAccountId);
      let row = (await c.query(
        `INSERT INTO fee_types(tenant_id, code, name, sort_order, revenue_account_id)
         VALUES (app_tenant_id(), $1, $2, coalesce($3, (SELECT coalesce(max(sort_order), 0) + 10 FROM fee_types)), $4) RETURNING *`,
        [x.code, x.name, x.sortOrder ?? null, x.revenueAccountId ?? null],
      )).rows[0];
      if (!x.revenueAccountId) {
        // Inscription / minerval : comptes 7061 / 7062 par défaut.
        await c.query(`SELECT app_seed_tenant_accounts(app_tenant_id())`);
        row = (await c.query(`SELECT * FROM fee_types WHERE id = $1`, [row.id])).rows[0];
      }
      await audit(c, ctx, { action: 'school.fee_type.created', entityType: 'fee_type', entityId: row.id, details: { ...x } });
      return row;
    });
  }

  updateType(ctx: RequestContext, id: string, x: Partial<FeeTypeInput>) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM fee_types WHERE id = $1`, [id], 'Type de frais');
      if (x.revenueAccountId) await assertIncomeAccount(c, x.revenueAccountId);
      const row = (await c.query(
        `UPDATE fee_types SET name = coalesce($2, name), sort_order = coalesce($3, sort_order), is_active = coalesce($4, is_active),
                revenue_account_id = CASE WHEN $5 THEN $6::uuid ELSE revenue_account_id END
          WHERE id = $1 RETURNING *`,
        [id, x.name ?? null, x.sortOrder ?? null, x.isActive ?? null, x.revenueAccountId !== undefined, x.revenueAccountId ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.fee_type.updated', entityType: 'fee_type', entityId: id, details: { ...x } });
      return row;
    });
  }

  loadSuggestedTypes(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      let created = 0;
      for (const [i, [code, name]] of SUGGESTED_FEE_TYPES.entries()) {
        created += (await c.query(
          `INSERT INTO fee_types(tenant_id, code, name, sort_order) VALUES (app_tenant_id(), $1, $2, $3) ON CONFLICT (tenant_id, code) DO NOTHING`,
          [code, name, (i + 1) * 10],
        )).rowCount ?? 0;
      }
      if (created) await c.query(`SELECT app_seed_tenant_accounts(app_tenant_id())`);
      if (created) await audit(c, ctx, { action: 'school.fee_type.defaults_loaded', entityType: 'fee_type', details: { created } });
      return { created };
    });
  }

  // ---------------- Tarifs ----------------
  listSchedules(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT fs.id, fs.academic_year_id, fs.fee_type_id, fs.level_id, fs.section_id, fs.label, fs.amount::text AS amount,
              fs.currency, fs.due_date, fs.is_active, ft.name AS fee_type_name, l.name AS level_name, sec.name AS section_name,
              (SELECT count(*)::int FROM student_charges ch WHERE ch.fee_schedule_id = fs.id AND ch.status = 'open') AS charge_count
         FROM fee_schedules fs
         JOIN fee_types ft ON ft.id = fs.fee_type_id
         LEFT JOIN levels l ON l.id = fs.level_id
         LEFT JOIN sections sec ON sec.id = fs.section_id
        WHERE ($1::uuid IS NULL AND fs.academic_year_id = (SELECT id FROM academic_years WHERE is_current)) OR fs.academic_year_id = $1
        ORDER BY ft.sort_order, l.sort_order NULLS FIRST, sec.name NULLS FIRST, fs.due_date NULLS LAST, fs.label`,
      [yearId ?? null],
    )).rows);
  }

  createSchedule(ctx: RequestContext, x: ScheduleInput) {
    return this.tx(ctx, async (c) => {
      await openYear(c, x.academicYearId);
      await one(c, `SELECT id FROM fee_types WHERE id = $1`, [x.feeTypeId], 'Type de frais');
      if (x.levelId) await one(c, `SELECT id FROM levels WHERE id = $1`, [x.levelId], 'Niveau');
      if (x.sectionId) await one(c, `SELECT id FROM sections WHERE id = $1`, [x.sectionId], 'Section');
      const row = (await c.query(
        `INSERT INTO fee_schedules(tenant_id, academic_year_id, fee_type_id, level_id, section_id, label, amount, currency, due_date, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, label, amount::text AS amount, currency, due_date`,
        [x.academicYearId, x.feeTypeId, x.levelId ?? null, x.sectionId ?? null, x.label, x.amount, x.currency, x.dueDate ?? null, ctx.userId],
      )).rows[0];
      await audit(c, ctx, { action: 'school.fee_schedule.created', entityType: 'fee_schedule', entityId: row.id, details: { ...x } });
      return row;
    });
  }

  /** Modifie un tarif. Les frais déjà générés gardent leur montant (copie figée). */
  updateSchedule(ctx: RequestContext, id: string, x: Partial<Pick<ScheduleInput, 'label' | 'amount' | 'dueDate' | 'isActive'>>) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM fee_schedules WHERE id = $1 FOR UPDATE`, [id], 'Tarif');
      await openYear(c, before.academic_year_id);
      const row = (await c.query(
        `UPDATE fee_schedules SET label = coalesce($2, label), amount = coalesce($3::numeric, amount),
                due_date = CASE WHEN $4 THEN $5::date ELSE due_date END, is_active = coalesce($6, is_active)
          WHERE id = $1 RETURNING id, label, amount::text AS amount, currency, due_date, is_active`,
        [id, x.label ?? null, x.amount ?? null, 'dueDate' in x, x.dueDate ?? null, x.isActive ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.fee_schedule.updated', entityType: 'fee_schedule', entityId: id, details: { before, change: { ...x } } });
      return row;
    });
  }

  /** Applique les tarifs actifs d'une année à toutes les inscriptions actives (sans doublon). */
  applyToYear(ctx: RequestContext, yearId: string) {
    return this.tx(ctx, async (c) => {
      await openYear(c, yearId);
      const created = await applySchedules(c, ctx.userId, { yearId });
      await audit(c, ctx, { action: 'school.fees.applied', entityType: 'academic_year', entityId: yearId, details: { created } });
      return { created };
    });
  }

  // ---------------- Frais dus d'un élève ----------------
  addCharge(ctx: RequestContext, studentId: string, x: { label: string; amount: string; currency: Currency; dueDate?: string | null; feeTypeId?: string | null }) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM students WHERE id = $1`, [studentId], 'Élève');
      if (x.feeTypeId) await one(c, `SELECT id FROM fee_types WHERE id = $1`, [x.feeTypeId], 'Type de frais');
      const row = (await c.query(
        `INSERT INTO student_charges(tenant_id, student_id, academic_year_id, fee_type_id, label, amount, currency, due_date, created_by)
         VALUES (app_tenant_id(), $1, (SELECT id FROM academic_years WHERE is_current), $2, $3, $4, $5, $6, $7)
         RETURNING id, label, amount::text AS amount, currency, due_date`,
        [studentId, x.feeTypeId ?? null, x.label, x.amount, x.currency, x.dueDate ?? null, ctx.userId],
      )).rows[0];
      await audit(c, ctx, { action: 'school.charge.created', entityType: 'student_charge', entityId: row.id, details: { student_id: studentId, ...x } });
      return row;
    });
  }

  cancelCharge(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const ch = await one(c, `SELECT * FROM student_charges WHERE id = $1 FOR UPDATE`, [id], 'Frais');
      if (ch.status === 'cancelled') throw new ConflictException({ code: 'ALREADY_CANCELLED', message: 'Ce frais est déjà annulé' });
      const paid = (await c.query(
        `SELECT count(*)::int AS n FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id WHERE pa.charge_id = $1 AND p.status = 'valid'`, [id],
      )).rows[0].n;
      if (paid) throw new ConflictException({ code: 'CHARGE_HAS_PAYMENTS', message: 'Des paiements sont imputés sur ce frais : annulez-les d\'abord, ou accordez une réduction.' });
      await c.query(`UPDATE student_charges SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`, [id, reason, ctx.userId]);
      await audit(c, ctx, { action: 'school.charge.cancelled', entityType: 'student_charge', entityId: id, reason, details: { amount: ch.amount, currency: ch.currency } });
      return { ok: true };
    });
  }

  addReduction(ctx: RequestContext, chargeId: string, x: { amount: string; reason: string }) {
    requireReason(x.reason);
    return this.tx(ctx, async (c) => {
      const ch = await one(c, `SELECT * FROM student_charges WHERE id = $1 FOR UPDATE`, [chargeId], 'Frais');
      if (ch.status !== 'open') throw new ConflictException({ code: 'CHARGE_CANCELLED', message: 'Ce frais est annulé' });
      const bal = (await c.query(`SELECT balance::text AS b FROM charge_balances WHERE charge_id = $1`, [chargeId])).rows[0].b;
      if (toCents(x.amount) > toCents(bal)) {
        throw new ConflictException({ code: 'REDUCTION_TOO_HIGH', message: `La réduction dépasse le reste à payer (${bal} ${ch.currency})` });
      }
      const row = (await c.query(
        `INSERT INTO charge_reductions(tenant_id, charge_id, amount, reason, created_by) VALUES (app_tenant_id(), $1, $2, $3, $4)
         RETURNING id, amount::text AS amount, reason, created_at`,
        [chargeId, x.amount, x.reason, ctx.userId],
      )).rows[0];
      await audit(c, ctx, { action: 'school.reduction.granted', entityType: 'charge_reduction', entityId: row.id, reason: x.reason,
        details: { charge_id: chargeId, amount: x.amount, currency: ch.currency } });
      return row;
    });
  }

  cancelReduction(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const r = await one(c, `SELECT * FROM charge_reductions WHERE id = $1 FOR UPDATE`, [id], 'Réduction');
      if (r.status !== 'active') throw new ConflictException({ code: 'ALREADY_CANCELLED', message: 'Cette réduction est déjà retirée' });
      await c.query(`UPDATE charge_reductions SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`, [id, reason, ctx.userId]);
      await audit(c, ctx, { action: 'school.reduction.cancelled', entityType: 'charge_reduction', entityId: id, reason });
      return { ok: true };
    });
  }

  /** Compte d'un élève : frais, réductions, paiements, soldes PAR DEVISE. */
  account(ctx: RequestContext, studentId: string) {
    return this.tx(ctx, async (c) => {
      const student = await one(c, `SELECT id, matricule, last_name, post_name, first_name, status FROM students WHERE id = $1`, [studentId], 'Élève');
      const charges = (await c.query(
        `SELECT ch.id, ch.label, ch.amount::text AS amount, ch.currency, ch.due_date, ch.status, ch.cancel_reason, ch.created_at,
                y.name AS year_name, b.reduced::text AS reduced, b.paid::text AS paid, b.balance::text AS balance,
                coalesce((SELECT json_agg(json_build_object('id', r.id, 'amount', r.amount::text, 'reason', r.reason, 'status', r.status,
                          'cancel_reason', r.cancel_reason, 'created_at', r.created_at) ORDER BY r.created_at)
                     FROM charge_reductions r WHERE r.charge_id = ch.id), '[]') AS reductions
           FROM student_charges ch
           JOIN charge_balances b ON b.charge_id = ch.id
           LEFT JOIN academic_years y ON y.id = ch.academic_year_id
          WHERE ch.student_id = $1
          ORDER BY ch.status, ch.due_date NULLS LAST, ch.created_at`,
        [studentId],
      )).rows;
      const payments = (await c.query(
        `SELECT p.id, p.receipt_no, p.paid_on, p.amount::text AS amount, p.currency, p.method, p.status, p.cancel_reason,
                p.fx_usd_cdf::text AS fx_usd_cdf, p.fx_rate_date, u.full_name AS cashier
           FROM payments p LEFT JOIN users u ON u.id = p.created_by
          WHERE p.student_id = $1 ORDER BY p.paid_on DESC, p.created_at DESC`,
        [studentId],
      )).rows;
      // Totaux séparés par devise : jamais d'addition USD + CDF.
      const totals: Record<string, { due: bigint; reduced: bigint; paid: bigint; balance: bigint }> = {};
      for (const ch of charges.filter((x) => x.status === 'open')) {
        const t = (totals[ch.currency] ??= { due: 0n, reduced: 0n, paid: 0n, balance: 0n });
        t.due += toCents(ch.amount); t.reduced += toCents(ch.reduced); t.paid += toCents(ch.paid); t.balance += toCents(ch.balance);
      }
      return {
        student, charges, payments,
        totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, {
          due: fromCents(v.due), reduced: fromCents(v.reduced), paid: fromCents(v.paid), balance: fromCents(v.balance),
        }])),
      };
    });
  }
}

export function assertAmount(v: string) {
  try {
    if (toCents(v) <= 0n) throw new Error();
  } catch {
    throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'Montant invalide (nombre positif, 2 décimales au plus)' });
  }
}

/** Compte de produits (classe 7) actif de l'école. */
async function assertIncomeAccount(c: DbClient, id: string) {
  const a = (await c.query(`SELECT kind, is_active FROM ledger_accounts WHERE id = $1`, [id])).rows[0];
  if (!a || a.kind !== 'income' || !a.is_active) {
    throw new BadRequestException({ code: 'INVALID_ACCOUNT', message: 'Choisissez un compte de produits (classe 7) actif' });
  }
}

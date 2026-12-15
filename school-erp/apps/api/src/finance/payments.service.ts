import { checkOfflineCapture } from '../common/offline.js';
import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { fullName, one, requireReason } from '../academics/shared.js';
import { convert, fromCents, min, toCents, toMicro, type Currency } from './money.js';
import { effectiveRate, requireRate, schoolToday, type RateRow } from './rates.service.js';

/** Un paiement ne peut pas être antidaté de plus de ce nombre de jours. */
export const BACKDATE_MAX_DAYS = 60;

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Espèces', mobile_money: 'Mobile money', bank_transfer: 'Virement', cheque: 'Chèque', other: 'Autre',
};

export interface PaymentInput {
  studentId: string;
  amount: string;
  currency: Currency;
  method: 'cash' | 'mobile_money' | 'bank_transfer' | 'cheque' | 'other';
  paidOn?: string;
  reference?: string | null;
  payerName?: string | null;
  notes?: string | null;
  /** Répartition explicite (montants dans la devise du paiement). Sinon : frais les plus anciens d'abord. */
  allocations?: { chargeId: string; amount: string }[];
  clientRef?: string;
  /** Caisse / compte qui reçoit l'argent (sinon : compte par défaut du mode et de la devise). */
  treasuryAccountId?: string | null;
  /** Heure de saisie sur l'appareil, pour une opération saisie hors ligne puis synchronisée. */
  capturedOfflineAt?: string;
}

interface OpenCharge { id: string; label: string; currency: Currency; balance: bigint }

const conflict = (code: string, message: string) => new ConflictException({ code, message });

@Injectable()
export class PaymentsService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /**
   * Encaissement. Tout se fait dans UNE transaction : numéro de reçu,
   * paiement, répartition, audit. Les frais visés sont verrouillés, ce qui
   * empêche deux caissiers d'encaisser deux fois le même solde.
   */
  create(ctx: RequestContext, x: PaymentInput) {
    return this.tx(ctx, async (c) => {
      if (x.clientRef) {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 4))`, [x.clientRef]);
        const prev = (await c.query(`SELECT id, student_id, amount::text AS amount, currency FROM payments WHERE client_ref = $1`, [x.clientRef])).rows[0];
        if (prev) {
          if (prev.student_id !== x.studentId || toCents(prev.amount) !== toCents(x.amount) || prev.currency !== x.currency) {
            throw conflict('CLIENT_REF_REUSED', 'Référence de soumission déjà utilisée pour un autre paiement');
          }
          return { payment: await this.load(c, prev.id), replayed: true };
        }
      }
      const offlineAt = await checkOfflineCapture(c, x.capturedOfflineAt);
      const amount = toCents(x.amount);
      if (amount <= 0n) throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'Montant invalide' });
      const student = await one(c, `SELECT id, last_name, post_name, first_name FROM students WHERE id = $1`, [x.studentId], 'Élève');
      const base: Currency = (await c.query(`SELECT base_currency FROM tenants WHERE id = app_tenant_id()`)).rows[0].base_currency;

      const today = await schoolToday(c);
      const paidOn = x.paidOn ?? today;
      if (paidOn > today) throw new BadRequestException({ code: 'DATE_IN_FUTURE', message: 'Date de paiement dans le futur' });
      if ((Date.parse(today) - Date.parse(paidOn)) / 86_400_000 > BACKDATE_MAX_DAYS) {
        throw new BadRequestException({ code: 'DATE_TOO_OLD', message: `Date de paiement antérieure de plus de ${BACKDATE_MAX_DAYS} jours` });
      }

      // Frais ouverts de l'élève, verrouillés, du plus ancien au plus récent.
      await c.query(`SELECT id FROM student_charges WHERE student_id = $1 AND status = 'open' ORDER BY id FOR UPDATE`, [x.studentId]);
      const open: OpenCharge[] = (await c.query(
        `SELECT ch.id, ch.label, ch.currency, b.balance::text AS balance
           FROM student_charges ch JOIN charge_balances b ON b.charge_id = ch.id
          WHERE ch.student_id = $1 AND ch.status = 'open' AND b.balance > 0
          ORDER BY ch.due_date NULLS LAST, ch.created_at, ch.id`,
        [x.studentId],
      )).rows.map((r) => ({ ...r, balance: toCents(r.balance) }));
      if (!open.length) throw conflict('NO_OUTSTANDING', "Cet élève n'a aucun frais à payer");

      // Frais ciblés
      let targets: { charge: OpenCharge; amount: bigint | null }[];
      if (x.allocations?.length) {
        const seen = new Set<string>();
        targets = x.allocations.map((a) => {
          const charge = open.find((o) => o.id === a.chargeId);
          if (!charge) throw conflict('CHARGE_NOT_PAYABLE', 'Un frais indiqué est introuvable, annulé ou déjà soldé');
          if (seen.has(a.chargeId)) throw new BadRequestException({ code: 'DUPLICATE_CHARGE', message: 'Frais indiqué deux fois' });
          seen.add(a.chargeId);
          return { charge, amount: toCents(a.amount) };
        });
        const sum = targets.reduce((s, t) => s + t.amount!, 0n);
        if (sum !== amount) throw new BadRequestException({ code: 'ALLOCATION_MISMATCH', message: 'La répartition ne correspond pas au montant payé' });
      } else {
        // Répartition automatique : d'abord les frais dans la devise du paiement (aucune
        // conversion), puis les autres ; chaque groupe du plus ancien au plus récent.
        targets = [...open.filter((o) => o.currency === x.currency), ...open.filter((o) => o.currency !== x.currency)]
          .map((charge) => ({ charge, amount: null }));
      }

      // Taux : chargé seulement si une conversion intervient réellement
      // (vers la devise d'un frais ou vers la devise de référence).
      let rate: RateRow | null = null;
      const micro = async () => {
        rate ??= await requireRate(c, paidOn);
        return toMicro(rate.rate);
      };

      // Répartition
      const allocs: { chargeId: string; amount: bigint; applied: bigint }[] = [];
      let remaining = amount;
      for (const t of targets) {
        if (remaining <= 0n) break;
        const m = t.charge.currency === x.currency ? null : await micro();
        // Montant nécessaire pour solder ce frais, dans la devise du paiement.
        const needed = convert(t.charge.balance, t.charge.currency, x.currency, m);
        const part = t.amount ?? min(remaining, needed);
        if (part <= 0n) continue;
        if (part > needed) {
          throw conflict('OVERPAYMENT', `Le montant affecté à « ${t.charge.label} » dépasse son reste à payer`);
        }
        // Montant imputé dans la devise du frais : solde complet si le paiement couvre le besoin.
        const applied = part === needed ? t.charge.balance : min(t.charge.balance, convert(part, x.currency, t.charge.currency, m));
        if (applied <= 0n) throw new BadRequestException({ code: 'AMOUNT_TOO_SMALL', message: 'Montant trop faible pour être converti' });
        allocs.push({ chargeId: t.charge.id, amount: part, applied });
        remaining -= part;
      }
      if (remaining > 0n) {
        throw conflict('OVERPAYMENT', `Le montant dépasse le reste à payer de ${fromCents(remaining)} ${x.currency} : réduisez le montant.`);
      }
      if (x.currency !== base) await micro();
      const fx = rate as RateRow | null;

      if (x.treasuryAccountId) {
        const t = await one(c, `SELECT currency, is_active, treasury_kind FROM ledger_accounts WHERE id = $1`, [x.treasuryAccountId], 'Caisse');
        if (!t.treasury_kind || !t.is_active || t.currency !== x.currency) {
          throw new BadRequestException({ code: 'INVALID_TREASURY', message: `Choisissez une caisse active en ${x.currency}` });
        }
      }
      const amountRef = convert(amount, x.currency, base, fx ? toMicro(fx.rate) : null);
      const year = paidOn.slice(0, 4);
      const n = (await c.query(`SELECT app_next_counter($1) AS n`, [`receipt:${year}`])).rows[0].n;
      const receiptNo = `${year}-${String(n).padStart(6, '0')}`;
      const p = (await c.query(
        `INSERT INTO payments(tenant_id, receipt_no, student_id, paid_on, amount, currency, method, reference, payer_name, notes,
                              reference_currency, amount_reference, fx_usd_cdf, fx_rate_id, fx_rate_date, fx_rate_source,
                              client_ref, verify_token, created_by, treasury_account_id, offline_captured_at)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING id`,
        [receiptNo, x.studentId, paidOn, fromCents(amount), x.currency, x.method, x.reference ?? null, x.payerName ?? null, x.notes ?? null,
         base, fromCents(amountRef), fx?.rate ?? null, fx?.id ?? null, fx?.rate_date ?? null, fx?.source ?? null,
         x.clientRef ?? null, randomBytes(18).toString('base64url'), ctx.userId, x.treasuryAccountId ?? null, offlineAt],
      )).rows[0];
      for (const a of allocs) {
        await c.query(
          `INSERT INTO payment_allocations(tenant_id, payment_id, charge_id, amount, applied_amount) VALUES (app_tenant_id(), $1, $2, $3, $4)`,
          [p.id, a.chargeId, fromCents(a.amount), fromCents(a.applied)],
        );
      }
      // Écriture comptable dans la même transaction (contrôlée par la base à la validation).
      await c.query(`SELECT acc_post_payment($1)`, [p.id]);
      await audit(c, ctx, {
        action: 'school.payment.created', entityType: 'payment', entityId: p.id,
        details: { receipt_no: receiptNo, student_id: x.studentId, student: fullName(student), amount: fromCents(amount), currency: x.currency,
          method: x.method, fx_usd_cdf: fx?.rate ?? null, offline_captured_at: offlineAt, allocations: allocs.map((a) => ({ charge_id: a.chargeId, amount: fromCents(a.amount), applied: fromCents(a.applied) })) },
      });
      return { payment: await this.load(c, p.id), replayed: false };
    });
  }

  private async load(c: DbClient, id: string) {
    const p = await one(c,
      `SELECT p.id, p.receipt_no, p.paid_on, p.amount::text AS amount, p.currency, p.method, p.reference, p.payer_name, p.notes,
              p.reference_currency, p.amount_reference::text AS amount_reference, p.fx_usd_cdf::text AS fx_usd_cdf, p.fx_rate_date,
              p.fx_rate_source, p.status, p.cancel_reason, p.cancelled_at, p.verify_token, p.print_count, p.created_at, p.created_by,
              p.offline_captured_at,
              u.full_name AS cashier, cu.full_name AS cancelled_by_name,
              s.id AS student_id, s.matricule, s.last_name, s.post_name, s.first_name,
              (SELECT cl.name FROM enrollments e JOIN classes cl ON cl.id = e.class_id
                WHERE e.student_id = s.id AND e.status = 'active' ORDER BY e.enrolled_on DESC LIMIT 1) AS class_name,
              t.name AS school_name, t.address AS school_address, t.phone AS school_phone
         FROM payments p
         JOIN students s ON s.id = p.student_id
         JOIN tenants t ON t.id = p.tenant_id
         LEFT JOIN users u ON u.id = p.created_by
         LEFT JOIN users cu ON cu.id = p.cancelled_by
        WHERE p.id = $1`, [id], 'Paiement');
    const allocations = (await c.query(
      `SELECT pa.charge_id, pa.amount::text AS amount, pa.applied_amount::text AS applied_amount, ch.label, ch.currency AS charge_currency,
              b.balance::text AS balance_now
         FROM payment_allocations pa JOIN student_charges ch ON ch.id = pa.charge_id JOIN charge_balances b ON b.charge_id = ch.id
        WHERE pa.payment_id = $1 ORDER BY ch.due_date NULLS LAST, ch.created_at`, [id],
    )).rows;
    return { ...p, allocations };
  }

  get(ctx: RequestContext, id: string) {
    return this.tx(ctx, (c) => this.load(c, id));
  }

  /** Impression : la 1re est l'ORIGINAL, les suivantes des DUPLICATA (compteur infalsifiable côté serveur). */
  print(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const r = (await c.query(`UPDATE payments SET print_count = print_count + 1 WHERE id = $1 RETURNING print_count`, [id])).rows[0];
      if (!r) await one(c, `SELECT id FROM payments WHERE id = $1`, [id], 'Paiement');
      const p = await this.load(c, id);
      await audit(c, ctx, { action: 'school.payment.printed', entityType: 'payment', entityId: id, details: { print_count: r.print_count } });
      return { ...p, copy: r.print_count === 1 ? 'ORIGINAL' : 'DUPLICATA' };
    });
  }

  /** Annulation : motif obligatoire, jamais par l'auteur du paiement (séparation des tâches). */
  cancel(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const p = await one(c, `SELECT id, status, created_by, receipt_no, amount::text AS amount, currency FROM payments WHERE id = $1 FOR UPDATE`, [id], 'Paiement');
      if (p.status === 'cancelled') throw conflict('ALREADY_CANCELLED', 'Ce paiement est déjà annulé');
      if (p.created_by === ctx.userId) {
        throw new ForbiddenException({ code: 'SELF_CANCEL_FORBIDDEN', message: 'Vous ne pouvez pas annuler un paiement que vous avez encaissé : demandez à un responsable.' });
      }
      await c.query(`UPDATE payments SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`, [id, reason, ctx.userId]);
      await c.query(`SELECT acc_post_payment_cancel($1)`, [id]);
      await audit(c, ctx, { action: 'school.payment.cancelled', entityType: 'payment', entityId: id, reason,
        details: { receipt_no: p.receipt_no, amount: p.amount, currency: p.currency } });
      return this.load(c, id);
    });
  }

  // ---------------- Rapports ----------------

  /** Journal de caisse : paiements d'une période, totaux PAR DEVISE et par mode. */
  journal(ctx: RequestContext, q: { from?: string; to?: string; cashierId?: string; status?: 'valid' | 'cancelled' | 'all' }) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const from = q.from ?? today;
      const to = q.to ?? from;
      if (to < from) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Période invalide' });
      const rows = (await c.query(
        `SELECT p.id, p.receipt_no, p.paid_on, p.amount::text AS amount, p.currency, p.method, p.reference, p.status,
                p.cancel_reason, p.fx_usd_cdf::text AS fx_usd_cdf, p.amount_reference::text AS amount_reference, p.reference_currency,
                p.created_at, s.id AS student_id, s.matricule, s.last_name, s.post_name, s.first_name, u.full_name AS cashier
           FROM payments p JOIN students s ON s.id = p.student_id LEFT JOIN users u ON u.id = p.created_by
          WHERE p.paid_on BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR p.created_by = $3)
            AND ($4 = 'all' OR p.status = $4)
          ORDER BY p.paid_on, p.receipt_no`,
        [from, to, q.cashierId ?? null, q.status ?? 'all'],
      )).rows;
      const totals: Record<string, { total: bigint; count: number; byMethod: Record<string, bigint> }> = {};
      for (const r of rows.filter((x) => x.status === 'valid')) {
        const t = (totals[r.currency] ??= { total: 0n, count: 0, byMethod: {} });
        t.total += toCents(r.amount); t.count++;
        t.byMethod[r.method] = (t.byMethod[r.method] ?? 0n) + toCents(r.amount);
      }
      const cashiers = (await c.query(
        `SELECT DISTINCT u.id, u.full_name FROM payments p JOIN users u ON u.id = p.created_by ORDER BY u.full_name`,
      )).rows;
      return {
        from, to, rows, cashiers,
        cancelledCount: rows.filter((x) => x.status === 'cancelled').length,
        totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, {
          total: fromCents(v.total), count: v.count,
          byMethod: Object.fromEntries(Object.entries(v.byMethod).map(([m, a]) => [m, fromCents(a)])),
        }])),
      };
    });
  }

  async journalCsv(ctx: RequestContext, q: Parameters<PaymentsService['journal']>[1]) {
    const j = await this.journal(ctx, q);
    return {
      filename: `journal-caisse-${j.from}_${j.to}.csv`,
      csv: toCsv(
        ['Date', 'N° reçu', 'Matricule', 'Élève', 'Montant', 'Devise', 'Mode', 'Référence', 'Taux USD/CDF', 'Contre-valeur', 'Devise réf.', 'Caissier', 'Statut', "Motif d'annulation"],
        j.rows.map((r) => [r.paid_on, r.receipt_no, r.matricule, fullName(r), r.amount.replace('.', ','), r.currency, METHOD_LABELS[r.method],
          r.reference, r.fx_usd_cdf?.replace('.', ','), r.amount_reference.replace('.', ','), r.reference_currency, r.cashier,
          r.status === 'valid' ? 'Valide' : 'Annulé', r.cancel_reason]),
      ),
    };
  }

  /** Impayés : reste à payer par élève et PAR DEVISE (jamais additionnées). */
  debtors(ctx: RequestContext, q: { yearId?: string; classId?: string; overdueOnly?: boolean }) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const rows = (await c.query(
        `WITH yr AS (SELECT coalesce($1::uuid, (SELECT id FROM academic_years WHERE is_current)) AS id)
         SELECT s.id AS student_id, s.matricule, s.last_name, s.post_name, s.first_name, cl.id AS class_id, cl.name AS class_name,
                ch.currency, sum(b.balance)::text AS balance,
                sum(b.balance) FILTER (WHERE ch.due_date < $3::date)::text AS overdue,
                min(ch.due_date) FILTER (WHERE b.balance > 0) AS oldest_due,
                count(*) FILTER (WHERE b.balance > 0)::int AS open_charges
           FROM student_charges ch
           JOIN charge_balances b ON b.charge_id = ch.id
           JOIN students s ON s.id = ch.student_id
           LEFT JOIN enrollments e ON e.student_id = s.id AND e.academic_year_id = (SELECT id FROM yr) AND e.status <> 'cancelled'
           LEFT JOIN classes cl ON cl.id = e.class_id
          WHERE ch.status = 'open' AND b.balance > 0
            AND (ch.academic_year_id = (SELECT id FROM yr) OR ch.academic_year_id IS NULL)
            AND ($2::uuid IS NULL OR cl.id = $2)
            AND (NOT $4 OR ch.due_date < $3::date)
          GROUP BY s.id, cl.id, ch.currency
          ORDER BY cl.name NULLS LAST, s.last_name, s.first_name, ch.currency`,
        [q.yearId ?? null, q.classId ?? null, today, q.overdueOnly ?? false],
      )).rows;
      const totals: Record<string, { balance: bigint; overdue: bigint; students: Set<string> }> = {};
      for (const r of rows) {
        const t = (totals[r.currency] ??= { balance: 0n, overdue: 0n, students: new Set() });
        t.balance += toCents(r.balance); t.overdue += toCents(r.overdue ?? '0'); t.students.add(r.student_id);
      }
      return {
        today, rows,
        totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, { balance: fromCents(v.balance), overdue: fromCents(v.overdue), students: v.students.size }])),
      };
    });
  }

  async debtorsCsv(ctx: RequestContext, q: Parameters<PaymentsService['debtors']>[1]) {
    const d = await this.debtors(ctx, q);
    return {
      filename: `impayes-${d.today}.csv`,
      csv: toCsv(
        ['Classe', 'Matricule', 'Élève', 'Devise', 'Reste à payer', 'Dont en retard', 'Plus ancienne échéance', 'Frais ouverts'],
        d.rows.map((r) => [r.class_name, r.matricule, fullName(r), r.currency, r.balance.replace('.', ','), (r.overdue ?? '0.00').replace('.', ','), r.oldest_due, r.open_charges]),
      ),
    };
  }

  /** Tableau de bord financier : chiffres par devise + taux du jour. */
  summary(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const year = (await c.query(
        `SELECT id, name FROM academic_years WHERE ($1::uuid IS NULL AND is_current) OR id = $1`, [yearId ?? null],
      )).rows[0] ?? null;
      const byCurrency = (await c.query(
        `SELECT ch.currency, sum(ch.amount)::text AS charged, sum(b.reduced)::text AS reduced, sum(b.paid)::text AS paid,
                sum(b.balance)::text AS balance, coalesce(sum(b.balance) FILTER (WHERE ch.due_date < $2::date), 0)::text AS overdue,
                count(DISTINCT ch.student_id) FILTER (WHERE b.balance > 0)::int AS debtors
           FROM student_charges ch JOIN charge_balances b ON b.charge_id = ch.id
          WHERE ch.status = 'open' AND ch.academic_year_id = $1
          GROUP BY ch.currency ORDER BY ch.currency`,
        [year?.id ?? null, today],
      )).rows;
      const collected = (await c.query(
        `SELECT currency,
                coalesce(sum(amount) FILTER (WHERE paid_on = $1::date), 0)::text AS today,
                coalesce(sum(amount) FILTER (WHERE date_trunc('month', paid_on) = date_trunc('month', $1::date)), 0)::text AS month,
                count(*) FILTER (WHERE paid_on = $1::date)::int AS today_count
           FROM payments WHERE status = 'valid' AND paid_on >= date_trunc('month', $1::date) - interval '1 month'
          GROUP BY currency ORDER BY currency`,
        [today],
      )).rows;
      const daily = (await c.query(
        `SELECT d::date::text AS day, cur.currency,
                coalesce((SELECT sum(amount) FROM payments p WHERE p.status = 'valid' AND p.paid_on = d::date AND p.currency = cur.currency), 0)::text AS amount
           FROM generate_series($1::date - 29, $1::date, interval '1 day') d
          CROSS JOIN (VALUES ('USD'::currency_code), ('CDF'::currency_code)) cur(currency)
          ORDER BY d, cur.currency`,
        [today],
      )).rows;
      const rate = await effectiveRate(c, today);
      return { today, year, byCurrency, collected, daily, rate };
    });
  }

  /** Vérification publique d'un reçu (QR code) : strict minimum, sans connexion. */
  verify(token: string) {
    return this.db.tx({}, async (c) => (await c.query(
      `SELECT school_name, receipt_no, paid_on, amount::text AS amount, currency, student, status, cancelled_at FROM public_verify_receipt($1)`, [token],
    )).rows[0] ?? null);
  }
}

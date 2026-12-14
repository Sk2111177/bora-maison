import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';
import { fromCents, toCents } from '../finance/money.js';
import { buildLines, conflict, createEntry, entryOf, JOURNAL_OF, lockTreasury, opDate, requireFunds, reverseEntry } from './ledger.js';

/** Une dépense ne peut pas être antidatée de plus de ce nombre de jours. */
export const EXPENSE_BACKDATE_MAX_DAYS = 60;

export interface ExpenseInput {
  expenseDate?: string;
  accountId: string;
  treasuryAccountId: string;
  amount: string;
  beneficiary: string;
  reference?: string | null;
  description: string;
  clientRef?: string;
}

const COLUMNS = `e.id, e.expense_no, e.expense_date, e.amount::text AS amount, e.currency, e.beneficiary, e.reference, e.description,
  e.status, e.created_at, e.decided_at, e.decision_note, e.amount_base::text AS amount_base, e.reference_currency,
  e.fx_usd_cdf::text AS fx_usd_cdf, e.cancel_reason, e.cancelled_at, e.requested_by, e.decided_by,
  a.id AS account_id, a.code AS account_code, a.name AS account_name,
  t.id AS treasury_account_id, t.code AS treasury_code, t.name AS treasury_name,
  ru.full_name AS requested_by_name, du.full_name AS decided_by_name, cu.full_name AS cancelled_by_name`;
const FROM = `FROM expenses e
  JOIN ledger_accounts a ON a.id = e.account_id
  JOIN ledger_accounts t ON t.id = e.treasury_account_id
  LEFT JOIN users ru ON ru.id = e.requested_by
  LEFT JOIN users du ON du.id = e.decided_by
  LEFT JOIN users cu ON cu.id = e.cancelled_by`;

export const EXPENSE_STATUS: Record<string, string> = { pending: 'En attente', validated: 'Validée', rejected: 'Rejetée', cancelled: 'Annulée' };

/**
 * Dépenses : la demande (caissier, secrétaire...) et la validation (directeur,
 * comptable) sont faites par deux personnes différentes. Seule la validation
 * fait sortir l'argent de la caisse et passe l'écriture.
 */
@Injectable()
export class ExpensesService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /** Comptes proposés à la saisie : charges (classe 6) et caisses actives. */
  options(ctx: RequestContext) {
    return this.tx(ctx, async (c) => ({
      expenseAccounts: (await c.query(
        `SELECT id, code, name FROM ledger_accounts WHERE kind = 'expense' AND is_active AND system_role IS NULL ORDER BY code`)).rows,
      treasuryAccounts: (await c.query(
        `SELECT id, code, name, currency, treasury_kind FROM ledger_accounts WHERE treasury_kind IS NOT NULL AND is_active ORDER BY code`)).rows,
    }));
  }

  private load(c: DbClient, id: string) {
    return one(c, `SELECT ${COLUMNS} ${FROM} WHERE e.id = $1`, [id], 'Dépense');
  }

  get(ctx: RequestContext, id: string) {
    return this.tx(ctx, (c) => this.load(c, id));
  }

  list(ctx: RequestContext, q: { status?: string; from?: string; to?: string }) {
    return this.tx(ctx, async (c) => {
      const rows = (await c.query(
        `SELECT ${COLUMNS} ${FROM}
          WHERE ($1::text IS NULL OR e.status = $1) AND ($2::date IS NULL OR e.expense_date >= $2) AND ($3::date IS NULL OR e.expense_date <= $3)
          ORDER BY e.expense_date DESC, e.expense_no DESC LIMIT 500`,
        [q.status ?? null, q.from ?? null, q.to ?? null],
      )).rows;
      // Totaux par devise (jamais additionnés entre devises).
      const totals: Record<string, Record<string, string>> = {};
      for (const r of rows) {
        totals[r.currency] ??= {};
        const cur = toCents(totals[r.currency][r.status] ?? '0');
        totals[r.currency][r.status] = fromCents(cur + toCents(r.amount));
      }
      return { rows, totals, pendingCount: rows.filter((r) => r.status === 'pending').length };
    });
  }

  async listCsv(ctx: RequestContext, q: { status?: string; from?: string; to?: string }) {
    const { rows } = await this.list(ctx, q);
    const csv = toCsv(
      ['N°', 'Date', 'Compte', 'Libellé compte', 'Caisse', 'Montant', 'Devise', 'Contre-valeur', 'Devise réf.', 'Bénéficiaire', 'Référence', 'Description', 'Statut', 'Demandé par', 'Décidé par'],
      rows.map((r) => [r.expense_no, r.expense_date, r.account_code, r.account_name, r.treasury_code, r.amount, r.currency, r.amount_base ?? '',
        r.reference_currency ?? '', r.beneficiary, r.reference ?? '', r.description, EXPENSE_STATUS[r.status], r.requested_by_name, r.decided_by_name ?? '']),
    );
    return { filename: `depenses-${q.from ?? 'debut'}-${q.to ?? 'fin'}.csv`, csv };
  }

  create(ctx: RequestContext, x: ExpenseInput) {
    return this.tx(ctx, async (c) => {
      if (x.clientRef) {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 5))`, [x.clientRef]);
        const prev = (await c.query(`SELECT id, amount::text AS amount, treasury_account_id FROM expenses WHERE client_ref = $1`, [x.clientRef])).rows[0];
        if (prev) {
          if (toCents(prev.amount) !== toCents(x.amount) || prev.treasury_account_id !== x.treasuryAccountId) {
            throw conflict('CLIENT_REF_REUSED', 'Référence de soumission déjà utilisée pour une autre dépense');
          }
          return { expense: await this.load(c, prev.id), replayed: true };
        }
      }
      const date = await opDate(c, x.expenseDate);
      const age = (Date.parse(await opDate(c, undefined)) - Date.parse(date)) / 86_400_000;
      if (age > EXPENSE_BACKDATE_MAX_DAYS) {
        throw new BadRequestException({ code: 'DATE_TOO_OLD', message: `Une dépense ne peut pas être antidatée de plus de ${EXPENSE_BACKDATE_MAX_DAYS} jours` });
      }
      const acc = await one(c, `SELECT kind, is_active, system_role, code FROM ledger_accounts WHERE id = $1`, [x.accountId], 'Compte de charge');
      if (acc.kind !== 'expense' || !acc.is_active || acc.system_role) {
        throw new BadRequestException({ code: 'INVALID_ACCOUNT', message: 'Choisissez un compte de charge (classe 6) actif' });
      }
      const t = await one(c, `SELECT currency, treasury_kind, is_active FROM ledger_accounts WHERE id = $1`, [x.treasuryAccountId], 'Caisse');
      if (!t.treasury_kind || !t.is_active) throw new BadRequestException({ code: 'INVALID_TREASURY', message: 'Choisissez une caisse active' });
      const year = date.slice(0, 4);
      const n = (await c.query(`SELECT app_next_counter($1) AS n`, [`expense:${year}`])).rows[0].n;
      const no = `${year}-${String(n).padStart(6, '0')}`;
      const row = (await c.query(
        `INSERT INTO expenses(tenant_id, expense_no, expense_date, account_id, treasury_account_id, amount, currency, beneficiary, reference,
                              description, requested_by, client_ref)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [no, date, x.accountId, x.treasuryAccountId, fromCents(toCents(x.amount)), t.currency, x.beneficiary, x.reference ?? null,
         x.description, ctx.userId, x.clientRef ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.expense.created', entityType: 'expense', entityId: row.id,
        details: { expense_no: no, amount: x.amount, currency: t.currency, account: acc.code, beneficiary: x.beneficiary } });
      return { expense: await this.load(c, row.id), replayed: false };
    });
  }

  private async pending(c: DbClient, ctx: RequestContext, id: string, verb: string) {
    const e = await one(c, `SELECT * FROM expenses WHERE id = $1 FOR UPDATE`, [id], 'Dépense');
    if (e.status !== 'pending') throw conflict('NOT_PENDING', 'Cette dépense a déjà été traitée');
    if (e.requested_by === ctx.userId) {
      throw new ForbiddenException({ code: 'SELF_VALIDATE_FORBIDDEN', message: `Vous ne pouvez pas ${verb} une dépense que vous avez demandée : une autre personne doit le faire.` });
    }
    return e;
  }

  /** Validation : contrôle du solde de la caisse, sortie d'argent, écriture (charge au débit, caisse au crédit). */
  validate(ctx: RequestContext, id: string, note?: string | null) {
    return this.tx(ctx, async (c) => {
      const e = await this.pending(c, ctx, id, 'valider');
      const t = await lockTreasury(c, e.treasury_account_id);
      const cents = toCents(e.amount);
      await requireFunds(c, t, cents);
      const { lines, rate, base } = await buildLines(c, e.expense_date, [
        { accountId: e.account_id, label: e.description, debit: cents, currency: e.currency },
        { accountId: t.id, label: `${e.beneficiary}${e.reference ? ' — ' + e.reference : ''}`, credit: cents, currency: e.currency },
      ]);
      const amountBase = String(lines[0].debit_base);
      await c.query(
        `UPDATE expenses SET status = 'validated', decided_by = $2, decided_at = now(), decision_note = $3, reference_currency = $4,
                amount_base = $5, fx_usd_cdf = $6, fx_rate_id = $7, fx_rate_date = $8 WHERE id = $1`,
        [id, ctx.userId, note ?? null, base, amountBase, rate?.rate ?? null, rate?.id ?? null, rate?.rate_date ?? null],
      );
      await createEntry(c, ctx.userId, { date: e.expense_date, journal: JOURNAL_OF[t.treasury_kind],
        label: `Dépense ${e.expense_no} — ${e.beneficiary}`, sourceType: 'expense', sourceId: id, lines });
      await audit(c, ctx, { action: 'school.expense.validated', entityType: 'expense', entityId: id,
        details: { expense_no: e.expense_no, amount: e.amount, currency: e.currency, amount_base: amountBase } });
      return this.load(c, id);
    });
  }

  reject(ctx: RequestContext, id: string, note: string) {
    requireReason(note);
    return this.tx(ctx, async (c) => {
      const e = await this.pending(c, ctx, id, 'rejeter');
      await c.query(`UPDATE expenses SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1`, [id, ctx.userId, note]);
      await audit(c, ctx, { action: 'school.expense.rejected', entityType: 'expense', entityId: id, reason: note, details: { expense_no: e.expense_no } });
      return this.load(c, id);
    });
  }

  /** Annulation d'une dépense validée : contre-passation (l'argent revient en caisse), motif obligatoire. */
  cancel(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const e = await one(c, `SELECT * FROM expenses WHERE id = $1 FOR UPDATE`, [id], 'Dépense');
      if (e.status !== 'validated') throw conflict('NOT_VALIDATED', 'Seule une dépense validée peut être annulée');
      await c.query(`UPDATE expenses SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`, [id, reason, ctx.userId]);
      await reverseEntry(c, ctx.userId, await entryOf(c, 'expense', id), 'expense_cancel', id, reason);
      await audit(c, ctx, { action: 'school.expense.cancelled', entityType: 'expense', entityId: id, reason,
        details: { expense_no: e.expense_no, amount: e.amount, currency: e.currency } });
      return this.load(c, id);
    });
  }
}

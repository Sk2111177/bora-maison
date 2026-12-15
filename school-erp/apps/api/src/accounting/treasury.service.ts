import { BadRequestException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';
import { fromCents, toCents } from '../finance/money.js';
import { schoolToday } from '../finance/rates.service.js';
import {
  buildLines, conflict, createEntry, entryOf, JOURNAL_OF, lockTreasury, opDate, requireFunds, reverseEntry, roleAccount, treasuryBalance,
} from './ledger.js';

export interface TransferInput {
  transferDate?: string;
  fromAccountId: string;
  toAccountId: string;
  amountOut: string;
  /** Montant reçu, obligatoire pour un change USD ↔ CDF (montant réellement obtenu). */
  amountIn?: string;
  note?: string | null;
  clientRef?: string;
}

/**
 * Trésorerie : soldes de chaque caisse / banque / mobile money dans SA
 * devise, virements internes (y compris change) et arrêtés de caisse.
 */
@Injectable()
export class TreasuryService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /** Comptes de trésorerie actifs (choix de la caisse à l'encaissement). */
  options(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT id, code, name, currency, treasury_kind, is_default_treasury FROM ledger_accounts
        WHERE treasury_kind IS NOT NULL AND is_active ORDER BY code`)).rows);
  }

  /** Soldes par compte, dans la devise du compte ; totaux par devise. */
  balances(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const accounts = (await c.query(
        `SELECT a.id, a.code, a.name, a.currency, a.treasury_kind, a.is_default_treasury, a.is_active,
                (coalesce(sum(l.debit), 0.00) - coalesce(sum(l.credit), 0.00))::text AS balance,
                coalesce(sum(l.debit) FILTER (WHERE e.entry_date = $1), 0.00)::text AS in_today,
                coalesce(sum(l.credit) FILTER (WHERE e.entry_date = $1), 0.00)::text AS out_today,
                (SELECT max(cc.created_at) FROM cash_counts cc WHERE cc.treasury_account_id = a.id) AS last_count_at
           FROM ledger_accounts a
           LEFT JOIN journal_lines l ON l.account_id = a.id
           LEFT JOIN journal_entries e ON e.id = l.entry_id
          WHERE a.treasury_kind IS NOT NULL
          GROUP BY a.id ORDER BY a.code`, [today],
      )).rows;
      const totals: Record<string, string> = {};
      for (const a of accounts) totals[a.currency] = fromCents(toCents(totals[a.currency] ?? '0') + signed(a.balance));
      return { today, accounts, totals };
    });
  }

  /** Mouvements récents d'un compte de trésorerie (dans sa devise). */
  movements(ctx: RequestContext, accountId: string, q: { from?: string; to?: string }) {
    return this.tx(ctx, async (c) => {
      const a = await one(c, `SELECT id, code, name, currency, treasury_kind FROM ledger_accounts WHERE id = $1 AND treasury_kind IS NOT NULL`, [accountId], 'Caisse');
      const today = await schoolToday(c);
      const to = q.to ?? today;
      const from = q.from ?? to.slice(0, 8) + '01';
      const opening = (await c.query(
        `SELECT (coalesce(sum(l.debit), 0.00) - coalesce(sum(l.credit), 0.00))::text AS b FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE l.account_id = $1 AND e.entry_date < $2`, [accountId, from])).rows[0].b;
      const rows = (await c.query(
        `SELECT e.id AS entry_id, e.entry_no, e.entry_date, e.journal, e.label AS entry_label, e.source_type, e.source_id, l.label,
                l.debit::text AS debit, l.credit::text AS credit
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE l.account_id = $1 AND e.entry_date BETWEEN $2 AND $3
          ORDER BY e.entry_date, e.entry_no, l.line_no`, [accountId, from, to])).rows;
      let run = signed(opening);
      for (const r of rows) { run += toCents(r.debit) - toCents(r.credit); r.balance = fromCents(run); }
      return { account: a, from, to, opening: fromCents(signed(opening)), closing: fromCents(run), rows };
    });
  }

  transfers(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT t.id, t.transfer_date, t.amount_out::text AS amount_out, t.currency_out, t.amount_in::text AS amount_in, t.currency_in,
              t.note, t.status, t.cancel_reason, t.cancelled_at, t.created_at,
              f.code AS from_code, f.name AS from_name, d.code AS to_code, d.name AS to_name, u.full_name AS created_by_name
         FROM treasury_transfers t JOIN ledger_accounts f ON f.id = t.from_account_id JOIN ledger_accounts d ON d.id = t.to_account_id
         LEFT JOIN users u ON u.id = t.created_by
        ORDER BY t.transfer_date DESC, t.created_at DESC LIMIT 200`)).rows);
  }

  /**
   * Virement interne. Change USD ↔ CDF : le montant reçu est celui
   * réellement obtenu ; l'écart avec le taux du jour est un gain ou une
   * perte de change, comptabilisé automatiquement.
   */
  transfer(ctx: RequestContext, x: TransferInput) {
    return this.tx(ctx, async (c) => {
      if (x.clientRef) {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [x.clientRef]);
        const prev = (await c.query(`SELECT id, amount_out::text AS amount_out FROM treasury_transfers WHERE client_ref = $1`, [x.clientRef])).rows[0];
        if (prev) {
          if (toCents(prev.amount_out) !== toCents(x.amountOut)) throw conflict('CLIENT_REF_REUSED', 'Référence de soumission déjà utilisée');
          return { transfer: prev, replayed: true };
        }
      }
      if (x.fromAccountId === x.toAccountId) throw new BadRequestException({ code: 'SAME_ACCOUNT', message: 'Choisissez deux comptes différents' });
      const date = await opDate(c, x.transferDate);
      // Verrouillage dans un ordre fixe : pas d'interblocage entre deux virements croisés.
      const [first, second] = [x.fromAccountId, x.toAccountId].sort();
      const locked = [await lockTreasury(c, first, 'Compte'), await lockTreasury(c, second, 'Compte')];
      const from = locked.find((a) => a.id === x.fromAccountId)!;
      const to = locked.find((a) => a.id === x.toAccountId)!;
      const out = toCents(x.amountOut);
      let inn: bigint;
      if (from.currency === to.currency) {
        if (x.amountIn && toCents(x.amountIn) !== out) {
          throw new BadRequestException({ code: 'AMOUNT_MISMATCH', message: 'Même devise : le montant reçu doit être égal au montant envoyé' });
        }
        inn = out;
      } else {
        if (!x.amountIn) throw new BadRequestException({ code: 'AMOUNT_IN_REQUIRED', message: `Indiquez le montant obtenu en ${to.currency}` });
        inn = toCents(x.amountIn);
      }
      await requireFunds(c, from, out);
      const row = (await c.query(
        `INSERT INTO treasury_transfers(tenant_id, transfer_date, from_account_id, to_account_id, amount_out, currency_out, amount_in, currency_in,
                                        note, client_ref, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [date, from.id, to.id, fromCents(out), from.currency, fromCents(inn), to.currency, x.note ?? null, x.clientRef ?? null, ctx.userId],
      )).rows[0];
      const { lines } = await buildLines(c, date, [
        { accountId: to.id, label: `Depuis ${from.code} ${from.name}`, debit: inn, currency: to.currency },
        { accountId: from.id, label: `Vers ${to.code} ${to.name}`, credit: out, currency: from.currency },
      ], 'Résultat de change');
      await createEntry(c, ctx.userId, { date, journal: JOURNAL_OF[from.treasury_kind],
        label: from.currency === to.currency ? `Virement ${from.code} → ${to.code}` : `Change ${from.currency} → ${to.currency} (${from.code} → ${to.code})`,
        sourceType: 'transfer', sourceId: row.id, lines });
      await audit(c, ctx, { action: 'school.treasury.transfer', entityType: 'treasury_transfer', entityId: row.id,
        details: { from: from.code, to: to.code, amount_out: fromCents(out), currency_out: from.currency, amount_in: fromCents(inn), currency_in: to.currency } });
      return { transfer: { id: row.id }, replayed: false };
    });
  }

  /** Annulation d'un virement : l'argent doit encore être sur le compte de destination. */
  cancelTransfer(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const t = await one(c, `SELECT * FROM treasury_transfers WHERE id = $1 FOR UPDATE`, [id], 'Virement');
      if (t.status === 'cancelled') throw conflict('ALREADY_CANCELLED', 'Ce virement est déjà annulé');
      const dest = await lockTreasury(c, t.to_account_id, 'Compte');
      await requireFunds(c, dest, toCents(t.amount_in));
      await c.query(`UPDATE treasury_transfers SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, cancelled_at = now() WHERE id = $1`, [id, reason, ctx.userId]);
      await reverseEntry(c, ctx.userId, await entryOf(c, 'transfer', id), 'transfer_cancel', id, reason);
      await audit(c, ctx, { action: 'school.treasury.transfer_cancelled', entityType: 'treasury_transfer', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }

  counts(ctx: RequestContext, accountId?: string) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT cc.id, cc.count_date, cc.currency, cc.expected::text AS expected, cc.counted::text AS counted, cc.difference::text AS difference,
              cc.note, cc.created_at, a.code AS account_code, a.name AS account_name, u.full_name AS created_by_name, e.entry_no
         FROM cash_counts cc JOIN ledger_accounts a ON a.id = cc.treasury_account_id LEFT JOIN users u ON u.id = cc.created_by
         LEFT JOIN journal_entries e ON e.id = cc.entry_id
        WHERE ($1::uuid IS NULL OR cc.treasury_account_id = $1)
        ORDER BY cc.created_at DESC LIMIT 200`, [accountId ?? null])).rows);
  }

  /**
   * Arrêté de caisse : le montant compté est comparé au solde théorique.
   * Un écart est constaté en comptabilité (manquant en charge, excédent en
   * produit) avec une justification obligatoire ; il n'est jamais effacé.
   */
  count(ctx: RequestContext, x: { accountId: string; counted: string; note?: string | null }) {
    return this.tx(ctx, async (c) => {
      const t = await lockTreasury(c, x.accountId);
      const date = await schoolToday(c);
      const expected = await treasuryBalance(c, t.id);
      const counted = toCents(x.counted);
      const diff = counted - expected;
      if (diff !== 0n && (!x.note || x.note.trim().length < 3)) {
        throw new BadRequestException({ code: 'NOTE_REQUIRED', message: `Écart de ${fromCents(diff)} ${t.currency} : une justification est obligatoire` });
      }
      const id = (await c.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
      let entryId: string | null = null;
      if (diff !== 0n) {
        const short = diff < 0n;
        const abs = short ? -diff : diff;
        const other = await roleAccount(c, short ? 'cash_short' : 'cash_over');
        const { lines } = await buildLines(c, date, short
          ? [{ accountId: other, label: x.note, debit: abs, currency: t.currency }, { accountId: t.id, label: 'Manquant constaté', credit: abs, currency: t.currency }]
          : [{ accountId: t.id, label: 'Excédent constaté', debit: abs, currency: t.currency }, { accountId: other, label: x.note, credit: abs, currency: t.currency }]);
        entryId = await createEntry(c, ctx.userId, { date, journal: JOURNAL_OF[t.treasury_kind],
          label: `Arrêté de caisse ${t.code} — ${short ? 'manquant' : 'excédent'}`, sourceType: 'cash_count', sourceId: id, lines });
      }
      await c.query(
        `INSERT INTO cash_counts(id, tenant_id, treasury_account_id, count_date, currency, expected, counted, note, entry_id, created_by)
         VALUES ($1, app_tenant_id(), $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, t.id, date, t.currency, fromCents(expected), fromCents(counted), x.note ?? null, entryId, ctx.userId],
      );
      await audit(c, ctx, { action: 'school.treasury.cash_count', entityType: 'cash_count', entityId: id,
        details: { account: t.code, expected: fromCents(expected), counted: fromCents(counted), difference: fromCents(diff), currency: t.currency } });
      return { id, account: t.code, currency: t.currency, expected: fromCents(expected), counted: fromCents(counted), difference: fromCents(diff) };
    });
  }
}

function signed(v: string): bigint {
  return v.startsWith('-') ? -toCents(v.slice(1)) : toCents(v);
}

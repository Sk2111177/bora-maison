import { BadRequestException, ConflictException } from '@nestjs/common';
import type { DbClient } from '../db/db.service.js';
import { one } from '../academics/shared.js';
import { convert, fromCents, toCents, toMicro, type Currency } from '../finance/money.js';
import { requireRate, schoolToday, type RateRow } from '../finance/rates.service.js';

/**
 * Outils communs de la comptabilité. Toutes les écritures passent par la
 * fonction SQL acc_create_entry : la base vérifie l'équilibre, la devise
 * des caisses et la clôture des périodes, quel que soit l'appelant.
 */

export const conflict = (code: string, message: string) => new ConflictException({ code, message });

export interface LineInput {
  accountId: string;
  label?: string | null;
  /** Montant en centimes, dans la devise de la ligne. */
  debit?: bigint;
  credit?: bigint;
  currency: Currency;
  /** Taux USD/CDF imposé (taux d'origine d'une dette ou d'une avance) ; sinon taux du jour de l'opération. */
  fx?: string | null;
}

export interface Treasury { id: string; code: string; name: string; currency: Currency; treasury_kind: 'cash' | 'bank' | 'mobile_money'; is_active: boolean }

export const JOURNAL_OF: Record<Treasury['treasury_kind'], string> = { cash: 'CA', bank: 'BQ', mobile_money: 'MM' };

export async function baseCurrency(c: DbClient): Promise<Currency> {
  return (await c.query(`SELECT base_currency FROM tenants WHERE id = app_tenant_id()`)).rows[0].base_currency;
}

export async function roleAccount(c: DbClient, role: string): Promise<string> {
  return (await c.query(`SELECT acc_role_account(app_tenant_id(), $1) AS id`, [role])).rows[0].id;
}

/** Solde d'un compte de trésorerie, en centimes de SA devise. */
export async function treasuryBalance(c: DbClient, accountId: string): Promise<bigint> {
  const r = (await c.query(
    `SELECT (coalesce(sum(debit), 0.00) - coalesce(sum(credit), 0.00))::text AS b FROM journal_lines WHERE account_id = $1`, [accountId],
  )).rows[0];
  return signedCents(r.b);
}

export function signedCents(v: string | null): bigint {
  if (!v) return 0n;
  const s = String(v);
  return s.startsWith('-') ? -toCents(s.slice(1)) : toCents(s);
}

/**
 * Caisse / compte de trésorerie actif, verrouillé pour la durée de la
 * transaction : deux sorties simultanées ne peuvent pas vider deux fois
 * la même caisse.
 */
export async function lockTreasury(c: DbClient, id: string, what = 'Caisse'): Promise<Treasury> {
  const t = await one<Treasury>(c,
    `SELECT id, code, name, currency, treasury_kind, is_active FROM ledger_accounts WHERE id = $1 FOR UPDATE`, [id], what);
  if (!t.treasury_kind) throw new BadRequestException({ code: 'NOT_TREASURY', message: `${t.code} ${t.name} n'est pas une caisse ni un compte de trésorerie` });
  if (!t.is_active) throw conflict('ACCOUNT_INACTIVE', `Le compte ${t.code} est désactivé`);
  return t;
}

export async function requireFunds(c: DbClient, t: Treasury, cents: bigint) {
  const bal = await treasuryBalance(c, t.id);
  if (bal < cents) {
    throw conflict('INSUFFICIENT_FUNDS', `Solde insuffisant sur ${t.code} ${t.name} : ${fromCents(bal)} ${t.currency} disponibles.`);
  }
}

/** Date d'opération : jamais dans le futur. */
export async function opDate(c: DbClient, d: string | undefined): Promise<string> {
  const today = await schoolToday(c);
  const date = d ?? today;
  if (date > today) throw new BadRequestException({ code: 'DATE_IN_FUTURE', message: 'La date ne peut pas être dans le futur' });
  return date;
}

/**
 * Prépare les lignes d'une écriture : contre-valeur en devise de référence
 * au taux du jour de l'opération (chargé seulement si une ligne est dans
 * l'autre devise). Un écart d'arrondi éventuel va en gain/perte de change.
 */
export async function buildLines(c: DbClient, date: string, lines: LineInput[], fxLabel = 'Écart de conversion') {
  const base = await baseCurrency(c);
  let rate: RateRow | null = null;
  if (lines.some((l) => l.currency !== base && !l.fx)) rate = await requireRate(c, date);
  const m = rate ? toMicro(rate.rate) : null;
  let d = 0n;
  let cr = 0n;
  const out: Record<string, unknown>[] = lines.map((l) => {
    const debit = l.debit ?? 0n;
    const credit = l.credit ?? 0n;
    const lm = l.currency === base ? null : l.fx ? toMicro(l.fx) : m;
    const db = convert(debit, l.currency, base, lm);
    const cb = convert(credit, l.currency, base, lm);
    d += db;
    cr += cb;
    return {
      account_id: l.accountId, label: l.label ?? null, debit: fromCents(debit), credit: fromCents(credit), currency: l.currency,
      fx: l.currency === base ? null : (l.fx ?? rate!.rate), debit_base: fromCents(db), credit_base: fromCents(cb),
    };
  });
  const diff = d - cr;
  if (diff !== 0n) {
    const gain = diff > 0n; // débits > crédits : il manque un crédit → gain
    out.push({
      account_id: await roleAccount(c, gain ? 'fx_gain' : 'fx_loss'), label: fxLabel,
      debit: gain ? '0.00' : fromCents(-diff), credit: gain ? fromCents(diff) : '0.00', currency: base, fx: null,
      debit_base: gain ? '0.00' : fromCents(-diff), credit_base: gain ? fromCents(diff) : '0.00',
    });
  }
  return { lines: out, rate, base };
}

export async function createEntry(c: DbClient, userId: string, e: {
  date: string; journal: string; label: string; sourceType: string; sourceId: string | null;
  reversalOf?: string | null; reason?: string | null; lines: Record<string, unknown>[];
}): Promise<string> {
  return (await c.query(
    `SELECT acc_create_entry(app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) AS id`,
    [e.date, e.journal, e.label, e.sourceType, e.sourceId, e.reversalOf ?? null, e.reason ?? null, userId, JSON.stringify(e.lines)],
  )).rows[0].id;
}

/** Contre-passation datée d'aujourd'hui (jamais avant l'écriture d'origine). */
export async function reverseEntry(c: DbClient, userId: string, entryId: string, sourceType: string, sourceId: string | null, reason: string) {
  const e = await one(c, `SELECT entry_date FROM journal_entries WHERE id = $1`, [entryId], 'Écriture');
  const today = await schoolToday(c);
  const date = e.entry_date > today ? e.entry_date : today;
  return (await c.query(`SELECT acc_reverse_entry($1, $2, $3, $4, $5, $6) AS id`, [entryId, date, sourceType, sourceId, reason, userId])).rows[0].id as string;
}

export async function entryOf(c: DbClient, sourceType: string, sourceId: string): Promise<string> {
  return (await one(c, `SELECT id FROM journal_entries WHERE source_type = $1 AND source_id = $2`, [sourceType, sourceId], 'Écriture')).id;
}

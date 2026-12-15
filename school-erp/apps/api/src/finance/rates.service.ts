import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';

/** Au-delà de ce nombre de jours, un taux n'est plus accepté pour encaisser. */
export const RATE_MAX_AGE_DAYS = 7;

export interface RateRow { id: string; rate_date: string; rate: string; source: string }

/** Date du jour dans le fuseau de l'école (AAAA-MM-JJ). */
export async function schoolToday(c: DbClient): Promise<string> {
  return (await c.query(
    `SELECT to_char((now() AT TIME ZONE coalesce((SELECT timezone FROM tenants WHERE id = app_tenant_id()), 'Africa/Kinshasa'))::date, 'YYYY-MM-DD') AS d`,
  )).rows[0].d;
}

/** Taux en vigueur à une date : le plus récent saisi pour cette date ou avant. */
export async function effectiveRate(c: DbClient, onDate: string): Promise<RateRow | null> {
  return (await c.query(
    `SELECT id, rate_date, rate::text AS rate, source FROM exchange_rates
      WHERE base_ccy = 'USD' AND quote_ccy = 'CDF' AND rate_date <= $1::date
      ORDER BY rate_date DESC, created_at DESC LIMIT 1`,
    [onDate],
  )).rows[0] ?? null;
}

/** Taux obligatoire pour une conversion : absent ou trop ancien → refus explicite. */
export async function requireRate(c: DbClient, onDate: string): Promise<RateRow> {
  const r = await effectiveRate(c, onDate);
  if (!r) {
    throw new ConflictException({ code: 'RATE_MISSING', message: 'Aucun taux USD/CDF saisi pour cette date : enregistrez le taux du jour avant d\'encaisser.' });
  }
  const age = (Date.parse(onDate) - Date.parse(r.rate_date)) / 86_400_000;
  if (age > RATE_MAX_AGE_DAYS) {
    throw new ConflictException({
      code: 'RATE_STALE',
      message: `Le dernier taux date du ${r.rate_date} (plus de ${RATE_MAX_AGE_DAYS} jours) : enregistrez le taux du jour.`,
    });
  }
  return r;
}

@Injectable()
export class RatesService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  list(ctx: RequestContext, limit = 100) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT r.id, r.rate_date, r.rate::text AS rate, r.source, r.note, r.created_at, u.full_name AS created_by_name,
              (SELECT count(*)::int FROM payments p WHERE p.fx_rate_id = r.id) AS payment_count
         FROM exchange_rates r LEFT JOIN users u ON u.id = r.created_by
        ORDER BY r.rate_date DESC, r.created_at DESC LIMIT $1`,
      [limit],
    )).rows);
  }

  current(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const r = await effectiveRate(c, today);
      const ageDays = r ? Math.round((Date.parse(today) - Date.parse(r.rate_date)) / 86_400_000) : null;
      const base = (await c.query(`SELECT base_currency FROM tenants WHERE id = app_tenant_id()`)).rows[0]?.base_currency;
      return { today, rate: r, ageDays, usable: r != null && ageDays! <= RATE_MAX_AGE_DAYS, maxAgeDays: RATE_MAX_AGE_DAYS, baseCurrency: base };
    });
  }

  create(ctx: RequestContext, input: { rateDate?: string; rate: string; source: string; note?: string | null }) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const rateDate = input.rateDate ?? today;
      if (rateDate > today) throw new BadRequestException({ code: 'DATE_IN_FUTURE', message: 'Un taux ne peut pas être saisi pour une date future' });
      const prev = await effectiveRate(c, rateDate);
      const row = (await c.query(
        `INSERT INTO exchange_rates(tenant_id, rate_date, rate, source, note, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING id, rate_date, rate::text AS rate, source, note, created_at`,
        [rateDate, input.rate, input.source, input.note ?? null, ctx.userId],
      )).rows[0];
      await audit(c, ctx, {
        action: 'school.rate.created', entityType: 'exchange_rate', entityId: row.id,
        details: { rate_date: rateDate, rate: input.rate, source: input.source, previous: prev ? { rate: prev.rate, rate_date: prev.rate_date } : null },
      });
      return row;
    });
  }
}

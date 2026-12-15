import { checkOfflineCapture } from '../common/offline.js';
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';
import { schoolToday } from '../finance/rates.service.js';

/** Un mouvement ne peut pas être antidaté de plus de ce nombre de jours. */
export const STOCK_BACKDATE_MAX_DAYS = 60;

export const CATEGORY_LABELS: Record<string, string> = {
  purchase: 'Achat', donation: 'Don', return: 'Retour', issue: 'Remise / distribution', loss: 'Perte, casse', other: 'Autre',
  inventory: 'Écart d’inventaire', reversal: 'Annulation',
};

export interface ItemInput {
  code: string;
  name: string;
  category?: string | null;
  unit: string;
  minQty?: string;
  isActive?: boolean;
  notes?: string | null;
}

export interface MovementInput {
  itemId: string;
  kind: 'in' | 'out';
  category: 'purchase' | 'donation' | 'return' | 'issue' | 'loss' | 'other';
  qty: string;
  movedOn?: string;
  unitCost?: string | null;
  currency?: 'USD' | 'CDF' | null;
  party?: string | null;
  reference?: string | null;
  notes?: string | null;
  expenseId?: string | null;
  clientRef?: string;
  /** Heure de saisie sur l'appareil (saisie hors ligne synchronisée). */
  capturedOfflineAt?: string;
}

/** Niveau de stock de chaque article (somme des mouvements) et dernier coût d'achat non annulé. */
const LEVELS_SQL = `
  SELECT i.id, i.code, i.name, i.category, i.unit, i.min_qty::text AS min_qty, i.is_active, i.notes,
         coalesce(b.qty, 0.000)::text AS qty, coalesce(b.qty, 0) < i.min_qty AS below_min,
         lc.unit_cost::text AS last_cost, lc.currency AS last_cost_currency, lc.moved_on AS last_cost_on,
         b.last_move_on
    FROM stock_items i
    LEFT JOIN (SELECT item_id, sum(qty) AS qty, max(moved_on) AS last_move_on FROM stock_movements GROUP BY item_id) b ON b.item_id = i.id
    LEFT JOIN LATERAL (
      SELECT m.unit_cost, m.currency, m.moved_on FROM stock_movements m
       WHERE m.item_id = i.id AND m.unit_cost IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reversal_of = m.id)
       ORDER BY m.moved_on DESC, m.created_at DESC LIMIT 1) lc ON true`;

const MOVEMENT_COLUMNS = `
  m.id, m.item_id, i.code AS item_code, i.name AS item_name, i.unit, m.moved_on, m.kind, m.category,
  m.qty::text AS qty, m.qty_after::text AS qty_after, m.unit_cost::text AS unit_cost, m.currency, m.party, m.reference, m.notes,
  m.expense_id, e.expense_no, m.count_id, m.reversal_of, m.created_by, u.full_name AS created_by_name, m.created_at, m.offline_captured_at,
  rv.id AS reversed_by_id, rv.created_at AS reversed_at, rv.notes AS reversal_reason, ru.full_name AS reversed_by_name`;
const MOVEMENT_FROM = `
  FROM stock_movements m JOIN stock_items i ON i.id = m.item_id
  LEFT JOIN users u ON u.id = m.created_by
  LEFT JOIN expenses e ON e.id = m.expense_id
  LEFT JOIN stock_movements rv ON rv.reversal_of = m.id
  LEFT JOIN users ru ON ru.id = rv.created_by`;

/**
 * Stocks (fournitures, uniformes, manuels, produits d'entretien…).
 *
 * Le niveau d'un article n'est jamais saisi : c'est la somme de ses
 * mouvements, qui sont en ajout seul. La base verrouille l'article à chaque
 * mouvement et refuse toute sortie qui rendrait le stock négatif. Une
 * erreur se corrige par une annulation (mouvement inverse, motivée, par une
 * autre personne) ; un écart constaté par un inventaire validé par une
 * autre personne que celle qui l'a compté.
 */
@Injectable()
export class StockService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  // ---------------- Articles ----------------

  items(ctx: RequestContext, q: { includeInactive?: boolean } = {}) {
    return this.tx(ctx, async (c) => {
      const items = (await c.query(
        `SELECT * FROM (${LEVELS_SQL}) l WHERE ($1::boolean OR l.is_active) ORDER BY l.category NULLS LAST, l.name`,
        [q.includeInactive ?? false])).rows;
      // Valeur estimée au dernier prix d'achat, PAR DEVISE (jamais additionnées).
      const value = (await c.query(
        `SELECT last_cost_currency AS currency, sum(round(qty::numeric * last_cost::numeric, 2))::text AS value, count(*)::int AS items
           FROM (${LEVELS_SQL}) l WHERE l.last_cost IS NOT NULL AND l.qty::numeric > 0 GROUP BY 1 ORDER BY 1`)).rows;
      return { items, value, alerts: items.filter((i) => i.is_active && i.below_min).length };
    });
  }

  createItem(ctx: RequestContext, x: ItemInput) {
    return this.tx(ctx, async (c) => {
      const dup = (await c.query(`SELECT 1 FROM stock_items WHERE code = $1`, [x.code])).rowCount;
      if (dup) throw new ConflictException({ code: 'ITEM_EXISTS', message: `Un article porte déjà le code ${x.code}` });
      const row = (await c.query(
        `INSERT INTO stock_items(tenant_id, code, name, category, unit, min_qty, is_active, notes)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [x.code, x.name, x.category ?? null, x.unit, x.minQty ?? '0', x.isActive ?? true, x.notes ?? null])).rows[0];
      await audit(c, ctx, { action: 'school.stock.item_created', entityType: 'stock_item', entityId: row.id, details: { ...x } });
      return { id: row.id as string };
    });
  }

  updateItem(ctx: RequestContext, id: string, x: Partial<Omit<ItemInput, 'code'>>) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM stock_items WHERE id = $1 FOR UPDATE`, [id], 'Article');
      if (x.unit !== undefined && x.unit !== before.unit) {
        const used = (await c.query(`SELECT 1 FROM stock_movements WHERE item_id = $1 LIMIT 1`, [id])).rowCount;
        if (used) throw new ConflictException({ code: 'UNIT_LOCKED', message: 'L’unité ne change plus une fois des mouvements enregistrés.' });
      }
      await c.query(
        `UPDATE stock_items SET name = coalesce($2, name), category = CASE WHEN $3::boolean THEN $4 ELSE category END,
                unit = coalesce($5, unit), min_qty = coalesce($6, min_qty), is_active = coalesce($7, is_active),
                notes = CASE WHEN $8::boolean THEN $9 ELSE notes END
          WHERE id = $1`,
        [id, x.name ?? null, x.category !== undefined, x.category ?? null, x.unit ?? null, x.minQty ?? null, x.isActive ?? null,
         x.notes !== undefined, x.notes ?? null]);
      await audit(c, ctx, { action: 'school.stock.item_updated', entityType: 'stock_item', entityId: id,
        details: { before: { name: before.name, category: before.category, unit: before.unit, min_qty: before.min_qty, is_active: before.is_active }, changes: x } });
      return { ok: true };
    });
  }

  item(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const item = await one(c, `SELECT * FROM (${LEVELS_SQL}) l WHERE l.id = $1`, [id], 'Article');
      const movements = (await c.query(
        `SELECT ${MOVEMENT_COLUMNS} ${MOVEMENT_FROM} WHERE m.item_id = $1 ORDER BY m.created_at DESC LIMIT 500`, [id])).rows;
      return { item, movements };
    });
  }

  // ---------------- Mouvements ----------------

  move(ctx: RequestContext, x: MovementInput) {
    return this.tx(ctx, async (c) => {
      if (x.clientRef) {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 11))`, [x.clientRef]);
        const prev = (await c.query(
          `SELECT id, item_id, kind, abs(qty)::text AS qty FROM stock_movements WHERE client_ref = $1`, [x.clientRef])).rows[0];
        if (prev) {
          if (prev.item_id !== x.itemId || prev.kind !== x.kind || Number(prev.qty) !== Number(x.qty)) {
            throw new ConflictException({ code: 'CLIENT_REF_REUSED', message: 'Référence de soumission déjà utilisée pour un autre mouvement' });
          }
          return { ...(await this.loadMovement(c, prev.id)), replayed: true };
        }
      }
      await one(c, `SELECT id FROM stock_items WHERE id = $1`, [x.itemId], 'Article');
      const offlineAt = await checkOfflineCapture(c, x.capturedOfflineAt);
      const inCats = ['purchase', 'donation', 'return', 'other'];
      const outCats = ['issue', 'loss', 'other'];
      if (!(x.kind === 'in' ? inCats : outCats).includes(x.category)) {
        throw new BadRequestException({ code: 'INVALID_CATEGORY', message: 'Motif de mouvement incompatible avec le sens (entrée / sortie)' });
      }
      if (x.kind === 'out' && x.category === 'loss') requireReason(x.notes);
      if (x.kind === 'out' && x.category === 'issue' && !x.party) {
        throw new BadRequestException({ code: 'PARTY_REQUIRED', message: 'Indiquez à qui ou à quel service l’article est remis' });
      }
      if (x.kind === 'out' && (x.unitCost || x.currency)) {
        throw new BadRequestException({ code: 'COST_ON_ISSUE', message: 'Le coût unitaire se saisit à l’entrée seulement' });
      }
      if ((x.unitCost == null) !== (x.currency == null)) {
        throw new BadRequestException({ code: 'CURRENCY_REQUIRED', message: 'Coût unitaire et devise vont ensemble' });
      }
      const today = await schoolToday(c);
      const movedOn = x.movedOn ?? today;
      if (movedOn > today) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'Date dans le futur' });
      const min = (await c.query(`SELECT ($1::date - $2::int)::text AS d`, [today, STOCK_BACKDATE_MAX_DAYS])).rows[0].d;
      if (movedOn < min) throw new BadRequestException({ code: 'BACKDATE_LIMIT', message: `Date antérieure de plus de ${STOCK_BACKDATE_MAX_DAYS} jours` });
      if (x.expenseId) {
        const e = await one(c, `SELECT id, status FROM expenses WHERE id = $1`, [x.expenseId], 'Dépense');
        if (e.status !== 'validated') throw new ConflictException({ code: 'EXPENSE_NOT_VALIDATED', message: 'La dépense liée doit être validée' });
      }
      const qty = x.kind === 'in' ? x.qty : `-${x.qty}`;
      const row = (await c.query(
        `INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, unit_cost, currency, party, reference,
                                     notes, expense_id, client_ref, created_by, offline_captured_at)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id, qty_after::text AS qty_after`,
        [x.itemId, movedOn, x.kind, x.category, qty, x.unitCost ?? null, x.currency ?? null, x.party ?? null, x.reference ?? null,
         x.notes ?? null, x.expenseId ?? null, x.clientRef ?? null, ctx.userId, offlineAt])).rows[0];
      await audit(c, ctx, { action: `school.stock.${x.kind === 'in' ? 'entry' : 'issue'}`, entityType: 'stock_movement', entityId: row.id,
        details: { item_id: x.itemId, qty, category: x.category, party: x.party ?? null, qty_after: row.qty_after, offline_captured_at: offlineAt } });
      return { ...(await this.loadMovement(c, row.id)), replayed: false };
    });
  }

  private loadMovement(c: DbClient, id: string) {
    return one(c, `SELECT ${MOVEMENT_COLUMNS} ${MOVEMENT_FROM} WHERE m.id = $1`, [id], 'Mouvement');
  }

  reverse(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const m = await one(c, `SELECT id, item_id, kind, qty::text AS qty, created_by FROM stock_movements WHERE id = $1`, [id], 'Mouvement');
      if (m.kind !== 'in' && m.kind !== 'out') {
        throw new ConflictException({ code: 'NOT_REVERSIBLE', message: 'Seules les entrées et les sorties peuvent être annulées.' });
      }
      if (m.created_by === ctx.userId) {
        throw new ForbiddenException({ code: 'SELF_REVERSAL_FORBIDDEN', message: 'Un mouvement est annulé par une autre personne que celle qui l’a saisi.' });
      }
      const done = (await c.query(`SELECT 1 FROM stock_movements WHERE reversal_of = $1`, [id])).rowCount;
      if (done) throw new ConflictException({ code: 'ALREADY_CANCELLED', message: 'Ce mouvement est déjà annulé' });
      const today = await schoolToday(c);
      const neg = m.qty.startsWith('-') ? m.qty.slice(1) : `-${m.qty}`;
      const row = (await c.query(
        `INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, notes, reversal_of, created_by)
         VALUES (app_tenant_id(), $1, $2, 'reversal', 'reversal', $3, 0, $4, $5, $6) RETURNING id`,
        [m.item_id, today, neg, reason.trim(), id, ctx.userId])).rows[0];
      await audit(c, ctx, { action: 'school.stock.reversed', entityType: 'stock_movement', entityId: id, reason, details: { reversal_id: row.id } });
      return this.loadMovement(c, id);
    });
  }

  journal(ctx: RequestContext, q: { from?: string; to?: string; itemId?: string; kind?: string }) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const to = q.to ?? today;
      const from = q.from ?? (await c.query(`SELECT to_char(date_trunc('month', $1::date), 'YYYY-MM-DD') AS d`, [to])).rows[0].d;
      if (to < from) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Période invalide' });
      const rows = (await c.query(
        `SELECT ${MOVEMENT_COLUMNS} ${MOVEMENT_FROM}
          WHERE m.moved_on BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR m.item_id = $3) AND ($4::text IS NULL OR m.kind = $4)
          ORDER BY m.moved_on DESC, m.created_at DESC LIMIT 2000`,
        [from, to, q.itemId ?? null, q.kind ?? null])).rows;
      return { from, to, rows };
    });
  }

  async journalCsv(ctx: RequestContext, q: Parameters<StockService['journal']>[1]) {
    const j = await this.journal(ctx, q);
    const csv = toCsv(
      ['Date', 'Code', 'Article', 'Sens', 'Motif', 'Quantité', 'Unité', 'Stock après', 'Coût unitaire', 'Devise', 'Fournisseur / bénéficiaire',
        'Référence', 'Note', 'Saisi par', 'Annulé'],
      j.rows.map((r) => [r.moved_on, r.item_code, r.item_name, r.kind, CATEGORY_LABELS[r.category] ?? r.category, r.qty, r.unit, r.qty_after,
        r.unit_cost, r.currency, r.party, r.reference, r.notes, r.created_by_name, r.reversed_by_id ? 'oui' : '']),
    );
    return { filename: `mouvements-stock-${j.from}-${j.to}.csv`, csv };
  }

  async levelsCsv(ctx: RequestContext) {
    const { items } = await this.items(ctx, { includeInactive: true });
    const csv = toCsv(
      ['Code', 'Article', 'Catégorie', 'Unité', 'Stock', 'Seuil', 'Sous le seuil', 'Dernier coût', 'Devise', 'Actif'],
      items.map((r) => [r.code, r.name, r.category, r.unit, r.qty, r.min_qty, r.below_min ? 'oui' : '', r.last_cost, r.last_cost_currency,
        r.is_active ? 'oui' : 'non']),
    );
    return { filename: 'etat-des-stocks.csv', csv };
  }

  // ---------------- Inventaires ----------------

  counts(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT sc.id, sc.counted_on, sc.notes, sc.status, sc.created_at, cu.full_name AS created_by_name, sc.validated_at,
              vu.full_name AS validated_by_name, sc.cancel_reason,
              (SELECT count(*)::int FROM stock_count_lines l WHERE l.count_id = sc.id) AS lines,
              (SELECT count(*)::int FROM stock_movements m WHERE m.count_id = sc.id) AS adjustments
         FROM stock_counts sc LEFT JOIN users cu ON cu.id = sc.created_by LEFT JOIN users vu ON vu.id = sc.validated_by
        ORDER BY sc.created_at DESC`)).rows);
  }

  createCount(ctx: RequestContext, x: { countedOn?: string; notes?: string | null }) {
    return this.tx(ctx, async (c) => {
      const today = await schoolToday(c);
      const countedOn = x.countedOn ?? today;
      if (countedOn > today) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'Date dans le futur' });
      const open = (await c.query(`SELECT 1 FROM stock_counts WHERE status = 'draft'`)).rowCount;
      if (open) throw new ConflictException({ code: 'COUNT_IN_PROGRESS', message: 'Un inventaire est déjà en cours : terminez-le ou annulez-le.' });
      const row = (await c.query(
        `INSERT INTO stock_counts(tenant_id, counted_on, notes, created_by) VALUES (app_tenant_id(), $1, $2, $3) RETURNING id`,
        [countedOn, x.notes ?? null, ctx.userId])).rows[0];
      await audit(c, ctx, { action: 'school.stock.count_created', entityType: 'stock_count', entityId: row.id, details: { counted_on: countedOn } });
      return { id: row.id as string };
    });
  }

  count(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const sc = await one(c,
        `SELECT sc.*, cu.full_name AS created_by_name, vu.full_name AS validated_by_name, xu.full_name AS cancelled_by_name
           FROM stock_counts sc LEFT JOIN users cu ON cu.id = sc.created_by LEFT JOIN users vu ON vu.id = sc.validated_by
           LEFT JOIN users xu ON xu.id = sc.cancelled_by WHERE sc.id = $1`, [id], 'Inventaire');
      // En cours : tous les articles actifs avec le stock théorique actuel ; clos : les lignes figées.
      const lines = sc.status === 'draft'
        ? (await c.query(
            `SELECT l.id AS item_id, l.code, l.name, l.unit, l.category, l.qty AS system_qty, cl.counted_qty::text AS counted_qty
               FROM (${LEVELS_SQL}) l LEFT JOIN stock_count_lines cl ON cl.item_id = l.id AND cl.count_id = $1
              WHERE l.is_active OR cl.item_id IS NOT NULL ORDER BY l.category NULLS LAST, l.name`, [id])).rows
        : (await c.query(
            `SELECT i.id AS item_id, i.code, i.name, i.unit, i.category, cl.system_qty::text AS system_qty, cl.counted_qty::text AS counted_qty
               FROM stock_count_lines cl JOIN stock_items i ON i.id = cl.item_id WHERE cl.count_id = $1
              ORDER BY i.category NULLS LAST, i.name`, [id])).rows;
      return { count: sc, lines, canValidate: sc.status === 'draft' && sc.created_by !== ctx.userId };
    });
  }

  saveCountLines(ctx: RequestContext, id: string, lines: { itemId: string; countedQty: string | null }[]) {
    return this.tx(ctx, async (c) => {
      const sc = await one(c, `SELECT id, status FROM stock_counts WHERE id = $1 FOR UPDATE`, [id], 'Inventaire');
      if (sc.status !== 'draft') throw new ConflictException({ code: 'COUNT_STATE', message: 'Cet inventaire est déjà validé ou annulé.' });
      let saved = 0;
      for (const l of lines) {
        if (l.countedQty == null) {
          await c.query(`DELETE FROM stock_count_lines WHERE count_id = $1 AND item_id = $2`, [id, l.itemId]);
        } else {
          await c.query(
            `INSERT INTO stock_count_lines(tenant_id, count_id, item_id, counted_qty) VALUES (app_tenant_id(), $1, $2, $3)
             ON CONFLICT (count_id, item_id) DO UPDATE SET counted_qty = EXCLUDED.counted_qty`, [id, l.itemId, l.countedQty]);
          saved++;
        }
      }
      return { saved };
    });
  }

  validateCount(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const sc = await one(c, `SELECT * FROM stock_counts WHERE id = $1 FOR UPDATE`, [id], 'Inventaire');
      if (sc.status !== 'draft') throw new ConflictException({ code: 'COUNT_STATE', message: 'Cet inventaire est déjà validé ou annulé.' });
      if (sc.created_by === ctx.userId) {
        throw new ForbiddenException({ code: 'SELF_VALIDATE_FORBIDDEN', message: 'Un inventaire est validé par une autre personne que celle qui l’a saisi.' });
      }
      const lines = (await c.query(
        `SELECT cl.item_id, cl.counted_qty::text AS counted_qty FROM stock_count_lines cl JOIN stock_items i ON i.id = cl.item_id
          WHERE cl.count_id = $1 ORDER BY i.id`, [id])).rows;
      if (!lines.length) throw new ConflictException({ code: 'EMPTY_COUNT', message: 'Aucune quantité comptée dans cet inventaire.' });
      const adjustments: { item_id: string; delta: string }[] = [];
      for (const l of lines) {
        await c.query(`SELECT id FROM stock_items WHERE id = $1 FOR UPDATE`, [l.item_id]);
        const r = (await c.query(
          `SELECT coalesce(sum(qty), 0)::text AS sys, ($2::numeric - coalesce(sum(qty), 0))::text AS delta
             FROM stock_movements WHERE item_id = $1`, [l.item_id, l.counted_qty])).rows[0];
        await c.query(`UPDATE stock_count_lines SET system_qty = $3 WHERE count_id = $1 AND item_id = $2`, [id, l.item_id, r.sys]);
        if (Number(r.delta) !== 0) {
          await c.query(
            `INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, notes, count_id, created_by)
             VALUES (app_tenant_id(), $1, $2, 'adjust', 'inventory', $3, 0, $4, $5, $6)`,
            [l.item_id, sc.counted_on, r.delta, `Inventaire du ${sc.counted_on}`, id, ctx.userId]);
          adjustments.push({ item_id: l.item_id, delta: r.delta });
        }
      }
      await c.query(`UPDATE stock_counts SET status = 'validated', validated_by = $2, validated_at = now() WHERE id = $1`, [id, ctx.userId]);
      await audit(c, ctx, { action: 'school.stock.count_validated', entityType: 'stock_count', entityId: id,
        details: { lines: lines.length, adjustments } });
      return { id, status: 'validated', adjustments: adjustments.length };
    });
  }

  cancelCount(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const sc = await one(c, `SELECT id, status FROM stock_counts WHERE id = $1 FOR UPDATE`, [id], 'Inventaire');
      if (sc.status !== 'draft') throw new ConflictException({ code: 'COUNT_STATE', message: 'Cet inventaire est déjà validé ou annulé.' });
      await c.query(
        `UPDATE stock_counts SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1`,
        [id, ctx.userId, reason.trim()]);
      await audit(c, ctx, { action: 'school.stock.count_cancelled', entityType: 'stock_count', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }
}

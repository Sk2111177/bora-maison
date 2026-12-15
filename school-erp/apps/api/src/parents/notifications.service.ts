import { ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';

export type Audience = 'all' | 'parents' | 'staff' | 'class';

/** Destinataires d'un communiqué : [utilisateur, lien vers la page à ouvrir]. */
const RECIPIENTS_SQL = `
  WITH staff AS (
    SELECT DISTINCT m.user_id FROM memberships m
      JOIN membership_roles mr ON mr.membership_id = m.id JOIN roles r ON r.id = mr.role_id
     WHERE m.tenant_id = app_tenant_id() AND m.status = 'active' AND r.template_code IS DISTINCT FROM 'parent'
  ), parents AS (
    SELECT DISTINCT g.user_id FROM guardians g
      JOIN memberships m ON m.tenant_id = g.tenant_id AND m.user_id = g.user_id AND m.status = 'active'
     WHERE g.user_id IS NOT NULL
       AND ($2::uuid IS NULL OR EXISTS (
             SELECT 1 FROM student_guardians sg JOIN enrollments e ON e.student_id = sg.student_id
              WHERE sg.guardian_id = g.id AND e.class_id = $2 AND e.status IN ('active', 'completed')))
  )
  SELECT user_id, 'communiques' AS link FROM staff WHERE $1 IN ('all', 'staff')
  UNION
  SELECT user_id, 'parent?tab=communiques' FROM parents
   WHERE $1 IN ('all', 'parents', 'class') AND user_id NOT IN (SELECT user_id FROM staff WHERE $1 IN ('all', 'staff'))`;

/**
 * Notifications internes et communiqués.
 *
 * La RLS ne laisse lire et marquer comme lues que les notifications de
 * l'utilisateur connecté ; personne (pas même la direction) ne lit celles
 * des autres. Les notifications « paiement », « bulletin » et « stock bas »
 * sont créées par des déclencheurs en base, quel que soit le chemin suivi.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  mine(ctx: RequestContext, q: { unread?: boolean; limit?: number }) {
    return this.tx(ctx, async (c) => {
      const items = (await c.query(
        `SELECT id, kind, title, body, link, created_at, read_at FROM notifications
          WHERE ($1::boolean IS NOT TRUE OR read_at IS NULL)
          ORDER BY created_at DESC LIMIT $2`, [q.unread ?? false, q.limit ?? 50])).rows;
      const unread = (await c.query(`SELECT count(*)::int AS n FROM notifications WHERE read_at IS NULL`)).rows[0].n;
      return { items, unread };
    });
  }

  markRead(ctx: RequestContext, x: { ids?: string[]; all?: boolean }) {
    return this.tx(ctx, async (c) => {
      const r = x.all
        ? await c.query(`UPDATE notifications SET read_at = now() WHERE read_at IS NULL`)
        : await c.query(`UPDATE notifications SET read_at = now() WHERE read_at IS NULL AND id = ANY($1::uuid[])`, [x.ids ?? []]);
      return { updated: r.rowCount ?? 0 };
    });
  }

  // ------------------------------------------------------------------
  // Communiqués
  // ------------------------------------------------------------------

  list(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT a.id, a.title, a.body, a.audience, a.class_id, cl.name AS class_name, a.status, a.recipients, a.published_at,
              pu.full_name AS published_by_name, a.withdrawn_at, a.withdraw_reason, wu.full_name AS withdrawn_by_name
         FROM announcements a LEFT JOIN classes cl ON cl.id = a.class_id
         LEFT JOIN users pu ON pu.id = a.published_by LEFT JOIN users wu ON wu.id = a.withdrawn_by
        ORDER BY a.published_at DESC LIMIT 200`)).rows);
  }

  /** Nombre de destinataires (aperçu avant publication). */
  preview(ctx: RequestContext, audience: Audience, classId: string | null) {
    return this.tx(ctx, async (c) => {
      if (audience === 'class') await one(c, `SELECT id FROM classes WHERE id = $1`, [classId], 'Classe');
      const rows = (await c.query(RECIPIENTS_SQL, [audience, audience === 'class' ? classId : null])).rows;
      return { recipients: rows.filter((r) => r.user_id !== ctx.userId).length };
    });
  }

  publish(ctx: RequestContext, x: { title: string; body: string; audience: Audience; classId?: string | null }) {
    return this.tx(ctx, async (c) => {
      const classId = x.audience === 'class' ? x.classId ?? null : null;
      if (x.audience === 'class') await one(c, `SELECT id FROM classes WHERE id = $1`, [classId], 'Classe');
      const a = (await c.query(
        `INSERT INTO announcements(tenant_id, title, body, audience, class_id, published_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING id, published_at`,
        [x.title, x.body, x.audience, classId, ctx.userId])).rows[0];
      const excerpt = x.body.length > 280 ? `${x.body.slice(0, 277)}…` : x.body;
      const r = await c.query(
        `INSERT INTO notifications(tenant_id, user_id, kind, title, body, link)
         SELECT app_tenant_id(), rcp.user_id, 'announcement', $3, $4, rcp.link
           FROM (${RECIPIENTS_SQL}) rcp WHERE rcp.user_id <> $5`,
        [x.audience, classId, `Communiqué : ${x.title}`.slice(0, 200), excerpt, ctx.userId]);
      const recipients = r.rowCount ?? 0;
      await c.query(`UPDATE announcements SET recipients = $2 WHERE id = $1`, [a.id, recipients]);
      await audit(c, ctx, {
        action: 'school.announcement.published', entityType: 'announcement', entityId: a.id,
        details: { title: x.title, audience: x.audience, class_id: classId, recipients },
      });
      return { id: a.id as string, published_at: a.published_at, recipients };
    });
  }

  withdraw(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const a = await one(c, `SELECT id, status, title FROM announcements WHERE id = $1 FOR UPDATE`, [id], 'Communiqué');
      if (a.status !== 'published') throw new ConflictException({ code: 'ALREADY_WITHDRAWN', message: 'Ce communiqué est déjà retiré.' });
      await c.query(
        `UPDATE announcements SET status = 'withdrawn', withdrawn_by = $2, withdrawn_at = now(), withdraw_reason = $3 WHERE id = $1`,
        [id, ctx.userId, reason.trim()]);
      await audit(c, ctx, { action: 'school.announcement.withdrawn', entityType: 'announcement', entityId: id, reason, details: { title: a.title } });
      return { id, status: 'withdrawn' };
    });
  }
}

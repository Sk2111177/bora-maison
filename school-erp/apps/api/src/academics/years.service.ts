import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from './shared.js';

/** Niveaux du système éducatif congolais (RDC), proposés comme modèle modifiable. */
export const RDC_LEVELS: [string, string, string][] = [
  ['M1', '1re maternelle', 'maternelle'], ['M2', '2e maternelle', 'maternelle'], ['M3', '3e maternelle', 'maternelle'],
  ['P1', '1re primaire', 'primaire'], ['P2', '2e primaire', 'primaire'], ['P3', '3e primaire', 'primaire'],
  ['P4', '4e primaire', 'primaire'], ['P5', '5e primaire', 'primaire'], ['P6', '6e primaire', 'primaire'],
  ['EB7', '7e année EB', 'education_de_base'], ['EB8', '8e année EB', 'education_de_base'],
  ['H1', '1re humanités', 'humanites'], ['H2', '2e humanités', 'humanites'],
  ['H3', '3e humanités', 'humanites'], ['H4', '4e humanités', 'humanites'],
];

/**
 * Sections courantes des humanités, proposées comme point de départ :
 * chaque école les renomme, les désactive ou ajoute les siennes.
 */
export const SUGGESTED_SECTIONS: [string, string][] = [
  ['SC', 'Scientifique'], ['PEDA', 'Pédagogique'], ['CG', 'Commerciale et gestion'],
  ['LIT', 'Littéraire'], ['TECH', 'Technique'],
];

export interface SectionInput { code: string; name: string; sortOrder?: number; isActive?: boolean }
export interface YearInput { name: string; startsOn: string; endsOn: string; status?: 'planned' | 'open' }
export interface LevelInput { code: string; name: string; cycle: string; sortOrder?: number; isActive?: boolean }

@Injectable()
export class YearsService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  listYears(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT y.*,
                (SELECT count(*)::int FROM classes cl WHERE cl.academic_year_id = y.id) AS class_count,
                (SELECT count(*)::int FROM enrollments e WHERE e.academic_year_id = y.id AND e.status IN ('active', 'completed')) AS enrollment_count
           FROM academic_years y ORDER BY y.starts_on DESC`,
      )).rows,
    );
  }

  createYear(ctx: RequestContext, input: YearInput) {
    return this.tx(ctx, async (c) => {
      const hasCurrent = (await c.query(`SELECT 1 FROM academic_years WHERE is_current`)).rowCount;
      const y = (await c.query(
        `INSERT INTO academic_years(tenant_id, name, starts_on, ends_on, status, is_current)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING *`,
        [input.name, input.startsOn, input.endsOn, input.status ?? 'open', !hasCurrent],
      )).rows[0];
      await audit(c, ctx, { action: 'school.year.created', entityType: 'academic_year', entityId: y.id, details: { ...input } });
      return y;
    });
  }

  updateYear(ctx: RequestContext, id: string, input: Partial<YearInput>) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM academic_years WHERE id = $1 FOR UPDATE`, [id], 'Année scolaire');
      if (before.status === 'closed') throw new ConflictException({ code: 'YEAR_CLOSED', message: "L'année est clôturée" });
      const y = (await c.query(
        `UPDATE academic_years SET name = coalesce($2, name), starts_on = coalesce($3, starts_on),
                ends_on = coalesce($4, ends_on), status = coalesce($5, status)
          WHERE id = $1 RETURNING *`,
        [id, input.name ?? null, input.startsOn ?? null, input.endsOn ?? null, input.status ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.year.updated', entityType: 'academic_year', entityId: id, details: { before, input } });
      return y;
    });
  }

  setCurrent(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const y = await one(c, `SELECT id, status FROM academic_years WHERE id = $1 FOR UPDATE`, [id], 'Année scolaire');
      if (y.status === 'closed') throw new ConflictException({ code: 'YEAR_CLOSED', message: 'Une année clôturée ne peut pas être l\'année en cours' });
      await c.query(`UPDATE academic_years SET is_current = false WHERE is_current AND id <> $1`, [id]);
      await c.query(`UPDATE academic_years SET is_current = true, status = 'open' WHERE id = $1`, [id]);
      await audit(c, ctx, { action: 'school.year.set_current', entityType: 'academic_year', entityId: id });
      return { ok: true };
    });
  }

  /** Clôture : les inscriptions actives passent à « terminée », puis l'année est verrouillée. */
  closeYear(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const y = await one(c, `SELECT id, status FROM academic_years WHERE id = $1 FOR UPDATE`, [id], 'Année scolaire');
      if (y.status === 'closed') throw new ConflictException({ code: 'YEAR_CLOSED', message: "L'année est déjà clôturée" });
      const done = (await c.query(
        `UPDATE enrollments SET status = 'completed' WHERE academic_year_id = $1 AND status = 'active' RETURNING id`, [id],
      )).rows;
      for (const e of done) {
        await c.query(
          `INSERT INTO enrollment_events(tenant_id, enrollment_id, event, reason, actor_user_id) VALUES (app_tenant_id(), $1, 'completed', $2, $3)`,
          [e.id, 'Clôture de l\'année', ctx.userId],
        );
      }
      await c.query(
        `UPDATE academic_years SET status = 'closed', is_current = false, closed_at = now(), closed_by = $2 WHERE id = $1`,
        [id, ctx.userId],
      );
      await audit(c, ctx, { action: 'school.year.closed', entityType: 'academic_year', entityId: id, reason, details: { completed_enrollments: done.length } });
      return { ok: true, completedEnrollments: done.length };
    });
  }

  /** Réouverture exceptionnelle (motivée, auditée) : les inscriptions terminées redeviennent actives. */
  reopenYear(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const y = await one(c, `SELECT id, status FROM academic_years WHERE id = $1 FOR UPDATE`, [id], 'Année scolaire');
      if (y.status !== 'closed') throw new ConflictException({ code: 'YEAR_NOT_CLOSED', message: "L'année n'est pas clôturée" });
      await c.query(`UPDATE academic_years SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = $1`, [id]);
      const back = (await c.query(
        `UPDATE enrollments SET status = 'active' WHERE academic_year_id = $1 AND status = 'completed' RETURNING id`, [id],
      )).rows;
      for (const e of back) {
        await c.query(
          `INSERT INTO enrollment_events(tenant_id, enrollment_id, event, reason, actor_user_id) VALUES (app_tenant_id(), $1, 'reactivated', $2, $3)`,
          [e.id, reason, ctx.userId],
        );
      }
      await audit(c, ctx, { action: 'school.year.reopened', entityType: 'academic_year', entityId: id, reason });
      return { ok: true, reactivatedEnrollments: back.length };
    });
  }

  listLevels(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(`SELECT * FROM levels ORDER BY sort_order, code`)).rows);
  }

  createLevel(ctx: RequestContext, l: LevelInput) {
    return this.tx(ctx, async (c) => {
      const row = (await c.query(
        `INSERT INTO levels(tenant_id, code, name, cycle, sort_order) VALUES (app_tenant_id(), $1, $2, $3, $4) RETURNING *`,
        [l.code, l.name, l.cycle, l.sortOrder ?? 0],
      )).rows[0];
      await audit(c, ctx, { action: 'school.level.created', entityType: 'level', entityId: row.id, details: { ...l } });
      return row;
    });
  }

  updateLevel(ctx: RequestContext, id: string, l: Partial<LevelInput>) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM levels WHERE id = $1`, [id], 'Niveau');
      const row = (await c.query(
        `UPDATE levels SET name = coalesce($2, name), cycle = coalesce($3, cycle), sort_order = coalesce($4, sort_order),
                is_active = coalesce($5, is_active) WHERE id = $1 RETURNING *`,
        [id, l.name ?? null, l.cycle ?? null, l.sortOrder ?? null, l.isActive ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.level.updated', entityType: 'level', entityId: id, details: { ...l } });
      return row;
    });
  }

  // ---------------- Sections (filières) ----------------
  listSections(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT s.*, (SELECT count(*)::int FROM classes cl WHERE cl.section_id = s.id) AS class_count
         FROM sections s ORDER BY s.sort_order, s.name`,
    )).rows);
  }

  createSection(ctx: RequestContext, x: SectionInput) {
    return this.tx(ctx, async (c) => {
      const row = (await c.query(
        `INSERT INTO sections(tenant_id, code, name, sort_order) VALUES (app_tenant_id(), $1, $2,
                coalesce($3, (SELECT coalesce(max(sort_order), 0) + 10 FROM sections))) RETURNING *`,
        [x.code, x.name, x.sortOrder ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.section.created', entityType: 'section', entityId: row.id, details: { ...x } });
      return row;
    });
  }

  updateSection(ctx: RequestContext, id: string, x: Partial<SectionInput>) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM sections WHERE id = $1`, [id], 'Section');
      const row = (await c.query(
        `UPDATE sections SET name = coalesce($2, name), sort_order = coalesce($3, sort_order), is_active = coalesce($4, is_active)
          WHERE id = $1 RETURNING *`,
        [id, x.name ?? null, x.sortOrder ?? null, x.isActive ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.section.updated', entityType: 'section', entityId: id, details: { ...x } });
      return row;
    });
  }

  /** Ajoute les sections proposées qui manquent (n'écrase rien). */
  loadSuggestedSections(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      let created = 0;
      for (const [i, [code, name]] of SUGGESTED_SECTIONS.entries()) {
        const r = await c.query(
          `INSERT INTO sections(tenant_id, code, name, sort_order) VALUES (app_tenant_id(), $1, $2, $3)
           ON CONFLICT (tenant_id, code) DO NOTHING`,
          [code, name, (i + 1) * 10],
        );
        created += r.rowCount ?? 0;
      }
      if (created) await audit(c, ctx, { action: 'school.section.defaults_loaded', entityType: 'section', details: { created } });
      return { created };
    });
  }

  /** Charge les niveaux RDC manquants (n'écrase rien). */
  loadDefaultLevels(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      let created = 0;
      for (const [i, [code, name, cycle]] of RDC_LEVELS.entries()) {
        const r = await c.query(
          `INSERT INTO levels(tenant_id, code, name, cycle, sort_order) VALUES (app_tenant_id(), $1, $2, $3, $4)
           ON CONFLICT (tenant_id, code) DO NOTHING`,
          [code, name, cycle, (i + 1) * 10],
        );
        created += r.rowCount ?? 0;
      }
      if (created) await audit(c, ctx, { action: 'school.level.defaults_loaded', entityType: 'level', details: { created } });
      return { created };
    });
  }

  /** Recopie la structure des classes d'une année vers une autre (sans les élèves). */
  copyClasses(ctx: RequestContext, toYearId: string, fromYearId: string) {
    if (toYearId === fromYearId) throw new BadRequestException({ code: 'SAME_YEAR', message: 'Choisissez deux années différentes' });
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM academic_years WHERE id = $1`, [fromYearId], 'Année source');
      const r = await c.query(
        `INSERT INTO classes(tenant_id, academic_year_id, level_id, section_id, division, name, option_label, capacity, room)
         SELECT app_tenant_id(), $1, level_id, section_id, division, name, option_label, capacity, room
           FROM classes WHERE academic_year_id = $2 AND is_active
         ON CONFLICT DO NOTHING`,
        [toYearId, fromYearId],
      );
      await audit(c, ctx, { action: 'school.classes.copied', entityType: 'academic_year', entityId: toYearId, details: { from: fromYearId, created: r.rowCount } });
      return { created: r.rowCount ?? 0 };
    });
  }
}

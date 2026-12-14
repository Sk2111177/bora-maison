import { ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { fullName, one, openYear } from './shared.js';

export interface ClassInput {
  academicYearId: string;
  levelId: string;
  name: string;
  optionLabel?: string | null;
  capacity?: number | null;
  room?: string | null;
  homeroomMembershipId?: string | null;
  isActive?: boolean;
}

@Injectable()
export class ClassesService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  list(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT cl.id, cl.name, cl.option_label, cl.capacity, cl.room, cl.is_active, cl.academic_year_id,
                l.id AS level_id, l.name AS level_name, l.code AS level_code, l.cycle, l.sort_order,
                u.full_name AS homeroom_name, cl.homeroom_membership_id,
                count(e.id) FILTER (WHERE e.status = 'active')::int AS active_count,
                count(e.id) FILTER (WHERE e.status = 'active' AND s.gender = 'F')::int AS girls,
                count(e.id) FILTER (WHERE e.status = 'active' AND s.gender = 'M')::int AS boys
           FROM classes cl
           JOIN levels l ON l.id = cl.level_id
           LEFT JOIN memberships m ON m.id = cl.homeroom_membership_id
           LEFT JOIN users u ON u.id = m.user_id
           LEFT JOIN enrollments e ON e.class_id = cl.id
           LEFT JOIN students s ON s.id = e.student_id
          WHERE ($1::uuid IS NULL AND cl.academic_year_id = (SELECT id FROM academic_years WHERE is_current))
             OR cl.academic_year_id = $1
          GROUP BY cl.id, l.id, u.full_name
          ORDER BY l.sort_order, l.code, cl.name`,
        [yearId ?? null],
      )).rows,
    );
  }

  get(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const cls = await one(c,
        `SELECT cl.*, l.name AS level_name, y.name AS year_name, y.status AS year_status
           FROM classes cl JOIN levels l ON l.id = cl.level_id JOIN academic_years y ON y.id = cl.academic_year_id
          WHERE cl.id = $1`, [id], 'Classe');
      const roster = (await c.query(
        `SELECT e.id AS enrollment_id, e.status AS enrollment_status, e.enrolled_on, e.left_on, e.kind,
                s.id, s.matricule, s.last_name, s.post_name, s.first_name, s.gender, s.birth_date
           FROM enrollments e JOIN students s ON s.id = e.student_id
          WHERE e.class_id = $1 AND e.status <> 'cancelled'
          ORDER BY (e.status = 'active') DESC, s.last_name, s.post_name, s.first_name`,
        [id],
      )).rows;
      return { ...cls, roster };
    });
  }

  create(ctx: RequestContext, input: ClassInput) {
    return this.tx(ctx, async (c) => {
      await openYear(c, input.academicYearId);
      const row = (await c.query(
        `INSERT INTO classes(tenant_id, academic_year_id, level_id, name, option_label, capacity, room, homeroom_membership_id)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [input.academicYearId, input.levelId, input.name, input.optionLabel ?? null, input.capacity ?? null,
         input.room ?? null, input.homeroomMembershipId ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.class.created', entityType: 'class', entityId: row.id, details: { ...input } });
      return row;
    });
  }

  update(ctx: RequestContext, id: string, input: Partial<ClassInput>) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM classes WHERE id = $1 FOR UPDATE`, [id], 'Classe');
      if (input.capacity != null) {
        const n = (await c.query(`SELECT count(*)::int AS n FROM enrollments WHERE class_id = $1 AND status = 'active'`, [id])).rows[0].n;
        if (input.capacity < n) {
          throw new ConflictException({
            code: 'CAPACITY_BELOW_ENROLLMENT', message: `La classe compte déjà ${n} élèves actifs`,
          });
        }
      }
      const has = (k: keyof ClassInput) => k in input;
      const row = (await c.query(
        `UPDATE classes SET
            level_id = coalesce($2, level_id), name = coalesce($3, name),
            option_label = CASE WHEN $4 THEN $5 ELSE option_label END,
            capacity = CASE WHEN $6 THEN $7::int ELSE capacity END,
            room = CASE WHEN $8 THEN $9 ELSE room END,
            homeroom_membership_id = CASE WHEN $10 THEN $11::uuid ELSE homeroom_membership_id END,
            is_active = coalesce($12, is_active)
          WHERE id = $1 RETURNING *`,
        [id, input.levelId ?? null, input.name ?? null, has('optionLabel'), input.optionLabel ?? null,
         has('capacity'), input.capacity ?? null, has('room'), input.room ?? null,
         has('homeroomMembershipId'), input.homeroomMembershipId ?? null, input.isActive ?? null],
      )).rows[0];
      await audit(c, ctx, { action: 'school.class.updated', entityType: 'class', entityId: id, details: { before, input } });
      return row;
    });
  }

  async rosterCsv(ctx: RequestContext, id: string) {
    const cls = await this.get(ctx, id);
    const rows = cls.roster
      .filter((r: any) => r.enrollment_status === 'active' || r.enrollment_status === 'completed')
      .map((r: any, i: number) => [i + 1, r.matricule, r.last_name, r.post_name, r.first_name, r.gender, r.birth_date, r.enrolled_on]);
    await this.tx(ctx, (c) => audit(c, ctx, { action: 'school.class.roster_exported', entityType: 'class', entityId: id }));
    return {
      filename: `liste-${cls.name.replace(/[^A-Za-z0-9-]+/g, '_')}-${cls.year_name}.csv`,
      csv: toCsv(['N°', 'Matricule', 'Nom', 'Postnom', 'Prénom', 'Sexe', 'Date de naissance', 'Inscrit le'], rows),
      count: rows.length,
      title: `${cls.name} — ${cls.level_name} — ${cls.year_name}`,
      names: rows.map((r: unknown[]) => fullName({ last_name: String(r[2]), post_name: r[3] as string, first_name: r[4] as string })),
    };
  }
}

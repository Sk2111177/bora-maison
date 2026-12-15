import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { enrollInTx, type EnrollInput } from './enrollments.service.js';
import { one } from './shared.js';

/** Neutralise les jokers LIKE saisis par l'utilisateur (% _ \\). */
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`);

export interface StudentFields {
  matricule?: string;
  lastName: string;
  postName?: string | null;
  firstName?: string | null;
  gender: 'M' | 'F';
  birthDate?: string | null;
  birthPlace?: string | null;
  nationality?: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  previousSchool?: string | null;
  medicalNotes?: string | null;
  notes?: string | null;
  status?: 'active' | 'inactive' | 'graduated' | 'transferred' | 'withdrawn';
}

export interface GuardianInput {
  guardianId?: string;
  fullName?: string;
  phone?: string | null;
  phone2?: string | null;
  email?: string | null;
  address?: string | null;
  profession?: string | null;
  relationship: string;
  isPrimary?: boolean;
  canPickup?: boolean;
}

export interface CreateStudentInput extends StudentFields {
  guardians?: GuardianInput[];
  enrollment?: Omit<EnrollInput, 'studentId' | 'clientRef'>;
  clientRef?: string;
  confirmDuplicate?: boolean;
}

const FIELD_MAP: Record<keyof StudentFields, string> = {
  matricule: 'matricule', lastName: 'last_name', postName: 'post_name', firstName: 'first_name', gender: 'gender',
  birthDate: 'birth_date', birthPlace: 'birth_place', nationality: 'nationality', address: 'address', phone: 'phone',
  email: 'email', previousSchool: 'previous_school', medicalNotes: 'medical_notes', notes: 'notes', status: 'status',
};

export interface StudentFilter {
  q?: string;
  status?: string;
  classId?: string;
  yearId?: string;
  notEnrolledInYear?: string;
  page: number;
  pageSize: number;
}

@Injectable()
export class StudentsService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /** Recherche paginée. Par défaut : classe de l'année en cours affichée. */
  list(ctx: RequestContext, f: StudentFilter) {
    return this.tx(ctx, async (c) => {
      const where: string[] = [];
      const params: unknown[] = [];
      const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
      if (f.q) {
        const q = p(`%${likeEscape(f.q.toLowerCase())}%`);
        where.push(`lower(s.last_name || ' ' || coalesce(s.post_name, '') || ' ' || coalesce(s.first_name, '') || ' ' || s.matricule) LIKE ${q}`);
      }
      if (f.status) where.push(`s.status = ${p(f.status)}`);
      if (f.classId) where.push(`cur.class_id = ${p(f.classId)}`);
      if (f.notEnrolledInYear) {
        where.push(`NOT EXISTS (SELECT 1 FROM enrollments x WHERE x.student_id = s.id AND x.academic_year_id = ${p(f.notEnrolledInYear)} AND x.status <> 'cancelled')`);
      }
      const yearParam = p(f.yearId ?? null);
      const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const from = `
        FROM students s
        LEFT JOIN LATERAL (
          SELECT e.id AS enrollment_id, e.class_id, e.status AS enrollment_status, cl.name AS class_name
            FROM enrollments e JOIN classes cl ON cl.id = e.class_id
           WHERE e.student_id = s.id AND e.status <> 'cancelled'
             AND e.academic_year_id = coalesce(${yearParam}::uuid, (SELECT id FROM academic_years WHERE is_current))
           LIMIT 1
        ) cur ON true
        ${sqlWhere}`;
      const total = (await c.query(`SELECT count(*)::int AS n ${from}`, params)).rows[0].n;
      const rows = (await c.query(
        `SELECT s.id, s.matricule, s.last_name, s.post_name, s.first_name, s.gender, s.birth_date, s.status,
                cur.enrollment_id, cur.class_id, cur.class_name, cur.enrollment_status
         ${from}
         ORDER BY s.last_name, s.post_name, s.first_name, s.matricule
         LIMIT ${p(f.pageSize)} OFFSET ${p((f.page - 1) * f.pageSize)}`,
        params,
      )).rows;
      return { total, page: f.page, pageSize: f.pageSize, rows };
    });
  }

  get(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const student = await one(c, `SELECT * FROM students WHERE id = $1`, [id], 'Élève');
      const guardians = (await c.query(
        `SELECT g.*, sg.relationship, sg.is_primary, sg.can_pickup
           FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
          WHERE sg.student_id = $1 ORDER BY sg.is_primary DESC, g.full_name`,
        [id],
      )).rows;
      const enrollments = (await c.query(
        `SELECT e.*, cl.name AS class_name, l.name AS level_name, y.name AS year_name, y.status AS year_status,
                coalesce((SELECT json_agg(json_build_object('event', ev.event, 'at', ev.at, 'reason', ev.reason,
                          'from_class', fc.name, 'to_class', tc.name) ORDER BY ev.id)
                     FROM enrollment_events ev
                     LEFT JOIN classes fc ON fc.id = ev.from_class_id
                     LEFT JOIN classes tc ON tc.id = ev.to_class_id
                    WHERE ev.enrollment_id = e.id), '[]') AS events
           FROM enrollments e
           JOIN classes cl ON cl.id = e.class_id
           JOIN levels l ON l.id = cl.level_id
           JOIN academic_years y ON y.id = e.academic_year_id
          WHERE e.student_id = $1 ORDER BY y.starts_on DESC, e.created_at DESC`,
        [id],
      )).rows;
      return { ...student, guardians, enrollments };
    });
  }

  async create(ctx: RequestContext, input: CreateStudentInput) {
    if (input.enrollment && !ctx.permissions.has('school.enrollments.create')) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: "Permission d'inscription requise", permission: 'school.enrollments.create' });
    }
    return this.tx(ctx, async (c) => {
      // Idempotence : une même soumission (double clic, renvoi après coupure) ne crée qu'un élève.
      if (input.clientRef) {
        // Sérialise les soumissions concurrentes portant la même référence.
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 1))`, [input.clientRef]);
        const prev = (await c.query(`SELECT id, matricule FROM students WHERE client_ref = $1`, [input.clientRef])).rows[0];
        if (prev) return { id: prev.id as string, matricule: prev.matricule as string, replayed: true };
      }
      if (!input.confirmDuplicate) {
        const dups = (await c.query(
          `SELECT id, matricule, last_name, post_name, first_name, birth_date FROM students
            WHERE lower(last_name) = lower($1)
              AND lower(coalesce(post_name, '') || ' ' || coalesce(first_name, '')) = lower(coalesce($2, '') || ' ' || coalesce($3, ''))
              AND ($4::date IS NULL OR birth_date IS NULL OR birth_date = $4::date)
            LIMIT 5`,
          [input.lastName, input.postName ?? null, input.firstName ?? null, input.birthDate ?? null],
        )).rows;
        if (dups.length) {
          throw new ConflictException({
            code: 'POSSIBLE_DUPLICATE', message: 'Un élève portant ce nom existe déjà. Confirmez pour créer quand même.', matches: dups,
          });
        }
      }
      const matricule = input.matricule ?? (await this.nextMatricule(c));
      const s = (await c.query(
        `INSERT INTO students(tenant_id, matricule, last_name, post_name, first_name, gender, birth_date, birth_place,
                              nationality, address, phone, email, previous_school, medical_notes, notes, client_ref, created_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, coalesce($8, 'CD'), $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING id, matricule`,
        [matricule, input.lastName, input.postName ?? null, input.firstName ?? null, input.gender, input.birthDate ?? null,
         input.birthPlace ?? null, input.nationality ?? null, input.address ?? null, input.phone ?? null, input.email ?? null,
         input.previousSchool ?? null, input.medicalNotes ?? null, input.notes ?? null, input.clientRef ?? null, ctx.userId],
      )).rows[0];
      for (const g of input.guardians ?? []) await this.linkGuardianInTx(c, s.id, g);
      await audit(c, ctx, { action: 'school.student.created', entityType: 'student', entityId: s.id, details: { matricule: s.matricule } });
      let enrollmentId: string | null = null;
      if (input.enrollment) {
        const r = await enrollInTx(c, ctx, { ...input.enrollment, studentId: s.id });
        enrollmentId = r.enrollment.id;
      }
      return { id: s.id as string, matricule: s.matricule as string, enrollmentId, replayed: false };
    });
  }

  private async nextMatricule(c: DbClient): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const n = (await c.query(`SELECT app_next_counter('student_matricule') AS n`)).rows[0].n;
      const m = `${new Date().getFullYear()}-${String(n).padStart(5, '0')}`;
      // Un matricule saisi manuellement a pu prendre ce numéro : on passe au suivant.
      if (!(await c.query(`SELECT 1 FROM students WHERE matricule = $1`, [m])).rowCount) return m;
    }
    throw new ConflictException({ code: 'MATRICULE_EXHAUSTED', message: 'Impossible de générer un matricule' });
  }

  update(ctx: RequestContext, id: string, patch: Partial<StudentFields>) {
    const keys = (Object.keys(patch) as (keyof StudentFields)[]).filter((k) => k in FIELD_MAP);
    if (!keys.length) throw new BadRequestException({ code: 'EMPTY_PATCH', message: 'Aucune modification' });
    return this.tx(ctx, async (c) => {
      const cols = keys.map((k) => FIELD_MAP[k]);
      const before = await one(c, `SELECT ${cols.join(', ')} FROM students WHERE id = $1 FOR UPDATE`, [id], 'Élève');
      const row = (await c.query(
        `UPDATE students SET ${cols.map((col, i) => `${col} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
        [id, ...keys.map((k) => patch[k] ?? null)],
      )).rows[0];
      await audit(c, ctx, { action: 'school.student.updated', entityType: 'student', entityId: id, details: { before, after: Object.fromEntries(cols.map((col) => [col, row[col]])) } });
      return row;
    });
  }

  private async linkGuardianInTx(c: DbClient, studentId: string, g: GuardianInput) {
    let guardianId = g.guardianId;
    if (guardianId) {
      await one(c, `SELECT id FROM guardians WHERE id = $1`, [guardianId], 'Responsable');
    } else {
      if (!g.fullName) throw new BadRequestException({ code: 'GUARDIAN_NAME_REQUIRED', message: 'Nom du responsable requis' });
      guardianId = (await c.query(
        `INSERT INTO guardians(tenant_id, full_name, phone, phone2, email, address, profession)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6) RETURNING id`,
        [g.fullName, g.phone ?? null, g.phone2 ?? null, g.email ?? null, g.address ?? null, g.profession ?? null],
      )).rows[0].id;
    }
    if (g.isPrimary) await c.query(`UPDATE student_guardians SET is_primary = false WHERE student_id = $1`, [studentId]);
    await c.query(
      `INSERT INTO student_guardians(tenant_id, student_id, guardian_id, relationship, is_primary, can_pickup)
       VALUES (app_tenant_id(), $1, $2, $3, $4, $5)
       ON CONFLICT (student_id, guardian_id) DO UPDATE SET relationship = EXCLUDED.relationship,
         is_primary = EXCLUDED.is_primary, can_pickup = EXCLUDED.can_pickup`,
      [studentId, guardianId, g.relationship, g.isPrimary ?? false, g.canPickup ?? true],
    );
    return guardianId!;
  }

  linkGuardian(ctx: RequestContext, studentId: string, g: GuardianInput) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM students WHERE id = $1`, [studentId], 'Élève');
      const guardianId = await this.linkGuardianInTx(c, studentId, g);
      await audit(c, ctx, { action: 'school.student.guardian_linked', entityType: 'student', entityId: studentId, details: { guardian_id: guardianId, relationship: g.relationship } });
      return { guardianId };
    });
  }

  unlinkGuardian(ctx: RequestContext, studentId: string, guardianId: string) {
    return this.tx(ctx, async (c) => {
      const r = await c.query(`DELETE FROM student_guardians WHERE student_id = $1 AND guardian_id = $2`, [studentId, guardianId]);
      if (!r.rowCount) throw new BadRequestException({ code: 'NOT_LINKED', message: "Ce responsable n'est pas lié à l'élève" });
      await audit(c, ctx, { action: 'school.student.guardian_unlinked', entityType: 'student', entityId: studentId, details: { guardian_id: guardianId } });
      return { ok: true };
    });
  }

  updateGuardian(ctx: RequestContext, id: string, g: Partial<GuardianInput>) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM guardians WHERE id = $1 FOR UPDATE`, [id], 'Responsable');
      const row = (await c.query(
        `UPDATE guardians SET full_name = coalesce($2, full_name), phone = $3, phone2 = $4, email = $5, address = $6, profession = $7
          WHERE id = $1 RETURNING *`,
        [id, g.fullName ?? null, g.phone ?? before.phone, g.phone2 ?? before.phone2, g.email ?? before.email,
         g.address ?? before.address, g.profession ?? before.profession],
      )).rows[0];
      await audit(c, ctx, { action: 'school.guardian.updated', entityType: 'guardian', entityId: id, details: { before } });
      return row;
    });
  }

  searchGuardians(ctx: RequestContext, q: string) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT g.id, g.full_name, g.phone, g.email,
                (SELECT string_agg(s.last_name || ' ' || coalesce(s.first_name, coalesce(s.post_name, '')), ', ')
                   FROM student_guardians sg JOIN students s ON s.id = sg.student_id WHERE sg.guardian_id = g.id) AS children
           FROM guardians g
          WHERE lower(g.full_name) LIKE $1 OR ($2::text IS NOT NULL AND g.phone LIKE $2)
          ORDER BY g.full_name LIMIT 20`,
        [`%${likeEscape(q.toLowerCase())}%`, q.replace(/[^0-9+]/g, '').length >= 3 ? `%${q.replace(/[^0-9+]/g, '')}%` : null],
      )).rows,
    );
  }

  async exportCsv(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) => {
      const rows = (await c.query(
        `SELECT s.matricule, s.last_name, s.post_name, s.first_name, s.gender, s.birth_date, s.birth_place, s.status,
                cl.name AS class_name, l.name AS level_name,
                (SELECT g.full_name || coalesce(' (' || g.phone || ')', '') FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
                  WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1) AS guardian
           FROM students s
           LEFT JOIN enrollments e ON e.student_id = s.id AND e.status <> 'cancelled'
                AND e.academic_year_id = coalesce($1::uuid, (SELECT id FROM academic_years WHERE is_current))
           LEFT JOIN classes cl ON cl.id = e.class_id
           LEFT JOIN levels l ON l.id = cl.level_id
          ORDER BY l.sort_order NULLS LAST, cl.name NULLS LAST, s.last_name, s.post_name, s.first_name`,
        [yearId ?? null],
      )).rows;
      await audit(c, ctx, { action: 'school.students.exported', entityType: 'student', details: { count: rows.length, year_id: yearId ?? null } });
      return toCsv(
        ['Matricule', 'Nom', 'Postnom', 'Prénom', 'Sexe', 'Date de naissance', 'Lieu de naissance', 'Statut', 'Classe', 'Niveau', 'Responsable principal'],
        rows.map((r) => [r.matricule, r.last_name, r.post_name, r.first_name, r.gender, r.birth_date, r.birth_place, r.status, r.class_name, r.level_name, r.guardian]),
      );
    });
  }
}

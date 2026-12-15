import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, openYear } from '../academics/shared.js';

export interface SubjectInput { code: string; name: string; domain?: string | null; sortOrder?: number; isActive?: boolean }
export interface PeriodInput { code: string; name: string; kind: 'period' | 'exam'; termNo: number; startsOn?: string | null; endsOn?: string | null }
export interface SchemeInput { academicYearId: string; name: string; termLabel: 'Trimestre' | 'Semestre' | 'Période'; periods: PeriodInput[] }
export interface CourseInput {
  classId: string; subjectId: string; maxPeriod: number; maxExam?: number | null;
  teacherMembershipId?: string | null; sortOrder?: number;
}

/** Cours usuels (programme de la RDC, à adapter librement par chaque école). */
export const DEFAULT_SUBJECTS: SubjectInput[] = [
  { code: 'REL', name: 'Religion', domain: 'Formation morale', sortOrder: 10 },
  { code: 'ECM', name: 'Éducation civique et morale', domain: 'Formation morale', sortOrder: 20 },
  { code: 'FRA', name: 'Français', domain: 'Langues', sortOrder: 30 },
  { code: 'LNA', name: 'Langue nationale', domain: 'Langues', sortOrder: 40 },
  { code: 'ANG', name: 'Anglais', domain: 'Langues', sortOrder: 50 },
  { code: 'MATH', name: 'Mathématiques', domain: 'Sciences', sortOrder: 60 },
  { code: 'SCI', name: 'Sciences', domain: 'Sciences', sortOrder: 70 },
  { code: 'PHY', name: 'Physique', domain: 'Sciences', sortOrder: 80 },
  { code: 'CHI', name: 'Chimie', domain: 'Sciences', sortOrder: 90 },
  { code: 'BIO', name: 'Biologie', domain: 'Sciences', sortOrder: 100 },
  { code: 'GEO', name: 'Géographie', domain: 'Sciences humaines', sortOrder: 110 },
  { code: 'HIST', name: 'Histoire', domain: 'Sciences humaines', sortOrder: 120 },
  { code: 'INFO', name: 'Informatique', domain: 'Technologie', sortOrder: 130 },
  { code: 'EPS', name: 'Éducation physique', domain: 'Éveil', sortOrder: 140 },
  { code: 'DESS', name: 'Dessin', domain: 'Éveil', sortOrder: 150 },
];

const TRIMESTRES: PeriodInput[] = [
  { code: 'P1', name: '1re période', kind: 'period', termNo: 1 },
  { code: 'P2', name: '2e période', kind: 'period', termNo: 1 },
  { code: 'EX1', name: 'Examen du 1er trimestre', kind: 'exam', termNo: 1 },
  { code: 'P3', name: '3e période', kind: 'period', termNo: 2 },
  { code: 'P4', name: '4e période', kind: 'period', termNo: 2 },
  { code: 'EX2', name: 'Examen du 2e trimestre', kind: 'exam', termNo: 2 },
  { code: 'P5', name: '5e période', kind: 'period', termNo: 3 },
  { code: 'P6', name: '6e période', kind: 'period', termNo: 3 },
  { code: 'EX3', name: 'Examen du 3e trimestre', kind: 'exam', termNo: 3 },
];
const SEMESTRES: PeriodInput[] = [
  { code: 'P1', name: '1re période', kind: 'period', termNo: 1 },
  { code: 'P2', name: '2e période', kind: 'period', termNo: 1 },
  { code: 'EX1', name: 'Examen du 1er semestre', kind: 'exam', termNo: 1 },
  { code: 'P3', name: '3e période', kind: 'period', termNo: 2 },
  { code: 'P4', name: '4e période', kind: 'period', termNo: 2 },
  { code: 'EX2', name: 'Examen du 2e semestre', kind: 'exam', termNo: 2 },
];
export const DEFAULT_SCHEMES = {
  primary: { name: 'Primaire — trimestres', termLabel: 'Trimestre' as const, periods: TRIMESTRES },
  secondary: { name: 'Secondaire — semestres', termLabel: 'Semestre' as const, periods: SEMESTRES },
};
const PRIMARY_CYCLES = new Set(['maternelle', 'primaire']);

@Injectable()
export class PedagogyService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  // ---------------- Catalogue des cours ----------------
  subjects(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT s.*, (SELECT count(*)::int FROM class_courses cc WHERE cc.subject_id = s.id) AS usage
         FROM subjects s ORDER BY s.sort_order, s.name`)).rows);
  }

  createSubject(ctx: RequestContext, input: SubjectInput) {
    return this.tx(ctx, async (c) => {
      const dup = (await c.query(`SELECT 1 FROM subjects WHERE code = $1`, [input.code])).rows[0];
      if (dup) throw new ConflictException({ code: 'SUBJECT_EXISTS', message: `Le code ${input.code} existe déjà` });
      const row = (await c.query(
        `INSERT INTO subjects(tenant_id, code, name, domain, sort_order) VALUES (app_tenant_id(), $1, $2, $3, $4) RETURNING *`,
        [input.code, input.name, input.domain ?? null, input.sortOrder ?? 0])).rows[0];
      await audit(c, ctx, { action: 'school.subject.created', entityType: 'subject', entityId: row.id, details: { ...input } });
      return row;
    });
  }

  updateSubject(ctx: RequestContext, id: string, input: Partial<SubjectInput>) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM subjects WHERE id = $1`, [id], 'Cours');
      const row = (await c.query(
        `UPDATE subjects SET name = coalesce($2, name), domain = CASE WHEN $3 THEN $4 ELSE domain END,
                sort_order = coalesce($5, sort_order), is_active = coalesce($6, is_active)
          WHERE id = $1 RETURNING *`,
        [id, input.name ?? null, 'domain' in input, input.domain ?? null, input.sortOrder ?? null, input.isActive ?? null])).rows[0];
      await audit(c, ctx, { action: 'school.subject.updated', entityType: 'subject', entityId: id, details: { ...input } });
      return row;
    });
  }

  loadDefaultSubjects(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      let created = 0;
      for (const s of DEFAULT_SUBJECTS) {
        const r = await c.query(
          `INSERT INTO subjects(tenant_id, code, name, domain, sort_order) VALUES (app_tenant_id(), $1, $2, $3, $4)
           ON CONFLICT (tenant_id, code) DO NOTHING`, [s.code, s.name, s.domain, s.sortOrder]);
        created += r.rowCount ?? 0;
      }
      await audit(c, ctx, { action: 'school.subject.defaults_loaded', details: { created } });
      return { created };
    });
  }

  // ---------------- Barèmes et périodes ----------------
  schemes(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) => {
      const year = yearId
        ? await one(c, `SELECT id, name, status FROM academic_years WHERE id = $1`, [yearId], 'Année scolaire')
        : (await c.query(`SELECT id, name, status FROM academic_years WHERE is_current`)).rows[0];
      if (!year) return { year: null, schemes: [], unassigned: [] };
      const schemes = (await c.query(
        `SELECT s.*, (SELECT count(*)::int FROM classes cl WHERE cl.grading_scheme_id = s.id) AS class_count
           FROM grading_schemes s WHERE s.academic_year_id = $1 ORDER BY s.name`, [year.id])).rows;
      const periods = (await c.query(
        `SELECT p.*, (SELECT count(*)::int FROM grade_sheets gs WHERE gs.period_id = p.id) AS sheet_count,
                (SELECT count(*)::int FROM grade_sheets gs WHERE gs.period_id = p.id AND gs.status = 'validated') AS validated_count
           FROM evaluation_periods p JOIN grading_schemes s ON s.id = p.scheme_id
          WHERE s.academic_year_id = $1 ORDER BY p.sort_order`, [year.id])).rows;
      const classes = (await c.query(
        `SELECT cl.id, cl.name, cl.grading_scheme_id, l.cycle, l.sort_order
           FROM classes cl JOIN levels l ON l.id = cl.level_id
          WHERE cl.academic_year_id = $1 ORDER BY l.sort_order, cl.name`, [year.id])).rows;
      return {
        year,
        schemes: schemes.map((s) => ({
          ...s,
          periods: periods.filter((p) => p.scheme_id === s.id),
          classes: classes.filter((cl) => cl.grading_scheme_id === s.id),
        })),
        unassigned: classes.filter((cl) => !cl.grading_scheme_id),
      };
    });
  }

  private async insertScheme(c: DbClient, ctx: RequestContext, input: SchemeInput) {
    const dup = (await c.query(`SELECT id FROM grading_schemes WHERE academic_year_id = $1 AND name = $2`, [input.academicYearId, input.name])).rows[0];
    if (dup) throw new ConflictException({ code: 'SCHEME_EXISTS', message: `Le barème « ${input.name} » existe déjà` });
    const codes = new Set<string>();
    for (const p of input.periods) {
      if (codes.has(p.code)) throw new BadRequestException({ code: 'DUPLICATE_PERIOD', message: `Code ${p.code} en double` });
      codes.add(p.code);
    }
    const terms = input.periods.map((p) => p.termNo);
    if (terms.some((t, i) => i > 0 && t < terms[i - 1])) {
      throw new BadRequestException({ code: 'PERIOD_ORDER', message: 'Les périodes doivent être données dans l’ordre des tranches' });
    }
    const scheme = (await c.query(
      `INSERT INTO grading_schemes(tenant_id, academic_year_id, name, term_label) VALUES (app_tenant_id(), $1, $2, $3) RETURNING *`,
      [input.academicYearId, input.name, input.termLabel])).rows[0];
    let order = 1;
    for (const p of input.periods) {
      await c.query(
        `INSERT INTO evaluation_periods(tenant_id, scheme_id, code, name, kind, term_no, sort_order, starts_on, ends_on)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8)`,
        [scheme.id, p.code, p.name, p.kind, p.termNo, order++, p.startsOn ?? null, p.endsOn ?? null]);
    }
    await audit(c, ctx, { action: 'school.grading_scheme.created', entityType: 'grading_scheme', entityId: scheme.id, details: { ...input } });
    return scheme;
  }

  createScheme(ctx: RequestContext, input: SchemeInput) {
    return this.tx(ctx, async (c) => {
      await openYear(c, input.academicYearId);
      return this.insertScheme(c, ctx, input);
    });
  }

  /** Crée les barèmes usuels (trimestres au primaire, semestres au secondaire) et y rattache les classes sans barème. */
  defaultSchemes(ctx: RequestContext, yearId: string) {
    return this.tx(ctx, async (c) => {
      await openYear(c, yearId);
      const classes = (await c.query(
        `SELECT cl.id, l.cycle FROM classes cl JOIN levels l ON l.id = cl.level_id
          WHERE cl.academic_year_id = $1 AND cl.grading_scheme_id IS NULL`, [yearId])).rows;
      const allCycles = (await c.query(
        `SELECT DISTINCT l.cycle FROM classes cl JOIN levels l ON l.id = cl.level_id WHERE cl.academic_year_id = $1`, [yearId])).rows
        .map((r) => r.cycle as string);
      const needPrimary = allCycles.length === 0 || allCycles.some((cy) => PRIMARY_CYCLES.has(cy));
      const needSecondary = allCycles.length === 0 || allCycles.some((cy) => !PRIMARY_CYCLES.has(cy));
      const ensure = async (def: Omit<SchemeInput, 'academicYearId'>) => {
        const found = (await c.query(`SELECT id FROM grading_schemes WHERE academic_year_id = $1 AND name = $2`, [yearId, def.name])).rows[0];
        return found?.id ?? (await this.insertScheme(c, ctx, { academicYearId: yearId, ...def })).id;
      };
      const primaryId = needPrimary ? await ensure(DEFAULT_SCHEMES.primary) : null;
      const secondaryId = needSecondary ? await ensure(DEFAULT_SCHEMES.secondary) : null;
      let assigned = 0;
      for (const cl of classes) {
        const sid = PRIMARY_CYCLES.has(cl.cycle) ? primaryId : secondaryId;
        if (!sid) continue;
        await c.query(`UPDATE classes SET grading_scheme_id = $2 WHERE id = $1`, [cl.id, sid]);
        assigned++;
      }
      await audit(c, ctx, { action: 'school.grading_scheme.defaults', details: { yearId, assigned } });
      return { primarySchemeId: primaryId, secondarySchemeId: secondaryId, assigned };
    });
  }

  setClassScheme(ctx: RequestContext, classId: string, schemeId: string | null) {
    return this.tx(ctx, async (c) => {
      const cls = await one(c, `SELECT id, academic_year_id, grading_scheme_id FROM classes WHERE id = $1 FOR UPDATE`, [classId], 'Classe');
      await openYear(c, cls.academic_year_id);
      if (schemeId) await one(c, `SELECT id FROM grading_schemes WHERE id = $1 AND academic_year_id = $2`, [schemeId, cls.academic_year_id], 'Barème');
      const used = (await c.query(
        `SELECT 1 FROM grade_sheets gs JOIN class_courses cc ON cc.id = gs.class_course_id WHERE cc.class_id = $1 LIMIT 1`, [classId])).rows[0];
      if (used && schemeId !== cls.grading_scheme_id) {
        throw new ConflictException({ code: 'GRADES_EXIST', message: 'Des cotes existent déjà pour cette classe : son barème ne peut plus changer.' });
      }
      await c.query(`UPDATE classes SET grading_scheme_id = $2 WHERE id = $1`, [classId, schemeId]);
      await audit(c, ctx, { action: 'school.class.scheme_set', entityType: 'class', entityId: classId, details: { schemeId } });
      return { classId, schemeId };
    });
  }

  updatePeriod(ctx: RequestContext, id: string, input: { name?: string; startsOn?: string | null; endsOn?: string | null }) {
    return this.tx(ctx, async (c) => {
      await one(c, `SELECT id FROM evaluation_periods WHERE id = $1`, [id], 'Période');
      const row = (await c.query(
        `UPDATE evaluation_periods SET name = coalesce($2, name),
                starts_on = CASE WHEN $3 THEN $4::date ELSE starts_on END,
                ends_on = CASE WHEN $5 THEN $6::date ELSE ends_on END
          WHERE id = $1 RETURNING *`,
        [id, input.name ?? null, 'startsOn' in input, input.startsOn ?? null, 'endsOn' in input, input.endsOn ?? null])).rows[0];
      await audit(c, ctx, { action: 'school.period.updated', entityType: 'evaluation_period', entityId: id, details: { ...input } });
      return row;
    });
  }

  /** Ouvre (saisie autorisée), clôture ou replanifie une période. */
  setPeriodStatus(ctx: RequestContext, id: string, status: 'planned' | 'open' | 'closed') {
    return this.tx(ctx, async (c) => {
      const p = await one(c, `SELECT id, status, code FROM evaluation_periods WHERE id = $1 FOR UPDATE`, [id], 'Période');
      if (status === 'planned') {
        const used = (await c.query(`SELECT 1 FROM grade_sheets WHERE period_id = $1 LIMIT 1`, [id])).rows[0];
        if (used) throw new ConflictException({ code: 'GRADES_EXIST', message: 'Des cotes existent déjà : la période ne peut plus redevenir « prévue ».' });
      }
      const row = (await c.query(`UPDATE evaluation_periods SET status = $2 WHERE id = $1 RETURNING *`, [id, status])).rows[0];
      await audit(c, ctx, { action: 'school.period.status', entityType: 'evaluation_period', entityId: id, details: { from: p.status, to: status, code: p.code } });
      return row;
    });
  }

  // ---------------- Cours des classes ----------------
  classCourses(ctx: RequestContext, classId: string) {
    return this.tx(ctx, async (c) => {
      const cls = await one(c,
        `SELECT cl.id, cl.name, cl.academic_year_id, cl.grading_scheme_id, cl.homeroom_membership_id, y.name AS year_name, y.status AS year_status,
                l.name AS level_name, l.cycle, s.name AS scheme_name, hu.full_name AS homeroom_name
           FROM classes cl JOIN academic_years y ON y.id = cl.academic_year_id JOIN levels l ON l.id = cl.level_id
           LEFT JOIN grading_schemes s ON s.id = cl.grading_scheme_id
           LEFT JOIN memberships hm ON hm.id = cl.homeroom_membership_id LEFT JOIN users hu ON hu.id = hm.user_id
          WHERE cl.id = $1`, [classId], 'Classe');
      const courses = (await c.query(
        `SELECT cc.*, s.code AS subject_code, s.name AS subject_name, s.domain, u.full_name AS teacher_name,
                (SELECT count(*)::int FROM grade_sheets gs WHERE gs.class_course_id = cc.id) AS sheet_count
           FROM class_courses cc JOIN subjects s ON s.id = cc.subject_id
           LEFT JOIN memberships m ON m.id = cc.teacher_membership_id LEFT JOIN users u ON u.id = m.user_id
          WHERE cc.class_id = $1 ORDER BY cc.sort_order, s.sort_order, s.name`, [classId])).rows;
      return { class: cls, courses };
    });
  }

  private async assertTeacher(c: DbClient, membershipId: string | null | undefined) {
    if (!membershipId) return;
    const m = (await c.query(`SELECT status FROM memberships WHERE id = $1`, [membershipId])).rows[0];
    if (!m) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Enseignant introuvable dans cette école' });
    if (m.status !== 'active') throw new ConflictException({ code: 'MEMBER_DISABLED', message: 'Ce compte est désactivé' });
  }

  private async insertCourse(c: DbClient, ctx: RequestContext, input: CourseInput) {
    const cls = await one(c, `SELECT id, academic_year_id, name FROM classes WHERE id = $1`, [input.classId], 'Classe');
    await openYear(c, cls.academic_year_id);
    const subj = await one(c, `SELECT id, name, is_active FROM subjects WHERE id = $1`, [input.subjectId], 'Cours');
    if (!subj.is_active) throw new ConflictException({ code: 'SUBJECT_INACTIVE', message: `Le cours ${subj.name} est désactivé` });
    await this.assertTeacher(c, input.teacherMembershipId);
    const dup = (await c.query(`SELECT 1 FROM class_courses WHERE class_id = $1 AND subject_id = $2`, [input.classId, input.subjectId])).rows[0];
    if (dup) throw new ConflictException({ code: 'COURSE_EXISTS', message: `${subj.name} est déjà au programme de ${cls.name}` });
    const maxExam = input.maxExam ?? input.maxPeriod * 2;
    const row = (await c.query(
      `INSERT INTO class_courses(tenant_id, academic_year_id, class_id, subject_id, max_period, max_exam, teacher_membership_id, sort_order)
       VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, coalesce($7, (SELECT sort_order FROM subjects WHERE id = $3))) RETURNING *`,
      [cls.academic_year_id, input.classId, input.subjectId, input.maxPeriod, maxExam, input.teacherMembershipId ?? null, input.sortOrder ?? null])).rows[0];
    await audit(c, ctx, { action: 'school.class_course.created', entityType: 'class_course', entityId: row.id, details: { ...input, maxExam } });
    return row;
  }

  createCourse(ctx: RequestContext, input: CourseInput) {
    return this.tx(ctx, (c) => this.insertCourse(c, ctx, input));
  }

  /** Ajoute un même cours à plusieurs classes ; les classes où il existe déjà sont signalées. */
  createCoursesBulk(ctx: RequestContext, input: Omit<CourseInput, 'classId' | 'teacherMembershipId'> & { classIds: string[] }) {
    return this.tx(ctx, async (c) => {
      const created: unknown[] = [];
      const skipped: { classId: string; message: string }[] = [];
      for (const classId of [...new Set(input.classIds)]) {
        await c.query('SAVEPOINT bulk_course');
        try {
          created.push(await this.insertCourse(c, ctx, { ...input, classId }));
          await c.query('RELEASE SAVEPOINT bulk_course');
        } catch (e) {
          await c.query('ROLLBACK TO SAVEPOINT bulk_course');
          skipped.push({ classId, message: (e as any)?.response?.message ?? 'Erreur' });
        }
      }
      return { created, skipped };
    });
  }

  /** Recopie le programme (cours et maxima, sans les enseignants) d'une autre classe. */
  copyCourses(ctx: RequestContext, classId: string, fromClassId: string) {
    return this.tx(ctx, async (c) => {
      const src = (await c.query(`SELECT subject_id, max_period, max_exam, sort_order FROM class_courses WHERE class_id = $1`, [fromClassId])).rows;
      let created = 0;
      for (const s of src) {
        const exists = (await c.query(`SELECT 1 FROM class_courses WHERE class_id = $1 AND subject_id = $2`, [classId, s.subject_id])).rows[0];
        if (exists) continue;
        await this.insertCourse(c, ctx, { classId, subjectId: s.subject_id, maxPeriod: Number(s.max_period), maxExam: Number(s.max_exam), sortOrder: s.sort_order });
        created++;
      }
      return { created, skipped: src.length - created };
    });
  }

  updateCourse(ctx: RequestContext, id: string, input: { maxPeriod?: number; maxExam?: number; teacherMembershipId?: string | null; sortOrder?: number }) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM class_courses WHERE id = $1 FOR UPDATE`, [id], 'Cours de la classe');
      await this.assertTeacher(c, input.teacherMembershipId);
      const row = (await c.query(
        `UPDATE class_courses SET max_period = coalesce($2, max_period), max_exam = coalesce($3, max_exam),
                teacher_membership_id = CASE WHEN $4 THEN $5::uuid ELSE teacher_membership_id END,
                sort_order = coalesce($6, sort_order)
          WHERE id = $1 RETURNING *`,
        [id, input.maxPeriod ?? null, input.maxExam ?? null, 'teacherMembershipId' in input, input.teacherMembershipId ?? null, input.sortOrder ?? null])).rows[0];
      await audit(c, ctx, {
        action: 'school.class_course.updated', entityType: 'class_course', entityId: id,
        details: { ...input, before: { maxPeriod: before.max_period, maxExam: before.max_exam, teacher: before.teacher_membership_id } },
      });
      return row;
    });
  }

  deleteCourse(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const before = await one(c, `SELECT * FROM class_courses WHERE id = $1`, [id], 'Cours de la classe');
      await c.query(`DELETE FROM class_courses WHERE id = $1`, [id]);
      await audit(c, ctx, { action: 'school.class_course.deleted', entityType: 'class_course', entityId: id, details: { classId: before.class_id, subjectId: before.subject_id } });
      return { deleted: true };
    });
  }

  /** Membres actifs de l'école pouvant être désignés enseignants (les enseignants d'abord). */
  teacherOptions(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT m.id AS membership_id, u.full_name, u.email,
              bool_or(r.template_code IN ('teacher', 'prefect', 'academic_manager')) AS is_teacher,
              string_agg(DISTINCT r.name, ', ') AS roles
         FROM memberships m JOIN users u ON u.id = m.user_id
         LEFT JOIN membership_roles mr ON mr.membership_id = m.id LEFT JOIN roles r ON r.id = mr.role_id
        WHERE m.status = 'active'
        GROUP BY m.id, u.full_name, u.email
        ORDER BY bool_or(r.template_code IN ('teacher', 'prefect', 'academic_manager')) DESC NULLS LAST, u.full_name`)).rows);
  }

  /** Cours confiés à l'utilisateur connecté et classes dont il est titulaire (année en cours). */
  myCourses(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const mid = ctx.membershipId ?? null;
      const courses = (await c.query(
        `SELECT cc.id, cc.class_id, cl.name AS class_name, s.name AS subject_name, s.code AS subject_code, cc.max_period, cc.max_exam,
                cl.grading_scheme_id,
                (SELECT count(*)::int FROM enrollments e WHERE e.class_id = cl.id AND e.status IN ('active', 'completed')) AS students
           FROM class_courses cc JOIN classes cl ON cl.id = cc.class_id JOIN subjects s ON s.id = cc.subject_id
           JOIN academic_years y ON y.id = cc.academic_year_id AND y.is_current
           JOIN levels l ON l.id = cl.level_id
          WHERE cc.teacher_membership_id = $1
          ORDER BY l.sort_order, cl.name, s.sort_order`, [mid])).rows;
      const sheets = (await c.query(
        `SELECT gs.class_course_id, gs.period_id, gs.status FROM grade_sheets gs
           JOIN class_courses cc ON cc.id = gs.class_course_id WHERE cc.teacher_membership_id = $1`, [mid])).rows;
      const schemeIds = [...new Set(courses.map((x) => x.grading_scheme_id).filter(Boolean))];
      const periods = (await c.query(
        `SELECT id, scheme_id, code, name, kind, status, sort_order FROM evaluation_periods WHERE scheme_id = ANY($1::uuid[]) ORDER BY sort_order`,
        [schemeIds])).rows;
      const homeroom = (await c.query(
        `SELECT cl.id, cl.name FROM classes cl JOIN academic_years y ON y.id = cl.academic_year_id AND y.is_current
          WHERE cl.homeroom_membership_id = $1 ORDER BY cl.name`, [mid])).rows;
      return {
        courses: courses.map((x) => ({
          ...x,
          periods: periods.filter((p) => p.scheme_id === x.grading_scheme_id).map((p) => ({
            ...p, sheet_status: sheets.find((s) => s.class_course_id === x.id && s.period_id === p.id)?.status ?? null,
          })),
        })),
        homeroom,
      };
    });
  }
}

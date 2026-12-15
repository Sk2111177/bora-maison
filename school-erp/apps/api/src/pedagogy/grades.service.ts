import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, requireReason } from '../academics/shared.js';

export interface GradeEntry {
  enrollmentId: string;
  score: number | null;
  absence: 'justified' | 'unjustified' | null;
  comment?: string | null;
}
export interface ConductEntry {
  enrollmentId: string;
  conduct: 'E' | 'TB' | 'B' | 'AB' | 'M' | 'MA' | null;
  absences: number | null;
  remark?: string | null;
}

const forbidden = (code: string, message: string) => new ForbiddenException({ code, message });

/** Élèves pris en compte dans une classe : inscriptions actives ou terminées. */
export const ROSTER_SQL = `
  SELECT e.id AS enrollment_id, s.id AS student_id, s.matricule, s.last_name, s.post_name, s.first_name, s.gender
    FROM enrollments e JOIN students s ON s.id = e.student_id
   WHERE e.class_id = $1 AND e.status IN ('active', 'completed')
   ORDER BY s.last_name, s.post_name, s.first_name`;

@Injectable()
export class GradesService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /**
   * Accès à un cours : lecture si « notes.read » ou enseignant du cours ;
   * écriture si « notes.validate » (saisie pour le compte d'un enseignant) ou
   * enseignant du cours avec « notes.enter ». L'appartenance est celle établie
   * par le serveur (ctx.membershipId), jamais un identifiant envoyé par le client.
   */
  private async course(c: DbClient, ctx: RequestContext, classCourseId: string, mode: 'read' | 'write') {
    const cc = await one(c,
      `SELECT cc.*, s.name AS subject_name, s.code AS subject_code, cl.name AS class_name, cl.grading_scheme_id,
              y.status AS year_status, y.name AS year_name, u.full_name AS teacher_name
         FROM class_courses cc JOIN subjects s ON s.id = cc.subject_id JOIN classes cl ON cl.id = cc.class_id
         JOIN academic_years y ON y.id = cc.academic_year_id
         LEFT JOIN memberships m ON m.id = cc.teacher_membership_id LEFT JOIN users u ON u.id = m.user_id
        WHERE cc.id = $1`, [classCourseId], 'Cours de la classe');
    const mine = !!ctx.membershipId && cc.teacher_membership_id === ctx.membershipId;
    const p = ctx.permissions;
    const canRead = p.has('school.grades.read') || (mine && p.has('school.grades.enter'));
    const canWrite = p.has('school.grades.validate') || (mine && p.has('school.grades.enter'));
    if (mode === 'read' && !canRead) throw forbidden('NOT_YOUR_COURSE', "Ce cours ne vous est pas confié");
    if (mode === 'write' && !canWrite) throw forbidden('NOT_YOUR_COURSE', "Ce cours ne vous est pas confié");
    return { ...cc, mine, canWrite, canValidate: p.has('school.grades.validate') };
  }

  private async period(c: DbClient, periodId: string, schemeId: string | null) {
    const per = await one(c, `SELECT * FROM evaluation_periods WHERE id = $1`, [periodId], 'Période');
    if (per.scheme_id !== schemeId) throw new ConflictException({ code: 'SCHEME_MISMATCH', message: "Cette période n'appartient pas au barème de la classe." });
    return per;
  }

  private async sheetById(c: DbClient, ctx: RequestContext, sheetId: string, mode: 'read' | 'write') {
    const sheet = await one(c, `SELECT * FROM grade_sheets WHERE id = $1 FOR UPDATE`, [sheetId], 'Fiche de cotes');
    const cc = await this.course(c, ctx, sheet.class_course_id, mode);
    return { sheet, cc };
  }

  private async missing(c: DbClient, sheetId: string, classId: string) {
    return (await c.query(
      `SELECT count(*)::int AS n FROM enrollments e
        WHERE e.class_id = $1 AND e.status IN ('active', 'completed')
          AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.sheet_id = $2 AND g.enrollment_id = e.id AND (g.score IS NOT NULL OR g.absence IS NOT NULL))`,
      [classId, sheetId])).rows[0].n as number;
  }

  sheet(ctx: RequestContext, classCourseId: string, periodId: string) {
    return this.tx(ctx, async (c) => {
      const cc = await this.course(c, ctx, classCourseId, 'read');
      const per = await this.period(c, periodId, cc.grading_scheme_id);
      const sheet = (await c.query(
        `SELECT gs.*, su.full_name AS submitted_by_name, vu.full_name AS validated_by_name
           FROM grade_sheets gs LEFT JOIN users su ON su.id = gs.submitted_by LEFT JOIN users vu ON vu.id = gs.validated_by
          WHERE gs.class_course_id = $1 AND gs.period_id = $2`, [classCourseId, periodId])).rows[0] ?? null;
      const roster = (await c.query(ROSTER_SQL, [cc.class_id])).rows;
      const grades = sheet ? (await c.query(`SELECT enrollment_id, score, absence, comment FROM grades WHERE sheet_id = $1`, [sheet.id])).rows : [];
      const published = (await c.query(`SELECT app_period_published($1, $2) AS p`, [cc.class_id, periodId])).rows[0].p as boolean;
      const status = sheet?.status ?? 'draft';
      const open = per.status === 'open' && cc.year_status !== 'closed';
      return {
        course: {
          id: cc.id, class_id: cc.class_id, class_name: cc.class_name, subject_name: cc.subject_name, subject_code: cc.subject_code,
          teacher_name: cc.teacher_name, max_period: cc.max_period, max_exam: cc.max_exam, year_name: cc.year_name,
        },
        period: per,
        max: per.kind === 'exam' ? cc.max_exam : cc.max_period,
        sheet,
        published,
        students: roster.map((r) => {
          const g = grades.find((x) => x.enrollment_id === r.enrollment_id);
          return { ...r, score: g?.score ?? null, absence: g?.absence ?? null, comment: g?.comment ?? null };
        }),
        can: {
          edit: cc.canWrite && status === 'draft' && open,
          submit: cc.canWrite && status === 'draft' && !!sheet,
          validate: cc.canValidate && status === 'submitted' && sheet?.submitted_by !== ctx.userId,
          sendBack: cc.canValidate && status === 'submitted',
          reopen: cc.canValidate && status === 'validated' && !published,
        },
      };
    });
  }

  saveGrades(ctx: RequestContext, classCourseId: string, periodId: string, entries: GradeEntry[]) {
    return this.tx(ctx, async (c) => {
      const cc = await this.course(c, ctx, classCourseId, 'write');
      const per = await this.period(c, periodId, cc.grading_scheme_id);
      if (per.status !== 'open') throw new ConflictException({ code: 'PERIOD_NOT_OPEN', message: `La période ${per.code} n'est pas ouverte à la saisie.` });
      await c.query(
        `INSERT INTO grade_sheets(tenant_id, class_course_id, period_id, created_by) VALUES (app_tenant_id(), $1, $2, $3)
         ON CONFLICT (class_course_id, period_id) DO NOTHING`, [classCourseId, periodId, ctx.userId]);
      const sheet = (await c.query(`SELECT * FROM grade_sheets WHERE class_course_id = $1 AND period_id = $2 FOR UPDATE`, [classCourseId, periodId])).rows[0];
      if (sheet.status !== 'draft') throw new ConflictException({ code: 'SHEET_LOCKED', message: 'Fiche remise ou validée : les cotes ne peuvent plus être modifiées.' });
      let changed = 0;
      for (const g of entries) {
        const blank = g.score == null && g.absence == null && !g.comment;
        const exists = (await c.query(`SELECT 1 FROM grades WHERE sheet_id = $1 AND enrollment_id = $2`, [sheet.id, g.enrollmentId])).rows[0];
        if (blank && !exists) continue;
        const r = await c.query(
          `INSERT INTO grades(tenant_id, sheet_id, enrollment_id, score, absence, comment)
           VALUES (app_tenant_id(), $1, $2, $3, $4, $5)
           ON CONFLICT (sheet_id, enrollment_id) DO UPDATE SET score = EXCLUDED.score, absence = EXCLUDED.absence, comment = EXCLUDED.comment
           WHERE (grades.score, grades.absence, grades.comment) IS DISTINCT FROM (EXCLUDED.score, EXCLUDED.absence, EXCLUDED.comment)`,
          [sheet.id, g.enrollmentId, g.score, g.absence, g.comment ?? null]);
        changed += r.rowCount ?? 0;
      }
      if (changed > 0) {
        await c.query(`UPDATE grade_sheets SET updated_at = now() WHERE id = $1`, [sheet.id]);
        await audit(c, ctx, { action: 'school.grades.saved', entityType: 'grade_sheet', entityId: sheet.id, details: { changed, period: per.code, course: cc.subject_code, class: cc.class_name } });
      }
      return { sheetId: sheet.id, changed, missing: await this.missing(c, sheet.id, cc.class_id) };
    });
  }

  submit(ctx: RequestContext, sheetId: string) {
    return this.tx(ctx, async (c) => {
      const { sheet, cc } = await this.sheetById(c, ctx, sheetId, 'write');
      if (sheet.status !== 'draft') throw new ConflictException({ code: 'SHEET_STATE', message: 'Seule une fiche en brouillon peut être remise.' });
      const missing = await this.missing(c, sheetId, cc.class_id);
      if (missing > 0) throw new ConflictException({ code: 'SHEET_INCOMPLETE', message: `${missing} élève(s) sans cote ni absence.` });
      const row = (await c.query(
        `UPDATE grade_sheets SET status = 'submitted', submitted_by = $2, submitted_at = now() WHERE id = $1 RETURNING *`, [sheetId, ctx.userId])).rows[0];
      await audit(c, ctx, { action: 'school.grade_sheet.submitted', entityType: 'grade_sheet', entityId: sheetId, details: { class: cc.class_name, course: cc.subject_code } });
      return row;
    });
  }

  validate(ctx: RequestContext, sheetId: string) {
    return this.tx(ctx, async (c) => {
      const { sheet, cc } = await this.sheetById(c, ctx, sheetId, 'read');
      if (sheet.status !== 'submitted') throw new ConflictException({ code: 'SHEET_STATE', message: 'Seule une fiche remise peut être validée.' });
      if (sheet.submitted_by === ctx.userId) {
        throw forbidden('SELF_VALIDATE_FORBIDDEN', 'Vous avez remis cette fiche : une autre personne doit la valider.');
      }
      const row = (await c.query(
        `UPDATE grade_sheets SET status = 'validated', validated_by = $2, validated_at = now() WHERE id = $1 RETURNING *`, [sheetId, ctx.userId])).rows[0];
      await audit(c, ctx, { action: 'school.grade_sheet.validated', entityType: 'grade_sheet', entityId: sheetId, details: { class: cc.class_name, course: cc.subject_code } });
      return row;
    });
  }

  /** Renvoie une fiche remise à l'enseignant, ou rouvre une fiche validée (motif obligatoire). */
  backToDraft(ctx: RequestContext, sheetId: string, reason: string, kind: 'return' | 'reopen') {
    return this.tx(ctx, async (c) => {
      requireReason(reason);
      const { sheet, cc } = await this.sheetById(c, ctx, sheetId, 'read');
      const expected = kind === 'return' ? 'submitted' : 'validated';
      if (sheet.status !== expected) {
        throw new ConflictException({ code: 'SHEET_STATE', message: kind === 'return' ? 'Seule une fiche remise peut être renvoyée.' : 'Seule une fiche validée peut être rouverte.' });
      }
      const row = (await c.query(
        `UPDATE grade_sheets SET status = 'draft', submitted_by = NULL, submitted_at = NULL, validated_by = NULL, validated_at = NULL, last_reason = $2
          WHERE id = $1 RETURNING *`, [sheetId, reason.trim()])).rows[0];
      await audit(c, ctx, {
        action: kind === 'return' ? 'school.grade_sheet.returned' : 'school.grade_sheet.reopened', entityType: 'grade_sheet', entityId: sheetId,
        reason, details: { class: cc.class_name, course: cc.subject_code },
      });
      return row;
    });
  }

  history(ctx: RequestContext, sheetId: string) {
    return this.tx(ctx, async (c) => {
      await this.sheetById(c, ctx, sheetId, 'read');
      const changes = (await c.query(
        `SELECT h.id, h.at, h.old_score, h.new_score, h.old_absence, h.new_absence, u.full_name AS actor,
                s.matricule, s.last_name, s.post_name, s.first_name
           FROM grade_history h JOIN enrollments e ON e.id = h.enrollment_id JOIN students s ON s.id = e.student_id
           LEFT JOIN users u ON u.id = h.actor_user_id
          WHERE h.sheet_id = $1 ORDER BY h.id DESC LIMIT 500`, [sheetId])).rows;
      const workflow = (await c.query(
        `SELECT a.at, a.action, a.reason, u.full_name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
          WHERE a.entity_type = 'grade_sheet' AND a.entity_id = $1 AND a.action LIKE 'school.grade_sheet.%' ORDER BY a.at DESC`,
        [sheetId])).rows;
      return { changes, workflow };
    });
  }

  /** Tableau de bord d'une classe : état de chaque fiche (cours × période). */
  classOverview(ctx: RequestContext, classId: string) {
    return this.tx(ctx, async (c) => {
      const cls = await one(c,
        `SELECT cl.id, cl.name, cl.grading_scheme_id, cl.homeroom_membership_id, s.name AS scheme_name, s.term_label, y.name AS year_name,
                (SELECT count(*)::int FROM enrollments e WHERE e.class_id = cl.id AND e.status IN ('active', 'completed')) AS students
           FROM classes cl JOIN academic_years y ON y.id = cl.academic_year_id LEFT JOIN grading_schemes s ON s.id = cl.grading_scheme_id
          WHERE cl.id = $1`, [classId], 'Classe');
      const mine = !!ctx.membershipId && cls.homeroom_membership_id === ctx.membershipId;
      if (!ctx.permissions.has('school.grades.read') && !mine) throw forbidden('FORBIDDEN', 'Accès réservé au titulaire et à la direction des études');
      const periods = (await c.query(`SELECT * FROM evaluation_periods WHERE scheme_id = $1 ORDER BY sort_order`, [cls.grading_scheme_id])).rows;
      const courses = (await c.query(
        `SELECT cc.id, cc.max_period, cc.max_exam, s.name AS subject_name, s.code AS subject_code, u.full_name AS teacher_name
           FROM class_courses cc JOIN subjects s ON s.id = cc.subject_id
           LEFT JOIN memberships m ON m.id = cc.teacher_membership_id LEFT JOIN users u ON u.id = m.user_id
          WHERE cc.class_id = $1 ORDER BY cc.sort_order, s.name`, [classId])).rows;
      const sheets = (await c.query(
        `SELECT gs.id, gs.class_course_id, gs.period_id, gs.status,
                (SELECT count(*)::int FROM grades g WHERE g.sheet_id = gs.id AND (g.score IS NOT NULL OR g.absence IS NOT NULL)) AS filled
           FROM grade_sheets gs JOIN class_courses cc ON cc.id = gs.class_course_id WHERE cc.class_id = $1`, [classId])).rows;
      const publications = (await c.query(
        `SELECT rp.id, rp.period_id, rp.status, rp.published_at, u.full_name AS published_by_name
           FROM report_publications rp LEFT JOIN users u ON u.id = rp.published_by
          WHERE rp.class_id = $1 ORDER BY rp.published_at DESC`, [classId])).rows;
      return { class: cls, periods, courses, sheets, publications };
    });
  }

  // ---------------- Conduite ----------------
  private async conductAccess(c: DbClient, ctx: RequestContext, classId: string, mode: 'read' | 'write') {
    const cls = await one(c, `SELECT id, name, grading_scheme_id, homeroom_membership_id FROM classes WHERE id = $1`, [classId], 'Classe');
    const mine = !!ctx.membershipId && cls.homeroom_membership_id === ctx.membershipId && ctx.permissions.has('school.grades.enter');
    const ok = mode === 'read' ? ctx.permissions.has('school.grades.read') || mine : ctx.permissions.has('school.grades.validate') || mine;
    if (!ok) throw forbidden('NOT_HOMEROOM', 'Réservé au titulaire de la classe et à la direction des études');
    return cls;
  }

  conduct(ctx: RequestContext, classId: string, periodId: string) {
    return this.tx(ctx, async (c) => {
      const cls = await this.conductAccess(c, ctx, classId, 'read');
      const per = await this.period(c, periodId, cls.grading_scheme_id);
      const roster = (await c.query(ROSTER_SQL, [classId])).rows;
      const marks = (await c.query(
        `SELECT k.* FROM conduct_marks k JOIN enrollments e ON e.id = k.enrollment_id WHERE e.class_id = $1 AND k.period_id = $2`,
        [classId, periodId])).rows;
      const published = (await c.query(`SELECT app_period_published($1, $2) AS p`, [classId, periodId])).rows[0].p as boolean;
      let canEdit = per.status === 'open' && !published;
      try { await this.conductAccess(c, ctx, classId, 'write'); } catch { canEdit = false; }
      return {
        class: cls, period: per, published, canEdit,
        students: roster.map((r) => {
          const m = marks.find((x) => x.enrollment_id === r.enrollment_id);
          return { ...r, conduct: m?.conduct ?? null, absences: m?.absences ?? null, remark: m?.remark ?? null };
        }),
      };
    });
  }

  saveConduct(ctx: RequestContext, classId: string, periodId: string, entries: ConductEntry[]) {
    return this.tx(ctx, async (c) => {
      const cls = await this.conductAccess(c, ctx, classId, 'write');
      await this.period(c, periodId, cls.grading_scheme_id);
      let changed = 0;
      for (const e of entries) {
        const r = await c.query(
          `INSERT INTO conduct_marks(tenant_id, enrollment_id, period_id, conduct, absences, remark)
           SELECT app_tenant_id(), $1, $2, $3, $4, $5
            WHERE EXISTS (SELECT 1 FROM enrollments WHERE id = $1 AND class_id = $6)
           ON CONFLICT (enrollment_id, period_id) DO UPDATE SET conduct = EXCLUDED.conduct, absences = EXCLUDED.absences, remark = EXCLUDED.remark
           WHERE (conduct_marks.conduct, conduct_marks.absences, conduct_marks.remark) IS DISTINCT FROM (EXCLUDED.conduct, EXCLUDED.absences, EXCLUDED.remark)`,
          [e.enrollmentId, periodId, e.conduct, e.absences, e.remark ?? null, classId]);
        changed += r.rowCount ?? 0;
      }
      if (changed) await audit(c, ctx, { action: 'school.conduct.saved', entityType: 'class', entityId: classId, details: { periodId, changed } });
      return { changed };
    });
  }
}

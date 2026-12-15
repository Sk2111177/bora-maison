import { ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { toCsv } from '../common/csv.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { fullName, one, requireReason } from '../academics/shared.js';
import { ROSTER_SQL } from './grades.service.js';
import { computeReport, type ReportData } from './report-calc.js';

export interface ReportHeader {
  school: { name: string; legal_name: string | null; address: string | null; city: string | null; province: string | null; phone: string | null; logo_url: string | null };
  class: { id: string; name: string; level_name: string; section_name: string | null; option_label: string | null; homeroom_name: string | null };
  year: { id: string; name: string };
  scheme: { id: string; name: string; term_label: string };
}

@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /** Données d'en-tête + calcul complet (à partir des cotes actuelles) d'une classe jusqu'à une période. */
  private async compute(c: DbClient, classId: string, periodId: string): Promise<ReportHeader & { report: ReportData }> {
    const cls = await one(c,
      `SELECT cl.id, cl.name, cl.option_label, cl.academic_year_id, cl.grading_scheme_id, l.name AS level_name, sec.name AS section_name,
              y.name AS year_name, s.name AS scheme_name, s.term_label, hu.full_name AS homeroom_name
         FROM classes cl JOIN levels l ON l.id = cl.level_id JOIN academic_years y ON y.id = cl.academic_year_id
         LEFT JOIN sections sec ON sec.id = cl.section_id LEFT JOIN grading_schemes s ON s.id = cl.grading_scheme_id
         LEFT JOIN memberships hm ON hm.id = cl.homeroom_membership_id LEFT JOIN users hu ON hu.id = hm.user_id
        WHERE cl.id = $1`, [classId], 'Classe');
    if (!cls.grading_scheme_id) throw new ConflictException({ code: 'NO_SCHEME', message: "Cette classe n'a pas encore de barème (trimestres ou semestres)." });
    const periods = (await c.query(`SELECT * FROM evaluation_periods WHERE scheme_id = $1 ORDER BY sort_order`, [cls.grading_scheme_id])).rows;
    if (!periods.some((p) => p.id === periodId)) throw new ConflictException({ code: 'SCHEME_MISMATCH', message: "Cette période n'appartient pas au barème de la classe." });
    const school = (await c.query(
      `SELECT name, legal_name, address, city, province, phone, logo_url FROM tenants WHERE id = app_tenant_id()`)).rows[0];
    const courses = (await c.query(
      `SELECT cc.id, s.code, s.name, s.domain, cc.max_period, cc.max_exam
         FROM class_courses cc JOIN subjects s ON s.id = cc.subject_id WHERE cc.class_id = $1 ORDER BY cc.sort_order, s.sort_order, s.name`,
      [classId])).rows;
    const roster = (await c.query(ROSTER_SQL, [classId])).rows;
    const grades = (await c.query(
      `SELECT gs.class_course_id, gs.period_id, g.enrollment_id, g.score, g.absence
         FROM grades g JOIN grade_sheets gs ON gs.id = g.sheet_id JOIN class_courses cc ON cc.id = gs.class_course_id
        WHERE cc.class_id = $1`, [classId])).rows;
    const conduct = (await c.query(
      `SELECT k.enrollment_id, k.period_id, k.conduct, k.absences, k.remark FROM conduct_marks k
         JOIN enrollments e ON e.id = k.enrollment_id WHERE e.class_id = $1`, [classId])).rows;
    const report = computeReport({
      termLabel: cls.term_label,
      allPeriods: periods.map((p) => ({ id: p.id, code: p.code, name: p.name, kind: p.kind, termNo: p.term_no, sortOrder: p.sort_order })),
      uptoPeriodId: periodId,
      courses: courses.map((x) => ({ id: x.id, code: x.code, name: x.name, domain: x.domain, maxPeriod: x.max_period, maxExam: x.max_exam })),
      students: roster.map((r) => ({ enrollmentId: r.enrollment_id, studentId: r.student_id, matricule: r.matricule, name: fullName(r), gender: r.gender })),
      grades: grades.map((g) => ({ courseId: g.class_course_id, periodId: g.period_id, enrollmentId: g.enrollment_id, score: g.score, absence: g.absence })),
      conduct: conduct.map((k) => ({ enrollmentId: k.enrollment_id, periodId: k.period_id, conduct: k.conduct, absences: k.absences, remark: k.remark })),
    });
    return {
      school,
      class: { id: cls.id, name: cls.name, level_name: cls.level_name, section_name: cls.section_name, option_label: cls.option_label, homeroom_name: cls.homeroom_name },
      year: { id: cls.academic_year_id, name: cls.year_name },
      scheme: { id: cls.grading_scheme_id, name: cls.scheme_name, term_label: cls.term_label },
      report,
    };
  }

  /** Fiches manquantes ou non validées pour publier jusqu'à cette période. */
  private async readiness(c: DbClient, classId: string, periodId: string) {
    return (await c.query(
      `SELECT s.name AS subject_name, p.code AS period_code, cc.id AS class_course_id, p.id AS period_id, gs.status
         FROM class_courses cc JOIN subjects s ON s.id = cc.subject_id
         JOIN classes cl ON cl.id = cc.class_id
         JOIN evaluation_periods up ON up.id = $2
         JOIN evaluation_periods p ON p.scheme_id = cl.grading_scheme_id AND p.scheme_id = up.scheme_id AND p.sort_order <= up.sort_order
         LEFT JOIN grade_sheets gs ON gs.class_course_id = cc.id AND gs.period_id = p.id
        WHERE cc.class_id = $1 AND gs.status IS DISTINCT FROM 'validated'
        ORDER BY p.sort_order, cc.sort_order, s.name`, [classId, periodId])).rows;
  }

  /** Vue d'ensemble pour l'écran Bulletins : classes de l'année, barème, publications actives. */
  overview(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) => {
      const year = yearId
        ? await one(c, `SELECT id, name, status FROM academic_years WHERE id = $1`, [yearId], 'Année scolaire')
        : (await c.query(`SELECT id, name, status FROM academic_years WHERE is_current`)).rows[0];
      if (!year) return { year: null, classes: [] };
      const classes = (await c.query(
        `SELECT cl.id, cl.name, cl.grading_scheme_id, s.name AS scheme_name, l.sort_order,
                (SELECT count(*)::int FROM class_courses cc WHERE cc.class_id = cl.id) AS courses,
                (SELECT count(*)::int FROM enrollments e WHERE e.class_id = cl.id AND e.status IN ('active', 'completed')) AS students
           FROM classes cl JOIN levels l ON l.id = cl.level_id LEFT JOIN grading_schemes s ON s.id = cl.grading_scheme_id
          WHERE cl.academic_year_id = $1 ORDER BY l.sort_order, cl.name`, [year.id])).rows;
      const periods = (await c.query(
        `SELECT p.id, p.scheme_id, p.code, p.name, p.kind, p.status, p.sort_order FROM evaluation_periods p
           JOIN grading_schemes s ON s.id = p.scheme_id WHERE s.academic_year_id = $1 ORDER BY p.sort_order`, [year.id])).rows;
      const sheets = (await c.query(
        `SELECT cc.class_id, gs.period_id, count(*) FILTER (WHERE gs.status = 'validated')::int AS validated
           FROM grade_sheets gs JOIN class_courses cc ON cc.id = gs.class_course_id
          WHERE cc.academic_year_id = $1 GROUP BY cc.class_id, gs.period_id`, [year.id])).rows;
      const pubs = (await c.query(
        `SELECT id, class_id, period_id, published_at FROM report_publications WHERE academic_year_id = $1 AND status = 'published'`, [year.id])).rows;
      return {
        year,
        classes: classes.map((cl) => ({
          ...cl,
          periods: periods.filter((p) => p.scheme_id === cl.grading_scheme_id).map((p) => ({
            ...p,
            validated: sheets.find((s) => s.class_id === cl.id && s.period_id === p.id)?.validated ?? 0,
            publication: pubs.find((x) => x.class_id === cl.id && x.period_id === p.id) ?? null,
          })),
        })),
      };
    });
  }

  /** Aperçu PROVISOIRE (cotes actuelles, même non validées) ; jamais présenté comme un bulletin officiel. */
  preview(ctx: RequestContext, classId: string, periodId: string) {
    return this.tx(ctx, async (c) => {
      const data = await this.compute(c, classId, periodId);
      const missing = await this.readiness(c, classId, periodId);
      const publication = (await c.query(
        `SELECT id, published_at FROM report_publications WHERE class_id = $1 AND period_id = $2 AND status = 'published'`, [classId, periodId])).rows[0] ?? null;
      return { ...data, provisional: true, missing, publication };
    });
  }

  publish(ctx: RequestContext, classId: string, periodId: string) {
    return this.tx(ctx, async (c) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 10))`, [`report:${classId}`]);
      const exists = (await c.query(
        `SELECT id FROM report_publications WHERE class_id = $1 AND period_id = $2 AND status = 'published'`, [classId, periodId])).rows[0];
      if (exists) throw new ConflictException({ code: 'ALREADY_PUBLISHED', message: 'Ces bulletins sont déjà publiés : annulez la publication pour republier.' });
      const missing = await this.readiness(c, classId, periodId);
      if (missing.length) {
        throw new ConflictException({ code: 'NOT_READY', message: `${missing.length} fiche(s) de cotes non validée(s) : ${missing.slice(0, 3).map((m) => `${m.subject_name} ${m.period_code}`).join(', ')}${missing.length > 3 ? '…' : ''}` });
      }
      const data = await this.compute(c, classId, periodId);
      if (data.report.courses.length === 0) throw new ConflictException({ code: 'NO_COURSES', message: "Cette classe n'a aucun cours au programme." });
      if (data.report.students.length === 0) throw new ConflictException({ code: 'NO_STUDENTS', message: "Cette classe n'a aucun élève inscrit." });
      const snapshot = { ...data, generatedAt: new Date().toISOString() };
      const row = (await c.query(
        `INSERT INTO report_publications(tenant_id, academic_year_id, class_id, period_id, data, published_by)
         VALUES (app_tenant_id(), $1, $2, $3, $4, $5) RETURNING id, published_at`,
        [data.year.id, classId, periodId, JSON.stringify(snapshot), ctx.userId])).rows[0];
      await audit(c, ctx, {
        action: 'school.report.published', entityType: 'report_publication', entityId: row.id,
        details: { class: data.class.name, period: data.report.upto.code, students: data.report.students.length },
      });
      return { id: row.id, published_at: row.published_at };
    });
  }

  cancel(ctx: RequestContext, id: string, reason: string) {
    return this.tx(ctx, async (c) => {
      requireReason(reason);
      const pub = await one(c, `SELECT id, status, class_id, period_id FROM report_publications WHERE id = $1 FOR UPDATE`, [id], 'Publication');
      if (pub.status !== 'published') throw new ConflictException({ code: 'ALREADY_CANCELLED', message: 'Cette publication est déjà annulée' });
      await c.query(
        `UPDATE report_publications SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1`,
        [id, ctx.userId, reason.trim()]);
      await audit(c, ctx, { action: 'school.report.cancelled', entityType: 'report_publication', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }

  publications(ctx: RequestContext, classId: string) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT rp.id, rp.period_id, p.code AS period_code, p.name AS period_name, rp.status, rp.published_at, rp.cancelled_at, rp.cancel_reason,
              pu.full_name AS published_by_name, cu.full_name AS cancelled_by_name
         FROM report_publications rp JOIN evaluation_periods p ON p.id = rp.period_id
         LEFT JOIN users pu ON pu.id = rp.published_by LEFT JOIN users cu ON cu.id = rp.cancelled_by
        WHERE rp.class_id = $1 ORDER BY rp.published_at DESC`, [classId])).rows);
  }

  publication(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const row = await one(c,
        `SELECT rp.id, rp.class_id, rp.period_id, rp.status, rp.data, rp.published_at, rp.cancelled_at, rp.cancel_reason,
                pu.full_name AS published_by_name
           FROM report_publications rp LEFT JOIN users pu ON pu.id = rp.published_by WHERE rp.id = $1`, [id], 'Publication');
      return { ...row.data, publication: { id: row.id, status: row.status, published_at: row.published_at, published_by_name: row.published_by_name,
        cancelled_at: row.cancelled_at, cancel_reason: row.cancel_reason }, provisional: false };
    });
  }

  /** Palmarès CSV (publication figée). */
  publicationCsv(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const row = await one(c, `SELECT data, status FROM report_publications WHERE id = $1`, [id], 'Publication');
      const d = row.data as ReportHeader & { report: ReportData };
      const cols = d.report.columns;
      const headers = ['Place', 'Matricule', 'Nom', 'Sexe', ...cols.flatMap((col) => [`${col.label} points`, `${col.label} max`, `${col.label} %`, `${col.label} place`])];
      const last = cols[cols.length - 1]?.key;
      const students = [...d.report.students].sort((a, b) => (a.totals[last]?.rank ?? 1e9) - (b.totals[last]?.rank ?? 1e9));
      const rows = students.map((s): unknown[] => [
        s.totals[last]?.rank ?? '', s.matricule, s.name, s.gender,
        ...cols.flatMap((col): unknown[] => {
          const t = s.totals[col.key];
          return t ? [t.points, t.max, t.percent, t.rank] : ['', '', '', ''];
        }),
      ]);
      const safe = `${d.class.name}-${d.report.upto.code}`.replace(/[^A-Za-z0-9_-]+/g, '_');
      return { filename: `palmares-${safe}${row.status === 'cancelled' ? '-ANNULE' : ''}.csv`, csv: toCsv(headers, rows) };
    });
  }
}

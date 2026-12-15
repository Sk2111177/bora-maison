/**
 * Phase 6 : cours, cotes et bulletins FICTIFS de démonstration.
 *
 * Comme pour la paie, tout passe par les services de l'API sur la connexion
 * applicative (erp_app, RLS active) : mêmes contrôles (maxima, circuit des
 * fiches, séparation des tâches), même historique, même audit. Idempotent :
 * rien n'est fait si l'école a déjà un catalogue de cours.
 *
 * Résultat : 1re et 2e périodes cotées ; P1 validée et publiée dans toutes les
 * classes ; P2 validée et publiée dans la première classe seulement ; dans la
 * dernière classe, une fiche P2 reste « remise » et une autre « brouillon »
 * pour montrer le circuit ; l'examen du 1er trimestre est ouvert, sans cote.
 */
import type { AppConfig } from '../config.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { GradesService } from '../pedagogy/grades.service.js';
import { PedagogyService } from '../pedagogy/pedagogy.service.js';
import { ReportsService } from '../pedagogy/reports.service.js';

export interface PedagogySeedOptions {
  tenantId: string;
  /** Préfet / responsable pédagogique : gère les cours, valide, publie. */
  prefectEmail: string;
  /** Valide les fiches que le préfet a lui-même remises (séparation des tâches). */
  directorEmail: string;
  /** Enseignants : code du cours → courriel, dans toutes les classes du primaire. */
  teachers: Record<string, string>;
  seed: number;
}

const PROGRAMME: [string, number][] = [
  ['FRA', 20], ['MATH', 20], ['SCI', 10], ['GEO', 10], ['HIST', 10], ['REL', 10], ['ECM', 10], ['EPS', 10], ['DESS', 10],
];
const ALL = ['school.pedagogy.read', 'school.pedagogy.manage', 'school.grades.read', 'school.grades.enter', 'school.grades.validate',
  'school.grades.export', 'school.reports.read', 'school.reports.publish'];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export async function seedPedagogy(databaseUrl: string, o: PedagogySeedOptions) {
  const db = new DbService({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 2 } as AppConfig);
  try {
    const raw = async <T>(sql: string, params: unknown[] = []) =>
      db.tx({ tenantId: o.tenantId, scope: 'tenant' }, async (c) => (await c.query(sql, params)).rows as T[]);
    if ((await raw(`SELECT 1 FROM subjects LIMIT 1`)).length) return { skipped: true };
    const members = Object.fromEntries((await raw<{ email: string; user_id: string; membership_id: string }>(
      `SELECT u.email, u.id AS user_id, m.id AS membership_id FROM memberships m JOIN users u ON u.id = m.user_id`)).map((m) => [m.email, m]));
    const ctx = (email: string, permissions = ALL): RequestContext => ({
      requestId: 'demo-seed', ip: null, userAgent: 'seed-demo', userId: members[email].user_id, sessionId: 'demo-seed', email, fullName: email,
      mfaEnabled: false, mfaVerified: false, isPlatformUser: false, scope: 'tenant', tenantId: o.tenantId, tenantStatus: 'active',
      membershipId: members[email].membership_id, permissions: new Set(permissions),
    });
    const prefect = ctx(o.prefectEmail);
    const director = ctx(o.directorEmail);
    const teacherCtx = (email: string) => ctx(email, ['school.pedagogy.read', 'school.grades.enter']);
    const pedagogy = new PedagogyService(db);
    const grades = new GradesService(db);
    const reports = new ReportsService(db);
    const rand = rng(o.seed);

    // 1. Catalogue et barèmes usuels.
    await pedagogy.loadDefaultSubjects(prefect);
    const [year] = await raw<{ id: string }>(`SELECT id FROM academic_years WHERE is_current`);
    if (!year) return { skipped: true, reason: 'no current year' };
    await pedagogy.defaultSchemes(prefect, year.id);
    const subjects = Object.fromEntries((await raw<{ code: string; id: string }>(`SELECT code, id FROM subjects`)).map((s) => [s.code, s.id]));

    // 2. Programme des classes du primaire (la maternelle n'est pas cotée).
    const classes = await raw<{ id: string; name: string; grading_scheme_id: string }>(
      `SELECT cl.id, cl.name, cl.grading_scheme_id FROM classes cl JOIN levels l ON l.id = cl.level_id
        WHERE cl.academic_year_id = $1 AND l.cycle <> 'maternelle'
          AND EXISTS (SELECT 1 FROM enrollments e WHERE e.class_id = cl.id AND e.status = 'active')
        ORDER BY l.sort_order, cl.name`, [year.id]);
    for (const cl of classes) {
      for (const [code, max] of PROGRAMME) {
        const teacher = o.teachers[code];
        await pedagogy.createCourse(prefect, {
          classId: cl.id, subjectId: subjects[code], maxPeriod: max, teacherMembershipId: teacher ? members[teacher].membership_id : null,
        });
      }
    }

    // 3. Périodes : P1 et P2 ouvertes, cotées ; EX1 ouvert sans cote.
    const periods = await raw<{ id: string; code: string; scheme_id: string }>(
      `SELECT p.id, p.code, p.scheme_id FROM evaluation_periods p JOIN grading_schemes s ON s.id = p.scheme_id WHERE s.academic_year_id = $1`, [year.id]);
    for (const p of periods.filter((x) => ['P1', 'P2', 'EX1'].includes(x.code))) await pedagogy.setPeriodStatus(prefect, p.id, 'open');

    // 4. Cotes : niveau propre à chaque élève + variation ; quelques absences.
    let sheets = 0;
    let published = 0;
    for (const [ci, cl] of classes.entries()) {
      const { courses } = await pedagogy.classCourses(prefect, cl.id);
      const roster = await raw<{ enrollment_id: string }>(
        `SELECT e.id AS enrollment_id FROM enrollments e JOIN students s ON s.id = e.student_id
          WHERE e.class_id = $1 AND e.status IN ('active', 'completed') ORDER BY s.last_name, s.first_name`, [cl.id]);
      const level = new Map(roster.map((r) => [r.enrollment_id, 0.42 + rand() * 0.48]));
      const lastClass = ci === classes.length - 1;
      for (const code of ['P1', 'P2']) {
        const period = periods.find((p) => p.code === code && p.scheme_id === cl.grading_scheme_id)!;
        for (const [k, course] of courses.entries()) {
          const max = Number(course.max_period);
          const entries = roster.map((r) => {
            const x = rand();
            if (x < 0.015) return { enrollmentId: r.enrollment_id, score: null, absence: 'justified' as const };
            if (x < 0.025) return { enrollmentId: r.enrollment_id, score: null, absence: 'unjustified' as const };
            const ratio = Math.min(1, Math.max(0.15, level.get(r.enrollment_id)! + (rand() - 0.5) * 0.3));
            return { enrollmentId: r.enrollment_id, score: Math.round(ratio * max * 2) / 2, absence: null };
          });
          const author = course.teacher_membership_id
            ? teacherCtx(Object.keys(members).find((e) => members[e].membership_id === course.teacher_membership_id)!)
            : prefect;
          const saved = await grades.saveGrades(author, course.id, period.id, entries);
          sheets++;
          if (code === 'P2' && lastClass && k === 0) continue; // reste en brouillon
          await grades.submit(author, saved.sheetId);
          if (code === 'P2' && lastClass && k === 1) continue; // reste « remise », en attente du préfet
          await grades.validate(author.userId === prefect.userId ? director : prefect, saved.sheetId);
        }
        // Conduite et absences (saisies par le préfet pour la démonstration).
        await grades.saveConduct(prefect, cl.id, period.id, roster.map((r) => {
          const lv = level.get(r.enrollment_id)!;
          return {
            enrollmentId: r.enrollment_id, conduct: lv > 0.8 ? 'TB' : lv > 0.6 ? 'B' : lv > 0.5 ? 'AB' : 'M',
            absences: Math.floor(rand() * 4), remark: lv > 0.82 ? 'Excellent travail, félicitations.' : lv < 0.5 ? 'Doit fournir plus d’efforts.' : null,
          };
        }));
        if (code === 'P1' || ci === 0) {
          await reports.publish(prefect, cl.id, period.id);
          published++;
        }
      }
    }
    return { classes: classes.length, sheets, published };
  } finally {
    await db.onModuleDestroy();
  }
}

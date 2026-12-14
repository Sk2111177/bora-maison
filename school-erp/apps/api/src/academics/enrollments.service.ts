import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { applySchedules } from '../finance/fees.service.js';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { one, openYear, requireReason } from './shared.js';

export interface EnrollInput {
  studentId: string;
  classId: string;
  kind?: 'new' | 'reenrollment' | 'transfer_in';
  enrolledOn?: string;
  clientRef?: string;
}

const conflict = (code: string, message: string) => new ConflictException({ code, message });

/**
 * Inscription d'un élève dans une classe, dans la transaction fournie.
 *  - idempotente si clientRef est fourni (double clic, renvoi réseau) ;
 *  - la classe est verrouillée (FOR UPDATE) : deux inscriptions simultanées
 *    ne peuvent pas dépasser la capacité ;
 *  - une seule inscription non annulée par élève et par année (contrôle + index unique).
 */
export async function enrollInTx(c: DbClient, ctx: RequestContext, input: EnrollInput) {
  if (input.clientRef) {
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [input.clientRef]);
    const prev = (await c.query(`SELECT * FROM enrollments WHERE client_ref = $1`, [input.clientRef])).rows[0];
    if (prev) {
      if (prev.student_id !== input.studentId) throw conflict('CLIENT_REF_REUSED', 'Référence de soumission déjà utilisée');
      return { enrollment: prev, replayed: true };
    }
  }
  const cls = await one(c, `SELECT id, academic_year_id, capacity, is_active, name FROM classes WHERE id = $1 FOR UPDATE`, [input.classId], 'Classe');
  if (!cls.is_active) throw conflict('CLASS_INACTIVE', 'Cette classe est désactivée');
  const year = await openYear(c, cls.academic_year_id);
  const student = await one(c, `SELECT id, status FROM students WHERE id = $1`, [input.studentId], 'Élève');
  if (student.status !== 'active') throw conflict('STUDENT_NOT_ACTIVE', "La fiche de l'élève n'est pas active");
  if (input.enrolledOn && input.enrolledOn > year.ends_on) {
    throw new BadRequestException({ code: 'DATE_OUT_OF_YEAR', message: "Date d'inscription postérieure à la fin de l'année" });
  }
  const dup = (await c.query(
    `SELECT e.id, cl.name FROM enrollments e JOIN classes cl ON cl.id = e.class_id
      WHERE e.student_id = $1 AND e.academic_year_id = $2 AND e.status <> 'cancelled'`,
    [input.studentId, cls.academic_year_id],
  )).rows[0];
  if (dup) throw conflict('ALREADY_ENROLLED', `Élève déjà inscrit cette année (${dup.name})`);
  if (cls.capacity) {
    const n = (await c.query(`SELECT count(*)::int AS n FROM enrollments WHERE class_id = $1 AND status = 'active'`, [cls.id])).rows[0].n;
    if (n >= cls.capacity) throw conflict('CLASS_FULL', `La classe ${cls.name} est complète (${cls.capacity} places)`);
  }
  const e = (await c.query(
    `INSERT INTO enrollments(tenant_id, student_id, academic_year_id, class_id, kind, enrolled_on, client_ref, created_by)
     VALUES (app_tenant_id(), $1, $2, $3, $4, coalesce($5::date, least(current_date, $8::date)), $6, $7) RETURNING *`,
    [input.studentId, cls.academic_year_id, cls.id, input.kind ?? 'new', input.enrolledOn ?? null, input.clientRef ?? null, ctx.userId, year.ends_on],
  )).rows[0];
  await c.query(
    `INSERT INTO enrollment_events(tenant_id, enrollment_id, event, to_class_id, actor_user_id) VALUES (app_tenant_id(), $1, 'enrolled', $2, $3)`,
    [e.id, cls.id, ctx.userId],
  );
  await audit(c, ctx, {
    action: 'school.enrollment.created', entityType: 'enrollment', entityId: e.id,
    details: { student_id: input.studentId, class_id: cls.id, academic_year_id: cls.academic_year_id, kind: e.kind },
  });
  // Frais dus de l'année (tarifs actifs du niveau / de la section), dans la même transaction.
  const chargesCreated = await applySchedules(c, ctx.userId, { enrollmentId: e.id });
  return { enrollment: e, replayed: false, chargesCreated };
}

@Injectable()
export class EnrollmentsService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  enroll(ctx: RequestContext, input: EnrollInput) {
    return this.tx(ctx, (c) => enrollInTx(c, ctx, input));
  }

  private async lockActive(c: DbClient, id: string) {
    const e = await one(c, `SELECT * FROM enrollments WHERE id = $1 FOR UPDATE`, [id], 'Inscription');
    if (e.status !== 'active') throw conflict('ENROLLMENT_NOT_ACTIVE', "L'inscription n'est pas active");
    return e;
  }

  transfer(ctx: RequestContext, id: string, toClassId: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const e = await this.lockActive(c, id);
      if (e.class_id === toClassId) throw new BadRequestException({ code: 'SAME_CLASS', message: "L'élève est déjà dans cette classe" });
      const target = await one(c, `SELECT id, academic_year_id, capacity, is_active, name FROM classes WHERE id = $1 FOR UPDATE`, [toClassId], 'Classe');
      if (target.academic_year_id !== e.academic_year_id) {
        throw new BadRequestException({ code: 'DIFFERENT_YEAR', message: "La classe de destination appartient à une autre année" });
      }
      if (!target.is_active) throw conflict('CLASS_INACTIVE', 'Cette classe est désactivée');
      if (target.capacity) {
        const n = (await c.query(`SELECT count(*)::int AS n FROM enrollments WHERE class_id = $1 AND status = 'active'`, [target.id])).rows[0].n;
        if (n >= target.capacity) throw conflict('CLASS_FULL', `La classe ${target.name} est complète`);
      }
      await c.query(`UPDATE enrollments SET class_id = $2 WHERE id = $1`, [id, target.id]);
      await c.query(
        `INSERT INTO enrollment_events(tenant_id, enrollment_id, event, from_class_id, to_class_id, reason, actor_user_id)
         VALUES (app_tenant_id(), $1, 'transferred', $2, $3, $4, $5)`,
        [id, e.class_id, target.id, reason, ctx.userId],
      );
      await audit(c, ctx, { action: 'school.enrollment.transferred', entityType: 'enrollment', entityId: id, reason, details: { from: e.class_id, to: target.id } });
      return { ok: true };
    });
  }

  withdraw(ctx: RequestContext, id: string, input: { reason: string; leftOn?: string; studentStatus?: 'withdrawn' | 'transferred' | 'active' }) {
    requireReason(input.reason);
    return this.tx(ctx, async (c) => {
      const e = await this.lockActive(c, id);
      if (input.leftOn && input.leftOn < e.enrolled_on) {
        throw new BadRequestException({ code: 'DATE_BEFORE_ENROLLMENT', message: `La date de départ précède la date d'inscription (${e.enrolled_on})` });
      }
      // Par défaut : aujourd'hui, ramené dans [date d'inscription, fin de l'année].
      await c.query(
        `UPDATE enrollments e SET status = 'withdrawn', leave_reason = $3,
                left_on = coalesce($2::date, greatest(e.enrolled_on, least(current_date, y.ends_on)))
           FROM academic_years y WHERE y.id = e.academic_year_id AND e.id = $1`,
        [id, input.leftOn ?? null, input.reason],
      );
      await c.query(
        `INSERT INTO enrollment_events(tenant_id, enrollment_id, event, from_class_id, reason, actor_user_id)
         VALUES (app_tenant_id(), $1, 'withdrawn', $2, $3, $4)`,
        [id, e.class_id, input.reason, ctx.userId],
      );
      if (input.studentStatus && input.studentStatus !== 'active') {
        await c.query(`UPDATE students SET status = $2 WHERE id = $1`, [e.student_id, input.studentStatus]);
      }
      await audit(c, ctx, { action: 'school.enrollment.withdrawn', entityType: 'enrollment', entityId: id, reason: input.reason, details: { student_status: input.studentStatus ?? null } });
      return { ok: true };
    });
  }

  /** Annulation d'une inscription saisie par erreur : la ligne est conservée (statut « annulée »). */
  cancel(ctx: RequestContext, id: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const e = await this.lockActive(c, id);
      await c.query(`UPDATE enrollments SET status = 'cancelled', leave_reason = $2 WHERE id = $1`, [id, reason]);
      await c.query(
        `INSERT INTO enrollment_events(tenant_id, enrollment_id, event, from_class_id, reason, actor_user_id)
         VALUES (app_tenant_id(), $1, 'cancelled', $2, $3, $4)`,
        [id, e.class_id, reason, ctx.userId],
      );
      await audit(c, ctx, { action: 'school.enrollment.cancelled', entityType: 'enrollment', entityId: id, reason });
      return { ok: true };
    });
  }

  /** Inscription groupée (ex. réinscription d'une classe entière). Chaque élève est traité isolément. */
  bulk(ctx: RequestContext, classId: string, studentIds: string[], kind: EnrollInput['kind'] = 'reenrollment') {
    return this.tx(ctx, async (c) => {
      const enrolled: string[] = [];
      const skipped: { studentId: string; code: string; message: string }[] = [];
      for (const studentId of [...new Set(studentIds)]) {
        await c.query('SAVEPOINT bulk_one');
        try {
          await enrollInTx(c, ctx, { studentId, classId, kind });
          await c.query('RELEASE SAVEPOINT bulk_one');
          enrolled.push(studentId);
        } catch (err: any) {
          await c.query('ROLLBACK TO SAVEPOINT bulk_one');
          const body = typeof err?.getResponse === 'function' ? err.getResponse() : null;
          if (!body) throw err;
          skipped.push({ studentId, code: body.code ?? 'ERROR', message: body.message ?? 'Erreur' });
        }
      }
      return { enrolled, skipped };
    });
  }

  /** Élèves d'une classe de l'année précédente qui ne sont pas encore inscrits dans l'année cible. */
  candidates(ctx: RequestContext, fromClassId: string, toYearId: string) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT s.id, s.matricule, s.last_name, s.post_name, s.first_name, s.gender, e.status AS previous_status
           FROM enrollments e JOIN students s ON s.id = e.student_id
          WHERE e.class_id = $1 AND e.status IN ('active', 'completed') AND s.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM enrollments x WHERE x.student_id = s.id AND x.academic_year_id = $2 AND x.status <> 'cancelled')
          ORDER BY s.last_name, s.post_name, s.first_name`,
        [fromClassId, toYearId],
      )).rows,
    );
  }

  stats(ctx: RequestContext, yearId?: string) {
    return this.tx(ctx, async (c) => {
      const year = (await c.query(
        `SELECT id, name, status FROM academic_years WHERE ($1::uuid IS NULL AND is_current) OR id = $1`, [yearId ?? null],
      )).rows[0];
      if (!year) return { year: null, totals: null, byLevel: [], byCycle: [] };
      const totals = (await c.query(
        `SELECT count(*) FILTER (WHERE e.status IN ('active', 'completed'))::int AS enrolled,
                count(*) FILTER (WHERE e.status IN ('active', 'completed') AND s.gender = 'F')::int AS girls,
                count(*) FILTER (WHERE e.status IN ('active', 'completed') AND s.gender = 'M')::int AS boys,
                count(*) FILTER (WHERE e.status = 'withdrawn')::int AS withdrawn,
                count(*) FILTER (WHERE e.status IN ('active', 'completed') AND e.kind = 'new')::int AS new_students,
                (SELECT count(*)::int FROM classes WHERE academic_year_id = $1) AS classes
           FROM enrollments e JOIN students s ON s.id = e.student_id WHERE e.academic_year_id = $1`,
        [year.id],
      )).rows[0];
      const byLevel = (await c.query(
        `SELECT l.name AS level, l.cycle,
                count(e.id) FILTER (WHERE s.gender = 'F')::int AS girls,
                count(e.id) FILTER (WHERE s.gender = 'M')::int AS boys
           FROM levels l
           JOIN classes cl ON cl.level_id = l.id AND cl.academic_year_id = $1
           LEFT JOIN enrollments e ON e.class_id = cl.id AND e.status IN ('active', 'completed')
           LEFT JOIN students s ON s.id = e.student_id
          GROUP BY l.id ORDER BY l.sort_order, l.code`,
        [year.id],
      )).rows;
      return { year, totals, byLevel };
    });
  }
}

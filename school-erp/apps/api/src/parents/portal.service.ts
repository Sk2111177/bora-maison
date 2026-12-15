import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { hashPassword, validatePasswordStrength } from '../common/crypto.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { fullName, notFound, one, requireReason } from '../academics/shared.js';
import { FeesService } from '../finance/fees.service.js';
import { PaymentsService } from '../finance/payments.service.js';

/**
 * Espace parents.
 *
 * Le parent est un membre de l'école portant le rôle « Parent ». Les élèves
 * qu'il peut consulter sont TOUJOURS déduits côté serveur de la liaison
 * responsable → compte (guardians.user_id = utilisateur de la session),
 * via app_my_students() ; aucun identifiant transmis par le navigateur
 * n'élargit ce périmètre. Il ne voit que les bulletins PUBLIÉS, réduits à
 * la ligne de son enfant (les résultats des autres élèves ne sortent pas).
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly db: DbService,
    private readonly fees: FeesService,
    private readonly payments: PaymentsService,
  ) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  /** Vérifie que l'élève fait partie des enfants du parent connecté (sinon : introuvable). */
  private async assertMine(c: DbClient, studentId: string) {
    const ok = (await c.query(`SELECT 1 FROM app_my_students() AS s(id) WHERE s.id = $1`, [studentId])).rowCount;
    if (!ok) throw notFound('Élève');
  }

  // ------------------------------------------------------------------
  // Gestion des accès (secrétariat, direction)
  // ------------------------------------------------------------------

  access(ctx: RequestContext, guardianId: string) {
    return this.tx(ctx, async (c) => {
      const g = await one(c,
        `SELECT g.id, g.full_name, g.phone, g.email, g.user_id, u.email AS account_email, u.full_name AS account_name,
                m.status AS membership_status
           FROM guardians g LEFT JOIN users u ON u.id = g.user_id
           LEFT JOIN memberships m ON m.user_id = g.user_id AND m.tenant_id = g.tenant_id
          WHERE g.id = $1`, [guardianId], 'Responsable');
      const children = (await c.query(
        `SELECT s.id, s.matricule, s.last_name, s.post_name, s.first_name, sg.relationship
           FROM student_guardians sg JOIN students s ON s.id = sg.student_id WHERE sg.guardian_id = $1
          ORDER BY s.last_name, s.first_name`, [guardianId])).rows;
      return { ...g, children };
    });
  }

  async openAccess(ctx: RequestContext, guardianId: string, input: { email?: string | null; initialPassword?: string | null }) {
    if (input.initialPassword) {
      const weak = validatePasswordStrength(input.initialPassword);
      if (weak) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: weak });
    }
    const pwHash = input.initialPassword ? await hashPassword(input.initialPassword) : null;
    return this.tx(ctx, async (c) => {
      const g = await one(c, `SELECT * FROM guardians WHERE id = $1 FOR UPDATE`, [guardianId], 'Responsable');
      if (g.user_id) throw new ConflictException({ code: 'PORTAL_ALREADY_OPEN', message: 'Ce responsable a déjà un accès à l’espace parent.' });
      const email = (input.email ?? g.email ?? '').trim().toLowerCase();
      if (!email) throw new BadRequestException({ code: 'EMAIL_REQUIRED', message: 'Adresse e-mail requise pour créer le compte du parent.' });
      const hasChild = (await c.query(`SELECT 1 FROM student_guardians WHERE guardian_id = $1`, [guardianId])).rowCount;
      if (!hasChild) throw new ConflictException({ code: 'NO_CHILDREN', message: 'Ce responsable n’est lié à aucun élève.' });

      const u = (await c.query('SELECT * FROM app_find_or_create_user($1, $2, $3)', [email, g.full_name, pwHash ?? 'disabled$no-password'])).rows[0];
      if (u.created && !pwHash) {
        throw new BadRequestException({ code: 'PASSWORD_REQUIRED', message: 'Mot de passe initial requis pour un nouveau compte' });
      }
      let m = (await c.query(`SELECT id, status FROM memberships WHERE tenant_id = app_tenant_id() AND user_id = $1`, [u.user_id])).rows[0];
      if (m && m.status !== 'active') {
        throw new ConflictException({ code: 'MEMBER_DISABLED', message: 'Ce compte est désactivé dans l’école : réactivez-le d’abord (Utilisateurs).' });
      }
      if (!m) {
        m = (await c.query(
          `INSERT INTO memberships(tenant_id, user_id, title, created_by) VALUES (app_tenant_id(), $1, 'Parent', $2) RETURNING id`,
          [u.user_id, ctx.userId])).rows[0];
      }
      const role = await one(c, `SELECT id FROM roles WHERE code = 'parent' AND is_system`, [], 'Rôle Parent');
      await c.query(
        `INSERT INTO membership_roles(tenant_id, membership_id, role_id, granted_by) VALUES (app_tenant_id(), $1, $2, $3)
         ON CONFLICT DO NOTHING`, [m.id, role.id, ctx.userId]);
      await c.query(`UPDATE guardians SET user_id = $2, email = coalesce(email, $3) WHERE id = $1`, [guardianId, u.user_id, email]);
      await audit(c, ctx, {
        action: 'school.parent.access_opened', entityType: 'guardian', entityId: guardianId,
        details: { email, user_id: u.user_id, account_created: u.created },
      });
      return { userId: u.user_id as string, email, accountCreated: u.created as boolean };
    });
  }

  revokeAccess(ctx: RequestContext, guardianId: string, reason: string) {
    requireReason(reason);
    return this.tx(ctx, async (c) => {
      const g = await one(c, `SELECT * FROM guardians WHERE id = $1 FOR UPDATE`, [guardianId], 'Responsable');
      if (!g.user_id) throw new ConflictException({ code: 'PORTAL_NOT_OPEN', message: 'Ce responsable n’a pas d’accès à l’espace parent.' });
      await c.query(`UPDATE guardians SET user_id = NULL WHERE id = $1`, [guardianId]);
      // Plus aucun enfant rattaché à ce compte : on retire le rôle Parent.
      const still = (await c.query(`SELECT 1 FROM guardians WHERE user_id = $1`, [g.user_id])).rowCount;
      if (!still) {
        await c.query(
          `DELETE FROM membership_roles mr USING memberships m, roles r
            WHERE mr.membership_id = m.id AND m.user_id = $1 AND m.tenant_id = app_tenant_id()
              AND r.id = mr.role_id AND r.code = 'parent' AND r.is_system`, [g.user_id]);
      }
      await audit(c, ctx, {
        action: 'school.parent.access_revoked', entityType: 'guardian', entityId: guardianId, reason,
        details: { user_id: g.user_id },
      });
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------
  // Espace parent
  // ------------------------------------------------------------------

  children(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const rows = (await c.query(
        `SELECT s.id, s.matricule, s.last_name, s.post_name, s.first_name, s.gender, s.birth_date, s.status,
                cur.class_name, cur.year_name, cur.enrollment_status
           FROM app_my_students() AS mine(id)
           JOIN students s ON s.id = mine.id
           LEFT JOIN LATERAL (
             SELECT cl.name AS class_name, y.name AS year_name, e.status AS enrollment_status
               FROM enrollments e JOIN classes cl ON cl.id = e.class_id JOIN academic_years y ON y.id = e.academic_year_id
              WHERE e.student_id = s.id AND e.status <> 'cancelled'
              ORDER BY y.is_current DESC, y.starts_on DESC, e.enrolled_on DESC LIMIT 1) cur ON true
          ORDER BY s.last_name, s.first_name`)).rows;
      const balances = (await c.query(
        `SELECT ch.student_id, ch.currency, sum(b.balance)::text AS balance
           FROM student_charges ch JOIN charge_balances b ON b.charge_id = ch.id
          WHERE ch.status = 'open' AND ch.student_id IN (SELECT * FROM app_my_students())
          GROUP BY ch.student_id, ch.currency HAVING sum(b.balance) > 0`)).rows;
      const reports = (await c.query(
        `SELECT (s.value ->> 'studentId') AS student_id, count(*)::int AS n
           FROM report_publications rp CROSS JOIN LATERAL jsonb_array_elements(rp.data -> 'report' -> 'students') AS s(value)
          WHERE rp.status = 'published' AND (s.value ->> 'studentId')::uuid IN (SELECT * FROM app_my_students())
          GROUP BY 1`)).rows;
      return rows.map((r) => ({
        ...r,
        name: fullName(r),
        balances: Object.fromEntries(balances.filter((b) => b.student_id === r.id).map((b) => [b.currency, b.balance])),
        reportCount: reports.find((x) => x.student_id === r.id)?.n ?? 0,
      }));
    });
  }

  child(ctx: RequestContext, studentId: string) {
    return this.tx(ctx, async (c) => {
      await this.assertMine(c, studentId);
      const student = (await c.query(
        `SELECT id, matricule, last_name, post_name, first_name, gender, birth_date, birth_place, status FROM students WHERE id = $1`,
        [studentId])).rows[0];
      const enrollments = (await c.query(
        `SELECT e.id, e.status, e.enrolled_on, cl.name AS class_name, y.name AS year_name, y.is_current,
                hu.full_name AS homeroom_name
           FROM enrollments e JOIN classes cl ON cl.id = e.class_id JOIN academic_years y ON y.id = e.academic_year_id
           LEFT JOIN memberships hm ON hm.id = cl.homeroom_membership_id LEFT JOIN users hu ON hu.id = hm.user_id
          WHERE e.student_id = $1 AND e.status <> 'cancelled' ORDER BY y.starts_on DESC`, [studentId])).rows;
      const publications = (await c.query(
        `SELECT rp.id, rp.published_at, cl.name AS class_name, y.name AS year_name, p.code AS period_code, p.name AS period_name
           FROM report_publications rp JOIN classes cl ON cl.id = rp.class_id JOIN academic_years y ON y.id = rp.academic_year_id
           JOIN evaluation_periods p ON p.id = rp.period_id
          WHERE rp.status = 'published'
            AND rp.data -> 'report' -> 'students' @> jsonb_build_array(jsonb_build_object('studentId', $1::text))
          ORDER BY y.starts_on DESC, p.sort_order DESC`, [studentId])).rows;
      return { student: { ...student, name: fullName(student) }, enrollments, publications };
    });
  }

  async account(ctx: RequestContext, studentId: string) {
    await this.tx(ctx, (c) => this.assertMine(c, studentId));
    const a = await this.fees.account(ctx, studentId);
    // Le parent n'a pas besoin des noms des caissiers ni des motifs internes de réduction.
    return {
      ...a,
      payments: a.payments.map(({ cashier: _c, ...p }: any) => p),
    };
  }

  async receipt(ctx: RequestContext, studentId: string, paymentId: string) {
    await this.tx(ctx, async (c) => {
      await this.assertMine(c, studentId);
      await one(c, `SELECT id FROM payments WHERE id = $1 AND student_id = $2`, [paymentId, studentId], 'Paiement');
    });
    return this.payments.get(ctx, paymentId);
  }

  report(ctx: RequestContext, studentId: string, publicationId: string) {
    return this.tx(ctx, async (c) => {
      await this.assertMine(c, studentId);
      const pub = await one(c,
        `SELECT id, data, published_at FROM report_publications
          WHERE id = $1 AND status = 'published'
            AND data -> 'report' -> 'students' @> jsonb_build_array(jsonb_build_object('studentId', $2::text))`,
        [publicationId, studentId], 'Bulletin');
      const data = pub.data;
      const students = data.report.students as { studentId: string }[];
      return {
        ...data,
        report: { ...data.report, students: students.filter((s) => s.studentId === studentId) },
        classSize: students.length,
        publication: { id: pub.id, status: 'published', published_at: pub.published_at },
      };
    });
  }

  announcements(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(
      `SELECT a.id, a.title, a.body, a.audience, a.published_at, cl.name AS class_name
         FROM announcements a LEFT JOIN classes cl ON cl.id = a.class_id
        WHERE a.status = 'published'
          AND (a.audience IN ('all', 'parents')
               OR (a.audience = 'class' AND a.class_id IN (
                     SELECT e.class_id FROM enrollments e
                      WHERE e.student_id IN (SELECT * FROM app_my_students()) AND e.status IN ('active', 'completed'))))
        ORDER BY a.published_at DESC LIMIT 100`)).rows);
  }
}

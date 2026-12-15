import { ForbiddenException, Injectable } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { OFFLINE_MAX_DAYS } from '../common/offline.js';
import { DbService } from '../db/db.service.js';

/**
 * Préparation d'un appareil pour la saisie hors ligne.
 *
 * Seul le strict nécessaire quitte le serveur : pour l'encaissement, la
 * liste des élèves inscrits (matricule, nom, classe) sans aucun montant ;
 * pour le stock, les articles actifs (code, nom, unité) sans quantité. Le
 * navigateur la chiffre (AES-GCM, clé non exportable) et l'efface à la
 * déconnexion. Chaque préparation est inscrite au journal d'audit.
 */
@Injectable()
export class OfflineService {
  constructor(private readonly db: DbService) {}

  directory(ctx: RequestContext) {
    const payments = ctx.permissions.has('school.payments.create');
    const stock = ctx.permissions.has('school.stock.move');
    if (!payments && !stock) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Aucune saisie hors ligne n’est prévue pour vos rôles' });
    }
    return this.db.tx(dbCtx(ctx), async (c) => {
      const school = (await c.query(
        `SELECT id, name, base_currency,
                to_char((now() AT TIME ZONE coalesce(timezone, 'Africa/Kinshasa'))::date, 'YYYY-MM-DD') AS today,
                coalesce(timezone, 'Africa/Kinshasa') AS timezone
           FROM tenants WHERE id = app_tenant_id()`)).rows[0];
      const students = payments
        ? (await c.query(
            `SELECT DISTINCT ON (s.id) s.id, s.matricule, s.last_name, s.post_name, s.first_name, cl.name AS class_name
               FROM students s
               JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
               JOIN classes cl ON cl.id = e.class_id
               JOIN academic_years y ON y.id = e.academic_year_id AND y.is_current
              ORDER BY s.id, e.enrolled_on DESC`)).rows
            .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, 'fr'))
        : [];
      const items = stock
        ? (await c.query(`SELECT id, code, name, unit FROM stock_items WHERE is_active ORDER BY name`)).rows
        : [];
      await audit(c, ctx, {
        action: 'school.offline.prepared', entityType: 'tenant', entityId: ctx.tenantId,
        details: { students: students.length, stock_items: items.length },
      });
      return {
        school,
        generatedAt: new Date().toISOString(),
        maxOfflineDays: OFFLINE_MAX_DAYS,
        can: { payments, stock },
        students,
        items,
      };
    });
  }
}

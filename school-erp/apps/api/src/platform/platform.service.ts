import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { audit } from '../common/audit.js';
import type { RequestContext } from '../common/context.js';
import { hashPassword, validatePasswordStrength } from '../common/crypto.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { exportTenantData } from '../tenant/export.js';
import { PROFILE_FIELDS, type ProfilePatch } from '../tenant/school.service.js';

export interface CreateTenantInput {
  slug: string;
  name: string;
  baseCurrency: 'USD' | 'CDF';
  country: string;
  city?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  trialDays: number;
  owner: { email: string; fullName: string; password?: string };
}

export type TenantStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'expired' | 'cancelled';

@Injectable()
export class PlatformService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx({ userId: ctx.userId, scope: 'platform' }, fn);
  }

  /** Ouvre, dans la transaction plateforme, le contexte d'une école précise. */
  private async enterTenant(c: DbClient, tenantId: string) {
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  }

  listTenants(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT t.id, t.slug, t.name, t.city, t.country, t.base_currency, t.status, t.trial_ends_at, t.created_at
           FROM tenants t ORDER BY t.created_at DESC`,
      )).rows,
    );
  }

  getTenant(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const t = (await c.query(`SELECT * FROM tenants WHERE id = $1`, [id])).rows[0];
      if (!t) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Établissement introuvable' });
      const support = (await c.query(
        `SELECT s.id, s.reason, s.created_at, s.expires_at, s.revoked_at, u.full_name AS staff_name
           FROM support_sessions s JOIN users u ON u.id = s.platform_user_id
          WHERE s.tenant_id = $1 ORDER BY s.created_at DESC LIMIT 20`,
        [id],
      )).rows;
      // Statistiques agrégées seulement (pas de données nominatives).
      await this.enterTenant(c, id);
      const stats = (await c.query(
        `SELECT (SELECT count(*)::int FROM memberships WHERE tenant_id = app_tenant_id() AND status = 'active') AS active_members`,
      )).rows[0];
      return { ...t, stats, support_sessions: support };
    });
  }

  async createTenant(ctx: RequestContext, input: CreateTenantInput) {
    if (input.owner.password) {
      const weak = validatePasswordStrength(input.owner.password);
      if (weak) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: weak });
    }
    const pwHash = input.owner.password ? await hashPassword(input.owner.password) : null;
    return this.tx(ctx, async (c) => {
      const t = (await c.query(
        `INSERT INTO tenants(slug, name, base_currency, country, city, address, phone, email, status, trial_ends_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'trial', now() + make_interval(days => $9))
         RETURNING *`,
        [input.slug, input.name, input.baseCurrency, input.country, input.city ?? null, input.address ?? null,
         input.phone ?? null, input.email ?? null, input.trialDays],
      )).rows[0];
      await this.enterTenant(c, t.id);
      await c.query('SELECT app_seed_tenant_roles($1)', [t.id]);

      const u = (await c.query('SELECT * FROM app_find_or_create_user($1, $2, $3)', [
        input.owner.email, input.owner.fullName, pwHash ?? 'disabled$no-password',
      ])).rows[0];
      if (u.created && !pwHash) {
        throw new BadRequestException({ code: 'PASSWORD_REQUIRED', message: 'Mot de passe initial requis pour le nouveau propriétaire' });
      }
      const m = (await c.query(
        `INSERT INTO memberships(tenant_id, user_id, title, created_by) VALUES (app_tenant_id(), $1, 'Propriétaire', $2) RETURNING id`,
        [u.user_id, ctx.userId],
      )).rows[0];
      await c.query(
        `INSERT INTO membership_roles(tenant_id, membership_id, role_id, granted_by)
         SELECT app_tenant_id(), $1, r.id, $2 FROM roles r WHERE r.tenant_id = app_tenant_id() AND r.code = 'owner'`,
        [m.id, ctx.userId],
      );
      await audit(c, ctx, {
        scope: 'platform', tenantId: t.id, action: 'platform.tenant.created', entityType: 'tenant', entityId: t.id,
        details: { slug: input.slug, name: input.name, owner_email: input.owner.email, owner_account_created: u.created },
      });
      return { tenant: t, ownerUserId: u.user_id as string, ownerAccountCreated: u.created as boolean };
    });
  }

  updateTenant(ctx: RequestContext, id: string, patch: ProfilePatch) {
    const keys = PROFILE_FIELDS.filter((k) => k in patch);
    if (!keys.length) throw new BadRequestException({ code: 'EMPTY_PATCH', message: 'Aucune modification' });
    return this.tx(ctx, async (c) => {
      const before = (await c.query(`SELECT ${keys.join(', ')} FROM tenants WHERE id = $1`, [id])).rows[0];
      if (!before) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Établissement introuvable' });
      const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
      const row = (await c.query(`UPDATE tenants SET ${sets} WHERE id = $1 RETURNING *`, [id, ...keys.map((k) => patch[k] ?? null)])).rows[0];
      await audit(c, ctx, {
        scope: 'platform', tenantId: id, action: 'platform.tenant.updated', entityType: 'tenant', entityId: id,
        details: { before, after: Object.fromEntries(keys.map((k) => [k, row[k]])) },
      });
      return row;
    });
  }

  /** Changement de statut : ne supprime JAMAIS de données. */
  setStatus(ctx: RequestContext, id: string, status: TenantStatus, reason: string, trialEndsAt?: string | null) {
    return this.tx(ctx, async (c) => {
      const before = (await c.query(`SELECT status, trial_ends_at FROM tenants WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!before) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Établissement introuvable' });
      const row = (await c.query(
        `UPDATE tenants SET status = $2, status_reason = $3,
                trial_ends_at = CASE WHEN $4::timestamptz IS NOT NULL THEN $4::timestamptz ELSE trial_ends_at END
          WHERE id = $1 RETURNING id, status, status_reason, trial_ends_at`,
        [id, status, reason, trialEndsAt ?? null],
      )).rows[0];
      await audit(c, ctx, {
        scope: 'platform', tenantId: id, action: 'platform.tenant.status_changed', entityType: 'tenant', entityId: id,
        reason, details: { from: before.status, to: status },
      });
      return row;
    });
  }

  exportTenant(ctx: RequestContext, id: string, reason: string) {
    return this.tx(ctx, async (c) => {
      const exists = (await c.query(`SELECT 1 FROM tenants WHERE id = $1`, [id])).rowCount;
      if (!exists) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Établissement introuvable' });
      await this.enterTenant(c, id);
      const data = await exportTenantData(c, id);
      await audit(c, ctx, { scope: 'platform', tenantId: id, action: 'platform.tenant.exported', entityType: 'tenant', entityId: id, reason });
      return data;
    });
  }

  openSupportSession(ctx: RequestContext, tenantId: string, reason: string, minutes: number) {
    return this.tx(ctx, async (c) => {
      const exists = (await c.query(`SELECT 1 FROM tenants WHERE id = $1`, [tenantId])).rowCount;
      if (!exists) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Établissement introuvable' });
      const s = (await c.query(
        `INSERT INTO support_sessions(tenant_id, platform_user_id, reason, expires_at)
         VALUES ($1, app_user_id(), $2, now() + make_interval(mins => $3)) RETURNING *`,
        [tenantId, reason, minutes],
      )).rows[0];
      await audit(c, ctx, {
        scope: 'support', tenantId, action: 'support.session_opened', entityType: 'support_session', entityId: s.id,
        reason, details: { minutes },
      });
      return s;
    });
  }

  closeSupportSession(ctx: RequestContext, id: string) {
    return this.tx(ctx, async (c) => {
      const s = (await c.query(
        `UPDATE support_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING tenant_id`, [id],
      )).rows[0];
      if (!s) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Accès support introuvable ou déjà clos' });
      await audit(c, ctx, { scope: 'support', tenantId: s.tenant_id, action: 'support.session_closed', entityType: 'support_session', entityId: id });
      return { ok: true };
    });
  }

  auditLog(ctx: RequestContext, f: { before?: number; limit: number; tenantId?: string; scope?: string }) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT a.id, a.at, a.scope, a.tenant_id, t.name AS tenant_name, a.action, a.entity_type, a.entity_id,
                a.reason, a.details, a.ip::text, u.full_name AS actor_name, u.email AS actor_email
           FROM audit_log a
           LEFT JOIN users u ON u.id = a.actor_user_id
           LEFT JOIN tenants t ON t.id = a.tenant_id
          WHERE ($1::bigint IS NULL OR a.id < $1)
            AND ($2::uuid IS NULL OR a.tenant_id = $2)
            AND ($3::text IS NULL OR a.scope = $3)
          ORDER BY a.id DESC LIMIT $4`,
        [f.before ?? null, f.tenantId ?? null, f.scope ?? null, f.limit],
      )).rows,
    );
  }

  listStaff(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT u.id, u.email, u.full_name, u.mfa_enabled, u.is_active, u.last_login_at,
                array_agg(r.role_code ORDER BY r.role_code) AS roles
           FROM platform_user_roles r JOIN users u ON u.id = r.user_id
          GROUP BY u.id ORDER BY u.full_name`,
      )).rows,
    );
  }

  async grantStaffRole(ctx: RequestContext, input: { email: string; fullName: string; password?: string; roleCode: string }) {
    if (input.password) {
      const weak = validatePasswordStrength(input.password);
      if (weak) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: weak });
    }
    const pwHash = input.password ? await hashPassword(input.password) : null;
    return this.tx(ctx, async (c) => {
      const u = (await c.query('SELECT * FROM app_find_or_create_user($1, $2, $3)', [
        input.email, input.fullName, pwHash ?? 'disabled$no-password',
      ])).rows[0];
      if (u.created && !pwHash) throw new BadRequestException({ code: 'PASSWORD_REQUIRED', message: 'Mot de passe initial requis' });
      if (u.user_id === ctx.userId) throw new ForbiddenException({ code: 'SELF_ROLE_CHANGE', message: 'Vous ne pouvez pas modifier vos propres rôles' });
      const ins = await c.query(
        `INSERT INTO platform_user_roles(user_id, role_code, granted_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [u.user_id, input.roleCode, ctx.userId],
      );
      if (!ins.rowCount) throw new ConflictException({ code: 'ALREADY_GRANTED', message: 'Rôle déjà attribué' });
      await audit(c, ctx, {
        scope: 'platform', tenantId: null, action: 'platform.staff.role_granted', entityType: 'user', entityId: u.user_id,
        details: { email: input.email, role: input.roleCode, account_created: u.created },
      });
      return { userId: u.user_id as string, accountCreated: u.created as boolean };
    });
  }

  revokeStaffRole(ctx: RequestContext, userId: string, roleCode: string) {
    if (userId === ctx.userId) throw new ForbiddenException({ code: 'SELF_ROLE_CHANGE', message: 'Vous ne pouvez pas modifier vos propres rôles' });
    return this.tx(ctx, async (c) => {
      const del = await c.query(`DELETE FROM platform_user_roles WHERE user_id = $1 AND role_code = $2`, [userId, roleCode]);
      if (!del.rowCount) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Rôle non attribué' });
      const admins = (await c.query(`SELECT count(*)::int AS n FROM platform_user_roles WHERE role_code = 'platform_super_admin'`)).rows[0].n;
      if (admins < 1) throw new ForbiddenException({ code: 'LAST_SUPER_ADMIN', message: 'Il doit rester au moins un super administrateur' });
      await audit(c, ctx, {
        scope: 'platform', tenantId: null, action: 'platform.staff.role_revoked', entityType: 'user', entityId: userId, details: { role: roleCode },
      });
      return { ok: true };
    });
  }
}

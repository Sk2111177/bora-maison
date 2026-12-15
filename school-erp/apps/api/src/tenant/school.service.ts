import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { audit } from '../common/audit.js';
import { dbCtx, type RequestContext } from '../common/context.js';
import { hashPassword, validatePasswordStrength } from '../common/crypto.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { exportTenantData } from './export.js';
import { hasSensitivePermission } from '../common/sensitive.js';

/** Permissions limitées par construction aux données de la personne elle-même. */
const SELF_SCOPED_PERMISSIONS = new Set(['school.portal.access']);

export const PROFILE_FIELDS = [
  'name', 'legal_name', 'logo_url', 'address', 'city', 'province', 'country',
  'phone', 'email', 'website', 'base_currency', 'timezone',
] as const;
export type ProfilePatch = Partial<Record<(typeof PROFILE_FIELDS)[number], string | null>>;

@Injectable()
export class SchoolService {
  constructor(private readonly db: DbService) {}

  private tx<T>(ctx: RequestContext, fn: (c: DbClient) => Promise<T>) {
    return this.db.tx(dbCtx(ctx), fn);
  }

  context(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const tenant = (await c.query(
        `SELECT id, slug, name, logo_url, status, base_currency, timezone, country, mfa_required FROM tenants WHERE id = app_tenant_id()`,
      )).rows[0];
      const roles = ctx.membershipId
        ? (await c.query(
            `SELECT r.id, r.code, r.name FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
              WHERE mr.membership_id = $1 ORDER BY r.name`,
            [ctx.membershipId],
          )).rows
        : [];
      return {
        tenant,
        roles,
        permissions: [...ctx.permissions].sort(),
        support: ctx.supportSessionId ? { sessionId: ctx.supportSessionId, readOnly: true } : null,
        mfaBlocked: !!ctx.mfaBlocked,
        readOnly: !!ctx.supportSessionId || ['suspended', 'expired', 'cancelled'].includes(ctx.tenantStatus ?? ''),
      };
    });
  }

  /** Politique MFA de l'école et comptes sensibles sans MFA. */
  security(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const t = (await c.query(
        `SELECT t.mfa_required, t.mfa_required_changed_at, u.full_name AS mfa_required_changed_by_name
           FROM tenants t LEFT JOIN users u ON u.id = t.mfa_required_changed_by WHERE t.id = app_tenant_id()`)).rows[0];
      const members = (await c.query(
        `SELECT u.id, u.full_name, u.email, u.mfa_enabled, array_agg(DISTINCT rp.permission_code) AS perms,
                string_agg(DISTINCT r.name, ', ') AS roles
           FROM memberships m JOIN users u ON u.id = m.user_id
           JOIN membership_roles mr ON mr.membership_id = m.id JOIN roles r ON r.id = mr.role_id
           JOIN role_permissions rp ON rp.role_id = r.id
          WHERE m.status = 'active' GROUP BY u.id ORDER BY u.full_name`)).rows;
      const sensitive = members.filter((m) => hasSensitivePermission(m.perms))
        .map(({ perms: _p, ...m }) => m);
      return { ...t, sensitiveMembers: sensitive, withoutMfa: sensitive.filter((m) => !m.mfa_enabled).length };
    });
  }

  /** Exiger (ou non) la MFA des comptes sensibles. Qui l'exige doit l'avoir activée lui-même. */
  setMfaPolicy(ctx: RequestContext, required: boolean) {
    if (required && !(ctx.mfaEnabled && ctx.mfaVerified)) {
      throw new ForbiddenException({
        code: 'MFA_SELF_REQUIRED',
        message: 'Activez d’abord la MFA sur votre propre compte (et reconnectez-vous avec un code) avant de l’exiger',
      });
    }
    return this.tx(ctx, async (c) => {
      const before = (await c.query(`SELECT mfa_required FROM tenants WHERE id = app_tenant_id() FOR UPDATE`)).rows[0];
      if (before.mfa_required === required) return { mfaRequired: required, changed: false };
      await c.query(
        `UPDATE tenants SET mfa_required = $1, mfa_required_changed_at = now(), mfa_required_changed_by = $2 WHERE id = app_tenant_id()`,
        [required, ctx.userId]);
      await audit(c, ctx, {
        action: required ? 'school.security.mfa_required' : 'school.security.mfa_optional',
        entityType: 'tenant', entityId: ctx.tenantId, details: { before: before.mfa_required, after: required },
      });
      return { mfaRequired: required, changed: true };
    });
  }

  profile(ctx: RequestContext) {
    return this.tx(ctx, async (c) => (await c.query(`SELECT * FROM tenants WHERE id = app_tenant_id()`)).rows[0]);
  }

  updateProfile(ctx: RequestContext, patch: ProfilePatch) {
    const keys = PROFILE_FIELDS.filter((k) => k in patch);
    if (!keys.length) throw new BadRequestException({ code: 'EMPTY_PATCH', message: 'Aucune modification' });
    return this.tx(ctx, async (c) => {
      const before = (await c.query(`SELECT ${keys.join(', ')} FROM tenants WHERE id = app_tenant_id()`)).rows[0];
      const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
      const row = (await c.query(
        `UPDATE tenants SET ${sets} WHERE id = app_tenant_id() RETURNING *`,
        keys.map((k) => patch[k] ?? null),
      )).rows[0];
      await audit(c, ctx, {
        action: 'school.profile.updated', entityType: 'tenant', entityId: ctx.tenantId,
        details: { before, after: Object.fromEntries(keys.map((k) => [k, row[k]])) },
      });
      return row;
    });
  }

  listUsers(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT u.id, u.email, u.full_name, u.phone, u.mfa_enabled, u.is_active, u.last_login_at,
                m.id AS membership_id, m.status, m.title, m.created_at,
                coalesce(json_agg(json_build_object('id', r.id, 'code', r.code, 'name', r.name) ORDER BY r.name)
                  FILTER (WHERE r.id IS NOT NULL), '[]') AS roles
           FROM memberships m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN membership_roles mr ON mr.membership_id = m.id
           LEFT JOIN roles r ON r.id = mr.role_id
          WHERE m.tenant_id = app_tenant_id()
          GROUP BY u.id, m.id
          ORDER BY u.full_name`,
      )).rows,
    );
  }

  async addUser(
    ctx: RequestContext,
    input: { email: string; fullName: string; initialPassword?: string; title?: string | null; roleIds: string[] },
  ) {
    if (input.initialPassword) {
      const weak = validatePasswordStrength(input.initialPassword);
      if (weak) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: weak });
    }
    const pwHash = input.initialPassword ? await hashPassword(input.initialPassword) : null;
    return this.tx(ctx, async (c) => {
      await this.assertCanAssignRoles(c, ctx, input.roleIds);
      // Mot de passe initial exigé seulement si le compte n'existe pas encore :
      // un compte existant (autre école) n'est jamais modifié.
      const u = (await c.query('SELECT * FROM app_find_or_create_user($1, $2, $3)', [
        input.email, input.fullName, pwHash ?? 'disabled$no-password',
      ])).rows[0];
      if (u.created && !pwHash) {
        throw new BadRequestException({ code: 'PASSWORD_REQUIRED', message: 'Mot de passe initial requis pour un nouveau compte' });
      }
      const exists = (await c.query(
        `SELECT 1 FROM memberships WHERE tenant_id = app_tenant_id() AND user_id = $1`, [u.user_id],
      )).rowCount;
      if (exists) throw new ConflictException({ code: 'ALREADY_MEMBER', message: 'Cette personne est déjà membre' });
      const m = (await c.query(
        `INSERT INTO memberships(tenant_id, user_id, title, created_by) VALUES (app_tenant_id(), $1, $2, $3) RETURNING id`,
        [u.user_id, input.title ?? null, ctx.userId],
      )).rows[0];
      for (const roleId of input.roleIds) {
        await c.query(
          `INSERT INTO membership_roles(tenant_id, membership_id, role_id, granted_by) VALUES (app_tenant_id(), $1, $2, $3)`,
          [m.id, roleId, ctx.userId],
        );
      }
      await audit(c, ctx, {
        action: 'school.user.added', entityType: 'user', entityId: u.user_id,
        details: { email: input.email, account_created: u.created, role_ids: input.roleIds },
      });
      return { userId: u.user_id as string, membershipId: m.id as string, accountCreated: u.created as boolean };
    });
  }

  async updateMember(ctx: RequestContext, userId: string, patch: { status?: 'active' | 'disabled'; title?: string | null }) {
    return this.tx(ctx, async (c) => {
      const m = await this.membership(c, userId);
      if (patch.status && patch.status !== m.status) {
        // Activer/désactiver un compte exige de détenir tous les droits de ce compte
        // (un directeur ne peut pas couper l'accès d'un propriétaire).
        const held = (await c.query(`SELECT role_id FROM membership_roles WHERE membership_id = $1`, [m.id])).rows;
        await this.assertCanAssignRoles(c, ctx, held.map((r) => r.role_id as string));
      }
      if (patch.status === 'disabled') {
        if (userId === ctx.userId) {
          throw new ForbiddenException({ code: 'SELF_DISABLE', message: 'Vous ne pouvez pas désactiver votre propre accès' });
        }
        await this.assertOwnerRemains(c, { excludeMembershipId: m.id });
      }
      const row = (await c.query(
        `UPDATE memberships SET status = coalesce($2, status), title = CASE WHEN $4 THEN $3 ELSE title END
          WHERE id = $1 RETURNING id, status, title`,
        [m.id, patch.status ?? null, patch.title ?? null, 'title' in patch],
      )).rows[0];
      if (patch.status === 'disabled') {
        // Les sessions ne sont pas révoquées globalement (la personne peut appartenir
        // à d'autres écoles) : la garde refuse l'accès à cette école dès la requête suivante.
      }
      await audit(c, ctx, { action: 'school.user.updated', entityType: 'user', entityId: userId, details: { before: m, after: row } });
      return row;
    });
  }

  async setMemberRoles(ctx: RequestContext, userId: string, roleIds: string[]) {
    if (userId === ctx.userId) {
      // Séparation des responsabilités : personne ne modifie ses propres droits.
      throw new ForbiddenException({ code: 'SELF_ROLE_CHANGE', message: 'Vous ne pouvez pas modifier vos propres rôles' });
    }
    return this.tx(ctx, async (c) => {
      const m = await this.membership(c, userId);
      const current = (await c.query(`SELECT role_id FROM membership_roles WHERE membership_id = $1`, [m.id])).rows.map((r) => r.role_id as string);
      const toAdd = roleIds.filter((r) => !current.includes(r));
      const toRemove = current.filter((r) => !roleIds.includes(r));
      await this.assertCanAssignRoles(c, ctx, [...toAdd, ...toRemove]);
      for (const r of toRemove) await c.query(`DELETE FROM membership_roles WHERE membership_id = $1 AND role_id = $2`, [m.id, r]);
      for (const r of toAdd) {
        await c.query(
          `INSERT INTO membership_roles(tenant_id, membership_id, role_id, granted_by) VALUES (app_tenant_id(), $1, $2, $3)`,
          [m.id, r, ctx.userId],
        );
      }
      await this.assertOwnerRemains(c, {});
      await audit(c, ctx, { action: 'school.user.roles_changed', entityType: 'user', entityId: userId, details: { added: toAdd, removed: toRemove } });
      return { added: toAdd, removed: toRemove };
    });
  }

  private async membership(c: DbClient, userId: string) {
    const m = (await c.query(
      `SELECT id, status, title FROM memberships WHERE tenant_id = app_tenant_id() AND user_id = $1`, [userId],
    )).rows[0];
    if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Utilisateur introuvable dans cet établissement' });
    return m;
  }

  /**
   * Anti-escalade : on ne peut attribuer/retirer un rôle que si l'on détient
   * soi-même toutes ses permissions ; le rôle « owner » ne se gère que par un owner.
   */
  private async assertCanAssignRoles(c: DbClient, ctx: RequestContext, roleIds: string[]) {
    if (!roleIds.length) return;
    const roles = (await c.query(
      `SELECT r.id, r.code, coalesce(array_agg(rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS perms
         FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
        WHERE r.id = ANY($1::uuid[]) GROUP BY r.id`,
      [roleIds],
    )).rows;
    if (roles.length !== new Set(roleIds).size) {
      throw new BadRequestException({ code: 'INVALID_ROLE', message: 'Rôle inconnu dans cet établissement' });
    }
    const iAmOwner = ctx.membershipId
      ? (await c.query(
          `SELECT 1 FROM membership_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.membership_id = $1 AND r.code = 'owner'`,
          [ctx.membershipId],
        )).rowCount
      : 0;
    for (const r of roles) {
      if (r.code === 'owner' && !iAmOwner) {
        throw new ForbiddenException({ code: 'OWNER_ONLY', message: 'Seul un propriétaire peut gérer le rôle propriétaire' });
      }
      // « Espace parent » ne donne accès qu'aux enfants rattachés au compte lui-même :
      // ce n'est pas une élévation de droits, tout gestionnaire d'utilisateurs peut l'attribuer.
      const missing = (r.perms as string[]).filter((p) => !ctx.permissions.has(p) && !SELF_SCOPED_PERMISSIONS.has(p));
      if (missing.length) {
        throw new ForbiddenException({ code: 'ESCALATION_DENIED', message: 'Vous ne pouvez pas attribuer des droits que vous ne possédez pas', missing });
      }
    }
  }

  private async assertOwnerRemains(c: DbClient, opts: { excludeMembershipId?: string }) {
    const n = (await c.query(
      `SELECT count(*)::int AS n FROM memberships m
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'owner'
        WHERE m.tenant_id = app_tenant_id() AND m.status = 'active' AND m.id IS DISTINCT FROM $1`,
      [opts.excludeMembershipId ?? null],
    )).rows[0].n;
    if (n < 1) throw new ForbiddenException({ code: 'LAST_OWNER', message: "L'établissement doit garder au moins un propriétaire actif" });
  }

  listRoles(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT r.id, r.code, r.name, r.description, r.is_system,
                coalesce(array_agg(rp.permission_code ORDER BY rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions,
                (SELECT count(*)::int FROM membership_roles mr WHERE mr.role_id = r.id) AS member_count
           FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
          WHERE r.tenant_id = app_tenant_id()
          GROUP BY r.id ORDER BY r.is_system DESC, r.name`,
      )).rows,
    );
  }

  listPermissions(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(`SELECT code, module, action, description FROM permissions WHERE scope = 'school' ORDER BY module, code`)).rows,
    );
  }

  createRole(ctx: RequestContext, input: { code: string; name: string; description?: string | null; permissions: string[] }) {
    this.assertHoldsAll(ctx, input.permissions);
    return this.tx(ctx, async (c) => {
      const r = (await c.query(
        `INSERT INTO roles(tenant_id, code, name, description) VALUES (app_tenant_id(), $1, $2, $3) RETURNING id`,
        [input.code, input.name, input.description ?? null],
      )).rows[0];
      for (const p of new Set(input.permissions)) {
        await c.query(`INSERT INTO role_permissions(tenant_id, role_id, permission_code) VALUES (app_tenant_id(), $1, $2)`, [r.id, p]);
      }
      await audit(c, ctx, { action: 'school.role.created', entityType: 'role', entityId: r.id, details: input });
      return { id: r.id as string };
    });
  }

  setRolePermissions(ctx: RequestContext, roleId: string, permissions: string[]) {
    return this.tx(ctx, async (c) => {
      const role = (await c.query(`SELECT id, code FROM roles WHERE id = $1`, [roleId])).rows[0];
      if (!role) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Rôle introuvable' });
      if (role.code === 'owner') throw new ForbiddenException({ code: 'OWNER_ROLE_LOCKED', message: 'Le rôle propriétaire n\'est pas modifiable' });
      const mine = ctx.membershipId
        ? (await c.query(`SELECT 1 FROM membership_roles WHERE membership_id = $1 AND role_id = $2`, [ctx.membershipId, roleId])).rowCount
        : 0;
      if (mine) throw new ForbiddenException({ code: 'SELF_ROLE_CHANGE', message: 'Vous ne pouvez pas modifier un rôle que vous détenez' });
      const current = (await c.query(`SELECT permission_code FROM role_permissions WHERE role_id = $1`, [roleId])).rows.map((r) => r.permission_code as string);
      const next = [...new Set(permissions)];
      const added = next.filter((p) => !current.includes(p));
      const removed = current.filter((p) => !next.includes(p));
      this.assertHoldsAll(ctx, [...added, ...removed]);
      for (const p of removed) await c.query(`DELETE FROM role_permissions WHERE role_id = $1 AND permission_code = $2`, [roleId, p]);
      for (const p of added) {
        await c.query(`INSERT INTO role_permissions(tenant_id, role_id, permission_code) VALUES (app_tenant_id(), $1, $2)`, [roleId, p]);
      }
      await audit(c, ctx, { action: 'school.role.permissions_changed', entityType: 'role', entityId: roleId, details: { added, removed } });
      return { added, removed };
    });
  }

  private assertHoldsAll(ctx: RequestContext, perms: string[]) {
    const missing = perms.filter((p) => !ctx.permissions.has(p));
    if (missing.length) {
      throw new ForbiddenException({ code: 'ESCALATION_DENIED', message: 'Vous ne pouvez pas accorder des droits que vous ne possédez pas', missing });
    }
  }

  auditLog(ctx: RequestContext, before: number | null, limit: number) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT a.id, a.at, a.scope, a.action, a.entity_type, a.entity_id, a.reason, a.details, a.ip::text,
                u.full_name AS actor_name, u.email AS actor_email
           FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
          WHERE a.tenant_id = app_tenant_id() AND ($1::bigint IS NULL OR a.id < $1)
          ORDER BY a.id DESC LIMIT $2`,
        [before, limit],
      )).rows,
    );
  }

  supportSessions(ctx: RequestContext) {
    return this.tx(ctx, async (c) =>
      (await c.query(
        `SELECT s.id, s.reason, s.created_at, s.expires_at, s.revoked_at, s.platform_user_id
           FROM support_sessions s WHERE s.tenant_id = app_tenant_id() ORDER BY s.created_at DESC LIMIT 100`,
      )).rows,
    );
  }

  exportData(ctx: RequestContext) {
    return this.tx(ctx, async (c) => {
      const data = await exportTenantData(c, ctx.tenantId!);
      await audit(c, ctx, { action: 'school.data.exported', entityType: 'tenant', entityId: ctx.tenantId });
      return data;
    });
  }
}

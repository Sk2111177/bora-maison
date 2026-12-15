import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CONFIG, type AppConfig } from '../config.js';
import { hmac, safeEqual, sha256 } from '../common/crypto.js';
import type { AppRequest, RequestContext, Scope } from '../common/context.js';
import { PERMISSION_KEY, SCOPE_KEY } from '../common/decorators.js';
import { DbService, isUuid } from '../db/db.service.js';
import { hasSensitivePermission } from '../common/sensitive.js';

export const SESSION_COOKIE = 'erp_sid';
export const TENANT_HEADER = 'x-tenant-id';
export const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_TENANT_STATUSES = new Set(['suspended', 'expired', 'cancelled']);

export function csrfTokenFor(secret: string, sessionId: string): string {
  return hmac(secret, `csrf:${sessionId}`);
}

/**
 * Garde globale appliquée à TOUTES les routes (refus par défaut).
 *
 *  1. Session : cookie httpOnly -> SHA-256 -> sessions (non révoquée, non expirée).
 *  2. CSRF    : toute requête modifiant l'état exige l'en-tête X-CSRF-Token.
 *  3. Périmètre :
 *     - « tenant »   : l'en-tête X-Tenant-Id n'est qu'une INTENTION. L'accès
 *                      n'est accordé qu'après lecture en base d'une appartenance
 *                      active (ou d'un accès support valide, en lecture seule).
 *     - « platform » : rôle plateforme réel + MFA vérifiée dans la session.
 *  4. Permission : comparée aux permissions effectives chargées depuis la base.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const targets = [ec.getHandler(), ec.getClass()];
    const scope: Scope = this.reflector.getAllAndOverride<Scope>(SCOPE_KEY, targets) ?? 'user';
    const permission = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, targets);
    const req = ec.switchToHttp().getRequest<AppRequest>();
    if (scope === 'public') return true;

    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Connexion requise' });
    }
    const session = await this.db.tx({}, async (c) =>
      (await c.query('SELECT * FROM auth_resolve_session($1)', [sha256(token)])).rows[0],
    );
    if (!session) throw new UnauthorizedException({ code: 'SESSION_EXPIRED', message: 'Session expirée' });

    const unsafe = !SAFE_METHODS.has(req.method);
    if (unsafe) this.checkCsrf(req, session.session_id);

    const ctx: RequestContext = {
      requestId: req.requestId ?? '',
      ip: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
      userId: session.user_id,
      sessionId: session.session_id,
      email: session.email,
      fullName: session.full_name,
      mfaEnabled: session.mfa_enabled,
      mfaVerified: session.mfa_verified,
      isPlatformUser: session.is_platform,
      scope,
      permissions: new Set(),
    };
    req.ctx = ctx;

    // Mise à jour paresseuse de l'activité de session (au plus toutes les 5 min).
    await this.db.tx({ userId: ctx.userId, scope: 'user' }, (c) =>
      c.query(`UPDATE sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '5 minutes'`, [ctx.sessionId]),
    );

    if (scope === 'platform') await this.resolvePlatform(ctx);
    if (scope === 'tenant') await this.resolveTenant(req, ctx, unsafe, permission);

    if (permission && !ctx.permissions.has(permission)) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Permission insuffisante', permission });
    }
    return true;
  }

  private checkCsrf(req: AppRequest, sessionId: string) {
    const header = req.get(CSRF_HEADER);
    if (!header || !safeEqual(header, csrfTokenFor(this.config.SESSION_SECRET, sessionId))) {
      throw new ForbiddenException({ code: 'CSRF_INVALID', message: 'Jeton CSRF invalide' });
    }
    const origin = req.get('origin');
    if (origin && this.config.allowedOrigins.length && !this.config.allowedOrigins.includes(origin)) {
      throw new ForbiddenException({ code: 'ORIGIN_DENIED', message: 'Origine non autorisée' });
    }
  }

  private assertPlatformMfa(ctx: RequestContext) {
    if (this.config.PLATFORM_MFA_REQUIRED && !(ctx.mfaEnabled && ctx.mfaVerified)) {
      throw new ForbiddenException({
        code: 'MFA_REQUIRED',
        message: "L'authentification multifacteur est obligatoire pour l'administration centrale",
      });
    }
  }

  private async platformPermissions(userId: string): Promise<Set<string>> {
    const rows = await this.db.tx({ userId, scope: 'user' }, async (c) =>
      (await c.query(
        `SELECT DISTINCT tp.permission_code AS code
           FROM platform_user_roles r
           JOIN role_template_permissions tp ON tp.template_code = r.role_code
          WHERE r.user_id = app_user_id()`,
      )).rows,
    );
    return new Set(rows.map((r) => r.code as string));
  }

  private async resolvePlatform(ctx: RequestContext) {
    if (!ctx.isPlatformUser) {
      throw new ForbiddenException({ code: 'PLATFORM_ACCESS_DENIED', message: 'Accès réservé à la plateforme' });
    }
    this.assertPlatformMfa(ctx);
    ctx.permissions = await this.platformPermissions(ctx.userId);
  }

  private async resolveTenant(req: AppRequest, ctx: RequestContext, unsafe: boolean, permission?: string) {
    const tenantId = req.get(TENANT_HEADER);
    if (!isUuid(tenantId)) {
      throw new BadRequestException({ code: 'TENANT_REQUIRED', message: 'En-tête X-Tenant-Id manquant ou invalide' });
    }

    const resolved = await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      // Lecture limitée par RLS aux appartenances de l'utilisateur lui-même.
      const m = (await c.query(
        `SELECT m.id FROM memberships m
          WHERE m.tenant_id = $1 AND m.user_id = app_user_id() AND m.status = 'active'`,
        [tenantId],
      )).rows[0];

      let support: { id: string } | undefined;
      if (!m && ctx.isPlatformUser) {
        support = (await c.query(
          `SELECT id FROM support_sessions
            WHERE tenant_id = $1 AND platform_user_id = app_user_id()
              AND revoked_at IS NULL AND expires_at > now()
            ORDER BY expires_at DESC LIMIT 1`,
          [tenantId],
        )).rows[0];
      }
      if (!m && !support) return null;

      // L'appartenance est prouvée : on ouvre le contexte de l'école.
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const tenant = (await c.query(`SELECT status, mfa_required FROM tenants WHERE id = $1`, [tenantId])).rows[0];
      const perms = m
        ? (await c.query(
            `SELECT DISTINCT rp.permission_code AS code
               FROM membership_roles mr
               JOIN role_permissions rp ON rp.role_id = mr.role_id
              WHERE mr.membership_id = $1`,
            [m.id],
          )).rows
        : (await c.query(`SELECT code FROM permissions WHERE scope = 'school' AND action = 'read'`)).rows;
      return { membershipId: m?.id as string | undefined, supportId: support?.id, status: tenant?.status as string, mfaRequired: !!tenant?.mfa_required, perms };
    });

    if (!resolved) {
      await this.db.tx({ userId: ctx.userId, scope: 'user' }, (c) =>
        c.query('SELECT audit_auth_event($1, $2, $3, $4, $5)', [
          ctx.userId, 'access.tenant_denied',
          JSON.stringify({ requested_tenant_id: tenantId, method: req.method, path: req.path }),
          ctx.ip, ctx.userAgent,
        ]),
      );
      throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED', message: 'Accès à cet établissement refusé' });
    }

    if (resolved.supportId) {
      this.assertPlatformMfa(ctx);
      const pp = await this.platformPermissions(ctx.userId);
      if (!pp.has('platform.support.access')) {
        throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED', message: 'Accès à cet établissement refusé' });
      }
      if (unsafe) {
        throw new ForbiddenException({ code: 'SUPPORT_READ_ONLY', message: "L'accès support est en lecture seule" });
      }
      // Chaque consultation par le support est tracée et visible par l'école.
      await this.db.tx({ userId: ctx.userId, tenantId, scope: 'tenant' }, (c) =>
        c.query(
          `INSERT INTO audit_log(tenant_id, actor_user_id, scope, action, details, ip, user_agent, request_id)
           VALUES ($1, $2, 'support', 'support.read', $3, $4, $5, $6)`,
          [tenantId, ctx.userId, JSON.stringify({ path: req.path, support_session_id: resolved.supportId }),
           ctx.ip, ctx.userAgent?.slice(0, 500) ?? null, ctx.requestId],
        ),
      );
    }

    if (unsafe && READ_ONLY_TENANT_STATUSES.has(resolved.status) && !permission?.endsWith('.export')) {
      throw new ForbiddenException({
        code: 'TENANT_READ_ONLY',
        message: "L'abonnement de l'établissement n'est pas actif : consultation et export uniquement",
      });
    }

    // L'école exige la MFA pour les comptes sensibles : sans session vérifiée
    // par un second facteur, seul le contexte reste lisible (pour l'afficher).
    let perms = resolved.perms.map((r) => r.code as string);
    if (resolved.membershipId && resolved.mfaRequired && !(ctx.mfaEnabled && ctx.mfaVerified) && hasSensitivePermission(perms)) {
      if (!(req.method === 'GET' && /\/school\/context\/?$/.test(req.path))) {
        throw new ForbiddenException({
          code: 'SCHOOL_MFA_REQUIRED',
          message: "Cet établissement exige l'authentification multifacteur pour votre compte : activez-la dans « Mon compte »",
        });
      }
      ctx.mfaBlocked = true;
      perms = [];
    }

    ctx.tenantId = tenantId;
    ctx.tenantStatus = resolved.status;
    ctx.membershipId = resolved.membershipId;
    ctx.supportSessionId = resolved.supportId;
    ctx.permissions = new Set(perms);
  }
}

import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config.js';
import {
  DUMMY_PASSWORD_HASH,
  decryptSecret,
  encryptSecret,
  hashPassword,
  newToken,
  newTotpSecret,
  sha256,
  totpUri,
  validatePasswordStrength,
  verifyPassword,
  verifyTotp,
} from '../common/crypto.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type DbClient } from '../db/db.service.js';
import { csrfTokenFor } from './access.guard.js';

export interface LoginInput {
  email: string;
  password: string;
  totp?: string;
  ip: string | null;
  userAgent: string | null;
}

const INVALID = () => new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Identifiants incorrects' });
const THROTTLED = () =>
  new HttpException(
    { code: 'TOO_MANY_ATTEMPTS', message: 'Trop de tentatives. Réessayez plus tard.' },
    HttpStatus.TOO_MANY_REQUESTS,
  );

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async login(input: LoginInput) {
    const email = input.email.trim().toLowerCase();
    const c = this.config;

    const failures = await this.db.tx({}, async (cl) =>
      (await cl.query('SELECT * FROM auth_recent_failures($1, $2, $3)', [email, input.ip, c.LOGIN_WINDOW_MINUTES])).rows[0],
    );
    if (Number(failures.by_ip) >= c.LOGIN_MAX_FAILURES_PER_IP || Number(failures.by_email) >= c.LOGIN_MAX_FAILURES_PER_ACCOUNT) {
      await this.authEvent(null, 'auth.login_throttled', { email }, input);
      throw THROTTLED();
    }

    const cred = await this.db.tx({}, async (cl) =>
      (await cl.query('SELECT * FROM auth_get_credentials_by_email($1)', [email])).rows[0],
    );
    // Vérification systématique (même sans compte) pour un temps de réponse constant.
    const passwordOk = await verifyPassword(input.password, cred?.password_hash ?? DUMMY_PASSWORD_HASH);

    if (cred?.locked_until && new Date(cred.locked_until) > new Date()) {
      await this.recordLogin(email, input.ip, cred.user_id, false);
      throw THROTTLED();
    }
    if (!cred || !passwordOk || !cred.is_active) {
      await this.recordLogin(email, input.ip, cred?.user_id ?? null, false);
      await this.authEvent(cred?.user_id ?? null, 'auth.login_failed', { email }, input);
      throw INVALID();
    }

    let mfaVerified = false;
    if (cred.mfa_enabled) {
      if (!input.totp) {
        throw new UnauthorizedException({ code: 'MFA_REQUIRED', message: 'Code de vérification requis' });
      }
      const step = verifyTotp(decryptSecret(cred.mfa_secret_enc, c.DATA_ENCRYPTION_KEY), input.totp);
      const fresh = step !== null &&
        (await this.db.tx({}, async (cl) =>
          (await cl.query('SELECT auth_consume_totp_step($1, $2) AS ok', [cred.user_id, step])).rows[0].ok as boolean,
        ));
      if (!fresh) {
        await this.recordLogin(email, input.ip, cred.user_id, false);
        await this.authEvent(cred.user_id, 'auth.mfa_failed', {}, input);
        throw new UnauthorizedException({ code: 'INVALID_MFA_CODE', message: 'Code de vérification incorrect' });
      }
      mfaVerified = true;
    }

    await this.recordLogin(email, input.ip, cred.user_id, true);
    const token = newToken();
    const expiresAt = new Date(Date.now() + c.SESSION_TTL_HOURS * 3600_000);
    const sessionId = await this.db.tx({ userId: cred.user_id, scope: 'user' }, async (cl) => {
      const s = (await cl.query(
        `INSERT INTO sessions(user_id, token_hash, mfa_verified, ip, user_agent, expires_at)
         VALUES (app_user_id(), $1, $2, $3, $4, $5) RETURNING id`,
        [sha256(token), mfaVerified, input.ip, input.userAgent?.slice(0, 500) ?? null, expiresAt],
      )).rows[0];
      return s.id as string;
    });
    await this.authEvent(cred.user_id, 'auth.login', { session_id: sessionId, mfa: mfaVerified }, input);
    return { token, expiresAt, sessionId, userId: cred.user_id as string };
  }

  private recordLogin(email: string, ip: string | null, userId: string | null, success: boolean) {
    return this.db.tx({}, (cl) =>
      cl.query('SELECT auth_record_login($1, $2, $3, $4, $5, $6)', [
        email, ip, userId, success, this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT, this.config.LOGIN_LOCK_MINUTES,
      ]),
    );
  }

  private authEvent(userId: string | null, action: string, details: object, src: { ip: string | null; userAgent: string | null }) {
    return this.db.tx({}, (cl) =>
      cl.query('SELECT audit_auth_event($1, $2, $3, $4, $5)', [
        userId, action, JSON.stringify(details), src.ip, src.userAgent?.slice(0, 500) ?? null,
      ]),
    );
  }

  async logout(ctx: RequestContext) {
    await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      await c.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE id = $1`, [ctx.sessionId]);
    });
    await this.authEvent(ctx.userId, 'auth.logout', { session_id: ctx.sessionId }, ctx);
  }

  async me(ctx: RequestContext) {
    return this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      const tenants = (await c.query(
        `SELECT t.id, t.slug, t.name, t.logo_url, t.status, t.base_currency, m.title
           FROM memberships m JOIN tenants t ON t.id = m.tenant_id
          WHERE m.user_id = app_user_id() AND m.status = 'active'
          ORDER BY t.name`,
      )).rows;
      const platformRoles = (await c.query(
        `SELECT r.role_code AS code, t.name FROM platform_user_roles r
           JOIN role_templates t ON t.code = r.role_code WHERE r.user_id = app_user_id() ORDER BY t.sort_order`,
      )).rows;
      return {
        user: { id: ctx.userId, email: ctx.email, fullName: ctx.fullName, mfaEnabled: ctx.mfaEnabled },
        session: { id: ctx.sessionId, mfaVerified: ctx.mfaVerified },
        csrfToken: csrfTokenFor(this.config.SESSION_SECRET, ctx.sessionId),
        tenants,
        platform: {
          roles: platformRoles,
          mfaRequired: this.config.PLATFORM_MFA_REQUIRED,
          accessible: platformRoles.length > 0 && (!this.config.PLATFORM_MFA_REQUIRED || (ctx.mfaEnabled && ctx.mfaVerified)),
        },
      };
    });
  }

  async changePassword(ctx: RequestContext, current: string, next: string) {
    const weak = validatePasswordStrength(next);
    if (weak) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: weak });
    const hash = await hashPassword(next);
    await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      const own = (await c.query('SELECT * FROM auth_get_own_credentials()')).rows[0];
      if (!own || !(await verifyPassword(current, own.password_hash))) throw INVALID();
      await c.query(`UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = app_user_id()`, [hash]);
      // Toutes les autres sessions sont fermées.
      await c.query(
        `UPDATE sessions SET revoked_at = now(), revoke_reason = 'password_changed'
          WHERE user_id = app_user_id() AND id <> $1 AND revoked_at IS NULL`,
        [ctx.sessionId],
      );
    });
    await this.authEvent(ctx.userId, 'auth.password_changed', {}, ctx);
  }

  async mfaSetup(ctx: RequestContext) {
    const secret = newTotpSecret();
    await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      const own = (await c.query('SELECT * FROM auth_get_own_credentials()')).rows[0];
      if (own.mfa_enabled) throw new BadRequestException({ code: 'MFA_ALREADY_ENABLED', message: 'MFA déjà activée' });
      await c.query(`UPDATE users SET mfa_secret_enc = $1 WHERE id = app_user_id()`, [
        encryptSecret(secret, this.config.DATA_ENCRYPTION_KEY),
      ]);
    });
    return { secret, otpauthUri: totpUri(secret, ctx.email) };
  }

  async mfaEnable(ctx: RequestContext, code: string) {
    await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      const own = (await c.query('SELECT * FROM auth_get_own_credentials()')).rows[0];
      if (own.mfa_enabled) throw new BadRequestException({ code: 'MFA_ALREADY_ENABLED', message: 'MFA déjà activée' });
      if (!own.mfa_secret_enc) throw new BadRequestException({ code: 'MFA_NOT_SETUP', message: 'Lancez d\'abord la configuration' });
      await this.consumeCode(c, ctx.userId, own.mfa_secret_enc, code);
      await c.query(`UPDATE users SET mfa_enabled = true WHERE id = app_user_id()`);
      await c.query(`UPDATE sessions SET mfa_verified = true WHERE id = $1`, [ctx.sessionId]);
    });
    await this.authEvent(ctx.userId, 'auth.mfa_enabled', {}, ctx);
  }

  async mfaDisable(ctx: RequestContext, password: string, code: string) {
    if (ctx.isPlatformUser && this.config.PLATFORM_MFA_REQUIRED) {
      throw new ForbiddenException({ code: 'MFA_MANDATORY', message: 'La MFA est obligatoire pour les comptes de la plateforme' });
    }
    await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) => {
      const own = (await c.query('SELECT * FROM auth_get_own_credentials()')).rows[0];
      if (!own.mfa_enabled) throw new BadRequestException({ code: 'MFA_NOT_ENABLED', message: 'MFA non activée' });
      if (!(await verifyPassword(password, own.password_hash))) throw INVALID();
      await this.consumeCode(c, ctx.userId, own.mfa_secret_enc, code);
      await c.query(`UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL WHERE id = app_user_id()`);
    });
    await this.authEvent(ctx.userId, 'auth.mfa_disabled', {}, ctx);
  }

  private async consumeCode(c: DbClient, userId: string, secretEnc: string, code: string) {
    const step = verifyTotp(decryptSecret(secretEnc, this.config.DATA_ENCRYPTION_KEY), code);
    const ok = step !== null && (await c.query('SELECT auth_consume_totp_step($1, $2) AS ok', [userId, step])).rows[0].ok;
    if (!ok) throw new BadRequestException({ code: 'INVALID_MFA_CODE', message: 'Code de vérification incorrect' });
  }

  async listSessions(ctx: RequestContext) {
    return this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) =>
      (await c.query(
        `SELECT id, ip::text, user_agent, created_at, last_seen_at, expires_at, mfa_verified, (id = $1) AS current
           FROM sessions WHERE user_id = app_user_id() AND revoked_at IS NULL AND expires_at > now()
          ORDER BY last_seen_at DESC`,
        [ctx.sessionId],
      )).rows,
    );
  }

  async revokeSession(ctx: RequestContext, id: string) {
    const n = await this.db.tx({ userId: ctx.userId, scope: 'user' }, async (c) =>
      (await c.query(
        `UPDATE sessions SET revoked_at = now(), revoke_reason = 'revoked_by_user'
          WHERE id = $1 AND user_id = app_user_id() AND revoked_at IS NULL`,
        [id],
      )).rowCount,
    );
    if (!n) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Session introuvable' });
    await this.authEvent(ctx.userId, 'auth.session_revoked', { session_id: id }, ctx);
  }
}

import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import pg from 'pg';
import { createApp } from '../src/bootstrap.js';
import { currentTotpStep, encryptSecret, hashPassword, totpAt } from '../src/common/crypto.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { migrate } from '../src/db/migrator.js';

export const PASSWORD = 'Test!Passw0rd-2026';
export const ADMIN_TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const MIGRATIONS = path.resolve(import.meta.dirname, '../../../../db/migrations');

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({ ...process.env, NODE_ENV: 'test', RATE_LIMIT_PER_MINUTE: '100000', ...overrides });
}

/** Repart d'une base vide puis applique toutes les migrations. */
export async function resetDatabase(): Promise<void> {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url || !/_test\b/.test(url)) throw new Error('DATABASE_OWNER_URL must point to a *_test database');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO erp_app;');
  await c.end();
  await migrate(url, MIGRATIONS, () => undefined);
}

export function ownerClient() {
  return new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
}

/** Crée un super administrateur plateforme avec MFA (secret connu). */
export async function seedPlatformAdmin(email = 'admin@platform.test', role = 'platform_super_admin', withMfa = true) {
  const c = ownerClient();
  await c.connect();
  const id = (await c.query(
    `INSERT INTO users(email, full_name, password_hash, mfa_enabled, mfa_secret_enc) VALUES ($1, 'Platform Admin', $2, $3, $4) RETURNING id`,
    [email, await hashPassword(PASSWORD), withMfa, withMfa ? encryptSecret(ADMIN_TOTP, process.env.DATA_ENCRYPTION_KEY!) : null],
  )).rows[0].id;
  await c.query(`INSERT INTO platform_user_roles(user_id, role_code) VALUES ($1, $2)`, [id, role]);
  await c.end();
  return id as string;
}

let stepOffset = -1;
/** Code TOTP pour l'administrateur (pas strictement croissants, anti-rejeu oblige). */
export function adminTotp(): string {
  const code = totpAt(ADMIN_TOTP, currentTotpStep() + stepOffset);
  stepOffset = Math.min(stepOffset + 1, 1);
  return code;
}

export interface TestApp {
  url: string;
  config: AppConfig;
  close: () => Promise<void>;
}

export async function startApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  const config = testConfig(overrides);
  const app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/api/v1`, config, close: () => app.close() };
}

export interface ApiResponse<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** Client HTTP avec cookie de session et jeton CSRF, comme un navigateur. */
export class ApiClient {
  cookie = '';
  csrf = '';
  tenantId: string | null = null;

  constructor(private readonly base: string) {}

  async req<T = any>(method: string, p: string, body?: unknown, extra: Record<string, string> = {}): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { ...extra };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf && !('x-csrf-token' in extra)) headers['x-csrf-token'] = this.csrf;
    if (this.tenantId && !('x-tenant-id' in extra)) headers['x-tenant-id'] = this.tenantId;
    const res = await fetch(this.base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) {
      const m = /erp_sid=([^;]*)/.exec(set);
      if (m) this.cookie = m[1] ? `erp_sid=${m[1]}` : '';
    }
    const text = await res.text();
    let parsed: any = text;
    try { parsed = JSON.parse(text); } catch { /* texte brut */ }
    return { status: res.status, body: parsed, headers: res.headers };
  }

  get<T = any>(p: string, extra?: Record<string, string>) { return this.req<T>('GET', p, undefined, extra); }
  post<T = any>(p: string, body?: unknown, extra?: Record<string, string>) { return this.req<T>('POST', p, body ?? {}, extra); }
  patch<T = any>(p: string, body?: unknown, extra?: Record<string, string>) { return this.req<T>('PATCH', p, body ?? {}, extra); }
  put<T = any>(p: string, body?: unknown, extra?: Record<string, string>) { return this.req<T>('PUT', p, body ?? {}, extra); }
  del<T = any>(p: string, extra?: Record<string, string>) { return this.req<T>('DELETE', p, undefined, extra); }

  async login(email: string, password = PASSWORD, totp?: string) {
    const r = await this.post('/auth/login', { email, password, ...(totp ? { totp } : {}) });
    if (r.status === 200) {
      const me = await this.get('/auth/me');
      this.csrf = me.body.csrfToken;
    }
    return r;
  }
}

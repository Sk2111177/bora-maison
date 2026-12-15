import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Connexion d'exécution : rôle erp_app (NOBYPASSRLS). */
  DATABASE_URL: z.string().min(1),
  /** Connexion propriétaire : migrations et données de démonstration uniquement. */
  DATABASE_OWNER_URL: z.string().min(1).optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(20),
  /** Secret HMAC (jetons CSRF). 32 octets minimum, hex ou base64. */
  SESSION_SECRET: z.string().min(32),
  /** Clé AES-256-GCM pour chiffrer les secrets MFA au repos : 32 octets en base64. */
  DATA_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, {
    message: 'DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded',
  }),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  COOKIE_SECURE: bool.optional(),
  /** Nombre de proxys de confiance devant l'API (pour l'IP client réelle). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  LOGIN_MAX_FAILURES_PER_ACCOUNT: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
  LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().positive().default(30),
  LOGIN_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  /** MFA obligatoire pour tout accès à l'administration centrale. */
  PLATFORM_MFA_REQUIRED: bool.default(true),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(600),
  /** Origines autorisées pour les requêtes modifiant l'état (séparées par des virgules). */
  ALLOWED_ORIGINS: z.string().default(''),
});

export type AppConfig = z.infer<typeof EnvSchema> & { cookieSecure: boolean; allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === 'production') {
    // Refus de démarrer avec une configuration dangereuse en production.
    const problems = [
      /change[-_]me/i.test(c.SESSION_SECRET) && 'SESSION_SECRET is still the example value',
      /change[-_]me/i.test(c.DATA_ENCRYPTION_KEY) && 'DATA_ENCRYPTION_KEY is still the example value',
      !c.ALLOWED_ORIGINS.trim() && 'ALLOWED_ORIGINS is required in production (e.g. https://ecoles.example.com)',
    ].filter(Boolean);
    if (problems.length) throw new Error(`Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  return {
    ...c,
    cookieSecure: c.COOKIE_SECURE ?? c.NODE_ENV === 'production',
    allowedOrigins: c.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  };
}

export const CONFIG = Symbol('CONFIG');

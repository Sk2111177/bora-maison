/**
 * Données FICTIVES de démonstration. Idempotent. Refuse de s'exécuter en production.
 * Connexion propriétaire (DATABASE_OWNER_URL) : le seed n'est pas une opération applicative.
 */
import pg from 'pg';
import { encryptSecret, hashPassword } from '../common/crypto.js';

export const DEMO_PASSWORD = 'Demo!2026-erp';
export const DEMO_PLATFORM_TOTP_SECRET = 'KRUGS4ZANFZSAYJAMRSW233TMVRXEZLU';

const SCHOOLS = [
  {
    slug: 'les-batisseurs', name: 'Institut Les Bâtisseurs', currency: 'USD', city: 'Goma', province: 'Nord-Kivu',
    users: [
      ['proprietaire@batisseurs.demo', 'Amani Kahindo', ['owner']],
      ['directeur@batisseurs.demo', 'Esther Mapendo', ['director']],
      ['comptable@batisseurs.demo', 'Patrick Muhindo', ['accountant']],
      ['caissier@batisseurs.demo', 'Grâce Kavira', ['cashier']],
      ['enseignant.partage@ecoles.demo', 'Jonas Baraka', ['teacher']],
      ['parent@batisseurs.demo', 'Sifa Neema', ['parent']],
    ],
  },
  {
    slug: 'la-colombe', name: 'Complexe Scolaire La Colombe', currency: 'CDF', city: 'Bukavu', province: 'Sud-Kivu',
    users: [
      ['proprietaire@colombe.demo', 'Dieudonné Bahati', ['owner']],
      ['directeur@colombe.demo', 'Clarisse Furaha', ['director']],
      ['comptable@colombe.demo', 'Héritier Mugisho', ['accountant', 'cashier']],
      ['enseignant.partage@ecoles.demo', 'Jonas Baraka', ['teacher', 'prefect']],
      ['parent@colombe.demo', 'Josué Akonkwa', ['parent']],
    ],
  },
] as const;

const url = process.env.DATABASE_OWNER_URL;
const key = process.env.DATA_ENCRYPTION_KEY;
if (!url || !key) throw new Error('DATABASE_OWNER_URL and DATA_ENCRYPTION_KEY are required');
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'yes') {
  throw new Error('Refusing to seed demo data in production');
}

const client = new pg.Client({ connectionString: url });
await client.connect();
const pw = await hashPassword(DEMO_PASSWORD);

async function user(email: string, name: string): Promise<string> {
  const r = await client.query(
    `INSERT INTO users(email, full_name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
    [email, name, pw],
  );
  return r.rows[0].id;
}

try {
  await client.query('BEGIN');
  const adminId = await user('superadmin@plateforme.demo', 'Super Administrateur (démo)');
  await client.query(
    `UPDATE users SET mfa_enabled = true, mfa_secret_enc = $2 WHERE id = $1 AND NOT mfa_enabled`,
    [adminId, encryptSecret(DEMO_PLATFORM_TOTP_SECRET, key)],
  );
  await client.query(
    `INSERT INTO platform_user_roles(user_id, role_code) VALUES ($1, 'platform_super_admin') ON CONFLICT DO NOTHING`, [adminId],
  );
  const auditorId = await user('auditeur@plateforme.demo', 'Auditeur Plateforme (démo)');
  await client.query(
    `INSERT INTO platform_user_roles(user_id, role_code) VALUES ($1, 'platform_auditor') ON CONFLICT DO NOTHING`, [auditorId],
  );

  for (const s of SCHOOLS) {
    let t = (await client.query('SELECT id FROM tenants WHERE slug = $1', [s.slug])).rows[0];
    if (!t) {
      t = (await client.query(
        `INSERT INTO tenants(slug, name, base_currency, city, province, country, status, phone, email)
         VALUES ($1, $2, $3, $4, $5, 'CD', 'active', '+243 000 000 000', $6) RETURNING id`,
        [s.slug, s.name, s.currency, s.city, s.province, `contact@${s.slug}.demo`],
      )).rows[0];
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [t.id]);
    await client.query('SELECT app_seed_tenant_roles($1)', [t.id]);
    for (const [email, name, roles] of s.users) {
      const uid = await user(email, name);
      const m = (await client.query(
        `INSERT INTO memberships(tenant_id, user_id) VALUES ($1, $2)
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET status = memberships.status RETURNING id`,
        [t.id, uid],
      )).rows[0];
      await client.query(
        `INSERT INTO membership_roles(tenant_id, membership_id, role_id)
         SELECT $1, $2, r.id FROM roles r WHERE r.tenant_id = $1 AND r.code = ANY($3::text[])
         ON CONFLICT DO NOTHING`,
        [t.id, m.id, roles],
      );
    }
    await client.query(
      `INSERT INTO audit_log(tenant_id, scope, action, details) VALUES ($1, 'system', 'demo.seeded', '{}')`, [t.id],
    );
  }
  await client.query('COMMIT');
  console.log('Demo data ready.');
  console.log(`  Password for every demo account: ${DEMO_PASSWORD}`);
  console.log(`  Platform super admin: superadmin@plateforme.demo (TOTP secret ${DEMO_PLATFORM_TOTP_SECRET})`);
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  await client.end();
}

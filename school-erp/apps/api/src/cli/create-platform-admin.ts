/**
 * Crée (ou promeut) le premier super administrateur de la plateforme.
 *   node dist/src/cli/create-platform-admin.js admin@exemple.com "Nom Prénom"
 * Un mot de passe temporaire aléatoire est affiché UNE seule fois. À la première
 * connexion, l'administrateur doit activer la MFA (Mon compte) avant tout accès
 * à l'administration centrale, puis changer son mot de passe.
 */
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { hashPassword } from '../common/crypto.js';

const [email, fullName] = process.argv.slice(2);
const url = process.env.DATABASE_OWNER_URL;
if (!email || !fullName || !url) {
  console.error('usage: DATABASE_OWNER_URL=... create-platform-admin <email> "<full name>"');
  process.exit(1);
}
const password = `${randomBytes(12).toString('base64url')}-Aa1!`;
const c = new pg.Client({ connectionString: url });
await c.connect();
try {
  await c.query('BEGIN');
  const r = await c.query(
    `INSERT INTO users(email, full_name, password_hash) VALUES (lower($1), $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [email, fullName, await hashPassword(password)],
  );
  const created = r.rowCount === 1;
  const id = created ? r.rows[0].id : (await c.query('SELECT id FROM users WHERE email = lower($1)', [email])).rows[0].id;
  await c.query(`INSERT INTO platform_user_roles(user_id, role_code) VALUES ($1, 'platform_super_admin') ON CONFLICT DO NOTHING`, [id]);
  await c.query(
    `INSERT INTO audit_log(scope, actor_user_id, action, entity_type, entity_id, details)
     VALUES ('system', NULL, 'platform.staff.bootstrap_admin', 'user', $1, $2)`,
    [id, JSON.stringify({ email, account_created: created })],
  );
  await c.query('COMMIT');
  console.log(created ? `Super admin created: ${email}\nTemporary password (shown once): ${password}` : `Existing account ${email} promoted to super admin (password unchanged).`);
  console.log('Next: sign in, enable MFA in "Mon compte", sign in again, then change the password.');
} catch (e) {
  await c.query('ROLLBACK');
  throw e;
} finally {
  await c.end();
}

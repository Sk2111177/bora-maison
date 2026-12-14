/**
 * Isolation au niveau BASE DE DONNÉES : on se connecte directement avec le
 * rôle d'exécution erp_app, sans passer par l'API. Même si le code applicatif
 * contenait une faille, PostgreSQL refuserait l'accès inter-écoles.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { ownerClient, resetDatabase } from './helpers.js';

let pool: pg.Pool;
const ids: Record<string, string> = {};

async function asApp<T>(ctx: { tenant?: string; user?: string; scope?: string }, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.scope', $3, true)`,
      [ctx.tenant ?? '', ctx.user ?? '', ctx.scope ?? 'tenant']);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    c.release();
  }
}

async function expectPgError(code: string, p: Promise<unknown>) {
  await assert.rejects(p, (e: any) => {
    assert.equal(e.code, code, `expected SQLSTATE ${code}, got ${e.code}: ${e.message}`);
    return true;
  });
}

before(async () => {
  await resetDatabase();
  const c = ownerClient();
  await c.connect();
  for (const s of ['a', 'b']) {
    ids[`t${s}`] = (await c.query(`INSERT INTO tenants(slug, name) VALUES ($1, $2) RETURNING id`, [`school-${s}`, `School ${s.toUpperCase()}`])).rows[0].id;
    ids[`u${s}`] = (await c.query(`INSERT INTO users(email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [`user-${s}@test.local`, `User ${s}`])).rows[0].id;
    await c.query(`SELECT set_config('app.tenant_id', $1, false)`, [ids[`t${s}`]]);
    await c.query(`SELECT app_seed_tenant_roles($1)`, [ids[`t${s}`]]);
    ids[`m${s}`] = (await c.query(`INSERT INTO memberships(tenant_id, user_id) VALUES ($1, $2) RETURNING id`, [ids[`t${s}`], ids[`u${s}`]])).rows[0].id;
    ids[`r${s}`] = (await c.query(`SELECT id FROM roles WHERE tenant_id = $1 AND code = 'owner'`, [ids[`t${s}`]])).rows[0].id;
    await c.query(`INSERT INTO membership_roles(tenant_id, membership_id, role_id) VALUES ($1, $2, $3)`, [ids[`t${s}`], ids[`m${s}`], ids[`r${s}`]]);
    await c.query(`INSERT INTO audit_log(tenant_id, scope, action) VALUES ($1, 'system', 'seed')`, [ids[`t${s}`]]);
  }
  await c.end();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
});

after(async () => {
  await pool?.end();
});

describe('RLS — isolation entre établissements (rôle erp_app)', () => {
  test('le rôle erp_app ne contourne pas la RLS', async () => {
    const r = await asApp({}, async (c) => (await c.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)).rows[0]);
    assert.deepEqual(r, { rolsuper: false, rolbypassrls: false });
  });

  test('sans contexte, aucune donnée d\'école n\'est visible', async () => {
    await asApp({}, async (c) => {
      for (const t of ['tenants', 'memberships', 'roles', 'role_permissions', 'membership_roles', 'audit_log', 'users']) {
        const n = (await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
        assert.equal(n, 0, `${t} should be empty without context`);
      }
    });
  });

  test('l\'école A ne voit que ses propres lignes', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.deepEqual((await c.query(`SELECT id FROM tenants`)).rows.map((r) => r.id), [ids.ta]);
      for (const t of ['memberships', 'roles', 'role_permissions', 'membership_roles', 'audit_log']) {
        const foreign = (await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [ids.tb])).rows[0].n;
        assert.equal(foreign, 0, `${t}: rows of school B leaked`);
        const own = (await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [ids.ta])).rows[0].n;
        assert.ok(own > 0, `${t}: own rows should be visible`);
      }
      const emails = (await c.query(`SELECT email FROM users ORDER BY email`)).rows.map((r) => r.email);
      assert.deepEqual(emails, ['user-a@test.local']);
    });
  });

  test('l\'école A ne peut pas modifier les lignes de l\'école B (0 ligne touchée)', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.equal((await c.query(`UPDATE tenants SET name = 'pwned' WHERE id = $1`, [ids.tb])).rowCount, 0);
      assert.equal((await c.query(`UPDATE memberships SET status = 'disabled' WHERE tenant_id = $1`, [ids.tb])).rowCount, 0);
      assert.equal((await c.query(`UPDATE roles SET name = 'pwned' WHERE tenant_id = $1`, [ids.tb])).rowCount, 0);
      assert.equal((await c.query(`DELETE FROM membership_roles WHERE tenant_id = $1`, [ids.tb])).rowCount, 0);
      assert.equal((await c.query(`DELETE FROM role_permissions WHERE tenant_id = $1`, [ids.tb])).rowCount, 0);
    });
  });

  test('l\'école A ne peut pas insérer de données au nom de l\'école B', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`INSERT INTO roles(tenant_id, code, name) VALUES ($1, 'spy', 'Spy')`, [ids.tb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`INSERT INTO memberships(tenant_id, user_id) VALUES ($1, $2)`, [ids.tb, ids.ua]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`INSERT INTO audit_log(tenant_id, scope, action) VALUES ($1, 'tenant', 'forged')`, [ids.tb]));
    });
  });

  test('impossible de lier un rôle de B à une appartenance de A (clé étrangère composite)', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      // tenant_id = A satisfait la RLS, mais le rôle appartient à B : refus par la base.
      await expectPgError('23503', c.query(
        `INSERT INTO membership_roles(tenant_id, membership_id, role_id) VALUES ($1, $2, $3)`, [ids.ta, ids.ma, ids.rb]));
    });
  });

  test('une école ne peut pas changer son propre statut d\'abonnement', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`UPDATE tenants SET status = 'active' WHERE id = $1`, [ids.ta]));
    });
  });

  test('le périmètre « platform » est refusé à un utilisateur sans rôle plateforme', async () => {
    await asApp({ user: ids.ua, scope: 'platform' }, async (c) => {
      assert.equal((await c.query(`SELECT app_is_platform() AS p`)).rows[0].p, false);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM tenants`)).rows[0].n, 1, 'only own membership tenant visible');
      await expectPgError('42501', c.query(`INSERT INTO tenants(slug, name) VALUES ('rogue', 'Rogue')`));
    });
  });

  test('les colonnes secrètes des utilisateurs sont illisibles par erp_app', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`SELECT password_hash FROM users`));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`SELECT mfa_secret_enc FROM users`));
    });
  });

  test('le journal d\'audit est en ajout seul', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`UPDATE audit_log SET action = 'x'`));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`DELETE FROM audit_log`));
    });
    // Même le propriétaire du schéma ne peut pas réécrire l'historique.
    const o = ownerClient();
    await o.connect();
    await expectPgError('42501', o.query(`DELETE FROM audit_log`));
    await expectPgError('42501', o.query(`TRUNCATE audit_log`));
    await o.end();
  });

  test('les tentatives de connexion ne sont pas lisibles directement', async () => {
    await asApp({}, async (c) => {
      await expectPgError('42501', c.query(`SELECT * FROM login_attempts`));
    });
  });

  test('les sessions d\'un autre utilisateur sont invisibles', async () => {
    const o = ownerClient();
    await o.connect();
    await o.query(`INSERT INTO sessions(user_id, token_hash, expires_at) VALUES ($1, '\\x01', now() + interval '1 hour')`, [ids.ub]);
    await o.end();
    await asApp({ user: ids.ua, scope: 'user' }, async (c) => {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM sessions`)).rows[0].n, 0);
      assert.equal((await c.query(`UPDATE sessions SET revoked_at = now()`)).rowCount, 0);
    });
  });
});

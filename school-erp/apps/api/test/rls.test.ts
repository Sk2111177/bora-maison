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

describe('RLS — Phase 2 : années, classes, élèves, inscriptions', () => {
  const p2: Record<string, string> = {};

  before(async () => {
    const c = ownerClient();
    await c.connect();
    for (const s of ['a', 'b']) {
      const t = ids[`t${s}`];
      p2[`y${s}`] = (await c.query(`INSERT INTO academic_years(tenant_id, name, starts_on, ends_on, is_current) VALUES ($1, '2025-2026', '2025-09-01', '2026-07-02', true) RETURNING id`, [t])).rows[0].id;
      p2[`l${s}`] = (await c.query(`INSERT INTO levels(tenant_id, code, name, cycle) VALUES ($1, 'P1', '1re primaire', 'primaire') RETURNING id`, [t])).rows[0].id;
      p2[`c${s}`] = (await c.query(`INSERT INTO classes(tenant_id, academic_year_id, level_id, name) VALUES ($1, $2, $3, '1re A') RETURNING id`, [t, p2[`y${s}`], p2[`l${s}`]])).rows[0].id;
      p2[`s${s}`] = (await c.query(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, '2025-00001', $2, 'Test', 'F') RETURNING id`, [t, `ELEVE_${s.toUpperCase()}`])).rows[0].id;
      p2[`g${s}`] = (await c.query(`INSERT INTO guardians(tenant_id, full_name) VALUES ($1, $2) RETURNING id`, [t, `Parent ${s}`])).rows[0].id;
      await c.query(`INSERT INTO student_guardians(tenant_id, student_id, guardian_id, relationship) VALUES ($1, $2, $3, 'mere')`, [t, p2[`s${s}`], p2[`g${s}`]]);
      p2[`e${s}`] = (await c.query(`INSERT INTO enrollments(tenant_id, student_id, academic_year_id, class_id) VALUES ($1, $2, $3, $4) RETURNING id`, [t, p2[`s${s}`], p2[`y${s}`], p2[`c${s}`]])).rows[0].id;
      await c.query(`INSERT INTO enrollment_events(tenant_id, enrollment_id, event) VALUES ($1, $2, 'enrolled')`, [t, p2[`e${s}`]]);
    }
    await c.end();
  });

  const TABLES = ['academic_years', 'levels', 'classes', 'students', 'guardians', 'student_guardians', 'enrollments', 'enrollment_events'];

  test('chaque école ne voit que ses années, classes, élèves, responsables et inscriptions', async () => {
    await asApp({}, async (c) => {
      for (const t of TABLES) assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, `${t} visible without context`);
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      for (const t of TABLES) {
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [ids.tb])).rows[0].n, 0, `${t}: rows of B leaked`);
        assert.ok((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n > 0, `${t}: own rows hidden`);
      }
      assert.deepEqual((await c.query(`SELECT last_name FROM students`)).rows.map((r) => r.last_name), ['ELEVE_A']);
    });
  });

  test('A ne peut ni modifier ni écrire dans les données de B', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.equal((await c.query(`UPDATE students SET first_name = 'Pirate' WHERE id = $1`, [p2.sb])).rowCount, 0);
      assert.equal((await c.query(`UPDATE enrollments SET class_id = $2 WHERE id = $1`, [p2.eb, p2.ca])).rowCount, 0);
      assert.equal((await c.query(`DELETE FROM student_guardians WHERE student_id = $1`, [p2.sb])).rowCount, 0);
      await expectPgError('42501', c.query(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, 'X-1', 'INTRUS', 'X', 'M')`, [ids.tb]));
    });
  });

  test('clés composites : impossible de mélanger les objets de deux écoles', async () => {
    // Élève de B inscrit dans une classe de A, sous l'identité de A.
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(
        `INSERT INTO enrollments(tenant_id, student_id, academic_year_id, class_id) VALUES ($1, $2, $3, $4)`, [ids.ta, p2.sb, p2.ya, p2.ca]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(
        `INSERT INTO classes(tenant_id, academic_year_id, level_id, name) VALUES ($1, $2, $3, 'Mix')`, [ids.ta, p2.ya, p2.lb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(
        `INSERT INTO student_guardians(tenant_id, student_id, guardian_id, relationship) VALUES ($1, $2, $3, 'pere')`, [ids.ta, p2.sa, p2.gb]));
    });
  });

  test('l\'année d\'une inscription doit être celle de sa classe', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const y2 = (await c.query(`INSERT INTO academic_years(tenant_id, name, starts_on, ends_on) VALUES ($1, '2026-2027', '2026-09-01', '2027-07-02') RETURNING id`, [ids.ta])).rows[0].id;
      const s2 = (await c.query(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, '2025-00002', 'DEUX', 'D', 'M') RETURNING id`, [ids.ta])).rows[0].id;
      await expectPgError('23503', c.query(
        `INSERT INTO enrollments(tenant_id, student_id, academic_year_id, class_id) VALUES ($1, $2, $3, $4)`, [ids.ta, s2, y2, p2.ca]));
    });
  });

  test('pas de suppression d\'élève ni d\'inscription ; historique en ajout seul', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`DELETE FROM students WHERE id = $1`, [p2.sa]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`DELETE FROM enrollments WHERE id = $1`, [p2.ea]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`UPDATE enrollment_events SET event = 'cancelled'`));
    });
  });

  test('une inscription ne change ni d\'élève ni d\'année ; une année clôturée est verrouillée', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const s2 = (await c.query(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, '2025-00003', 'TROIS', 'T', 'M') RETURNING id`, [ids.ta])).rows[0].id;
      await assert.rejects(c.query(`UPDATE enrollments SET student_id = $2 WHERE id = $1`, [p2.ea, s2]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(`UPDATE enrollments SET status = 'completed' WHERE id = $1`, [p2.ea]);
      await c.query(`UPDATE academic_years SET status = 'closed', is_current = false WHERE id = $1`, [p2.ya]);
      await expectPgError('23514', c.query(`UPDATE classes SET room = 'X' WHERE id = $1`, [p2.ca]));
    });
  });

  test('deux années qui se chevauchent sont refusées par la base', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23P01', c.query(
        `INSERT INTO academic_years(tenant_id, name, starts_on, ends_on) VALUES ($1, 'Chevauche', '2026-01-01', '2026-12-31')`, [ids.ta]));
    });
  });

  test('sections : isolées par école et non rattachables à une classe d\'une autre école', async () => {
    const secB = await asApp({ tenant: ids.tb, user: ids.ub }, async (c) => {
      const id = (await c.query(`INSERT INTO sections(tenant_id, code, name) VALUES ($1, 'SC', 'Scientifique') RETURNING id`, [ids.tb])).rows[0].id;
      await c.query('COMMIT');
      return id;
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM sections`)).rows[0].n, 0);
      assert.equal((await c.query(`UPDATE sections SET name = 'Piratée' WHERE id = $1`, [secB])).rowCount, 0);
      await expectPgError('42501', c.query(`DELETE FROM sections WHERE id = $1`, [secB]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const y = (await c.query(`INSERT INTO academic_years(tenant_id, name, starts_on, ends_on) VALUES ($1, '2030-2031', '2030-09-01', '2031-07-02') RETURNING id`, [ids.ta])).rows[0].id;
      await expectPgError('23503', c.query(
        `INSERT INTO classes(tenant_id, academic_year_id, level_id, section_id, division, name) VALUES ($1, $2, $3, $4, 'A', 'Mix')`, [ids.ta, y, p2.la, secB]));
    });
  });

  test('deux classes d\'un même niveau et d\'une même section ne partagent pas une lettre', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const y = (await c.query(`INSERT INTO academic_years(tenant_id, name, starts_on, ends_on) VALUES ($1, '2031-2032', '2031-09-01', '2032-07-02') RETURNING id`, [ids.ta])).rows[0].id;
      await c.query(`INSERT INTO classes(tenant_id, academic_year_id, level_id, division, name) VALUES ($1, $2, $3, 'A', 'X A')`, [ids.ta, y, p2.la]);
      await expectPgError('23505', c.query(`INSERT INTO classes(tenant_id, academic_year_id, level_id, division, name) VALUES ($1, $2, $3, 'A', 'Autre nom')`, [ids.ta, y, p2.la]));
    });
  });

  test('les compteurs de matricules sont propres à chaque école', async () => {
    const na = await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => (await c.query(`SELECT app_next_counter('matricule:2025') AS n`)).rows[0].n);
    const nb = await asApp({ tenant: ids.tb, user: ids.ub }, async (c) => (await c.query(`SELECT app_next_counter('matricule:2025') AS n`)).rows[0].n);
    assert.equal(String(na), '1');
    assert.equal(String(nb), '1');
  });
});

describe('RLS — Phase 3 : taux, frais, paiements', () => {
  const p3: Record<string, string> = {};

  before(async () => {
    const c = ownerClient();
    await c.connect();
    try {
    for (const s of ['a', 'b']) {
      const t = ids[`t${s}`];
      const st = (await c.query(`SELECT id FROM students WHERE tenant_id = $1 LIMIT 1`, [t])).rows[0].id;
      p3[`s${s}`] = st;
      p3[`r${s}`] = (await c.query(`INSERT INTO exchange_rates(tenant_id, rate_date, rate, source, created_by) VALUES ($1, '2025-10-01', 2800, 'BCC', $2) RETURNING id`, [t, ids[`u${s}`]])).rows[0].id;
      p3[`ft${s}`] = (await c.query(`INSERT INTO fee_types(tenant_id, code, name) VALUES ($1, 'MINERVAL', 'Minerval') RETURNING id`, [t])).rows[0].id;
      p3[`ch${s}`] = (await c.query(`INSERT INTO student_charges(tenant_id, student_id, fee_type_id, label, amount, currency) VALUES ($1, $2, $3, 'Minerval', 100, 'USD') RETURNING id`, [t, st, p3[`ft${s}`]])).rows[0].id;
      await c.query('BEGIN');
      p3[`p${s}`] = (await c.query(
        `INSERT INTO payments(tenant_id, receipt_no, student_id, paid_on, amount, currency, method, reference_currency, amount_reference, verify_token, created_by)
         VALUES ($1, '2025-000001', $2, '2025-10-01', 40, 'USD', 'cash', 'USD', 40, $3, $4) RETURNING id`,
        [t, st, `token-${s}-xxxxxxxxxxxxxxxxxxxx`, ids[`u${s}`]])).rows[0].id;
      await c.query(`INSERT INTO payment_allocations(tenant_id, payment_id, charge_id, amount, applied_amount) VALUES ($1, $2, $3, 40, 40)`, [t, p3[`p${s}`], p3[`ch${s}`]]);
      // Phase 4 : tout paiement a son écriture (contrôlé par la base).
      await c.query(`SELECT app_seed_tenant_accounts($1)`, [t]);
      await c.query(`SELECT acc_post_payment($1)`, [p3[`p${s}`]]);
      await c.query('COMMIT');
    }
    } finally {
      await c.end();
    }
  });

  const TABLES = ['exchange_rates', 'fee_types', 'student_charges', 'payments', 'payment_allocations', 'charge_balances'];

  test('chaque école ne voit que ses taux, frais et paiements (vue des soldes comprise)', async () => {
    await asApp({}, async (c) => {
      for (const t of TABLES) assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, `${t} visible without context`);
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      for (const t of TABLES) {
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [ids.tb])).rows[0].n, 0, `${t}: rows of B leaked`);
        assert.ok((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n > 0, `${t}: own rows hidden`);
      }
      assert.equal((await c.query(`SELECT balance::text AS b FROM charge_balances WHERE charge_id = $1`, [p3.cha])).rows[0].b, '60.00');
    });
  });

  test('impossible d\'encaisser sur un élève ou un frais d\'une autre école', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(
        `INSERT INTO payments(tenant_id, receipt_no, student_id, paid_on, amount, currency, method, reference_currency, amount_reference, verify_token, created_by)
         VALUES ($1, '2025-000009', $2, '2025-10-01', 1, 'USD', 'cash', 'USD', 1, 'zzzzzzzzzzzzzzzzzzzzzzzz', $3)`, [ids.tb, p3.sb, ids.ua]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(
        `INSERT INTO payment_allocations(tenant_id, payment_id, charge_id, amount, applied_amount) VALUES ($1, $2, $3, 1, 1)`, [ids.ta, p3.pa, p3.chb]));
    });
  });

  test('aucune suppression possible ; un paiement ne se modifie pas', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      for (const t of ['exchange_rates', 'student_charges', 'payments', 'payment_allocations', 'charge_reductions', 'fee_schedules', 'fee_types']) {
        await c.query('SAVEPOINT s');
        await expectPgError('42501', c.query(`DELETE FROM ${t}`));
        await c.query('ROLLBACK TO SAVEPOINT s');
      }
      await expectPgError('42501', c.query(`UPDATE payments SET amount = 1 WHERE id = $1`, [p3.pa]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`UPDATE exchange_rates SET rate = 1 WHERE id = $1`, [p3.ra]));
    });
  });

  test('vérification publique : par jeton uniquement, sans contexte d\'école', async () => {
    await asApp({ scope: 'public' }, async (c) => {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM payments`)).rows[0].n, 0);
      const r = (await c.query(`SELECT * FROM public_verify_receipt('token-b-xxxxxxxxxxxxxxxxxxxx')`)).rows;
      assert.equal(r.length, 1);
      assert.equal(r[0].student, 'E. Test');
      assert.equal((await c.query(`SELECT * FROM public_verify_receipt('token')`)).rows.length, 0);
    });
  });
});

describe('RLS — Phase 4 : comptabilité', () => {
  const p4: Record<string, string> = {};

  before(async () => {
    const c = ownerClient();
    await c.connect();
    try {
      for (const s of ['a', 'b']) {
        const t = ids[`t${s}`];
        const acc = async (code: string) => (await c.query(`SELECT id FROM ledger_accounts WHERE tenant_id = $1 AND code = $2`, [t, code])).rows[0].id;
        p4[`cash${s}`] = await acc('5711');
        p4[`cashCdf${s}`] = await acc('5712');
        p4[`exp${s}`] = await acc('6047');
        p4[`e${s}`] = (await c.query(`SELECT id FROM journal_entries WHERE tenant_id = $1 AND source_type = 'payment' LIMIT 1`, [t])).rows[0].id;
      }
    } finally {
      await c.end();
    }
  });

  const TABLES = ['ledger_accounts', 'accounting_settings', 'journal_entries', 'journal_lines', 'expenses', 'treasury_transfers', 'cash_counts'];

  test('chaque école ne voit que son plan comptable et ses écritures', async () => {
    for (const s of ['a', 'b']) {
      await asApp({ tenant: ids[`t${s}`], user: ids[`u${s}`] }, async (c) => {
        for (const t of TABLES) {
          const r = (await c.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE tenant_id <> $1)::int AS other FROM ${t}`, [ids[`t${s}`]])).rows[0];
          assert.equal(r.other, 0, `${t} : aucune ligne d'une autre école`);
        }
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM ledger_accounts`)).rows[0].n, 39);
      });
    }
    await asApp({ scope: 'public' }, async (c) => {
      for (const t of TABLES) assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, `${t} sans contexte`);
    });
  });

  test("impossible d'écrire dans la comptabilité d'une autre école ou d'utiliser ses comptes", async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(
        `INSERT INTO ledger_accounts(tenant_id, code, name, kind) VALUES ($1, '6999', 'Intrus', 'expense')`, [ids.tb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      // Ligne de A sur un compte de B : clé étrangère composite (compte invisible).
      await expectPgError('23503', c.query(
        `INSERT INTO journal_lines(tenant_id, entry_id, line_no, account_id, debit, currency, debit_base) VALUES ($1, $2, 9, $3, 1, 'USD', 1)`,
        [ids.ta, p4.ea, p4.cashb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`SELECT acc_create_entry($1, '2025-10-02', 'OD', 'Intrus', 'manual', NULL, NULL, NULL, $2, $3::jsonb)`,
        [ids.tb, ids.ua, JSON.stringify([{ account_id: p4.expb, debit: 1, currency: 'USD', debit_base: 1 }, { account_id: p4.cashb, credit: 1, currency: 'USD', credit_base: 1 }])]));
    });
  });

  test('écritures en ajout seul : ni modification ni suppression', async () => {
    for (const sql of [`UPDATE journal_entries SET label = 'x' WHERE id = $1`, `DELETE FROM journal_entries WHERE id = $1`,
      `UPDATE journal_lines SET debit = debit + 1 WHERE entry_id = $1`, `DELETE FROM journal_lines WHERE entry_id = $1`]) {
      await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
        await expectPgError('42501', c.query(sql, [p4.ea]));
      });
    }
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`UPDATE ledger_accounts SET currency = 'CDF' WHERE id = $1`, [p4.casha]));
    });
  });

  test('une écriture déséquilibrée est refusée par la base', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(`SELECT acc_create_entry($1, '2025-10-02', 'OD', 'Bancale', 'manual', NULL, NULL, NULL, $2, $3::jsonb)`,
        [ids.ta, ids.ua, JSON.stringify([{ account_id: p4.expa, debit: 10, currency: 'USD', debit_base: 10 }, { account_id: p4.casha, credit: 9, currency: 'USD', credit_base: 9 }])]);
      await assert.rejects(c.query('SET CONSTRAINTS ALL IMMEDIATE'), (e: any) => e.hint === 'UNBALANCED');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      // Une seule ligne : refusée aussi.
      await c.query(`INSERT INTO journal_entries(tenant_id, entry_no, entry_date, journal, label, base_currency, source_type) VALUES ($1, '2025-999999', '2025-10-02', 'OD', 'Vide', 'USD', 'manual')`, [ids.ta]);
      await assert.rejects(c.query('SET CONSTRAINTS ALL IMMEDIATE'), (e: any) => e.hint === 'UNBALANCED');
    });
  });

  test('une caisse USD ne reçoit pas de ligne en CDF ; contre-valeur obligatoire', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await assert.rejects(c.query(`SELECT acc_create_entry($1, '2025-10-02', 'OD', 'Devise', 'manual', NULL, NULL, NULL, $2, $3::jsonb)`,
        [ids.ta, ids.ua, JSON.stringify([{ account_id: p4.casha, debit: 2800, currency: 'CDF', fx: 2800, debit_base: 1 }, { account_id: p4.expa, credit: 1, currency: 'USD', credit_base: 1 }])]),
      (e: any) => e.hint === 'CURRENCY_MISMATCH');
    });
  });

  test('un paiement sans écriture est refusé à la validation de la transaction', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(
        `INSERT INTO payments(tenant_id, receipt_no, student_id, paid_on, amount, currency, method, reference_currency, amount_reference, verify_token, created_by)
         VALUES ($1, '2025-000077', (SELECT id FROM students LIMIT 1), '2025-10-01', 1, 'USD', 'cash', 'USD', 1, 'nopost-xxxxxxxxxxxxxxxxxxxx', $2)`, [ids.ta, ids.ua]);
      await assert.rejects(c.query('SET CONSTRAINTS ALL IMMEDIATE'), (e: any) => e.hint === 'NOT_POSTED');
    });
  });

  test('période clôturée : aucune écriture datée de cette période', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(`UPDATE accounting_settings SET locked_until = '2025-12-31'`);
      await assert.rejects(c.query(`SELECT acc_create_entry($1, '2025-10-02', 'OD', 'Tardive', 'manual', NULL, NULL, NULL, $2, $3::jsonb)`,
        [ids.ta, ids.ua, JSON.stringify([{ account_id: p4.expa, debit: 1, currency: 'USD', debit_base: 1 }, { account_id: p4.casha, credit: 1, currency: 'USD', credit_base: 1 }])]),
      (e: any) => e.hint === 'PERIOD_LOCKED');
    });
  });
});

describe('RLS — Phase 5 : personnel et paie', () => {
  const p5: Record<string, string> = {};

  before(async () => {
    const c = ownerClient();
    await c.connect();
    try {
      for (const s of ['a', 'b']) {
        const t = ids[`t${s}`];
        p5[`e${s}`] = (await c.query(
          `INSERT INTO employees(tenant_id, employee_no, last_name, gender, job_title, department, contract_type, hire_date, pay_currency)
           VALUES ($1, 'EMP0001', 'Agent ${s}', 'F', 'Enseignante', 'teaching', 'cdi', '2024-09-01', 'USD') RETURNING id`, [t])).rows[0].id;
        p5[`c${s}`] = (await c.query(
          `INSERT INTO employee_pay_components(tenant_id, employee_id, code, label, kind, amount, currency, effective_from)
           VALUES ($1, $2, 'BASE', 'Base', 'earning', 400, 'USD', '2024-09-01') RETURNING id`, [t, p5[`e${s}`]])).rows[0].id;
        p5[`r${s}`] = (await c.query(
          `INSERT INTO payroll_runs(tenant_id, period, label, created_by) VALUES ($1, '2025-01-01', 'Paie janvier', $2) RETURNING id`,
          [t, ids[`u${s}`]])).rows[0].id;
        p5[`s${s}`] = (await c.query(
          `INSERT INTO payslips(tenant_id, run_id, employee_id, currency, worked_days, period_days, gross, contributable, deductions, net, employer_cost, snapshot)
           VALUES ($1, $2, $3, 'USD', 31, 31, 400, 400, 0, 400, 0, '{}') RETURNING id`, [t, p5[`r${s}`], p5[`e${s}`]])).rows[0].id;
        p5[`sal${s}`] = (await c.query(`SELECT id FROM ledger_accounts WHERE tenant_id = $1 AND code = '6611'`, [t])).rows[0].id;
        await c.query(
          `INSERT INTO payslip_lines(tenant_id, payslip_id, line_no, kind, source, code, label, amount, account_id)
           VALUES ($1, $2, 1, 'earning', 'component', 'BASE', 'Base', 400, $3)`, [t, p5[`s${s}`], p5[`sal${s}`]]);
      }
    } finally {
      await c.end();
    }
  });

  const TABLES = ['employees', 'employee_pay_components', 'payroll_rules', 'salary_advances', 'payroll_runs', 'payslips', 'payslip_lines',
    'payroll_adjustments', 'payroll_payments', 'payroll_payment_items'];

  test('chaque école ne voit que son personnel et ses paies', async () => {
    for (const s of ['a', 'b']) {
      await asApp({ tenant: ids[`t${s}`], user: ids[`u${s}`] }, async (c) => {
        for (const t of TABLES) {
          const r = (await c.query(`SELECT count(*) FILTER (WHERE tenant_id <> $1)::int AS other FROM ${t}`, [ids[`t${s}`]])).rows[0];
          assert.equal(r.other, 0, `${t} : aucune ligne d'une autre école`);
        }
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM employees`)).rows[0].n, 1);
      });
    }
    await asApp({ scope: 'public' }, async (c) => {
      for (const t of TABLES) assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, `${t} sans contexte`);
    });
  });

  test("impossible d'écrire chez une autre école ou de viser ses salariés", async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(
        `INSERT INTO employees(tenant_id, employee_no, last_name, gender, job_title, department, contract_type, hire_date, pay_currency)
         VALUES ($1, 'EMP0099', 'Intrus', 'M', 'Gardien', 'support', 'cdi', '2024-09-01', 'USD')`, [ids.tb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(
        `INSERT INTO employee_pay_components(tenant_id, employee_id, code, label, kind, amount, currency, effective_from)
         VALUES ($1, $2, 'PRIME', 'Prime', 'earning', 1, 'USD', '2024-09-01')`, [ids.ta, p5.eb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.equal((await c.query(`UPDATE employees SET job_title = 'x' WHERE id = $1`, [p5.eb])).rowCount, 0);
    });
  });

  test('éléments de salaire : jamais modifiés, jamais chevauchants, dans la devise de paie', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`UPDATE employee_pay_components SET amount = 9999 WHERE id = $1`, [p5.ca]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23P01', c.query(
        `INSERT INTO employee_pay_components(tenant_id, employee_id, code, label, kind, amount, currency, effective_from)
         VALUES ($1, $2, 'BASE', 'Base bis', 'earning', 500, 'USD', '2025-01-01')`, [ids.ta, p5.ea]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await assert.rejects(c.query(
        `INSERT INTO employee_pay_components(tenant_id, employee_id, code, label, kind, amount, currency, effective_from)
         VALUES ($1, $2, 'PRIME', 'Prime', 'earning', 1000, 'CDF', '2024-09-01')`, [ids.ta, p5.ea]), (e: any) => e.hint === 'CURRENCY_MISMATCH');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await assert.rejects(c.query(`UPDATE employees SET pay_currency = 'CDF' WHERE id = $1`, [p5.ea]), (e: any) => e.hint === 'PAY_CURRENCY_LOCKED');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23514', c.query(`UPDATE employees SET status = 'left' WHERE id = $1`, [p5.ea]));
    });
  });

  test('paie : validée par une autre personne, avec son écriture ; bulletins figés ensuite', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23514', c.query(
        `UPDATE payroll_runs SET status = 'validated', validated_by = created_by, validated_at = now(), entry_date = '2025-01-31' WHERE id = $1`, [p5.ra]));
    });
    const other = await (async () => {
      const c = ownerClient();
      await c.connect();
      try {
        return (await c.query(`INSERT INTO users(email, full_name, password_hash) VALUES ('valid-a@test.local', 'Validateur', 'x') RETURNING id`)).rows[0].id;
      } finally {
        await c.end();
      }
    })();
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(`UPDATE payroll_runs SET status = 'validated', validated_by = $2, validated_at = now(), entry_date = '2025-01-31' WHERE id = $1`, [p5.ra, other]);
      await assert.rejects(c.query('SET CONSTRAINTS ALL IMMEDIATE'), (e: any) => e.hint === 'NOT_POSTED');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(`UPDATE payslips SET gross = 500, net = 500 WHERE id = $1`, [p5.sa]);
      await c.query(`UPDATE payroll_runs SET status = 'validated', validated_by = $2, validated_at = now(), entry_date = '2025-01-31' WHERE id = $1`, [p5.ra, other]);
      await assert.rejects(c.query('SET CONSTRAINTS ALL IMMEDIATE'), (e: any) => e.hint === 'PAYSLIP_INCONSISTENT');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      // Une paie validée (avec écriture) n'accepte plus de modification de bulletin.
      await c.query(`SELECT acc_create_entry($1, '2025-01-31', 'PA', 'Paie janvier', 'payroll', $2, NULL, NULL, $3, $4::jsonb)`,
        [ids.ta, p5.ra, ids.ua, JSON.stringify([{ account_id: p5.sala, debit: 400, currency: 'USD', debit_base: 400 },
          { account_id: (await c.query(`SELECT id FROM ledger_accounts WHERE code = '421'`)).rows[0].id, credit: 400, currency: 'USD', credit_base: 400 }])]);
      await c.query(`UPDATE payroll_runs SET status = 'validated', validated_by = $2, validated_at = now(), entry_date = '2025-01-31' WHERE id = $1`, [p5.ra, other]);
      await c.query('SET CONSTRAINTS ALL IMMEDIATE');
      await expectPgError('42501', c.query(`UPDATE payslips SET net = net WHERE id = $1`, [p5.sa]));
    });
  });

  test('une seule paie active par mois', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23505', c.query(`INSERT INTO payroll_runs(tenant_id, period, label, created_by) VALUES ($1, '2025-01-01', 'Doublon', $2)`, [ids.ta, ids.ua]));
    });
  });
});

describe('RLS — Phase 6 : pédagogie et bulletins', () => {
  const p6: Record<string, string> = {};

  before(async () => {
    const c = ownerClient();
    await c.connect();
    try {
      for (const s of ['a', 'b']) {
        const t = ids[`t${s}`];
        const q = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows[0]?.id as string;
        p6[`y${s}`] = await q(`INSERT INTO academic_years(tenant_id, name, starts_on, ends_on) VALUES ($1, '2023-2024', '2023-09-01', '2024-07-02') RETURNING id`, [t]);
        p6[`l${s}`] = await q(`INSERT INTO levels(tenant_id, code, name, cycle) VALUES ($1, 'P6', '6e primaire', 'primaire') RETURNING id`, [t]);
        p6[`sch${s}`] = await q(`INSERT INTO grading_schemes(tenant_id, academic_year_id, name) VALUES ($1, $2, 'Trimestres') RETURNING id`, [t, p6[`y${s}`]]);
        p6[`p${s}`] = await q(`INSERT INTO evaluation_periods(tenant_id, scheme_id, code, name, kind, term_no, sort_order, status)
                               VALUES ($1, $2, 'P1', '1re période', 'period', 1, 1, 'open') RETURNING id`, [t, p6[`sch${s}`]]);
        p6[`c${s}`] = await q(`INSERT INTO classes(tenant_id, academic_year_id, level_id, name, grading_scheme_id) VALUES ($1, $2, $3, '6e A', $4) RETURNING id`,
          [t, p6[`y${s}`], p6[`l${s}`], p6[`sch${s}`]]);
        p6[`st${s}`] = await q(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, '2023-00001', 'SIXIEME', 'Test', 'M') RETURNING id`, [t]);
        p6[`e${s}`] = await q(`INSERT INTO enrollments(tenant_id, student_id, academic_year_id, class_id) VALUES ($1, $2, $3, $4) RETURNING id`,
          [t, p6[`st${s}`], p6[`y${s}`], p6[`c${s}`]]);
        p6[`subj${s}`] = await q(`INSERT INTO subjects(tenant_id, code, name) VALUES ($1, 'MATH', 'Mathématiques') RETURNING id`, [t]);
        p6[`cc${s}`] = await q(`INSERT INTO class_courses(tenant_id, academic_year_id, class_id, subject_id, max_period, max_exam)
                                VALUES ($1, $2, $3, $4, 10, 20) RETURNING id`, [t, p6[`y${s}`], p6[`c${s}`], p6[`subj${s}`]]);
        p6[`gs${s}`] = await q(`INSERT INTO grade_sheets(tenant_id, class_course_id, period_id) VALUES ($1, $2, $3) RETURNING id`, [t, p6[`cc${s}`], p6[`p${s}`]]);
        await c.query(`INSERT INTO grades(tenant_id, sheet_id, enrollment_id, score) VALUES ($1, $2, $3, 7.5)`, [t, p6[`gs${s}`], p6[`e${s}`]]);
        await c.query(`INSERT INTO conduct_marks(tenant_id, enrollment_id, period_id, conduct) VALUES ($1, $2, $3, 'B')`, [t, p6[`e${s}`], p6[`p${s}`]]);
      }
      // Fiche de A : remise puis validée par une autre personne.
      await c.query(`UPDATE grade_sheets SET status = 'submitted', submitted_by = $2, submitted_at = now() WHERE id = $1`, [p6.gsa, ids.ua]);
      await c.query(`UPDATE grade_sheets SET status = 'validated', validated_by = $2, validated_at = now() WHERE id = $1`, [p6.gsa, ids.ub]);
    } finally {
      await c.end();
    }
  });

  const TABLES = ['subjects', 'grading_schemes', 'evaluation_periods', 'class_courses', 'grade_sheets', 'grades', 'grade_history',
    'conduct_marks', 'report_publications'];

  test('chaque école ne voit que ses cours, cotes et bulletins', async () => {
    for (const s of ['a', 'b']) {
      await asApp({ tenant: ids[`t${s}`], user: ids[`u${s}`] }, async (c) => {
        for (const t of TABLES) {
          const r = (await c.query(`SELECT count(*) FILTER (WHERE tenant_id <> $1)::int AS other FROM ${t}`, [ids[`t${s}`]])).rows[0];
          assert.equal(r.other, 0, `${t} : aucune ligne d'une autre école`);
        }
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM grades`)).rows[0].n, 1);
      });
    }
    await asApp({ scope: 'public' }, async (c) => {
      for (const t of TABLES) assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, `${t} sans contexte`);
    });
  });

  test("impossible d'écrire chez une autre école ou de viser ses objets", async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`INSERT INTO subjects(tenant_id, code, name) VALUES ($1, 'PIRATE', 'Pirate')`, [ids.tb]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(
        `INSERT INTO class_courses(tenant_id, academic_year_id, class_id, subject_id, max_period, max_exam) VALUES ($1, $2, $3, $4, 10, 20)`,
        [ids.ta, p6.yb, p6.cb, p6.subja]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('23503', c.query(`INSERT INTO grades(tenant_id, sheet_id, enrollment_id, score) VALUES ($1, $2, $3, 5)`, [ids.ta, p6.gsb, p6.ea]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.equal((await c.query(`UPDATE grades SET score = 10 WHERE sheet_id = $1`, [p6.gsb])).rowCount, 0);
      assert.equal((await c.query(`UPDATE report_publications SET status = 'cancelled' WHERE tenant_id = $1`, [ids.tb])).rowCount, 0);
    });
  });

  test('fiche validée : cotes figées, jamais supprimées, historique en ajout seul', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await assert.rejects(c.query(`UPDATE grades SET score = 9 WHERE sheet_id = $1`, [p6.gsa]), (e: any) => e.hint === 'SHEET_LOCKED');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`DELETE FROM grades WHERE sheet_id = $1`, [p6.gsa]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.ok((await c.query(`SELECT count(*)::int AS n FROM grade_history WHERE sheet_id = $1`, [p6.gsa])).rows[0].n >= 1);
      await expectPgError('42501', c.query(`UPDATE grade_history SET new_score = 10 WHERE sheet_id = $1`, [p6.gsa]));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await assert.rejects(c.query(`UPDATE grade_sheets SET status = 'draft', submitted_by = NULL, submitted_at = NULL, validated_by = NULL, validated_at = NULL WHERE id = $1`, [p6.gsa]),
        (e: any) => e.hint === 'REASON_REQUIRED');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await assert.rejects(c.query(`UPDATE class_courses SET max_period = 5 WHERE id = $1`, [p6.cca]), (e: any) => e.hint === 'GRADES_EXIST');
    });
  });

  test('cote au-delà du maximum et validation par soi-même refusées', async () => {
    await asApp({ tenant: ids.tb, user: ids.ub }, async (c) => {
      await assert.rejects(c.query(`UPDATE grades SET score = 10.5 WHERE sheet_id = $1`, [p6.gsb]), (e: any) => e.hint === 'SCORE_ABOVE_MAX');
    });
    await asApp({ tenant: ids.tb, user: ids.ub }, async (c) => {
      await c.query(`UPDATE grade_sheets SET status = 'submitted', submitted_by = $2, submitted_at = now() WHERE id = $1`, [p6.gsb, ids.ub]);
      await expectPgError('23514', c.query(`UPDATE grade_sheets SET status = 'validated', validated_by = $2, validated_at = now() WHERE id = $1`, [p6.gsb, ids.ub]));
    });
  });

  test('bulletin : publication seulement si tout est validé ; contenu publié immuable', async () => {
    await asApp({ tenant: ids.tb, user: ids.ub }, async (c) => {
      await assert.rejects(c.query(
        `INSERT INTO report_publications(tenant_id, academic_year_id, class_id, period_id, data, published_by) VALUES ($1, $2, $3, $4, '{}', $5)`,
        [ids.tb, p6.yb, p6.cb, p6.pb, ids.ub]), (e: any) => e.hint === 'NOT_READY');
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const id = (await c.query(
        `INSERT INTO report_publications(tenant_id, academic_year_id, class_id, period_id, data, published_by) VALUES ($1, $2, $3, $4, '{"v":1}', $5) RETURNING id`,
        [ids.ta, p6.ya, p6.ca, p6.pa, ids.ua])).rows[0].id;
      await c.query('SAVEPOINT s');
      await expectPgError('42501', c.query(`UPDATE report_publications SET data = '{"v":2}' WHERE id = $1`, [id]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expectPgError('42501', c.query(`DELETE FROM report_publications WHERE id = $1`, [id]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      // Une période couverte par un bulletin publié ne se rouvre pas et sa conduite ne change plus.
      await assert.rejects(c.query(
        `UPDATE grade_sheets SET status = 'draft', submitted_by = NULL, submitted_at = NULL, validated_by = NULL, validated_at = NULL, last_reason = 'Erreur' WHERE id = $1`,
        [p6.gsa]), (e: any) => e.hint === 'PUBLISHED');
      await c.query('ROLLBACK TO SAVEPOINT s');
      await assert.rejects(c.query(`UPDATE conduct_marks SET conduct = 'E' WHERE enrollment_id = $1`, [p6.ea]), (e: any) => e.hint === 'PUBLISHED');
    });
  });
});

describe('RLS — Phase 7 : parents, notifications, communiqués, stocks', () => {
  const p7: Record<string, string> = {};

  before(async () => {
    const c = ownerClient();
    await c.connect();
    try {
      const q = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows[0]?.id as string;
      // Un second membre de A (le parent), deux élèves dont un seul est son enfant.
      p7.uc = await q(`INSERT INTO users(email, full_name, password_hash) VALUES ('parent-a@test.local', 'Parent A', 'x') RETURNING id`, []);
      await c.query(`INSERT INTO memberships(tenant_id, user_id) VALUES ($1, $2)`, [ids.ta, p7.uc]);
      p7.s1 = await q(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, '2023-00701', 'ENFANT', 'Du parent', 'F') RETURNING id`, [ids.ta]);
      p7.s2 = await q(`INSERT INTO students(tenant_id, matricule, last_name, first_name, gender) VALUES ($1, '2023-00702', 'AUTRE', 'Famille', 'M') RETURNING id`, [ids.ta]);
      p7.g = await q(`INSERT INTO guardians(tenant_id, full_name, user_id) VALUES ($1, 'Parent A', $2) RETURNING id`, [ids.ta, p7.uc]);
      await c.query(`INSERT INTO student_guardians(tenant_id, student_id, guardian_id, relationship) VALUES ($1, $2, $3, 'mere')`, [ids.ta, p7.s1, p7.g]);
      for (const s of ['a', 'b']) {
        p7[`item${s}`] = await q(`INSERT INTO stock_items(tenant_id, code, name, unit, min_qty) VALUES ($1, 'CRAIE', 'Craie', 'boîte', 2) RETURNING id`, [ids[`t${s}`]]);
        await c.query(`INSERT INTO notifications(tenant_id, user_id, kind, title) VALUES ($1, $2, 'announcement', 'Pour le membre')`, [ids[`t${s}`], ids[`u${s}`]]);
      }
      await c.query(`INSERT INTO notifications(tenant_id, user_id, kind, title) VALUES ($1, $2, 'payment', 'Pour le parent')`, [ids.ta, p7.uc]);
    } finally {
      await c.end();
    }
  });

  test('chaque école ne voit que ses communiqués, stocks et inventaires', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await c.query(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, created_by) VALUES ($1, $2, current_date, 'in', 'purchase', 5, 0, $3)`,
        [ids.ta, p7.itema, ids.ua]);
      for (const t of ['announcements', 'stock_items', 'stock_counts', 'stock_count_lines', 'stock_movements', 'notifications']) {
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id <> $1`, [ids.ta])).rows[0].n, 0, t);
      }
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM stock_items`)).rows[0].n, 1);
      await c.query('SAVEPOINT s');
      await expectPgError('42501', c.query(`INSERT INTO stock_items(tenant_id, code, name, unit) VALUES ($1, 'PIRATE', 'Pirate', 'u')`, [ids.tb]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      // Mouvement sur l'article d'une autre école : invisible, la clé composite refuse.
      await expectPgError('23503', c.query(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, created_by) VALUES ($1, $2, current_date, 'in', 'purchase', 5, 0, $3)`,
        [ids.ta, p7.itemb, ids.ua]));
    });
    await asApp({ scope: 'public' }, async (c) => {
      for (const t of ['announcements', 'stock_items', 'stock_movements', 'notifications']) {
        assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, `${t} sans contexte`);
      }
    });
  });

  test('notifications : lisibles et modifiables par leur seul destinataire', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.deepEqual((await c.query(`SELECT title FROM notifications`)).rows.map((r) => r.title), ['Pour le membre']);
      assert.equal((await c.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1`, [p7.uc])).rowCount, 0);
      await expectPgError('42501', c.query(`UPDATE notifications SET title = 'Modifié'`));
    });
    await asApp({ tenant: ids.ta, user: p7.uc }, async (c) => {
      assert.deepEqual((await c.query(`SELECT title FROM notifications`)).rows.map((r) => r.title), ['Pour le parent']);
      await expectPgError('42501', c.query(`DELETE FROM notifications`));
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      await expectPgError('42501', c.query(`INSERT INTO notifications(tenant_id, user_id, kind, title) VALUES ($1, $2, 'payment', 'Intrus')`, [ids.tb, ids.ub]));
    });
  });

  test('espace parent : app_my_students() ne renvoie que les enfants du compte connecté', async () => {
    await asApp({ tenant: ids.ta, user: p7.uc }, async (c) => {
      assert.deepEqual((await c.query(`SELECT * FROM app_my_students()`)).rows.map((r) => r.app_my_students), [p7.s1]);
    });
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM app_my_students()`)).rows[0].n, 0);
    });
    await asApp({ tenant: ids.tb, user: p7.uc }, async (c) => {
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM app_my_students()`)).rows[0].n, 0, 'rien dans une autre école');
    });
  });

  test('stock : jamais négatif, mouvements en ajout seul, annulation et inventaire par une autre personne', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const ins = (sql: string, p: unknown[]) => c.query(sql, p);
      const e = (await ins(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, created_by)
                            VALUES ($1, $2, current_date, 'in', 'purchase', 5, 0, $3) RETURNING id, qty_after::text`, [ids.ta, p7.itema, ids.ua])).rows[0];
      assert.equal(e.qty_after, '5.000', 'solde calculé par la base, pas par le client');
      await c.query('SAVEPOINT s');
      await assert.rejects(ins(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, party, created_by)
                                VALUES ($1, $2, current_date, 'out', 'issue', -6, 0, 'Classe', $3)`, [ids.ta, p7.itema, ids.ua]), (x: any) => x.hint === 'STOCK_INSUFFICIENT');
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expectPgError('42501', c.query(`UPDATE stock_movements SET qty = 50 WHERE id = $1`, [e.id]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expectPgError('42501', c.query(`DELETE FROM stock_movements WHERE id = $1`, [e.id]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      await assert.rejects(ins(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, notes, reversal_of, created_by)
                                VALUES ($1, $2, current_date, 'reversal', 'reversal', -5, 0, 'Erreur', $3, $4)`, [ids.ta, p7.itema, e.id, ids.ua]),
        (x: any) => x.hint === 'SELF_REVERSAL_FORBIDDEN');
      await c.query('ROLLBACK TO SAVEPOINT s');
      const sc = (await ins(`INSERT INTO stock_counts(tenant_id, counted_on, created_by) VALUES ($1, current_date, $2) RETURNING id`, [ids.ta, ids.ua])).rows[0].id;
      await assert.rejects(ins(`UPDATE stock_counts SET status = 'validated', validated_by = $2, validated_at = now() WHERE id = $1`, [sc, ids.ua]),
        (x: any) => x.hint === 'SELF_VALIDATE_FORBIDDEN');
      await c.query('ROLLBACK TO SAVEPOINT s');
      // Un ajustement ne vient que d'un inventaire en cours.
      await ins(`UPDATE stock_counts SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = 'Reporté' WHERE id = $1`, [sc, ids.ua]);
      await assert.rejects(ins(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, count_id, created_by)
                                VALUES ($1, $2, current_date, 'adjust', 'inventory', 1, 0, $3, $4)`, [ids.ta, p7.itema, sc, ids.ua]), (x: any) => x.hint === 'COUNT_STATE');
    });
    // Annulation par une autre personne : acceptée, une seule fois.
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const e = (await c.query(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, created_by)
                                VALUES ($1, $2, current_date, 'in', 'purchase', 5, 0, $3) RETURNING id`, [ids.ta, p7.itema, ids.ua])).rows[0].id;
      await c.query(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, created_by)
                     VALUES ($1, $2, current_date, 'in', 'donation', 20, 0, $3)`, [ids.ta, p7.itema, ids.ua]);
      await c.query(`SELECT set_config('app.user_id', $1, true)`, [p7.uc]);
      await c.query(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, notes, reversal_of, created_by)
                     VALUES ($1, $2, current_date, 'reversal', 'reversal', -5, 0, 'Erreur', $3, $4)`, [ids.ta, p7.itema, e, p7.uc]);
      await expectPgError('23505', c.query(`INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, notes, reversal_of, created_by)
                     VALUES ($1, $2, current_date, 'reversal', 'reversal', -5, 0, 'Encore', $3, $4)`, [ids.ta, p7.itema, e, p7.uc]));
    });
  });

  test('communiqué : contenu immuable, jamais supprimé, retrait motivé', async () => {
    await asApp({ tenant: ids.ta, user: ids.ua }, async (c) => {
      const id = (await c.query(`INSERT INTO announcements(tenant_id, title, body, audience, published_by) VALUES ($1, 'Réunion', 'Samedi', 'parents', $2) RETURNING id`,
        [ids.ta, ids.ua])).rows[0].id;
      await c.query('SAVEPOINT s');
      await assert.rejects(c.query(`UPDATE announcements SET body = 'Dimanche' WHERE id = $1`, [id]), (x: any) => x.hint === 'ANNOUNCEMENT_IMMUTABLE');
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expectPgError('42501', c.query(`DELETE FROM announcements WHERE id = $1`, [id]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      await expectPgError('23514', c.query(`UPDATE announcements SET status = 'withdrawn', withdrawn_by = $2, withdrawn_at = now() WHERE id = $1`, [id, ids.ua]));
      await c.query('ROLLBACK TO SAVEPOINT s');
      await c.query(`UPDATE announcements SET status = 'withdrawn', withdrawn_by = $2, withdrawn_at = now(), withdraw_reason = 'Annulée' WHERE id = $1`, [id, ids.ua]);
      await assert.rejects(c.query(`UPDATE announcements SET status = 'published', withdrawn_by = NULL, withdrawn_at = NULL, withdraw_reason = NULL WHERE id = $1`, [id]),
        (x: any) => x.hint === 'ALREADY_WITHDRAWN');
    });
  });
});

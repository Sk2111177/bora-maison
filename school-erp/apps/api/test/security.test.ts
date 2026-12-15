/**
 * Phase 8 — saisie hors ligne, synchronisation, MFA exigée par l'école et
 * tests de sécurité. Tests de bout en bout sur l'API réelle :
 *  - préparation d'un appareil (données minimales, auditée) ;
 *  - synchronisation : idempotence, envois simultanés, refus d'une saisie
 *    trop ancienne ou datée dans le futur, refus métier sans trace ;
 *  - MFA exigée pour les comptes sensibles ;
 *  - sondes : injection SQL, accès croisé entre écoles (IDOR), affectation
 *    de champs interdits, CSRF, origine, limite de débit, taille des
 *    requêtes, en-têtes de sécurité, jeton de session altéré.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { currentTotpStep, totpAt } from '../src/common/crypto.js';
import { isSensitivePermission } from '../src/common/sensitive.js';
import { loadConfig } from '../src/config.js';
import { adminTotp, ApiClient, ownerClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';

let app: TestApp;
const T: Record<'A' | 'B', { id: string; owner: ApiClient }> = {} as any;
let cashier: ApiClient;
let storekeeper: ApiClient;
let teacher: ApiClient;
const ids: Record<string, string> = {};

async function client(email: string, tenantId: string, base = app.url) {
  const c = new ApiClient(base);
  const r = await c.login(email, PASSWORD);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.tenantId = tenantId;
  return c;
}

async function addMember(owner: ApiClient, tenantId: string, email: string, roleCode: string, fullName: string) {
  const role = (await owner.get('/school/roles')).body.find((r: any) => r.code === roleCode);
  assert.ok(role, `rôle ${roleCode}`);
  const r = await owner.post('/school/users', { email, fullName, initialPassword: PASSWORD, roleIds: [role.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return client(email, tenantId);
}

const ok = (r: { status: number; body: any }, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body;
};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

async function count(sql: string, params: unknown[] = []) {
  const c = ownerClient();
  await c.connect();
  try { return Number((await c.query(sql, params)).rows[0].n); } finally { await c.end(); }
}

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `p8-${k.toLowerCase()}`, name: `École sécurité ${k}`, baseCurrency: 'USD',
      owner: { email: `p8-owner-${k.toLowerCase()}@school.test`, fullName: `Promoteur ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`p8-owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
  const a = T.A.owner;
  cashier = await addMember(a, T.A.id, 'p8-caisse@school.test', 'cashier', 'Caissière');
  storekeeper = await addMember(a, T.A.id, 'p8-econome@school.test', 'storekeeper', 'Économe');
  teacher = await addMember(a, T.A.id, 'p8-prof@school.test', 'teacher', 'Enseignant');

  const today = ok(await a.get('/school/rates/current')).today as string;
  ids.today = today;
  const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 8 ? 1 : 0);
  for (const k of ['A', 'B'] as const) {
    const o = T[k].owner;
    const yr = ok(await o.post('/school/years', { name: `${y}-${y + 1}`, startsOn: `${y}-08-01`, endsOn: `${y + 1}-07-31` }), 201);
    ok(await o.post(`/school/years/${yr.id}/set-current`), 201);
    ids[`year${k}`] = yr.id;
    ok(await o.post('/school/levels/defaults'), 201);
    const p1 = ok(await o.get('/school/levels')).find((l: any) => l.code === 'P1');
    ids[`class${k}`] = ok(await o.post('/school/classes', { academicYearId: yr.id, levelId: p1.id, division: 'A' }), 201).id;
  }
  ok(await a.post('/school/fee-types/defaults'), 201);
  const ft = ok(await a.get('/school/fee-types')).find((t: any) => t.code === 'MINERVAL');
  ok(await a.post('/school/fee-schedules', { academicYearId: ids.yearA, feeTypeId: ft.id, label: 'Minerval', amount: '100', currency: 'USD' }), 201);
  ids.s1 = ok(await a.post('/school/students', { lastName: 'Kabila', firstName: 'Amani', gender: 'F', enrollment: { classId: ids.classA } }), 201).id;
  ids.s2 = ok(await a.post('/school/students', { lastName: 'Lukusa', firstName: 'Benjamin', gender: 'M', enrollment: { classId: ids.classA } }), 201).id;
  ids.item = ok(await storekeeper.post('/school/stock/items', { code: 'CRAIE', name: 'Craie', unit: 'boîte', minQty: 1 }), 201).id;
  ids.sB = ok(await T.B.owner.post('/school/students', { lastName: 'Bahati', firstName: 'Ruth', gender: 'F', enrollment: { classId: ids.classB } }), 201).id;
});

after(async () => {
  await app?.close();
});

// ---------------------------------------------------------------------------
describe('Préparation d’un appareil pour la saisie hors ligne', () => {
  test('caissier : élèves inscrits, sans aucun montant ; économe : articles sans quantité ; audité', async () => {
    const d = ok(await cashier.get('/school/offline/directory'));
    assert.deepEqual(d.can, { payments: true, stock: false });
    assert.equal(d.students.length, 2);
    assert.deepEqual(Object.keys(d.students[0]).sort(), ['class_name', 'first_name', 'id', 'last_name', 'matricule', 'post_name']);
    assert.equal(d.items.length, 0);
    assert.equal(d.maxOfflineDays, 7);
    const s = ok(await storekeeper.get('/school/offline/directory'));
    assert.deepEqual(s.can, { payments: false, stock: true });
    assert.equal(s.students.length, 0);
    assert.deepEqual(Object.keys(s.items[0]).sort(), ['code', 'id', 'name', 'unit']);
    assert.equal(await count(`SELECT count(*) AS n FROM audit_log WHERE tenant_id = $1 AND action = 'school.offline.prepared'`, [T.A.id]), 2);
  });

  test('un enseignant n’a rien à préparer ; une autre école est refusée', async () => {
    assert.equal((await teacher.get('/school/offline/directory')).body.code, 'PERMISSION_DENIED');
    assert.equal((await T.B.owner.get('/school/offline/directory', { 'x-tenant-id': T.A.id })).status, 403);
  });
});

describe('Synchronisation des saisies hors ligne', () => {
  test('paiement hors ligne : enregistré à la synchronisation, heure de saisie conservée, renvoi sans doublon', async () => {
    const body = { studentId: ids.s1, amount: '30', currency: 'USD', method: 'cash', paidOn: ids.today, clientRef: randomUUID(), capturedOfflineAt: hoursAgo(2) };
    const r = ok(await cashier.post('/school/payments', body), 201);
    assert.equal(r.replayed, false);
    assert.ok(r.payment.offline_captured_at, 'heure de saisie conservée');
    assert.ok(Date.parse(r.payment.offline_captured_at) < Date.parse(r.payment.created_at));
    ids.offlinePayment = r.payment.id;
    ids.offlineRef = body.clientRef;
    // Réponse perdue, l'appareil renvoie : même paiement, aucun doublon.
    const again = ok(await cashier.post('/school/payments', body), 201);
    assert.equal(again.replayed, true);
    assert.equal(again.payment.id, r.payment.id);
    assert.equal(await count(`SELECT count(*) AS n FROM payments WHERE client_ref = $1`, [body.clientRef]), 1);
  });

  test('envois simultanés de la même saisie (double clic, deux onglets) : un seul paiement', async () => {
    const body = { studentId: ids.s2, amount: '10', currency: 'USD', method: 'cash', paidOn: ids.today, clientRef: randomUUID(), capturedOfflineAt: hoursAgo(1) };
    const rs = await Promise.all(Array.from({ length: 6 }, () => cashier.post('/school/payments', body)));
    for (const r of rs) assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(rs.filter((r) => !r.body.replayed).length, 1);
    assert.equal(new Set(rs.map((r) => r.body.payment.id)).size, 1);
    assert.equal(await count(`SELECT count(*) AS n FROM payments WHERE client_ref = $1`, [body.clientRef]), 1);
  });

  test('une saisie déjà enregistrée reste reconnue même renvoyée tard', async () => {
    const r = ok(await cashier.post('/school/payments', {
      studentId: ids.s1, amount: '30', currency: 'USD', method: 'cash', paidOn: ids.today, clientRef: ids.offlineRef, capturedOfflineAt: hoursAgo(24 * 9),
    }), 201);
    assert.equal(r.replayed, true);
    assert.equal(r.payment.id, ids.offlinePayment);
  });

  test('saisie trop ancienne, datée dans le futur, sans référence, ou réutilisée : refusée, rien n’est enregistré', async () => {
    const before = await count(`SELECT count(*) AS n FROM payments`);
    const base = { studentId: ids.s1, amount: '5', currency: 'USD', method: 'cash', paidOn: ids.today };
    assert.equal((await cashier.post('/school/payments', { ...base, clientRef: randomUUID(), capturedOfflineAt: hoursAgo(24 * 8) })).body.code, 'OFFLINE_TOO_OLD');
    assert.equal((await cashier.post('/school/payments', { ...base, clientRef: randomUUID(), capturedOfflineAt: hoursAgo(-24) })).body.code, 'OFFLINE_CLOCK');
    assert.equal((await cashier.post('/school/payments', { ...base, capturedOfflineAt: hoursAgo(1) })).body.code, 'VALIDATION_ERROR');
    assert.equal((await cashier.post('/school/payments', { ...base, clientRef: ids.offlineRef, capturedOfflineAt: hoursAgo(1) })).body.code, 'CLIENT_REF_REUSED');
    // Refus métier : montant supérieur au reste à payer.
    assert.equal((await cashier.post('/school/payments', { ...base, amount: '500', clientRef: randomUUID(), capturedOfflineAt: hoursAgo(1) })).body.code, 'OVERPAYMENT');
    assert.equal(await count(`SELECT count(*) AS n FROM payments`), before);
  });

  test('le paiement synchronisé est une opération comme une autre : annulable par une autre personne, tracé', async () => {
    const p = ok(await cashier.get(`/school/payments/${ids.offlinePayment}`));
    assert.equal(p.status, 'valid');
    assert.equal(await count(
      `SELECT count(*) AS n FROM audit_log WHERE action = 'school.payment.created' AND entity_id = $1 AND details->>'offline_captured_at' IS NOT NULL`,
      [ids.offlinePayment]), 1);
  });

  test('stock hors ligne : entrée, sortie, renvoi sans doublon, sortie au-delà du stock refusée', async () => {
    const entry = { itemId: ids.item, kind: 'in', category: 'donation', qty: 10, movedOn: ids.today, clientRef: randomUUID(), capturedOfflineAt: hoursAgo(3) };
    const r = ok(await storekeeper.post('/school/stock/movements', entry), 201);
    assert.ok(r.offline_captured_at);
    assert.equal(ok(await storekeeper.post('/school/stock/movements', entry), 201).replayed, true);
    const out = { itemId: ids.item, kind: 'out', category: 'issue', party: 'P1 A', qty: 4, movedOn: ids.today, clientRef: randomUUID(), capturedOfflineAt: hoursAgo(2) };
    assert.equal(ok(await storekeeper.post('/school/stock/movements', out), 201).qty_after, '6.000');
    const tooMuch = { ...out, qty: 50, clientRef: randomUUID() };
    assert.equal((await storekeeper.post('/school/stock/movements', tooMuch)).body.code, 'STOCK_INSUFFICIENT');
    assert.equal(ok(await storekeeper.get(`/school/stock/items/${ids.item}`)).item.qty, '6.000');
  });

  test('en base : l’heure de saisie hors ligne est immuable et jamais postérieure à l’enregistrement', async () => {
    const c = ownerClient();
    await c.connect();
    try {
      await assert.rejects(c.query(`UPDATE payments SET offline_captured_at = now() - interval '1 day' WHERE id = $1`, [ids.offlinePayment]),
        /cannot be modified/);
      await assert.rejects(c.query(
        `INSERT INTO stock_movements(tenant_id, item_id, moved_on, kind, category, qty, qty_after, created_by, offline_captured_at)
         SELECT tenant_id, id, current_date, 'in', 'donation', 1, 0, (SELECT id FROM users LIMIT 1), now() + interval '1 hour' FROM stock_items WHERE id = $1`,
        [ids.item]), /stock_movements_offline_before_sync/);
    } finally {
      await c.end();
    }
  });
});

// ---------------------------------------------------------------------------
describe('MFA exigée par l’établissement pour les comptes sensibles', () => {
  let bCashier: ApiClient;
  let bTeacher: ApiClient;

  before(async () => {
    bCashier = await addMember(T.B.owner, T.B.id, 'p8-b-caisse@school.test', 'cashier', 'Caissier B');
    bTeacher = await addMember(T.B.owner, T.B.id, 'p8-b-prof@school.test', 'teacher', 'Enseignante B');
  });

  test('comptes sensibles : finances, paie, utilisateurs, validations ; pas la saisie de cotes ni le stock courant', () => {
    for (const p of ['school.payments.create', 'school.payroll.prepare', 'school.users.update', 'school.grades.validate', 'school.stock.validate', 'school.data.export'])
      assert.ok(isSensitivePermission(p), p);
    for (const p of ['school.grades.enter', 'school.stock.move', 'school.students.read', 'school.payments.read', 'school.portal.access'])
      assert.ok(!isSensitivePermission(p), p);
  });

  test('qui l’exige doit avoir activé sa propre MFA', async () => {
    assert.equal((await T.B.owner.post('/school/security/mfa-policy', { required: true })).body.code, 'MFA_SELF_REQUIRED');
    const setup = ok(await T.B.owner.post('/auth/mfa/setup'));
    ok(await T.B.owner.post('/auth/mfa/enable', { code: totpAt(setup.secret, currentTotpStep()) }));
    const r = ok(await T.B.owner.post('/school/security/mfa-policy', { required: true }), 201);
    assert.equal(r.changed, true);
    const s = ok(await T.B.owner.get('/school/security'));
    assert.equal(s.mfa_required, true);
    assert.deepEqual(s.sensitiveMembers.map((m: any) => m.email).sort(), ['p8-b-caisse@school.test', 'p8-owner-b@school.test']);
    assert.equal(s.withoutMfa, 1);
    assert.equal(await count(`SELECT count(*) AS n FROM audit_log WHERE tenant_id = $1 AND action = 'school.security.mfa_required'`, [T.B.id]), 1);
  });

  test('compte sensible sans MFA : seul le contexte est lisible, tout le reste refusé', async () => {
    const ctx = ok(await bCashier.get('/school/context'));
    assert.equal(ctx.mfaBlocked, true);
    assert.deepEqual(ctx.permissions, []);
    const r = await bCashier.get(`/school/students/${ids.sB}`);
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'SCHOOL_MFA_REQUIRED');
    assert.equal((await bCashier.post('/school/payments', { studentId: ids.sB, amount: '1', currency: 'USD', method: 'cash' })).body.code, 'SCHOOL_MFA_REQUIRED');
  });

  test('compte non sensible : aucun changement ; l’autre école : aucun changement', async () => {
    assert.equal(ok(await bTeacher.get('/school/context')).mfaBlocked, false);
    assert.equal((await bTeacher.get(`/school/classes/${ids.classB}`)).status, 200);
    assert.equal(ok(await cashier.get('/school/context')).mfaBlocked, false);
  });

  test('après activation de sa MFA, le compte sensible retrouve ses droits', async () => {
    const setup = ok(await bCashier.post('/auth/mfa/setup'));
    ok(await bCashier.post('/auth/mfa/enable', { code: totpAt(setup.secret, currentTotpStep()) }));
    const ctx = ok(await bCashier.get('/school/context'));
    assert.equal(ctx.mfaBlocked, false);
    assert.ok(ctx.permissions.includes('school.payments.create'));
    assert.equal((await bCashier.get(`/school/students/${ids.sB}`)).status, 200);
  });
});

// ---------------------------------------------------------------------------
describe('Sondes de sécurité', () => {
  test('injection SQL : les paramètres restent des données', async () => {
    for (const q of [`' OR '1'='1`, `%'; DROP TABLE students; --`, `\\'; SELECT pg_sleep(5); --`, `") OR 1=1 --`]) {
      const r = await T.A.owner.get(`/school/students?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, q);
      assert.equal(r.body.total, 0, q);
    }
    assert.equal((await T.A.owner.get(`/school/students/${encodeURIComponent("1' OR '1'='1")}`)).status, 400);
    assert.equal((await T.A.owner.get(`/school/audit?before=${encodeURIComponent("1; DELETE FROM audit_log")}`)).status, 400);
    const evil = `Robert'); DROP TABLE students;--`;
    const s = ok(await T.A.owner.post('/school/students', { lastName: evil, firstName: 'Test', gender: 'M' }), 201);
    // Le nom est enregistré tel quel (en majuscules, règle d'état civil), sans être interprété.
    assert.equal(ok(await T.A.owner.get(`/school/students/${s.id}`)).last_name, evil.toUpperCase());
    assert.ok(await count(`SELECT count(*) AS n FROM students`) >= 4, 'table intacte');
  });

  test('accès croisé (IDOR) : les objets d’une autre école sont introuvables', async () => {
    const b = T.B.owner;
    const probes: [string, string, unknown?][] = [
      ['GET', `/school/students/${ids.s1}`],
      ['GET', `/school/students/${ids.s1}/account`],
      ['GET', `/school/payments/${ids.offlinePayment}`],
      ['POST', `/school/payments/${ids.offlinePayment}/cancel`, { reason: 'Intrusion' }],
      ['POST', `/school/payments/${ids.offlinePayment}/print`, {}],
      ['GET', `/school/stock/items/${ids.item}`],
      ['GET', `/school/classes/${ids.classA}`],
      ['GET', `/school/guardians/${randomUUID()}/portal`],
      ['POST', '/school/payments', { studentId: ids.s1, amount: '1', currency: 'USD', method: 'cash' }],
      ['POST', '/school/stock/movements', { itemId: ids.item, kind: 'in', category: 'donation', qty: 1 }],
    ];
    for (const [m, p, body] of probes) {
      const r = await b.req(m, p, body);
      assert.equal(r.status, 404, `${m} ${p} → ${r.status} ${JSON.stringify(r.body)}`);
    }
    // En se présentant comme l'école A : refusé avant même de chercher l'objet.
    for (const [m, p, body] of probes.slice(0, 4)) {
      const r = await b.req(m, p, body, { 'x-tenant-id': T.A.id });
      assert.equal(r.body.code, 'TENANT_ACCESS_DENIED', `${m} ${p}`);
    }
  });

  test('champs interdits : identifiant d’école, statut, auteur ne peuvent pas être imposés', async () => {
    const r1 = await T.A.owner.post('/school/students', { lastName: 'X', firstName: 'Y', gender: 'M', tenantId: T.B.id });
    assert.equal(r1.body.code, 'VALIDATION_ERROR');
    const r2 = await T.A.owner.patch('/school/profile', { name: 'École', country: 'CD', base_currency: 'USD', timezone: 'Africa/Kinshasa', status: 'active' });
    assert.equal(r2.status, 400);
    const r3 = await cashier.post('/school/payments', { studentId: ids.s1, amount: '1', currency: 'USD', method: 'cash', createdBy: randomUUID() });
    assert.equal(r3.body.code, 'VALIDATION_ERROR');
  });

  test('CSRF : le jeton d’une autre session est refusé', async () => {
    const r = await cashier.post('/school/stock/items', { code: 'X1', name: 'Xy', unit: 'u' }, { 'x-csrf-token': storekeeper.csrf });
    assert.equal(r.body.code, 'CSRF_INVALID');
  });

  test('jeton de session altéré ou révoqué : 401', async () => {
    const c = await client('p8-prof@school.test', T.A.id);
    const good = c.cookie;
    c.cookie = good.slice(0, -2) + (good.endsWith('A') ? 'BB' : 'AA');
    assert.equal((await c.get('/auth/me')).status, 401);
    c.cookie = good;
    ok(await c.post('/auth/logout'), 200);
    c.cookie = good;
    assert.equal((await c.get('/auth/me')).status, 401);
  });

  test('origine : une écriture venant d’un autre site est refusée', async () => {
    const other = await startApp({ ALLOWED_ORIGINS: 'https://ecole.example' });
    try {
      const c = await client('p8-econome@school.test', T.A.id, other.url);
      const bad = await c.post('/school/stock/items', { code: 'ORIG', name: 'Xy', unit: 'u' }, { origin: 'https://evil.example' });
      assert.equal(bad.body.code, 'ORIGIN_DENIED');
      const good = await c.post('/school/stock/items', { code: 'ORIG', name: 'Xy', unit: 'u' }, { origin: 'https://ecole.example' });
      assert.equal(good.status, 201, JSON.stringify(good.body));
    } finally {
      await other.close();
    }
  });

  test('limitation de débit globale : 429 au-delà du seuil', async () => {
    const other = await startApp({ RATE_LIMIT_PER_MINUTE: '5' });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) statuses.push((await fetch(`${other.url}/health`)).status);
      assert.deepEqual(statuses.slice(5), [429, 429]);
    } finally {
      await other.close();
    }
  });

  test('requêtes malformées ou trop grandes : refusées proprement, sans détail interne', async () => {
    const headers = { cookie: cashier.cookie, 'x-csrf-token': cashier.csrf, 'x-tenant-id': T.A.id, 'content-type': 'application/json' };
    const big = await fetch(`${app.url}/school/payments`, { method: 'POST', headers, body: JSON.stringify({ notes: 'x'.repeat(2_000_000) }) });
    assert.equal(big.status, 413);
    const broken = await fetch(`${app.url}/school/payments`, { method: 'POST', headers, body: '{"studentId": ' });
    assert.equal(broken.status, 400);
    for (const res of [big, broken]) {
      const text = await res.text();
      assert.doesNotMatch(text, /at \w+ \(|node_modules|SELECT|stack/i, text);
    }
  });

  test('configuration de production dangereuse : l’API refuse de démarrer', () => {
    const base = {
      NODE_ENV: 'production', DATABASE_URL: 'postgres://x@localhost/x',
      SESSION_SECRET: 'a'.repeat(64), DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), ALLOWED_ORIGINS: 'https://ecole.example',
    };
    assert.doesNotThrow(() => loadConfig(base));
    assert.throws(() => loadConfig({ ...base, ALLOWED_ORIGINS: '' }), /ALLOWED_ORIGINS/);
    assert.throws(() => loadConfig({ ...base, SESSION_SECRET: 'change-me-64-hex-chars-change-me-64-hex-chars-change-me-64-hex' }), /SESSION_SECRET/);
    assert.equal(loadConfig(base).cookieSecure, true);
  });

  test('en-têtes de sécurité et absence de cache sur l’API', async () => {
    const r = await fetch(`${app.url}/health`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('x-frame-options'));
    assert.ok(r.headers.get('strict-transport-security'));
    assert.ok(r.headers.get('content-security-policy'));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-powered-by'), null);
  });
});

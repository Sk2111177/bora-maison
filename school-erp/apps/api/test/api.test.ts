/**
 * Tests de bout en bout sur l'API HTTP réelle (NestJS + PostgreSQL).
 * Couvre les scénarios de validation de la Phase 1 : deux écoles
 * indépendantes, refus d'accès croisé, plateforme sous MFA, accès support
 * motivé et en lecture seule, suspension sans perte de données, export,
 * sécurité des sessions (CSRF, limitation des tentatives, MFA).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { currentTotpStep, totpAt } from '../src/common/crypto.js';
import { adminTotp, ApiClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';

let app: TestApp;
let admin: ApiClient;
const S: Record<string, { id: string; ownerEmail: string }> = {};

function newClient() {
  return new ApiClient(app.url);
}

async function asOwner(school: 'A' | 'B') {
  const c = newClient();
  const r = await c.login(S[school].ownerEmail);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.tenantId = S[school].id;
  return c;
}

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  admin = newClient();
  const r = await admin.login('admin@platform.test', PASSWORD, adminTotp());
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

after(async () => {
  await app?.close();
});

describe('1. Création de deux établissements indépendants (administration centrale)', () => {
  test('la plateforme crée l\'école A (USD) et l\'école B (CDF) avec leur propriétaire', async () => {
    for (const [key, cur] of [['A', 'USD'], ['B', 'CDF']] as const) {
      const ownerEmail = `owner-${key.toLowerCase()}@school.test`;
      const r = await admin.post('/platform/tenants', {
        slug: `ecole-${key.toLowerCase()}`, name: `École ${key}`, baseCurrency: cur, country: 'CD', city: 'Goma',
        owner: { email: ownerEmail, fullName: `Propriétaire ${key}`, password: PASSWORD },
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.tenant.base_currency, cur);
      assert.equal(r.body.tenant.status, 'trial');
      S[key] = { id: r.body.tenant.id, ownerEmail };
    }
    const list = await admin.get('/platform/tenants');
    assert.equal(list.body.length, 2);
  });

  test('chaque école reçoit ses 10 rôles par défaut, indépendants', async () => {
    const a = await asOwner('A');
    const b = await asOwner('B');
    const ra = (await a.get('/school/roles')).body;
    const rb = (await b.get('/school/roles')).body;
    assert.equal(ra.length, 10);
    assert.equal(rb.length, 10);
    const idsA = new Set(ra.map((r: any) => r.id));
    assert.ok(rb.every((r: any) => !idsA.has(r.id)), 'role ids must not be shared');
  });

  test('un slug en double est refusé', async () => {
    const r = await admin.post('/platform/tenants', {
      slug: 'ecole-a', name: 'Doublon', owner: { email: 'x@school.test', fullName: 'Xavier Doublon', password: PASSWORD },
    });
    assert.equal(r.status, 409);
  });
});

describe('2-6. Isolation des données entre écoles via l\'API', () => {
  test('chaque école ajoute ses utilisateurs ; les listes sont distinctes', async () => {
    const a = await asOwner('A');
    const b = await asOwner('B');
    const rolesA = (await a.get('/school/roles')).body;
    const teacherA = rolesA.find((r: any) => r.code === 'teacher').id;
    const add = await a.post('/school/users', { email: 'prof-a@school.test', fullName: 'Prof A', initialPassword: PASSWORD, roleIds: [teacherA] });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.equal(add.body.accountCreated, true);

    const usersA = (await a.get('/school/users')).body.map((u: any) => u.email).sort();
    const usersB = (await b.get('/school/users')).body.map((u: any) => u.email).sort();
    assert.deepEqual(usersA, ['owner-a@school.test', 'prof-a@school.test']);
    assert.deepEqual(usersB, ['owner-b@school.test']);
  });

  test('le propriétaire de A est refusé sur B, quel que soit l\'en-tête envoyé', async () => {
    const a = await asOwner('A');
    for (const p of ['/school/context', '/school/profile', '/school/users', '/school/roles', '/school/audit', '/school/export']) {
      const r = await a.get(p, { 'x-tenant-id': S.B.id });
      assert.equal(r.status, 403, `${p} -> ${r.status}`);
      assert.equal(r.body.code, 'TENANT_ACCESS_DENIED');
    }
    const w = await a.patch('/school/profile', { name: 'Piratée' }, { 'x-tenant-id': S.B.id });
    assert.equal(w.status, 403);
    const b = await asOwner('B');
    assert.equal((await b.get('/school/profile')).body.name, 'École B');
  });

  test('un identifiant d\'école inexistant ou mal formé est refusé', async () => {
    const a = await asOwner('A');
    assert.equal((await a.get('/school/users', { 'x-tenant-id': '00000000-0000-4000-8000-000000000000' })).status, 403);
    assert.equal((await a.get('/school/users', { 'x-tenant-id': "x' OR 1=1 --" })).status, 400);
  });

  test('A ne peut pas agir sur un utilisateur ou un rôle de B en passant son identifiant', async () => {
    const a = await asOwner('A');
    const b = await asOwner('B');
    const ownerB = (await b.get('/school/users')).body[0];
    const roleB = (await b.get('/school/roles')).body.find((r: any) => r.code === 'director');
    assert.equal((await a.patch(`/school/users/${ownerB.id}`, { status: 'disabled' })).status, 404);
    assert.equal((await a.put(`/school/users/${ownerB.id}/roles`, { roleIds: [] })).status, 404);
    assert.equal((await a.put(`/school/roles/${roleB.id}/permissions`, { permissions: [] })).status, 404);
    const ownerA = (await a.get('/school/users')).body.find((u: any) => u.email === 'prof-a@school.test');
    const r = await a.put(`/school/users/${ownerA.id}/roles`, { roleIds: [roleB.id] });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'INVALID_ROLE');
  });

  test('les journaux d\'audit et exports sont distincts par école', async () => {
    const a = await asOwner('A');
    const b = await asOwner('B');
    const logA = (await a.get('/school/audit')).body;
    assert.ok(logA.length > 0);
    assert.ok(logA.every((e: any) => !JSON.stringify(e).includes('owner-b@school.test')));
    const exp = await b.get('/school/export');
    assert.equal(exp.status, 200);
    assert.equal(exp.body.tenant.id, S.B.id);
    const dump = JSON.stringify(exp.body);
    assert.ok(!dump.includes(S.A.id), 'export of B must not contain A');
    assert.ok(!dump.includes('prof-a@school.test'));
    assert.ok(!dump.includes('password_hash') && !dump.includes('scrypt$'), 'no secrets in export');
  });

  test('chaque refus d\'accès croisé est journalisé pour la plateforme', async () => {
    const log = (await admin.get('/platform/audit?scope=auth&limit=200')).body;
    assert.ok(log.some((e: any) => e.action === 'access.tenant_denied' && e.details.requested_tenant_id === S.B.id));
  });
});

describe('Utilisateur appartenant à plusieurs écoles avec des rôles différents', () => {
  test('un compte existant est rattaché sans modification de son mot de passe', async () => {
    const b = await asOwner('B');
    const roles = (await b.get('/school/roles')).body;
    const prefect = roles.find((r: any) => r.code === 'prefect').id;
    const r = await b.post('/school/users', { email: 'prof-a@school.test', fullName: 'Nom imposé', initialPassword: 'Autre!Pass-2026x', roleIds: [prefect] });
    assert.equal(r.status, 201);
    assert.equal(r.body.accountCreated, false);

    const prof = newClient();
    assert.equal((await prof.login('prof-a@school.test', 'Autre!Pass-2026x')).status, 401, 'password must be unchanged');
    assert.equal((await prof.login('prof-a@school.test')).status, 200);
    const me = (await prof.get('/auth/me')).body;
    assert.deepEqual(me.tenants.map((t: any) => t.slug).sort(), ['ecole-a', 'ecole-b']);
    assert.equal(me.user.fullName, 'Prof A');

    const ctxA = (await prof.get('/school/context', { 'x-tenant-id': S.A.id })).body;
    const ctxB = (await prof.get('/school/context', { 'x-tenant-id': S.B.id })).body;
    assert.deepEqual(ctxA.roles.map((x: any) => x.code), ['teacher']);
    assert.deepEqual(ctxB.roles.map((x: any) => x.code), ['prefect']);
  });
});

describe('Permissions granulaires et séparation des responsabilités', () => {
  test('un enseignant ne peut ni lister les utilisateurs ni modifier la fiche', async () => {
    const prof = newClient();
    await prof.login('prof-a@school.test');
    prof.tenantId = S.A.id;
    assert.equal((await prof.get('/school/profile')).status, 200);
    const u = await prof.get('/school/users');
    assert.equal(u.status, 403);
    assert.equal(u.body.code, 'PERMISSION_DENIED');
    assert.equal((await prof.patch('/school/profile', { name: 'X' })).status, 403);
  });

  test('personne ne modifie ses propres rôles', async () => {
    const a = await asOwner('A');
    const me = (await a.get('/school/users')).body.find((u: any) => u.email === 'owner-a@school.test');
    const r = await a.put(`/school/users/${me.id}/roles`, { roleIds: [] });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'SELF_ROLE_CHANGE');
  });

  test('un directeur ne peut pas attribuer le rôle propriétaire ni des droits qu\'il n\'a pas', async () => {
    const a = await asOwner('A');
    const roles = (await a.get('/school/roles')).body;
    const director = roles.find((r: any) => r.code === 'director').id;
    const owner = roles.find((r: any) => r.code === 'owner').id;
    const add = await a.post('/school/users', { email: 'dir-a@school.test', fullName: 'Directeur A', initialPassword: PASSWORD, roleIds: [director] });
    assert.equal(add.status, 201);

    const dir = newClient();
    await dir.login('dir-a@school.test');
    dir.tenantId = S.A.id;
    const prof = (await dir.get('/school/users')).body.find((u: any) => u.email === 'prof-a@school.test');
    const r1 = await dir.put(`/school/users/${prof.id}/roles`, { roleIds: [owner] });
    assert.equal(r1.status, 403);
    assert.equal(r1.body.code, 'OWNER_ONLY');
    const r2 = await dir.post('/school/roles', { code: 'exporter', name: 'Exportateur', permissions: ['school.data.export'] });
    assert.equal(r2.status, 403, 'director lacks school.roles.create');
  });

  test('un directeur ne peut pas désactiver un propriétaire, même s\'il en reste un autre', async () => {
    const a = await asOwner('A');
    const roles = (await a.get('/school/roles')).body;
    const owner = roles.find((r: any) => r.code === 'owner').id;
    assert.equal((await a.post('/school/users', { email: 'owner2-a@school.test', fullName: 'Second Owner', initialPassword: PASSWORD, roleIds: [owner] })).status, 201);
    const dir = newClient();
    await dir.login('dir-a@school.test');
    dir.tenantId = S.A.id;
    const o2 = (await dir.get('/school/users')).body.find((u: any) => u.email === 'owner2-a@school.test');
    const r = await dir.patch(`/school/users/${o2.id}`, { status: 'disabled' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'OWNER_ONLY');
  });

  test('l\'école garde toujours au moins un propriétaire actif', async () => {
    const a = await asOwner('A');
    const me = (await a.get('/school/users')).body.find((u: any) => u.email === 'owner-a@school.test');
    const r = await a.patch(`/school/users/${me.id}`, { status: 'disabled' });
    assert.equal(r.status, 403);
  });

  test('un rôle personnalisé peut être créé avec un sous-ensemble des droits du créateur', async () => {
    const a = await asOwner('A');
    const r = await a.post('/school/roles', { code: 'auditeur_interne', name: 'Auditeur interne', permissions: ['school.audit.read', 'school.profile.read'] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const bad = await a.post('/school/roles', { code: 'x_plat', name: 'Plat', permissions: ['platform.tenants.read'] });
    assert.equal(bad.status, 400);
  });

  test('un membre désactivé perd immédiatement l\'accès à cette école', async () => {
    const a = await asOwner('A');
    const dir = newClient();
    await dir.login('dir-a@school.test');
    dir.tenantId = S.A.id;
    assert.equal((await dir.get('/school/context')).status, 200);
    const d = (await a.get('/school/users')).body.find((u: any) => u.email === 'dir-a@school.test');
    assert.equal((await a.patch(`/school/users/${d.id}`, { status: 'disabled' })).status, 200);
    assert.equal((await dir.get('/school/context')).status, 403);
  });
});

describe('Administration centrale : MFA, accès support, suspension', () => {
  test('un utilisateur d\'école n\'accède pas à l\'administration centrale', async () => {
    const a = await asOwner('A');
    const r = await a.get('/platform/tenants');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'PLATFORM_ACCESS_DENIED');
  });

  test('un compte plateforme sans MFA est bloqué jusqu\'à activation', async () => {
    await seedPlatformAdmin('support@platform.test', 'platform_support', false);
    const s = newClient();
    assert.equal((await s.login('support@platform.test')).status, 200);
    const r = await s.get('/platform/tenants');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'MFA_REQUIRED');

    const setup = await s.post('/auth/mfa/setup');
    assert.equal(setup.status, 200);
    assert.match(setup.body.otpauthUri, /^otpauth:\/\/totp\//);
    const code = totpAt(setup.body.secret, currentTotpStep());
    assert.equal((await s.post('/auth/mfa/enable', { code })).status, 200);
    assert.equal((await s.get('/platform/tenants')).status, 200);
    // Le même code ne peut pas resservir (anti-rejeu).
    const s2 = newClient();
    const replay = await s2.login('support@platform.test', PASSWORD, code);
    assert.equal(replay.status, 401);
    assert.equal(replay.body.code, 'INVALID_MFA_CODE');
    // Sans code : étape MFA demandée.
    const noCode = await newClient().login('support@platform.test');
    assert.equal(noCode.body.code, 'MFA_REQUIRED');
  });

  test('l\'accès support exige un motif, reste en lecture seule et est visible par l\'école', async () => {
    const before = await admin.get('/school/users', { 'x-tenant-id': S.A.id });
    assert.equal(before.status, 403, 'no implicit access for platform staff');

    const noReason = await admin.post(`/platform/tenants/${S.A.id}/support-sessions`, { reason: 'court' });
    assert.equal(noReason.status, 400);
    const open = await admin.post(`/platform/tenants/${S.A.id}/support-sessions`, { reason: 'Ticket #42 : vérification des rôles', minutes: 30 });
    assert.equal(open.status, 201);

    const read = await admin.get('/school/users', { 'x-tenant-id': S.A.id });
    assert.equal(read.status, 200);
    const write = await admin.patch('/school/profile', { name: 'Support' }, { 'x-tenant-id': S.A.id });
    assert.equal(write.status, 403);
    assert.equal(write.body.code, 'SUPPORT_READ_ONLY');
    assert.equal((await admin.get('/school/users', { 'x-tenant-id': S.B.id })).status, 403, 'support session is per school');

    const a = await asOwner('A');
    const log = (await a.get('/school/audit')).body;
    assert.ok(log.some((e: any) => e.action === 'support.session_opened' && e.reason.includes('Ticket #42')));
    assert.ok(log.some((e: any) => e.action === 'support.read'));

    assert.equal((await admin.del(`/platform/support-sessions/${open.body.id}`)).status, 200);
    assert.equal((await admin.get('/school/users', { 'x-tenant-id': S.A.id })).status, 403);
  });

  test('suspension : lecture et export conservés, écriture bloquée, aucune donnée supprimée', async () => {
    const a = await asOwner('A');
    const countBefore = (await a.get('/school/users')).body.length;
    const noReason = await admin.post(`/platform/tenants/${S.A.id}/status`, { status: 'suspended', reason: '' });
    assert.equal(noReason.status, 400);
    const r = await admin.post(`/platform/tenants/${S.A.id}/status`, { status: 'suspended', reason: 'Facture impayée (test)' });
    assert.equal(r.status, 201);

    assert.equal((await a.get('/school/users')).body.length, countBefore);
    const w = await a.patch('/school/profile', { city: 'Bukavu' });
    assert.equal(w.status, 403);
    assert.equal(w.body.code, 'TENANT_READ_ONLY');
    assert.equal((await a.get('/school/export')).status, 200);
    const ctx = (await a.get('/school/context')).body;
    assert.equal(ctx.readOnly, true);

    assert.equal((await admin.post(`/platform/tenants/${S.A.id}/status`, { status: 'active', reason: 'Paiement reçu (test)' })).status, 201);
    assert.equal((await a.patch('/school/profile', { city: 'Bukavu' })).status, 200);
  });

  test('une école ne peut pas modifier son statut via la mise à jour de sa fiche', async () => {
    const a = await asOwner('A');
    const r = await a.patch('/school/profile', { status: 'active' });
    assert.equal(r.status, 400, 'unknown field rejected');
  });

  test('l\'export plateforme exige un motif et est audité', async () => {
    assert.equal((await admin.get(`/platform/tenants/${S.B.id}/export`)).status, 400);
    const r = await admin.get(`/platform/tenants/${S.B.id}/export?reason=${encodeURIComponent('Demande écrite du propriétaire')}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.tenant.id, S.B.id);
    const log = (await admin.get(`/platform/audit?tenantId=${S.B.id}`)).body;
    assert.ok(log.some((e: any) => e.action === 'platform.tenant.exported'));
  });

  test('un auditeur plateforme peut lire mais pas créer d\'école', async () => {
    // L'auditeur est créé sans MFA : on désactive l'exigence pour cette instance seulement.
    const relaxed = await startApp({ PLATFORM_MFA_REQUIRED: 'false' });
    try {
      await seedPlatformAdmin('auditor@platform.test', 'platform_auditor', false);
      const au = new ApiClient(relaxed.url);
      await au.login('auditor@platform.test');
      assert.equal((await au.get('/platform/tenants')).status, 200);
      assert.equal((await au.get('/platform/audit')).status, 200);
      const r = await au.post('/platform/tenants', { slug: 'x', name: 'X', owner: { email: 'o@x.test', fullName: 'O', password: PASSWORD } });
      assert.equal(r.status, 403);
      assert.equal((await au.post(`/platform/tenants/${S.A.id}/status`, { status: 'suspended', reason: 'tentative non autorisée' })).status, 403);
    } finally {
      await relaxed.close();
    }
  });
});

describe('Sécurité des sessions', () => {
  test('sans session : 401 ; avec cookie forgé : 401', async () => {
    const c = newClient();
    assert.equal((await c.get('/auth/me')).status, 401);
    c.cookie = 'erp_sid=forged-token-forged-token-forged';
    assert.equal((await c.get('/auth/me')).status, 401);
  });

  test('toute écriture exige le jeton CSRF', async () => {
    const a = await asOwner('A');
    const r = await a.patch('/school/profile', { city: 'X' }, { 'x-csrf-token': '' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'CSRF_INVALID');
  });

  test('le cookie de session est httpOnly et SameSite', async () => {
    const res = await fetch(`${app.url}/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: S.B.ownerEmail, password: PASSWORD }),
    });
    const cookie = res.headers.get('set-cookie') ?? '';
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
  });

  test('déconnexion : la session est révoquée côté serveur', async () => {
    const c = newClient();
    await c.login(S.B.ownerEmail);
    const saved = c.cookie;
    assert.equal((await c.post('/auth/logout')).status, 200);
    c.cookie = saved;
    assert.equal((await c.get('/auth/me')).status, 401);
  });

  test('changement de mot de passe : politique de robustesse et révocation des autres sessions', async () => {
    const c1 = newClient();
    const c2 = newClient();
    await c1.login('prof-a@school.test');
    await c2.login('prof-a@school.test');
    const weak = await c1.post('/auth/password', { currentPassword: PASSWORD, newPassword: 'abc' });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.code, 'WEAK_PASSWORD');
    const ok = await c1.post('/auth/password', { currentPassword: PASSWORD, newPassword: 'Nouveau!Pass-2026' });
    assert.equal(ok.status, 200);
    assert.equal((await c1.get('/auth/me')).status, 200);
    assert.equal((await c2.get('/auth/me')).status, 401);
  });

  test('limitation des tentatives : verrouillage après échecs répétés', async () => {
    const c = newClient();
    for (let i = 0; i < 5; i++) {
      const r = await c.login(S.B.ownerEmail, 'mauvais-mot-de-passe');
      assert.equal(r.status, 401);
    }
    const locked = await c.login(S.B.ownerEmail);
    assert.equal(locked.status, 429, 'even the right password is refused while locked');
    // Même réponse pour un compte inexistant : pas d'énumération des comptes.
    for (let i = 0; i < 5; i++) await c.login('inconnu@nowhere.test', 'x');
    assert.equal((await c.login('inconnu@nowhere.test', 'x')).status, 429);
  });

  test('les erreurs ne divulguent aucun détail interne', async () => {
    const a = await asOwner('A');
    const r = await a.post('/school/roles', { code: 'Invalid Code!', name: 'x' });
    assert.equal(r.status, 400);
    assert.ok(!JSON.stringify(r.body).match(/postgres|syntax|stack|at .*\.js/i));
    assert.ok(r.body.requestId);
  });
});

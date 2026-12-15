/**
 * Phase 7 — espace parents, notifications, communiqués et stocks. Tests de
 * bout en bout sur l'API réelle : accès parent ouvert par le secrétariat,
 * périmètre limité à SES enfants (frais, reçus, bulletins publiés réduits à
 * son enfant), notifications automatiques (paiement, bulletin, stock bas)
 * lisibles uniquement par leur destinataire, communiqués par audience,
 * stocks (jamais négatifs, idempotence, annulation et inventaire validés
 * par une autre personne), isolation entre écoles.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminTotp, ApiClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';

let app: TestApp;
const T: Record<'A' | 'B', { id: string; owner: ApiClient }> = {} as any;
let secretary: ApiClient;
let cashier: ApiClient;
let prefect: ApiClient;
let director: ApiClient;
let storekeeper: ApiClient;
let accountant: ApiClient;
let parent: ApiClient;
const ids: Record<string, string> = {};

async function client(email: string, tenantId: string, password = PASSWORD) {
  const c = new ApiClient(app.url);
  const r = await c.login(email, password);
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

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `p7-${k.toLowerCase()}`, name: `École parents ${k}`, baseCurrency: 'USD',
      owner: { email: `p7-owner-${k.toLowerCase()}@school.test`, fullName: `Promoteur ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`p7-owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
  const a = T.A.owner;
  secretary = await addMember(a, T.A.id, 'p7-secr@school.test', 'secretary', 'Secrétaire');
  cashier = await addMember(a, T.A.id, 'p7-caisse@school.test', 'cashier', 'Caissier');
  prefect = await addMember(a, T.A.id, 'p7-prefet@school.test', 'prefect', 'Préfet');
  director = await addMember(a, T.A.id, 'p7-dir@school.test', 'director', 'Directeur');
  storekeeper = await addMember(a, T.A.id, 'p7-econome@school.test', 'storekeeper', 'Économe');
  accountant = await addMember(a, T.A.id, 'p7-compta@school.test', 'accountant', 'Comptable');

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
  ok(await a.post('/school/rates', { rate: '2800', source: 'BCC' }), 201);
  // Deux enfants d'une même famille, et un élève d'une autre famille, dans la même classe.
  const s1 = ok(await a.post('/school/students', {
    lastName: 'Mukendi', firstName: 'Amani', gender: 'F',
    guardians: [{ fullName: 'Papa Mukendi', phone: '+243990000010', email: 'papa.mukendi@famille.test', relationship: 'pere', isPrimary: true }],
    enrollment: { classId: ids.classA },
  }), 201);
  ids.s1 = s1.id;
  const g1 = ok(await a.get(`/school/students/${ids.s1}`)).guardians[0];
  ids.g1 = g1.id;
  ids.s2 = ok(await a.post('/school/students', {
    lastName: 'Mukendi', firstName: 'Baraka', gender: 'M',
    guardians: [{ guardianId: ids.g1, relationship: 'pere', isPrimary: true }],
    enrollment: { classId: ids.classA },
  }), 201).id;
  ids.s3 = ok(await a.post('/school/students', {
    lastName: 'Kalala', firstName: 'Chance', gender: 'F',
    guardians: [{ fullName: 'Maman Kalala', phone: '+243990000020', relationship: 'mere', isPrimary: true }],
    enrollment: { classId: ids.classA },
  }), 201).id;
  ids.g3 = ok(await a.get(`/school/students/${ids.s3}`)).guardians[0].id;
  ids.sB = ok(await T.B.owner.post('/school/students', { lastName: 'Bahati', firstName: 'Ruth', gender: 'F', enrollment: { classId: ids.classB } }), 201).id;
});

after(async () => {
  await app?.close();
});

describe('Accès à l’espace parent', () => {
  test('ouvert par le secrétariat (jamais par le caissier), une seule fois, e-mail exigé', async () => {
    assert.equal((await cashier.post(`/school/guardians/${ids.g1}/portal-access`, { initialPassword: PASSWORD })).status, 403);
    const r = ok(await secretary.post(`/school/guardians/${ids.g1}/portal-access`, { initialPassword: PASSWORD }), 201);
    assert.equal(r.email, 'papa.mukendi@famille.test');
    assert.equal(r.accountCreated, true);
    assert.equal((await secretary.post(`/school/guardians/${ids.g1}/portal-access`, { initialPassword: PASSWORD })).body.code, 'PORTAL_ALREADY_OPEN');
    assert.equal((await secretary.post(`/school/guardians/${ids.g3}/portal-access`, { initialPassword: PASSWORD })).body.code, 'EMAIL_REQUIRED');
    assert.equal((await secretary.post(`/school/guardians/${ids.g3}/portal-access`, { email: 'maman.kalala@famille.test', initialPassword: 'faible' })).body.code, 'WEAK_PASSWORD');
    const acc = ok(await secretary.get(`/school/guardians/${ids.g1}/portal`));
    assert.equal(acc.account_email, 'papa.mukendi@famille.test');
    assert.equal(acc.children.length, 2);
    parent = await client('papa.mukendi@famille.test', T.A.id);
  });

  test('le rôle Parent n’ouvre aucun module de gestion', async () => {
    for (const p of ['/school/students', '/school/payments/journal', '/school/stock/items', '/school/announcements', '/school/reports/overview',
      `/school/students/${ids.s1}`, `/school/students/${ids.s1}/account`, '/school/users']) {
      assert.equal((await parent.get(p)).status, 403, p);
    }
  });
});

describe('Espace parent : ses enfants seulement', () => {
  test('liste et fiche de ses enfants ; un autre élève est introuvable', async () => {
    const kids = ok(await parent.get('/school/portal/children'));
    assert.deepEqual(kids.map((k: any) => k.first_name).sort(), ['Amani', 'Baraka']);
    assert.ok(kids.every((k: any) => k.class_name && k.year_name));
    const d = ok(await parent.get(`/school/portal/children/${ids.s1}`));
    assert.equal(d.student.first_name, 'Amani');
    assert.equal(d.enrollments.length, 1);
    for (const p of [`/school/portal/children/${ids.s3}`, `/school/portal/children/${ids.s3}/account`, `/school/portal/children/${ids.sB}`]) {
      assert.equal((await parent.get(p)).status, 404, p);
    }
    // Un parent ne peut pas viser une autre école, même en changeant l'en-tête.
    assert.equal((await parent.get('/school/portal/children', { 'x-tenant-id': T.B.id })).body.code, 'TENANT_ACCESS_DENIED');
  });

  test('paiement : notification au parent, solde et reçu consultables ; annulation notifiée', async () => {
    const charge = ok(await T.A.owner.post(`/school/students/${ids.s1}/charges`, { label: 'Minerval T1', amount: '100', currency: 'USD' }), 201);
    ok(await T.A.owner.post(`/school/students/${ids.s3}/charges`, { label: 'Minerval T1', amount: '100', currency: 'USD' }), 201);
    const pay = ok(await cashier.post('/school/payments', { studentId: ids.s1, amount: '40', currency: 'USD', method: 'cash' }), 201).payment;
    ids.pay1 = pay.id;
    const pay3 = ok(await cashier.post('/school/payments', { studentId: ids.s3, amount: '10', currency: 'USD', method: 'cash' }), 201).payment;

    const n = ok(await parent.get('/school/notifications'));
    assert.equal(n.unread, 1);
    assert.equal(n.items[0].kind, 'payment');
    assert.match(n.items[0].title, /Amani/);
    assert.match(n.items[0].body, new RegExp(pay.receipt_no));
    assert.equal(n.items[0].link, `parent/${ids.s1}?tab=frais`);

    const acc = ok(await parent.get(`/school/portal/children/${ids.s1}/account`));
    assert.equal(acc.totals.USD.balance, '60.00');
    assert.equal(acc.charges[0].id, charge.id);
    assert.equal(acc.payments.length, 1);
    assert.equal(acc.payments[0].cashier, undefined, 'le nom du caissier ne sort pas');
    const rec = ok(await parent.get(`/school/portal/children/${ids.s1}/payments/${ids.pay1}`));
    assert.equal(rec.receipt_no, pay.receipt_no);
    // Le reçu d'un autre élève n'est pas accessible, même par le chemin d'un de ses enfants.
    assert.equal((await parent.get(`/school/portal/children/${ids.s1}/payments/${pay3.id}`)).status, 404);
    assert.equal((await parent.get(`/school/portal/children/${ids.s3}/payments/${pay3.id}`)).status, 404);

    ok(await director.post(`/school/payments/${ids.pay1}/cancel`, { reason: 'Erreur de caisse' }), 201);
    const n2 = ok(await parent.get('/school/notifications?unread=1'));
    assert.equal(n2.unread, 2);
    assert.equal(n2.items[0].kind, 'payment_cancelled');
    assert.match(n2.items[0].body, /Erreur de caisse/);
    assert.equal(ok(await parent.get(`/school/portal/children/${ids.s1}/account`)).totals.USD.balance, '100.00');
  });

  test('notifications : chacun ne lit et ne marque que les siennes', async () => {
    const mine = ok(await parent.get('/school/notifications'));
    // Le propriétaire ne voit pas les notifications du parent…
    const own = ok(await T.A.owner.get('/school/notifications'));
    assert.ok(own.items.every((x: any) => !mine.items.some((m: any) => m.id === x.id)));
    // … et ne peut pas les marquer comme lues.
    assert.equal(ok(await T.A.owner.post('/school/notifications/read', { ids: mine.items.map((m: any) => m.id) }), 201).updated, 0);
    assert.equal(ok(await parent.get('/school/notifications')).unread, 2);
    assert.equal(ok(await parent.post('/school/notifications/read', { ids: [mine.items[0].id] }), 201).updated, 1);
    assert.equal(ok(await parent.post('/school/notifications/read', { all: true }), 201).updated, 1);
    assert.equal(ok(await parent.get('/school/notifications')).unread, 0);
    assert.equal((await parent.post('/school/notifications/read', {})).status, 400);
  });

  test('bulletins : seulement publiés, réduits à l’enfant ; publication et retrait notifiés', async () => {
    const a = T.A.owner;
    const math = ok(await a.post('/school/subjects', { code: 'MATH', name: 'Mathématiques' }), 201).id;
    ok(await a.post('/school/grading-schemes/defaults', { academicYearId: ids.yearA }), 201);
    const scheme = ok(await a.get('/school/grading-schemes')).schemes.find((s: any) => s.term_label === 'Trimestre');
    const p1 = scheme.periods.find((p: any) => p.code === 'P1').id;
    const cc = ok(await a.post('/school/class-courses', { classId: ids.classA, subjectId: math, maxPeriod: 20 }), 201).id;
    ok(await a.post(`/school/evaluation-periods/${p1}/status`, { status: 'open' }), 201);
    const sheet = ok(await a.get(`/school/grade-sheets/${cc}/${p1}`));
    const scores = [14, 9, 17];
    const r = ok(await a.put(`/school/grade-sheets/${cc}/${p1}/grades`, {
      grades: sheet.students.map((s: any, i: number) => ({ enrollmentId: s.enrollment_id, score: scores[i], absence: null })),
    }));
    ok(await a.post(`/school/grade-sheets/${r.sheetId}/submit`), 201);
    ok(await prefect.post(`/school/grade-sheets/${r.sheetId}/validate`), 201);

    assert.equal(ok(await parent.get(`/school/portal/children/${ids.s1}`)).publications.length, 0, 'rien avant publication');
    const pub = ok(await prefect.post('/school/reports/publish', { classId: ids.classA, periodId: p1 }), 201);
    ids.pub = pub.id;
    const n = ok(await parent.get('/school/notifications?unread=1'));
    assert.equal(n.items.filter((x: any) => x.kind === 'report').length, 2, 'un avis par enfant');

    const pubs = ok(await parent.get(`/school/portal/children/${ids.s1}`)).publications;
    assert.equal(pubs.length, 1);
    const rep = ok(await parent.get(`/school/portal/children/${ids.s1}/reports/${ids.pub}`));
    assert.equal(rep.report.students.length, 1, 'seule la ligne de son enfant');
    assert.equal(rep.report.students[0].studentId, ids.s1);
    assert.equal(rep.classSize, 3);
    assert.ok(rep.report.students[0].totals[p1].rank >= 1);
    // Bulletin d'un élève qui n'est pas le sien : introuvable.
    assert.equal((await parent.get(`/school/portal/children/${ids.s3}/reports/${ids.pub}`)).status, 404);
    assert.equal(ok(await parent.get('/school/portal/children')).find((k: any) => k.id === ids.s1).reportCount, 1);

    ok(await director.post(`/school/reports/publications/${ids.pub}/cancel`, { reason: 'Correction de cote' }), 201);
    const n2 = ok(await parent.get('/school/notifications?unread=1'));
    assert.equal(n2.items.filter((x: any) => x.kind === 'report_cancelled').length, 2);
    assert.equal(ok(await parent.get(`/school/portal/children/${ids.s1}`)).publications.length, 0);
    assert.equal((await parent.get(`/school/portal/children/${ids.s1}/reports/${ids.pub}`)).status, 404);
  });
});

describe('Communiqués', () => {
  test('audiences : parents, personnel, une classe ; destinataires comptés', async () => {
    assert.equal((await cashier.post('/school/announcements', { title: 'Pirate', body: 'x', audience: 'all' })).status, 403);
    assert.equal((await secretary.post('/school/announcements', { title: 'Sans classe', body: 'x', audience: 'class' })).status, 400);
    assert.equal(ok(await secretary.get('/school/announcements/preview?audience=parents')).recipients, 1);
    const toParents = ok(await secretary.post('/school/announcements', { title: 'Réunion des parents', body: 'Samedi à 9 h.', audience: 'parents' }), 201);
    assert.equal(toParents.recipients, 1);
    ids.annParents = toParents.id;
    // Personnel : tous les membres sauf le parent et l'auteur (7 membres du personnel − 1).
    const toStaff = ok(await director.post('/school/announcements', { title: 'Conseil des enseignants', body: 'Lundi.', audience: 'staff' }), 201);
    assert.equal(toStaff.recipients, 6);
    ok(await secretary.post('/school/announcements', { title: 'Sortie de la classe', body: 'Vendredi.', audience: 'class', classId: ids.classA }), 201);
    // Une classe de l'autre école n'est pas une audience possible.
    assert.equal((await secretary.post('/school/announcements', { title: 'Intrus', body: 'x', audience: 'class', classId: ids.classB })).status, 404);

    const seen = ok(await parent.get('/school/portal/announcements')).map((x: any) => x.title);
    assert.deepEqual(seen.sort(), ['Réunion des parents', 'Sortie de la classe']);
    const pn = ok(await parent.get('/school/notifications?unread=1')).items.filter((x: any) => x.kind === 'announcement');
    assert.equal(pn.length, 2);
    assert.ok(pn.every((x: any) => x.link === 'parent?tab=communiques'));
    const sn = ok(await cashier.get('/school/notifications')).items.filter((x: any) => x.kind === 'announcement');
    assert.deepEqual(sn.map((x: any) => x.title), ['Communiqué : Conseil des enseignants']);
    assert.equal(ok(await cashier.get('/school/announcements')).length, 3, 'le personnel consulte la liste');
  });

  test('retrait motivé, une seule fois ; le parent ne voit plus le communiqué', async () => {
    assert.equal((await secretary.post(`/school/announcements/${ids.annParents}/withdraw`, { reason: '' })).status, 400);
    ok(await secretary.post(`/school/announcements/${ids.annParents}/withdraw`, { reason: 'Date changée' }), 201);
    assert.equal((await secretary.post(`/school/announcements/${ids.annParents}/withdraw`, { reason: 'Encore' })).body.code, 'ALREADY_WITHDRAWN');
    const seen = ok(await parent.get('/school/portal/announcements')).map((x: any) => x.title);
    assert.deepEqual(seen, ['Sortie de la classe']);
    const list = ok(await secretary.get('/school/announcements'));
    assert.equal(list.find((x: any) => x.id === ids.annParents).withdraw_reason, 'Date changée');
    assert.equal(ok(await T.B.owner.get('/school/announcements')).length, 0, 'B ne voit pas les communiqués de A');
  });
});

describe('Stocks', () => {
  test('articles : créés par l’économe, code unique ; le caissier n’y accède pas', async () => {
    assert.equal((await cashier.get('/school/stock/items')).status, 403);
    assert.equal((await accountant.post('/school/stock/items', { code: 'X', name: 'Pirate', unit: 'pièce' })).status, 403);
    const craie = ok(await storekeeper.post('/school/stock/items', { code: 'craie', name: 'Craie blanche (boîte)', category: 'Fournitures', unit: 'boîte', minQty: 10 }), 201);
    ids.craie = craie.id;
    ids.cahier = ok(await storekeeper.post('/school/stock/items', { code: 'CAH-96', name: 'Cahier 96 pages', category: 'Fournitures', unit: 'pièce', minQty: 0 }), 201).id;
    assert.equal((await storekeeper.post('/school/stock/items', { code: 'CRAIE', name: 'Doublon', unit: 'boîte' })).body.code, 'ITEM_EXISTS');
    assert.equal((await storekeeper.post('/school/stock/items', { code: 'SAVON', name: 'Savon', unit: 'pièce', minQty: 1.2345 })).status, 400);
    const list = ok(await accountant.get('/school/stock/items'));
    assert.equal(list.items.length, 2);
    assert.equal(list.items.find((i: any) => i.code === 'CRAIE').qty, '0.000');
  });

  test('entrées et sorties : stock jamais négatif, idempotence, valeur par devise', async () => {
    const clientRef = randomUUID();
    const e1 = ok(await storekeeper.post('/school/stock/movements', {
      itemId: ids.craie, kind: 'in', category: 'purchase', qty: 30, unitCost: 2.5, currency: 'USD', party: 'Librairie du Lac', clientRef,
    }), 201);
    assert.equal(e1.qty_after, '30.000');
    ids.entry = e1.id;
    const replay = ok(await storekeeper.post('/school/stock/movements', {
      itemId: ids.craie, kind: 'in', category: 'purchase', qty: 30, unitCost: 2.5, currency: 'USD', party: 'Librairie du Lac', clientRef,
    }), 201);
    assert.equal(replay.replayed, true);
    assert.equal(replay.id, e1.id);
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'in', category: 'purchase', qty: 5, clientRef })).body.code, 'CLIENT_REF_REUSED');
    ok(await storekeeper.post('/school/stock/movements', { itemId: ids.cahier, kind: 'in', category: 'purchase', qty: 200, unitCost: 1400, currency: 'CDF' }), 201);

    // Sorties : bénéficiaire exigé pour une remise, motif pour une perte, jamais plus que le stock.
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'issue', qty: 5 })).body.code, 'PARTY_REQUIRED');
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'loss', qty: 1 })).body.code, 'REASON_REQUIRED');
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'purchase', qty: 1 })).body.code, 'INVALID_CATEGORY');
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'issue', qty: 31, party: 'Classe P1 A' })).body.code, 'STOCK_INSUFFICIENT');
    const out = ok(await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'issue', qty: 12, party: 'Classe P1 A' }), 201);
    assert.equal(out.qty, '-12.000');
    assert.equal(out.qty_after, '18.000');
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'in', category: 'purchase', qty: 1, movedOn: '2999-01-01' })).status, 400);
    assert.equal((await secretary.post('/school/stock/movements', { itemId: ids.craie, kind: 'in', category: 'donation', qty: 1 })).status, 403);

    const list = ok(await storekeeper.get('/school/stock/items'));
    const value = Object.fromEntries(list.value.map((v: any) => [v.currency, v.value]));
    assert.deepEqual(value, { CDF: '280000.00', USD: '45.00' }, 'valeurs séparées par devise, jamais additionnées');
  });

  test('annulation : motivée, par une autre personne, une seule fois ; ajustements non annulables', async () => {
    const out = ok(await storekeeper.post('/school/stock/movements', { itemId: ids.cahier, kind: 'out', category: 'issue', qty: 50, party: 'Secrétariat' }), 201);
    assert.equal((await storekeeper.post(`/school/stock/movements/${out.id}/reverse`, { reason: 'Erreur' })).status, 403, 'l’économe n’a pas le droit d’annuler');
    assert.equal((await T.A.owner.post(`/school/stock/movements/${out.id}/reverse`, { reason: '' })).status, 400);
    const rev = ok(await accountant.post(`/school/stock/movements/${out.id}/reverse`, { reason: 'Quantité erronée' }), 201);
    assert.ok(rev.reversed_by_id);
    assert.equal(rev.reversal_reason, 'Quantité erronée');
    assert.equal((await director.post(`/school/stock/movements/${out.id}/reverse`, { reason: 'Encore' })).body.code, 'ALREADY_CANCELLED');
    const item = ok(await storekeeper.get(`/school/stock/items/${ids.cahier}`));
    assert.equal(item.item.qty, '200.000');
    // Le directeur saisit puis ne peut pas annuler lui-même.
    const own = ok(await director.post('/school/stock/movements', { itemId: ids.cahier, kind: 'out', category: 'other', qty: 1, notes: 'Test' }), 201);
    assert.equal((await director.post(`/school/stock/movements/${own.id}/reverse`, { reason: 'Je me corrige' })).body.code, 'SELF_REVERSAL_FORBIDDEN');
    // Une entrée annulée sort du calcul du dernier coût.
    ok(await accountant.post(`/school/stock/movements/${own.id}/reverse`, { reason: 'Saisie de test' }), 201);
  });

  test('stock bas : alerte aux gestionnaires du stock seulement', async () => {
    const before = ok(await storekeeper.get('/school/notifications')).items.filter((x: any) => x.kind === 'stock_alert').length;
    ok(await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'issue', qty: 9, party: 'Classe P1 A' }), 201);
    const alerts = ok(await storekeeper.get('/school/notifications')).items.filter((x: any) => x.kind === 'stock_alert');
    assert.equal(alerts.length, before + 1);
    assert.match(alerts[0].title, /Craie/);
    assert.match(alerts[0].body, /Reste 9/);
    assert.equal(alerts[0].link, `stocks/${ids.craie}`);
    assert.equal(ok(await director.get('/school/notifications')).items.filter((x: any) => x.kind === 'stock_alert').length, 1);
    assert.equal(ok(await cashier.get('/school/notifications')).items.filter((x: any) => x.kind === 'stock_alert').length, 0);
    // Déjà sous le seuil : pas de nouvelle alerte à chaque sortie.
    ok(await storekeeper.post('/school/stock/movements', { itemId: ids.craie, kind: 'out', category: 'issue', qty: 1, party: 'Classe P1 A' }), 201);
    assert.equal(ok(await storekeeper.get('/school/notifications')).items.filter((x: any) => x.kind === 'stock_alert').length, before + 1);
    assert.equal(ok(await storekeeper.get('/school/stock/items')).alerts, 1);
  });

  test('inventaire : compté par l’économe, validé par une autre personne, écarts en ajustements', async () => {
    const c = ok(await storekeeper.post('/school/stock/counts', {}), 201);
    assert.equal((await storekeeper.post('/school/stock/counts', {})).body.code, 'COUNT_IN_PROGRESS');
    const d = ok(await storekeeper.get(`/school/stock/counts/${c.id}`));
    assert.equal(d.lines.length, 2);
    assert.equal(d.canValidate, false);
    assert.equal((await storekeeper.post(`/school/stock/counts/${c.id}/validate`)).status, 403, 'l’économe ne valide pas');
    assert.equal((await accountant.post(`/school/stock/counts/${c.id}/validate`)).body.code, 'EMPTY_COUNT');
    ok(await storekeeper.put(`/school/stock/counts/${c.id}/lines`, { lines: [{ itemId: ids.craie, countedQty: 6 }, { itemId: ids.cahier, countedQty: 200 }] }));
    const v = ok(await accountant.post(`/school/stock/counts/${c.id}/validate`), 201);
    assert.equal(v.adjustments, 1, 'seul l’article en écart est ajusté');
    const craie = ok(await storekeeper.get(`/school/stock/items/${ids.craie}`));
    assert.equal(craie.item.qty, '6.000');
    const adj = craie.movements[0];
    assert.deepEqual([adj.kind, adj.qty, adj.count_id], ['adjust', '-2.000', c.id]);
    assert.equal((await accountant.post(`/school/stock/movements/${adj.id}/reverse`, { reason: 'Non' })).body.code, 'NOT_REVERSIBLE');
    const closed = ok(await storekeeper.get(`/school/stock/counts/${c.id}`));
    assert.equal(closed.count.status, 'validated');
    assert.deepEqual(closed.lines.find((l: any) => l.item_id === ids.craie), {
      item_id: ids.craie, code: 'CRAIE', name: 'Craie blanche (boîte)', unit: 'boîte', category: 'Fournitures', system_qty: '8.000', counted_qty: '6.000',
    });
    assert.equal((await storekeeper.put(`/school/stock/counts/${c.id}/lines`, { lines: [{ itemId: ids.craie, countedQty: 7 }] })).body.code, 'COUNT_STATE');
    // Un nouvel inventaire peut être ouvert puis annulé (motif).
    const c2 = ok(await storekeeper.post('/school/stock/counts', {}), 201);
    ok(await storekeeper.post(`/school/stock/counts/${c2.id}/cancel`, { reason: 'Recomptage reporté' }), 201);
    assert.equal(ok(await storekeeper.get('/school/stock/counts')).length, 2);
  });

  test('journal, exports CSV et article désactivé', async () => {
    const j = ok(await accountant.get('/school/stock/movements'));
    assert.ok(j.rows.length >= 8);
    const csv = await storekeeper.get('/school/stock/movements.csv');
    assert.equal(csv.status, 200);
    assert.match(String(csv.body), /Craie blanche/);
    const lv = await accountant.get('/school/stock/items.csv');
    assert.match(String(lv.body), /CAH-96/);
    ok(await storekeeper.patch(`/school/stock/items/${ids.cahier}`, { isActive: false }));
    assert.equal((await storekeeper.post('/school/stock/movements', { itemId: ids.cahier, kind: 'in', category: 'donation', qty: 1 })).body.code, 'ITEM_INACTIVE');
    assert.equal((await storekeeper.patch(`/school/stock/items/${ids.craie}`, { unit: 'pièce' })).body.code, 'UNIT_LOCKED');
  });

  test('isolation : une autre école ne voit ni ne touche les stocks', async () => {
    const b = T.B.owner;
    assert.equal(ok(await b.get('/school/stock/items')).items.length, 0);
    assert.equal((await b.get(`/school/stock/items/${ids.craie}`)).status, 404);
    assert.equal((await b.post('/school/stock/movements', { itemId: ids.craie, kind: 'in', category: 'donation', qty: 1 })).status, 400);
    assert.equal((await b.post(`/school/stock/movements/${ids.entry}/reverse`, { reason: 'Intrusion' })).status, 404);
    assert.equal(ok(await b.get('/school/stock/counts')).length, 0);
    assert.equal(ok(await b.get('/school/notifications')).items.length, 0);
  });
});

describe('Retrait de l’accès parent', () => {
  test('motivé ; le compte perd l’espace parent', async () => {
    assert.equal((await secretary.post(`/school/guardians/${ids.g1}/portal-revoke`, { reason: '' })).status, 400);
    ok(await secretary.post(`/school/guardians/${ids.g1}/portal-revoke`, { reason: 'Changement de tuteur' }), 201);
    assert.equal((await parent.get('/school/portal/children')).status, 403);
    assert.equal((await secretary.post(`/school/guardians/${ids.g1}/portal-revoke`, { reason: 'Encore' })).body.code, 'PORTAL_NOT_OPEN');
    // Réouverture : le compte existe déjà, aucun mot de passe exigé.
    const r = ok(await secretary.post(`/school/guardians/${ids.g1}/portal-access`, {}), 201);
    assert.equal(r.accountCreated, false);
    assert.equal(ok(await parent.get('/school/portal/children')).length, 2);
  });
});

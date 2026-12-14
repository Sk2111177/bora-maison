/**
 * Phase 3 — frais, taux USD/CDF, paiements, reçus, rapports.
 * Tests de bout en bout sur l'API réelle : montants exacts, conversions
 * figées, séparation des tâches, idempotence, concurrence, isolation.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminTotp, ApiClient, ownerClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';

let app: TestApp;
const T: Record<'A' | 'B', { id: string; owner: ApiClient }> = {} as any;
let cashier: ApiClient;
let accountant: ApiClient;
let today: string;
const ids: Record<string, string> = {};

async function client(email: string, tenantId: string) {
  const c = new ApiClient(app.url);
  const r = await c.login(email);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.tenantId = tenantId;
  return c;
}

function daysAgo(n: number) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

async function addMember(owner: ApiClient, tenantId: string, email: string, roleCode: string) {
  const role = (await owner.get('/school/roles')).body.find((r: any) => r.code === roleCode);
  const r = await owner.post('/school/users', { email, fullName: roleCode, initialPassword: PASSWORD, roleIds: [role.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return client(email, tenantId);
}

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `fin-${k.toLowerCase()}`, name: `École ${k}`, baseCurrency: k === 'A' ? 'USD' : 'CDF',
      owner: { email: `fin-owner-${k.toLowerCase()}@school.test`, fullName: `Propriétaire ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`fin-owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
  cashier = await addMember(T.A.owner, T.A.id, 'caisse-a@school.test', 'cashier');
  accountant = await addMember(T.A.owner, T.A.id, 'compta-a@school.test', 'accountant');
  today = (await T.A.owner.get('/school/rates/current')).body.today;

  // Année en cours (contient aujourd'hui), niveaux, une classe P1 et une P2.
  const a = T.A.owner;
  const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 8 ? 1 : 0);
  ids.year = (await a.post('/school/years', { name: `${y}-${y + 1}`, startsOn: `${y}-08-01`, endsOn: `${y + 1}-07-31` })).body.id;
  await a.post('/school/levels/defaults');
  const levels = (await a.get('/school/levels')).body;
  ids.P1 = levels.find((l: any) => l.code === 'P1').id;
  ids.P2 = levels.find((l: any) => l.code === 'P2').id;
  ids.cP1 = (await a.post('/school/classes', { academicYearId: ids.year, levelId: ids.P1, division: 'A' })).body.id;
  ids.cP2 = (await a.post('/school/classes', { academicYearId: ids.year, levelId: ids.P2, division: 'A' })).body.id;
  // Un élève inscrit AVANT la création des tarifs.
  ids.early = (await a.post('/school/students', { lastName: 'Avant', firstName: 'Tarif', gender: 'M', enrollment: { classId: ids.cP1 } })).body.id;
  // École B : un élève.
  const yb = (await T.B.owner.post('/school/years', { name: `${y}-${y + 1}`, startsOn: `${y}-08-01`, endsOn: `${y + 1}-07-31` })).body.id;
  await T.B.owner.post('/school/levels/defaults');
  const lb = (await T.B.owner.get('/school/levels')).body.find((l: any) => l.code === 'P1').id;
  const cb = (await T.B.owner.post('/school/classes', { academicYearId: yb, levelId: lb, division: 'A' })).body.id;
  ids.studentB = (await T.B.owner.post('/school/students', { lastName: 'Bahati', firstName: 'Ruth', gender: 'F', enrollment: { classId: cb } })).body.id;
});

after(async () => {
  await app?.close();
});

describe('Types de frais et tarifs', () => {
  test('types suggérés chargés sans doublon ; code unique', async () => {
    const r1 = await T.A.owner.post('/school/fee-types/defaults');
    assert.equal(r1.body.created, 5);
    assert.equal((await T.A.owner.post('/school/fee-types/defaults')).body.created, 0);
    const types = (await T.A.owner.get('/school/fee-types')).body;
    ids.ftInscr = types.find((t: any) => t.code === 'INSCR').id;
    ids.ftMinerval = types.find((t: any) => t.code === 'MINERVAL').id;
    ids.ftBulletin = types.find((t: any) => t.code === 'BULLETIN').id;
    assert.equal((await T.A.owner.post('/school/fee-types', { code: 'INSCR', name: 'Doublon' })).status, 409);
    assert.equal((await T.B.owner.get('/school/fee-types')).body.length, 0, 'B ne voit pas les types de A');
  });

  test('tarifs : montants en chaîne exacte, devise obligatoire ; le caissier ne peut pas créer', async () => {
    const a = T.A.owner;
    const base = { academicYearId: ids.year };
    const s1 = await a.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftInscr, label: 'Inscription', amount: '20', currency: 'USD', dueDate: daysAgo(40) });
    assert.equal(s1.status, 201, JSON.stringify(s1.body));
    assert.equal(s1.body.amount, '20.00');
    const s2 = await a.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftMinerval, levelId: ids.P1, label: 'Minerval T1', amount: '100.00', currency: 'USD', dueDate: daysAgo(10) });
    assert.equal(s2.status, 201);
    ids.schedMinerval = s2.body.id;
    const s3 = await a.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftBulletin, label: 'Bulletin', amount: '15000', currency: 'CDF' });
    assert.equal(s3.status, 201);
    // P2 seulement : ne doit pas toucher les élèves de P1.
    assert.equal((await a.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftMinerval, levelId: ids.P2, label: 'Minerval P2', amount: '120', currency: 'USD' })).status, 201);
    for (const bad of [{ amount: '0' }, { amount: '-5' }, { amount: '10.123' }, { amount: 10 }, { currency: 'EUR' }]) {
      const r = await a.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftInscr, label: 'X invalide', amount: '5', currency: 'USD', ...bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    assert.equal((await cashier.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftInscr, label: 'Caisse', amount: '5', currency: 'USD' })).status, 403);
    // B ne peut pas créer un tarif sur l'année ou le type de A.
    assert.equal((await T.B.owner.post('/school/fee-schedules', { ...base, feeTypeId: ids.ftInscr, label: 'Intrus', amount: '5', currency: 'USD' })).status, 404);
  });

  test('une inscription génère automatiquement les frais du niveau', async () => {
    const r = await T.A.owner.post('/school/students', { lastName: 'Kasongo', firstName: 'Marie', gender: 'F', enrollment: { classId: ids.cP1 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.s1 = r.body.id;
    const acc = (await T.A.owner.get(`/school/students/${ids.s1}/account`)).body;
    assert.deepEqual(acc.charges.map((c: any) => c.label).sort(), ['Bulletin', 'Inscription', 'Minerval T1']);
    // Totaux séparés par devise : jamais d'addition USD + CDF.
    assert.deepEqual(acc.totals, {
      USD: { due: '120.00', reduced: '0.00', paid: '0.00', balance: '120.00' },
      CDF: { due: '15000.00', reduced: '0.00', paid: '0.00', balance: '15000.00' },
    });
  });

  test('« appliquer à l\'année » rattrape les élèves déjà inscrits, sans doublon', async () => {
    const r1 = await T.A.owner.post(`/school/years/${ids.year}/apply-fees`);
    assert.equal(r1.status, 201);
    assert.equal(r1.body.created, 3, 'les 3 frais de l\'élève inscrit avant les tarifs');
    assert.equal((await T.A.owner.post(`/school/years/${ids.year}/apply-fees`)).body.created, 0);
  });

  test('modifier un tarif ne change pas les frais déjà générés', async () => {
    const r = await T.A.owner.patch(`/school/fee-schedules/${ids.schedMinerval}`, { amount: '150' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.amount, '150.00');
    const acc = (await T.A.owner.get(`/school/students/${ids.s1}/account`)).body;
    assert.equal(acc.charges.find((c: any) => c.label === 'Minerval T1').amount, '100.00');
  });
});

describe('Taux de change', () => {
  test('sans taux, un encaissement qui demande une conversion est refusé', async () => {
    const r = await cashier.post('/school/payments', { studentId: ids.s1, amount: '15000', currency: 'CDF', method: 'cash' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'RATE_MISSING');
    // En USD vers des frais USD : aucune conversion, donc pas besoin de taux.
    const ok = await cashier.post('/school/payments', {
      studentId: ids.early, amount: '20', currency: 'USD', method: 'cash',
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.payment.fx_usd_cdf, null);
    ids.payNoFx = ok.body.payment.id;
  });

  test('le caissier ne saisit pas le taux ; date future et valeurs invalides refusées', async () => {
    assert.equal((await cashier.post('/school/rates', { rate: '2800', source: 'BCC' })).status, 403);
    assert.equal((await T.A.owner.post('/school/rates', { rate: '2800', source: 'BCC', rateDate: '2999-01-01' })).status, 400);
    assert.equal((await T.A.owner.post('/school/rates', { rate: '0', source: 'BCC' })).status, 400);
    assert.equal((await T.A.owner.post('/school/rates', { rate: 2800, source: 'BCC' })).status, 400);
  });

  test('un taux trop ancien n\'est pas utilisé', async () => {
    const r = await accountant.post('/school/rates', { rate: '2700', source: 'BCC', rateDate: daysAgo(30) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = await cashier.post('/school/payments', { studentId: ids.s1, amount: '15000', currency: 'CDF', method: 'cash' });
    assert.equal(p.status, 409);
    assert.equal(p.body.code, 'RATE_STALE');
    const cur = (await cashier.get('/school/rates/current')).body;
    assert.equal(cur.usable, false);
  });

  test('taux du jour enregistré, avec historique', async () => {
    const r = await accountant.post('/school/rates', { rate: '2800.5', source: 'Banque centrale', note: 'Taux indicatif' });
    assert.equal(r.status, 201);
    assert.equal(r.body.rate, '2800.500000');
    assert.equal(r.body.rate_date, today);
    const cur = (await cashier.get('/school/rates/current')).body;
    assert.equal(cur.usable, true);
    assert.equal(cur.rate.rate, '2800.500000');
    assert.equal((await T.A.owner.get('/school/rates')).body.length, 2);
    assert.equal((await T.B.owner.get('/school/rates')).body.length, 0);
  });
});

describe('Encaissements et reçus', () => {
  test('paiement en USD réparti sur les frais les plus anciens ; reçu numéroté', async () => {
    const r = await cashier.post('/school/payments', {
      studentId: ids.s1, amount: '50', currency: 'USD', method: 'mobile_money', reference: 'MP-123', payerName: 'Papa Kasongo',
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = r.body.payment;
    ids.pay1 = p.id;
    ids.verify1 = p.verify_token;
    assert.match(p.receipt_no, new RegExp(`^${today.slice(0, 4)}-\\d{6}$`));
    assert.equal(p.amount, '50.00');
    assert.equal(p.reference_currency, 'USD');
    assert.equal(p.amount_reference, '50.00');
    // Inscription (échéance la plus ancienne) soldée, puis 30 sur le minerval.
    assert.deepEqual(p.allocations.map((a: any) => [a.label, a.applied_amount]), [['Inscription', '20.00'], ['Minerval T1', '30.00']]);
    const acc = (await cashier.get(`/school/students/${ids.s1}/account`)).body;
    assert.equal(acc.totals.USD.balance, '70.00');
    assert.equal(acc.totals.CDF.balance, '15000.00');
  });

  test('les numéros de reçu se suivent sans trou', async () => {
    const a = (await cashier.get(`/school/payments/${ids.payNoFx}`)).body.receipt_no;
    const b = (await cashier.get(`/school/payments/${ids.pay1}`)).body.receipt_no;
    assert.equal(Number(b.slice(5)), Number(a.slice(5)) + 1);
  });

  test('paiement en CDF d\'un frais en USD : conversion exacte au taux figé', async () => {
    // Reste 70 USD sur le minerval ; 70 × 2800,5 = 196 035 CDF.
    const charges = (await cashier.get(`/school/students/${ids.s1}/account`)).body.charges;
    ids.chMinerval = charges.find((c: any) => c.label === 'Minerval T1').id;
    ids.chBulletin = charges.find((c: any) => c.label === 'Bulletin').id;
    const r = await cashier.post('/school/payments', {
      studentId: ids.s1, amount: '196035', currency: 'CDF', method: 'cash', allocations: [{ chargeId: ids.chMinerval, amount: '196035' }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = r.body.payment;
    ids.pay2 = p.id;
    assert.equal(p.fx_usd_cdf, '2800.500000');
    assert.equal(p.fx_rate_date, today);
    assert.equal(p.amount_reference, '70.00');
    assert.equal(p.allocations[0].applied_amount, '70.00');
    assert.equal(p.allocations[0].balance_now, '0.00');
  });

  test('montant supérieur au reste à payer : refusé (pas de trop-perçu silencieux)', async () => {
    const r = await cashier.post('/school/payments', { studentId: ids.s1, amount: '20000', currency: 'CDF', method: 'cash' });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'OVERPAYMENT');
    const r2 = await cashier.post('/school/payments', {
      studentId: ids.s1, amount: '100', currency: 'CDF', method: 'cash', allocations: [{ chargeId: ids.chBulletin, amount: '50' }],
    });
    assert.equal(r2.status, 400);
    assert.equal(r2.body.code, 'ALLOCATION_MISMATCH');
    assert.equal((await cashier.post('/school/payments', { studentId: ids.s1, amount: '10', currency: 'CDF', method: 'cash', paidOn: '2999-01-01' })).status, 400);
    assert.equal((await cashier.post('/school/payments', { studentId: ids.s1, amount: '10', currency: 'CDF', method: 'cash', paidOn: daysAgo(90) })).status, 400);
  });

  test('double soumission (même référence client) : un seul paiement, même reçu', async () => {
    const clientRef = randomUUID();
    const body = { studentId: ids.s1, amount: '5000', currency: 'CDF', method: 'cash', clientRef };
    const [r1, r2] = await Promise.all([cashier.post('/school/payments', body), cashier.post('/school/payments', body)]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 201]);
    assert.equal(r1.body.payment.id, r2.body.payment.id);
    assert.equal([r1.body.replayed, r2.body.replayed].filter(Boolean).length, 1);
    ids.pay3 = r1.body.payment.id;
    const reuse = await cashier.post('/school/payments', { ...body, amount: '6000' });
    assert.equal(reuse.status, 409);
    assert.equal(reuse.body.code, 'CLIENT_REF_REUSED');
    assert.equal((await cashier.get(`/school/students/${ids.s1}/account`)).body.totals.CDF.balance, '10000.00');
  });

  test('deux caissiers qui encaissent le même solde en même temps : un seul passe', async () => {
    const body = { studentId: ids.s1, amount: '10000', currency: 'CDF', method: 'cash' };
    const res = await Promise.all([cashier.post('/school/payments', body), T.A.owner.post('/school/payments', body)]);
    const codes = res.map((r) => r.status).sort();
    assert.deepEqual(codes, [201, 409], JSON.stringify(res.map((r) => r.body)));
    const acc = (await cashier.get(`/school/students/${ids.s1}/account`)).body;
    assert.equal(acc.totals.CDF.balance, '0.00');
    assert.equal(acc.totals.USD.balance, '0.00');
    ids.payConcurrent = res.find((r) => r.status === 201)!.body.payment.id;
    const none = await cashier.post('/school/payments', { studentId: ids.s1, amount: '1', currency: 'USD', method: 'cash' });
    assert.equal(none.body.code, 'NO_OUTSTANDING');
  });

  test('un nouveau taux ne recalcule jamais un paiement passé', async () => {
    assert.equal((await accountant.post('/school/rates', { rate: '3100', source: 'Marché' })).status, 201);
    const p = (await cashier.get(`/school/payments/${ids.pay2}`)).body;
    assert.equal(p.fx_usd_cdf, '2800.500000');
    assert.equal(p.amount_reference, '70.00');
  });

  test('impression : ORIGINAL puis DUPLICATA', async () => {
    const r1 = await cashier.post(`/school/payments/${ids.pay1}/print`);
    assert.equal(r1.status, 201);
    assert.equal(r1.body.copy, 'ORIGINAL');
    const r2 = await cashier.post(`/school/payments/${ids.pay1}/print`);
    assert.equal(r2.body.copy, 'DUPLICATA');
    assert.equal(r2.body.print_count, 2);
  });

  test('vérification publique du reçu (QR) : strict minimum, sans connexion', async () => {
    const anon = new ApiClient(app.url);
    const r = await anon.get(`/public/receipts/${ids.verify1}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.amount, '50.00');
    assert.equal(r.body.status, 'valid');
    assert.equal(r.body.student, 'K. Marie');
    assert.deepEqual(Object.keys(r.body).sort(), ['amount', 'cancelled_at', 'currency', 'paid_on', 'receipt_no', 'school_name', 'status', 'student']);
    assert.equal((await anon.get(`/public/receipts/${'x'.repeat(24)}`)).status, 404);
    assert.equal((await anon.get(`/public/receipts/court`)).status, 400);
  });
});

describe('Annulations, réductions, séparation des tâches', () => {
  test('le caissier ne peut pas annuler ; l\'auteur non plus ; motif obligatoire', async () => {
    assert.equal((await cashier.post(`/school/payments/${ids.pay1}/cancel`, { reason: 'Erreur de saisie' })).status, 403);
    assert.equal((await accountant.post(`/school/payments/${ids.pay1}/cancel`, { reason: '' })).status, 400);
    // Le comptable encaisse lui-même : il ne peut pas annuler SON paiement.
    const own = await accountant.post('/school/payments', { studentId: ids.early, amount: '1', currency: 'USD', method: 'cash' });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    const r = await accountant.post(`/school/payments/${own.body.payment.id}/cancel`, { reason: 'Auto-annulation' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'SELF_CANCEL_FORBIDDEN');
    // Une autre personne habilitée le peut.
    assert.equal((await T.A.owner.post(`/school/payments/${own.body.payment.id}/cancel`, { reason: 'Saisie de test' })).status, 201);
  });

  test('annulation par un responsable : le solde est rétabli, le reçu reste visible comme annulé', async () => {
    const r = await accountant.post(`/school/payments/${ids.pay1}/cancel`, { reason: 'Chèque sans provision' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'cancelled');
    const acc = (await cashier.get(`/school/students/${ids.s1}/account`)).body;
    assert.equal(acc.totals.USD.balance, '50.00');
    assert.equal(acc.payments.find((p: any) => p.id === ids.pay1).status, 'cancelled');
    assert.equal((await accountant.post(`/school/payments/${ids.pay1}/cancel`, { reason: 'Encore' })).body.code, 'ALREADY_CANCELLED');
    const pub = (await new ApiClient(app.url).get(`/public/receipts/${ids.verify1}`)).body;
    assert.equal(pub.status, 'cancelled');
  });

  test('réductions : permission de validation, plafonnées au reste à payer', async () => {
    const inscr = (await cashier.get(`/school/students/${ids.s1}/account`)).body.charges.find((c: any) => c.label === 'Inscription');
    assert.equal((await cashier.post(`/school/charges/${inscr.id}/reductions`, { amount: '5', reason: 'Fratrie' })).status, 403);
    const tooHigh = await accountant.post(`/school/charges/${inscr.id}/reductions`, { amount: '25', reason: 'Fratrie' });
    assert.equal(tooHigh.status, 409);
    assert.equal(tooHigh.body.code, 'REDUCTION_TOO_HIGH');
    const ok = await accountant.post(`/school/charges/${inscr.id}/reductions`, { amount: '5', reason: 'Fratrie (2e enfant)' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    let acc = (await cashier.get(`/school/students/${ids.s1}/account`)).body;
    assert.equal(acc.totals.USD.reduced, '5.00');
    assert.equal(acc.totals.USD.balance, '45.00');
    assert.equal((await accountant.post(`/school/reductions/${ok.body.id}/cancel`, { reason: 'Erreur' })).status, 201);
    acc = (await cashier.get(`/school/students/${ids.s1}/account`)).body;
    assert.equal(acc.totals.USD.balance, '50.00');
  });

  test('un frais avec paiements ne peut pas être annulé ; un frais sans paiement oui', async () => {
    const r = await accountant.post(`/school/charges/${ids.chMinerval}/cancel`, { reason: 'Erreur' });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'CHARGE_HAS_PAYMENTS');
    const extra = await accountant.post(`/school/students/${ids.s1}/charges`, { label: 'Sortie pédagogique', amount: '7.5', currency: 'USD' });
    assert.equal(extra.status, 201, JSON.stringify(extra.body));
    assert.equal(extra.body.amount, '7.50');
    assert.equal((await cashier.post(`/school/charges/${extra.body.id}/cancel`, { reason: 'Annulée' })).status, 403);
    assert.equal((await accountant.post(`/school/charges/${extra.body.id}/cancel`, { reason: 'Sortie annulée' })).status, 201);
  });
});

describe('Rapports', () => {
  test('journal de caisse : totaux par devise et par mode, annulés exclus', async () => {
    const j = (await cashier.get(`/school/payments/journal?from=${today}&to=${today}`)).body;
    assert.equal(j.rows.length, 6);
    assert.equal(j.cancelledCount, 2);
    assert.deepEqual(j.totals.USD, { total: '20.00', count: 1, byMethod: { cash: '20.00' } });
    assert.deepEqual(j.totals.CDF, { total: '211035.00', count: 3, byMethod: { cash: '211035.00' } });
    assert.equal((await cashier.get(`/school/payments/journal?from=${today}&to=${daysAgo(1)}`)).status, 400);
  });

  test('export CSV du journal réservé à la permission export', async () => {
    assert.equal((await cashier.get(`/school/payments/journal.csv?from=${today}`)).status, 403);
    const res = await fetch(`${app.url}/school/payments/journal.csv?from=${today}`, {
      headers: { cookie: accountant.cookie, 'x-tenant-id': T.A.id },
    });
    assert.equal(res.status, 200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    assert.match(text, /N° reçu;Matricule/);
    assert.match(text, /Annulé;Chèque sans provision/);
  });

  test('impayés par élève et par devise', async () => {
    const d = (await cashier.get('/school/finance/debtors')).body;
    const s1 = d.rows.filter((r: any) => r.student_id === ids.s1);
    assert.deepEqual(s1.map((r: any) => [r.currency, r.balance]), [['USD', '50.00']]);
    const early = d.rows.filter((r: any) => r.student_id === ids.early);
    assert.deepEqual(early.map((r: any) => [r.currency, r.balance]).sort(), [['CDF', '15000.00'], ['USD', '100.00']]);
    assert.equal(d.totals.USD.balance, '150.00');
    assert.equal(d.totals.CDF.balance, '15000.00');
    const overdue = (await cashier.get('/school/finance/debtors?overdueOnly=true')).body;
    assert.ok(overdue.rows.every((r: any) => r.currency === 'USD'), 'le bulletin sans échéance n\'est pas en retard');
  });

  test('tableau de bord : chiffres par devise et taux du jour', async () => {
    const s = (await cashier.get('/school/finance/summary')).body;
    const usd = s.byCurrency.find((x: any) => x.currency === 'USD');
    const cdf = s.byCurrency.find((x: any) => x.currency === 'CDF');
    assert.equal(usd.charged, '240.00');
    assert.equal(usd.balance, '150.00');
    assert.equal(cdf.balance, '15000.00');
    assert.equal(s.rate.rate, '3100.000000');
    assert.equal(s.daily.length, 60);
    assert.equal(s.collected.find((x: any) => x.currency === 'CDF').today, '211035.00');
  });

  test('le secrétariat consulte mais n\'encaisse pas ; l\'enseignant ne voit rien', async () => {
    const sec = await addMember(T.A.owner, T.A.id, 'secretariat-a@school.test', 'secretary');
    assert.equal((await sec.get(`/school/students/${ids.s1}/account`)).status, 200);
    assert.equal((await sec.post('/school/payments', { studentId: ids.s1, amount: '1', currency: 'USD', method: 'cash' })).status, 403);
    const prof = await addMember(T.A.owner, T.A.id, 'prof-fin@school.test', 'teacher');
    for (const p of [`/school/students/${ids.s1}/account`, '/school/payments/journal', '/school/finance/summary', '/school/rates']) {
      assert.equal((await prof.get(p)).status, 403, p);
    }
  });
});

describe('Isolation entre écoles', () => {
  test('B ne peut ni lire ni encaisser ni annuler chez A', async () => {
    const b = T.B.owner;
    assert.equal((await b.get(`/school/payments/${ids.pay2}`)).status, 404);
    assert.equal((await b.get(`/school/students/${ids.s1}/account`)).status, 404);
    assert.equal((await b.post('/school/payments', { studentId: ids.s1, amount: '1', currency: 'USD', method: 'cash' })).status, 404);
    assert.equal((await b.post(`/school/payments/${ids.pay2}/cancel`, { reason: 'Intrusion' })).status, 404);
    assert.equal((await b.post(`/school/payments/${ids.pay2}/print`)).status, 404);
    assert.equal((await b.post(`/school/charges/${ids.chBulletin}/reductions`, { amount: '1', reason: 'Intrusion' })).status, 404);
    assert.equal((await b.post(`/school/years/${ids.year}/apply-fees`)).status, 404);
    assert.equal((await b.get('/school/payments/journal')).body.rows.length, 0);
    assert.equal((await b.get('/school/finance/debtors')).body.rows.length, 0);
    // En-tête X-Tenant-Id falsifié : l'appartenance est vérifiée côté serveur.
    assert.equal((await b.get(`/school/payments/${ids.pay2}`, { 'x-tenant-id': T.A.id })).status, 403);
  });

  test('école en devise de référence CDF : contre-valeur en CDF', async () => {
    const b = T.B.owner;
    await b.post('/school/fee-types/defaults');
    const ft = (await b.get('/school/fee-types')).body[0].id;
    const yb = (await b.get('/school/years')).body[0].id;
    await b.post('/school/fee-schedules', { academicYearId: yb, feeTypeId: ft, label: 'Minerval', amount: '50', currency: 'USD' });
    await b.post(`/school/years/${yb}/apply-fees`);
    assert.equal((await b.post('/school/payments', { studentId: ids.studentB, amount: '10', currency: 'USD', method: 'cash' })).body.code, 'RATE_MISSING');
    await b.post('/school/rates', { rate: '2850', source: 'BCC' });
    const r = await b.post('/school/payments', { studentId: ids.studentB, amount: '10', currency: 'USD', method: 'cash' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.payment.reference_currency, 'CDF');
    assert.equal(r.body.payment.amount_reference, '28500.00');
    assert.equal(r.body.payment.fx_usd_cdf, '2850.000000');
    // Numérotation indépendante par école.
    assert.match(r.body.payment.receipt_no, /-000001$/);
  });
});

describe('Immuabilité en base (même en contournant l\'API)', () => {
  test('un paiement enregistré ne peut être ni modifié ni supprimé', async () => {
    const c = ownerClient();
    await c.connect();
    try {
      await assert.rejects(c.query(`UPDATE payments SET amount = 1 WHERE id = $1`, [ids.pay2]), /cannot be modified/);
      await assert.rejects(c.query(`UPDATE payments SET status = 'valid', cancel_reason = NULL, cancelled_at = NULL, cancelled_by = NULL WHERE id = $1`, [ids.pay1]), /stays cancelled/);
      await assert.rejects(c.query(`UPDATE payment_allocations SET applied_amount = 1 WHERE payment_id = $1`, [ids.pay2]));
      await assert.rejects(c.query(`UPDATE student_charges SET amount = 1 WHERE id = $1`, [ids.chMinerval]), /cannot be modified/);
    } finally {
      await c.end();
    }
  });
});

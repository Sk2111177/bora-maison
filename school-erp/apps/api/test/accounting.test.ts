/**
 * Phase 4 — comptabilité en partie double, caisses, dépenses, rapports.
 * Tests de bout en bout sur l'API réelle : écritures générées, équilibre,
 * change, séparation des tâches, contrôle des soldes, clôture, isolation.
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
const acc: Record<string, string> = {};

async function client(email: string, tenantId: string) {
  const c = new ApiClient(app.url);
  const r = await c.login(email);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.tenantId = tenantId;
  return c;
}

async function addMember(owner: ApiClient, tenantId: string, email: string, roleCode: string) {
  const role = (await owner.get('/school/roles')).body.find((r: any) => r.code === roleCode);
  const r = await owner.post('/school/users', { email, fullName: roleCode, initialPassword: PASSWORD, roleIds: [role.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return client(email, tenantId);
}

function daysAgo(n: number) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

async function balanceOf(c: ApiClient, code: string) {
  const r = await c.get('/school/treasury/balances');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.accounts.find((a: any) => a.code === code).balance as string;
}

async function entryFor(c: ApiClient, search: string) {
  const r = await c.get(`/school/accounting/journal?from=${daysAgo(90)}&search=${encodeURIComponent(search)}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.entries as any[];
}

const sides = (e: any) => e.lines.map((l: any) => `${l.account_code} ${l.debit !== '0.00' ? 'D' : 'C'} ${l.debit !== '0.00' ? l.debit : l.credit} ${l.currency} [${l.debit !== '0.00' ? l.debit_base : l.credit_base}]`);

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `acc-${k.toLowerCase()}`, name: `École ${k}`, baseCurrency: k === 'A' ? 'USD' : 'CDF',
      owner: { email: `acc-owner-${k.toLowerCase()}@school.test`, fullName: `Propriétaire ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`acc-owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
  cashier = await addMember(T.A.owner, T.A.id, 'acc-caisse@school.test', 'cashier');
  accountant = await addMember(T.A.owner, T.A.id, 'acc-compta@school.test', 'accountant');
  const a = T.A.owner;
  today = (await a.get('/school/rates/current')).body.today;
  assert.equal((await a.post('/school/rates', { rate: '2800', source: 'BCC' })).status, 201);
  assert.equal((await T.B.owner.post('/school/rates', { rate: '2800', source: 'BCC' })).status, 201);
  const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 8 ? 1 : 0);
  ids.year = (await a.post('/school/years', { name: `${y}-${y + 1}`, startsOn: `${y}-08-01`, endsOn: `${y + 1}-07-31` })).body.id;
  await a.post('/school/levels/defaults');
  const p1 = (await a.get('/school/levels')).body.find((l: any) => l.code === 'P1').id;
  const cls = (await a.post('/school/classes', { academicYearId: ids.year, levelId: p1, division: 'A' })).body.id;
  await a.post('/school/fee-types/defaults');
  const types = (await a.get('/school/fee-types')).body;
  ids.ftInscr = types.find((t: any) => t.code === 'INSCR').id;
  ids.ftBulletin = types.find((t: any) => t.code === 'BULLETIN').id;
  await a.post('/school/fee-schedules', { academicYearId: ids.year, feeTypeId: ids.ftInscr, label: 'Inscription', amount: '20', currency: 'USD' });
  await a.post('/school/fee-schedules', { academicYearId: ids.year, feeTypeId: ids.ftBulletin, label: 'Bulletin', amount: '14000', currency: 'CDF' });
  ids.s1 = (await a.post('/school/students', { lastName: 'Ilunga', firstName: 'Paul', gender: 'M', enrollment: { classId: cls } })).body.id;
  ids.s2 = (await a.post('/school/students', { lastName: 'Mbuyi', firstName: 'Anne', gender: 'F', enrollment: { classId: cls } })).body.id;
  const chart = (await a.get('/school/accounting/accounts')).body.accounts;
  for (const x of chart) acc[x.code] = x.id;
});

after(async () => {
  await app?.close();
});

describe('Plan comptable', () => {
  test('chaque école reçoit son plan comptable ; types de frais reliés à leurs produits', async () => {
    const r = await T.A.owner.get('/school/accounting/accounts');
    assert.equal(r.status, 200);
    assert.equal(r.body.baseCurrency, 'USD');
    assert.equal(r.body.accounts.length, 39);
    const cash = r.body.accounts.find((x: any) => x.code === '5711');
    assert.equal(cash.currency, 'USD');
    assert.equal(cash.treasury_kind, 'cash');
    const b = (await T.B.owner.get('/school/accounting/accounts')).body;
    assert.equal(b.baseCurrency, 'CDF');
    assert.ok(b.accounts.every((x: any) => !Object.values(acc).includes(x.id)), 'B a ses propres comptes');
    const types = (await T.A.owner.get('/school/fee-types')).body;
    assert.equal(types.find((t: any) => t.code === 'INSCR').revenue_account_id, acc['7061']);
    assert.equal(types.find((t: any) => t.code === 'MINERVAL').revenue_account_id, acc['7062']);
    assert.equal(types.find((t: any) => t.code === 'BULLETIN').revenue_account_id, null, 'repli sur 7068');
  });

  test('création de compte : nature cohérente avec la classe ; caissier refusé', async () => {
    const r = await T.A.owner.post('/school/accounting/accounts', { code: '5713', name: 'Caisse secondaire USD', kind: 'asset', treasuryKind: 'cash', currency: 'USD' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    acc['5713'] = r.body.id;
    assert.equal((await T.A.owner.post('/school/accounting/accounts', { code: '6999', name: 'Mauvais', kind: 'income' })).status, 400);
    assert.equal((await T.A.owner.post('/school/accounting/accounts', { code: '5711', name: 'Doublon', kind: 'asset', treasuryKind: 'cash', currency: 'USD' })).status, 409);
    assert.equal((await cashier.post('/school/accounting/accounts', { code: '6998', name: 'Caisse', kind: 'expense' })).status, 403);
    assert.equal((await cashier.get('/school/accounting/accounts')).status, 403);
    assert.equal((await T.A.owner.patch(`/school/accounting/accounts/${acc['776']}`, { isActive: false })).status, 409, 'compte système');
  });
});

describe('Encaissements → écritures', () => {
  test('paiement en espèces USD : caisse USD au débit, produit inscription au crédit', async () => {
    const charges = (await T.A.owner.get(`/school/students/${ids.s1}/account`)).body.charges;
    const inscr = charges.find((c: any) => c.label === 'Inscription');
    const p = await cashier.post('/school/payments', { studentId: ids.s1, amount: '20', currency: 'USD', method: 'cash', allocations: [{ chargeId: inscr.id, amount: '20' }] });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    ids.p1 = p.body.payment.id;
    ids.r1 = p.body.payment.receipt_no;
    const [e] = await entryFor(T.A.owner, ids.r1);
    assert.equal(e.source_type, 'payment');
    assert.equal(e.journal, 'CA');
    assert.deepEqual(sides(e), ['5711 D 20.00 USD [20.00]', '7061 C 20.00 USD [20.00]']);
    assert.equal(await balanceOf(T.A.owner, '5711'), '20.00');
  });

  test('paiement USD d\'un frais en CDF par mobile money : contre-valeur figée, compte mobile money', async () => {
    const p = await cashier.post('/school/payments', { studentId: ids.s1, amount: '5', currency: 'USD', method: 'mobile_money' });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const [e] = await entryFor(T.A.owner, p.body.payment.receipt_no);
    assert.equal(e.journal, 'MM');
    // 5 USD = 14000 CDF au taux 2800 : bulletin soldé, produit 7068 (repli).
    assert.deepEqual(sides(e), ['5551 D 5.00 USD [5.00]', '7068 C 5.00 USD [5.00]']);
  });

  test('caisse choisie à l\'encaissement : devise contrôlée', async () => {
    const charges = (await T.A.owner.get(`/school/students/${ids.s2}/account`)).body.charges;
    ids.s2Inscr = charges.find((c: any) => c.label === 'Inscription').id;
    const bad = await cashier.post('/school/payments', { studentId: ids.s2, amount: '10', currency: 'USD', method: 'cash', treasuryAccountId: acc['5712'] });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'INVALID_TREASURY');
    const ok = await cashier.post('/school/payments', { studentId: ids.s2, amount: '10', currency: 'USD', method: 'cash', treasuryAccountId: acc['5713'],
      allocations: [{ chargeId: ids.s2Inscr, amount: '10' }] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    ids.p2 = ok.body.payment.id;
    const [e] = await entryFor(T.A.owner, ok.body.payment.receipt_no);
    assert.equal(e.lines[0].account_code, '5713');
  });

  test('annulation d\'un paiement : contre-passation liée, solde de caisse rétabli', async () => {
    const r = await accountant.post(`/school/payments/${ids.p2}/cancel`, { reason: 'Erreur de caisse' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const entries = await entryFor(T.A.owner, 'reçu');
    const orig = entries.find((e) => e.source_type === 'payment' && e.source_id === ids.p2);
    const rev = (await T.A.owner.get(`/school/accounting/journal?from=${daysAgo(90)}`)).body.entries.find((e: any) => e.source_type === 'payment_cancel' && e.source_id === ids.p2);
    assert.ok(orig && rev);
    assert.equal(rev.reversal_of, orig.id);
    assert.equal(rev.reason, 'Erreur de caisse');
    assert.deepEqual(sides(rev), ['5713 C 10.00 USD [10.00]', '7061 D 10.00 USD [10.00]']);
    assert.equal(await balanceOf(T.A.owner, '5713'), '0.00');
    // L'écriture d'un paiement ne se contre-passe pas directement.
    const direct = await T.A.owner.post(`/school/accounting/entries/${orig.id}/reverse`, { reason: 'Tentative' });
    assert.equal(direct.status, 409);
    assert.equal(direct.body.code, 'SOURCE_MANAGED');
  });

  test('école en CDF : paiement en USD converti en devise de référence', async () => {
    const b = T.B.owner;
    const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 8 ? 1 : 0);
    const yr = (await b.post('/school/years', { name: `${y}-${y + 1}`, startsOn: `${y}-08-01`, endsOn: `${y + 1}-07-31` })).body.id;
    await b.post('/school/levels/defaults');
    const lv = (await b.get('/school/levels')).body.find((l: any) => l.code === 'P1').id;
    const cls = (await b.post('/school/classes', { academicYearId: yr, levelId: lv, division: 'A' })).body.id;
    ids.sB = (await b.post('/school/students', { lastName: 'Bahati', firstName: 'Ruth', gender: 'F', enrollment: { classId: cls } })).body.id;
    await b.post(`/school/students/${ids.sB}/charges`, { label: 'Minerval', amount: '56000', currency: 'CDF' });
    const p = await b.post('/school/payments', { studentId: ids.sB, amount: '10', currency: 'USD', method: 'cash' });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    const r = await b.get(`/school/accounting/journal?from=${daysAgo(5)}`);
    const e = r.body.entries.find((x: any) => x.source_id === p.body.payment.id);
    assert.deepEqual(sides(e), ['5711 D 10.00 USD [28000.00]', '7068 C 10.00 USD [28000.00]']);
    assert.equal(e.lines[0].fx_usd_cdf, '2800.000000');
  });
});

describe('Dépenses', () => {
  test('demande par le caissier ; il ne peut ni valider ni annuler', async () => {
    const opts = (await cashier.get('/school/expenses/options')).body;
    assert.ok(opts.expenseAccounts.some((a: any) => a.code === '6047'));
    assert.ok(!opts.expenseAccounts.some((a: any) => a.code === '676'), 'comptes automatiques exclus');
    const ref = randomUUID();
    const r = await cashier.post('/school/expenses', { accountId: acc['6047'], treasuryAccountId: acc['5711'], amount: '7.50', beneficiary: 'Librairie Saint-Paul',
      description: 'Rames de papier', reference: 'FAC-12', clientRef: ref });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.expense.status, 'pending');
    assert.equal(r.body.expense.currency, 'USD');
    ids.ex1 = r.body.expense.id;
    // Rejeu idempotent.
    const again = await cashier.post('/school/expenses', { accountId: acc['6047'], treasuryAccountId: acc['5711'], amount: '7.50', beneficiary: 'Librairie Saint-Paul',
      description: 'Rames de papier', reference: 'FAC-12', clientRef: ref });
    assert.equal(again.body.replayed, true);
    assert.equal(again.body.expense.id, ids.ex1);
    assert.equal((await cashier.post(`/school/expenses/${ids.ex1}/validate`, {})).status, 403);
    // Pas d'argent sorti tant que non validée.
    assert.equal(await balanceOf(T.A.owner, '5711'), '20.00');
    // Compte invalide : produit ou caisse comme charge.
    assert.equal((await cashier.post('/school/expenses', { accountId: acc['7061'], treasuryAccountId: acc['5711'], amount: '1', beneficiary: 'X X', description: 'Mauvais compte' })).status, 400);
    assert.equal((await cashier.post('/school/expenses', { accountId: acc['6047'], treasuryAccountId: acc['5711'], amount: '1', beneficiary: 'X X', description: 'Future', expenseDate: '2999-01-01' })).status, 400);
  });

  test('validation par une autre personne : écriture charge / caisse et sortie d\'argent', async () => {
    const v = await accountant.post(`/school/expenses/${ids.ex1}/validate`, { note: 'OK' });
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.equal(v.body.status, 'validated');
    assert.equal(v.body.amount_base, '7.50');
    const e = (await T.A.owner.get(`/school/accounting/journal?from=${daysAgo(5)}&journal=CA`)).body.entries.find((x: any) => x.source_id === ids.ex1);
    assert.deepEqual(sides(e), ['6047 D 7.50 USD [7.50]', '5711 C 7.50 USD [7.50]']);
    assert.equal(await balanceOf(T.A.owner, '5711'), '12.50');
    assert.equal((await accountant.post(`/school/expenses/${ids.ex1}/validate`, {})).status, 409, 'déjà traitée');
  });

  test('on ne valide jamais sa propre demande', async () => {
    const r = await accountant.post('/school/expenses', { accountId: acc['6052'], treasuryAccountId: acc['5711'], amount: '2', beneficiary: 'SNEL', description: 'Facture électricité' });
    assert.equal(r.status, 201);
    const v = await accountant.post(`/school/expenses/${r.body.expense.id}/validate`, {});
    assert.equal(v.status, 403);
    assert.equal(v.body.code, 'SELF_VALIDATE_FORBIDDEN');
    // Rejet : motif obligatoire, par une autre personne.
    assert.equal((await T.A.owner.post(`/school/expenses/${r.body.expense.id}/reject`, {})).status, 400);
    const rej = await T.A.owner.post(`/school/expenses/${r.body.expense.id}/reject`, { note: 'Facture non jointe' });
    assert.equal(rej.status, 201);
    assert.equal(rej.body.status, 'rejected');
    assert.equal((await T.A.owner.post(`/school/expenses/${r.body.expense.id}/cancel`, { reason: 'Annuler' })).status, 409, 'une dépense rejetée ne s\'annule pas');
  });

  test('solde insuffisant : validation refusée, rien n\'est écrit', async () => {
    const r = await cashier.post('/school/expenses', { accountId: acc['6221'], treasuryAccountId: acc['5711'], amount: '500', beneficiary: 'Bailleur', description: 'Loyer' });
    const v = await accountant.post(`/school/expenses/${r.body.expense.id}/validate`, {});
    assert.equal(v.status, 409);
    assert.equal(v.body.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await accountant.get(`/school/expenses/${r.body.expense.id}`)).body.status, 'pending');
    ids.exPending = r.body.expense.id;
    await T.A.owner.post(`/school/expenses/${r.body.expense.id}/reject`, { note: 'Fonds insuffisants' });
  });

  test('dépense en CDF sur école USD : taux du jour figé ; annulation par contre-passation', async () => {
    // Approvisionner la caisse CDF par un change.
    const t = await T.A.owner.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5712'], amountOut: '10', amountIn: '29000' });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    const e = (await T.A.owner.get(`/school/accounting/journal?from=${daysAgo(5)}`)).body.entries.find((x: any) => x.source_id === t.body.transfer.id);
    // 29000 CDF = 10.36 USD au taux 2800 : gain de change 0.36 USD.
    assert.deepEqual(sides(e), ['5712 D 29000.00 CDF [10.36]', '5711 C 10.00 USD [10.00]', '776 C 0.36 USD [0.36]']);
    ids.tr1 = t.body.transfer.id;
    assert.equal(await balanceOf(T.A.owner, '5711'), '2.50');
    assert.equal(await balanceOf(T.A.owner, '5712'), '29000.00');

    const r = await cashier.post('/school/expenses', { accountId: acc['6053'], treasuryAccountId: acc['5712'], amount: '14000', beneficiary: 'Station Engen', description: 'Carburant groupe' });
    assert.equal(r.body.expense.currency, 'CDF');
    const v = await T.A.owner.post(`/school/expenses/${r.body.expense.id}/validate`, {});
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.equal(v.body.amount_base, '5.00');
    assert.equal(v.body.fx_usd_cdf, '2800.000000');
    assert.equal(await balanceOf(T.A.owner, '5712'), '15000.00');
    const c = await T.A.owner.post(`/school/expenses/${r.body.expense.id}/cancel`, { reason: 'Facture en double' });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal(c.body.status, 'cancelled');
    assert.equal(await balanceOf(T.A.owner, '5712'), '29000.00');
    const rev = (await T.A.owner.get(`/school/accounting/journal?from=${daysAgo(5)}`)).body.entries.find((x: any) => x.source_type === 'expense_cancel');
    assert.deepEqual(sides(rev), ['6053 C 14000.00 CDF [5.00]', '5712 D 14000.00 CDF [5.00]']);
  });
});

describe('Trésorerie', () => {
  test('virement : fonds suffisants obligatoires ; montant reçu exigé pour un change', async () => {
    const t = T.A.owner;
    const r1 = await t.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5211'], amountOut: '1000' });
    assert.equal(r1.status, 409);
    assert.equal(r1.body.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await t.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5712'], amountOut: '1' })).body.code, 'AMOUNT_IN_REQUIRED');
    assert.equal((await t.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5711'], amountOut: '1' })).status, 400);
    assert.equal((await t.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['7061'], amountOut: '1' })).status, 400);
    assert.equal((await cashier.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5211'], amountOut: '1' })).status, 403);
    const ok = await t.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5211'], amountOut: '2', note: 'Dépôt banque' });
    assert.equal(ok.status, 201);
    const can = await t.post(`/school/treasury/transfers/${ok.body.transfer.id}/cancel`, { reason: 'Dépôt non effectué' });
    assert.equal(can.status, 201, JSON.stringify(can.body));
    assert.equal(await balanceOf(t, '5711'), '2.50');
    assert.equal(await balanceOf(t, '5211'), '0.00');
    assert.equal((await t.post(`/school/treasury/transfers/${ok.body.transfer.id}/cancel`, { reason: 'Encore' })).status, 409);
  });

  test('arrêté de caisse : écart justifié et comptabilisé (manquant / excédent)', async () => {
    const r0 = await cashier.post('/school/treasury/counts', { accountId: acc['5711'], counted: '2.50' });
    assert.equal(r0.status, 201, JSON.stringify(r0.body));
    assert.equal(r0.body.difference, '0.00');
    const noNote = await cashier.post('/school/treasury/counts', { accountId: acc['5711'], counted: '2.00' });
    assert.equal(noNote.status, 400);
    assert.equal(noNote.body.code, 'NOTE_REQUIRED');
    const short = await cashier.post('/school/treasury/counts', { accountId: acc['5711'], counted: '2.00', note: 'Billet abîmé refusé' });
    assert.equal(short.status, 201);
    assert.equal(short.body.difference, '-0.50');
    assert.equal(await balanceOf(T.A.owner, '5711'), '2.00');
    const over = await cashier.post('/school/treasury/counts', { accountId: acc['5712'], counted: '29500', note: 'Monnaie non rendue' });
    assert.equal(over.body.difference, '500.00');
    const entries = (await T.A.owner.get(`/school/accounting/journal?from=${daysAgo(5)}`)).body.entries.filter((x: any) => x.source_type === 'cash_count');
    assert.equal(entries.length, 2, 'pas d\'écriture sans écart');
    assert.deepEqual(sides(entries[0]), ['6581 D 0.50 USD [0.50]', '5711 C 0.50 USD [0.50]']);
    assert.deepEqual(sides(entries[1]), ['5712 D 500.00 CDF [0.18]', '7581 C 500.00 CDF [0.18]']);
    const list = (await cashier.get('/school/treasury/counts')).body;
    assert.equal(list.length, 3);
  });
});

describe('Écritures manuelles et états', () => {
  test('écriture manuelle : équilibrée dans sa devise, contre-passable une seule fois', async () => {
    const t = T.A.owner;
    const unb = await t.post('/school/accounting/entries', { label: 'Apport', currency: 'USD', lines: [
      { accountId: acc['5211'], debit: '100' }, { accountId: acc['101'], credit: '90' }] });
    assert.equal(unb.status, 400);
    assert.equal(unb.body.code, 'UNBALANCED');
    const wrongCcy = await t.post('/school/accounting/entries', { label: 'Apport', currency: 'CDF', lines: [
      { accountId: acc['5211'], debit: '100' }, { accountId: acc['101'], credit: '100' }] });
    assert.equal(wrongCcy.status, 400);
    assert.equal((await cashier.post('/school/accounting/entries', { label: 'Apport', currency: 'USD', lines: [
      { accountId: acc['5211'], debit: '100' }, { accountId: acc['101'], credit: '100' }] })).status, 403);
    const ok = await accountant.post('/school/accounting/entries', { label: 'Apport du promoteur', currency: 'USD', lines: [
      { accountId: acc['5211'], debit: '100', label: 'Versement' }, { accountId: acc['101'], credit: '100' }] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.journal, 'OD');
    assert.equal(await balanceOf(t, '5211'), '100.00');
    const rev = await t.post(`/school/accounting/entries/${ok.body.id}/reverse`, { reason: 'Apport saisi deux fois' });
    assert.equal(rev.status, 201, JSON.stringify(rev.body));
    assert.equal(rev.body.reversal_of, ok.body.id);
    assert.equal(await balanceOf(t, '5211'), '0.00');
    assert.equal((await t.post(`/school/accounting/entries/${ok.body.id}/reverse`, { reason: 'Encore' })).body.code, 'ALREADY_REVERSED');
    assert.equal((await t.post(`/school/accounting/entries/${rev.body.id}/reverse`, { reason: 'Encore' })).body.code, 'SOURCE_MANAGED');
  });

  test('écriture en CDF sur école USD : l\'écart d\'arrondi des contre-valeurs va en change', async () => {
    const r = await T.A.owner.post('/school/accounting/entries', { label: 'Achats divers', currency: 'CDF', lines: [
      { accountId: acc['6041'], debit: '1000' }, { accountId: acc['6047'], debit: '1000' }, { accountId: acc['6281'], debit: '1000' },
      { accountId: acc['401'], credit: '3000' }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    // 3 × 0.36 = 1.08 au débit, 1.07 au crédit : 0.01 en gain de change.
    assert.deepEqual(sides(r.body).slice(3), ['401 C 3000.00 CDF [1.07]', '776 C 0.01 USD [0.01]']);
  });

  test('balance équilibrée ; grand livre cohérent avec le solde de caisse ; compte de résultat', async () => {
    const t = T.A.owner;
    const bal = (await t.get(`/school/accounting/balance?from=${daysAgo(30)}`)).body;
    assert.equal(bal.balanced, true);
    assert.equal(bal.totals.debit, bal.totals.credit);
    assert.equal(bal.totals.closingDebit, bal.totals.closingCredit);
    const led = (await t.get(`/school/accounting/ledger/${acc['5711']}?from=${daysAgo(30)}`)).body;
    assert.equal(led.closing.native, await balanceOf(t, '5711'));
    assert.equal(led.rows.at(-1).balance_native, led.closing.native);
    const is = (await t.get(`/school/accounting/income-statement?from=${daysAgo(30)}`)).body;
    const byCode = Object.fromEntries([...is.income, ...is.expense].map((x: any) => [x.code, x.amount]));
    // 7061 : 20 + 10 - 10 (annulé) ; 7068 : 5 ; 6047 : 7.50 + 0.36 ; 6053 : 5 - 5.
    assert.equal(byCode['7061'], '20.00');
    assert.equal(byCode['7068'], '5.00');
    assert.equal(byCode['6047'], '7.86');
    assert.equal(byCode['6053'], '0.00');
    assert.equal(is.totals.result, (Number(is.totals.income) - Number(is.totals.expense)).toFixed(2));
    const csv = await t.get(`/school/accounting/journal.csv?from=${daysAgo(30)}`);
    assert.equal(csv.status, 200);
    assert.match(String(csv.body), /N° écriture;Date;Journal/);
    assert.equal((await cashier.get(`/school/accounting/balance.csv`)).status, 403);
  });

  test('isolation : B ne voit ni ne touche la comptabilité de A', async () => {
    const b = T.B.owner;
    assert.equal((await b.get(`/school/accounting/ledger/${acc['5711']}`)).status, 404);
    assert.equal((await b.get(`/school/expenses/${ids.ex1}`)).status, 404);
    assert.equal((await b.post(`/school/expenses/${ids.ex1}/cancel`, { reason: 'Intrusion' })).status, 404);
    const bAcc = (await b.get('/school/accounting/accounts')).body.accounts;
    const r = await b.post('/school/expenses', { accountId: bAcc.find((x: any) => x.code === '6047').id, treasuryAccountId: acc['5711'], amount: '1', beneficiary: 'X X', description: 'Caisse de A' });
    assert.equal(r.status, 404);
    assert.equal((await b.post('/school/treasury/transfers', { fromAccountId: acc['5711'], toAccountId: acc['5712'], amountOut: '1', amountIn: '2800' })).status, 404);
    const j = (await b.get(`/school/accounting/journal?from=${daysAgo(30)}`)).body;
    assert.ok(j.entries.every((e: any) => e.base_currency === 'CDF'));
    // En-tête X-Tenant-Id falsifié : refusé (pas membre).
    const forged = new ApiClient(app.url);
    await forged.login('acc-owner-b@school.test');
    forged.tenantId = T.A.id;
    assert.equal((await forged.get('/school/accounting/journal')).status, 403);
  });
});

describe('Verrous', () => {
  test('devise de référence figée dès le premier paiement', async () => {
    const r = await T.A.owner.patch('/school/profile', { base_currency: 'CDF' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'BASE_CURRENCY_LOCKED');
    assert.equal((await T.A.owner.get('/school/profile')).body.base_currency, 'USD');
  });

  test('clôture : irréversible, plus aucune écriture datée de la période', async () => {
    const t = T.A.owner;
    assert.equal((await t.post('/school/accounting/lock', { lockedUntil: today, reason: 'Clôture' })).body.code, 'LOCK_TOO_LATE');
    assert.equal((await cashier.post('/school/accounting/lock', { lockedUntil: daysAgo(1), reason: 'Clôture' })).status, 403);
    const pending = await cashier.post('/school/expenses', { accountId: acc['6047'], treasuryAccountId: acc['5711'], amount: '1', beneficiary: 'X X', description: 'Ancienne', expenseDate: daysAgo(3) });
    assert.equal((await t.post('/school/accounting/lock', { lockedUntil: daysAgo(1), reason: 'Clôture' })).body.code, 'PENDING_EXPENSES');
    await t.post(`/school/expenses/${pending.body.expense.id}/reject`, { note: 'Hors délai' });
    const ok = await t.post('/school/accounting/lock', { lockedUntil: daysAgo(1), reason: 'Clôture mensuelle' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const late = await t.post('/school/accounting/entries', { entryDate: daysAgo(2), label: 'Tardive', currency: 'USD', lines: [
      { accountId: acc['6047'], debit: '1' }, { accountId: acc['401'], credit: '1' }] });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'PERIOD_LOCKED');
    const pay = await cashier.post('/school/payments', { studentId: ids.s2, amount: '1', currency: 'USD', method: 'cash', paidOn: daysAgo(2) });
    assert.equal(pay.status, 409, JSON.stringify(pay.body));
    assert.equal(pay.body.code, 'PERIOD_LOCKED');
    assert.equal((await t.post('/school/accounting/lock', { lockedUntil: daysAgo(5), reason: 'Retour' })).body.code, 'LOCK_BACKWARDS');
    assert.equal((await t.get('/school/accounting/settings')).body.locked_until, daysAgo(1));
  });

  test('base : aucune écriture déséquilibrée sur l\'ensemble des écoles', async () => {
    const c = ownerClient();
    await c.connect();
    try {
      const r = (await c.query(
        `SELECT count(*)::int AS n FROM (SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit_base) <> sum(credit_base)) x`)).rows[0];
      assert.equal(r.n, 0);
      const np = (await c.query(
        `SELECT count(*)::int AS n FROM payments p WHERE NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.source_type = 'payment' AND e.source_id = p.id)`)).rows[0];
      assert.equal(np.n, 0);
    } finally {
      await c.end();
    }
  });
});

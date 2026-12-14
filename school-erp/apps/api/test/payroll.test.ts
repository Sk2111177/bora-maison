/**
 * Phase 5 — personnel et paie. Tests de bout en bout sur l'API réelle :
 * calcul des bulletins (prorata, cotisations, avances), séparation des
 * tâches, écritures comptables de paie et de versement, change, annulations,
 * confidentialité des salaires, isolation entre écoles.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminTotp, ApiClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';
import { applyRate, computePayslip, prorate } from '../src/hr/payroll-calc.js';

let app: TestApp;
const T: Record<'A' | 'B', { id: string; owner: ApiClient }> = {} as any;
let hr: ApiClient;
let accountant: ApiClient;
let secretary: ApiClient;
let cashier: ApiClient;
let today: string;
let period: string; // mois précédent, AAAA-MM
let periodEnd: string;
let periodDays: number;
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
  const r = await owner.post('/school/users', { email, fullName: `Agent ${roleCode}`, initialPassword: PASSWORD, roleIds: [role.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return client(email, tenantId);
}

async function balanceOf(c: ApiClient, code: string) {
  const r = await c.get('/school/treasury/balances');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.accounts.find((a: any) => a.code === code).balance as string;
}

async function entriesFor(c: ApiClient, search: string) {
  const r = await c.get(`/school/accounting/journal?from=${period}-01&search=${encodeURIComponent(search)}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.entries as any[];
}

function cents(v: string) {
  const [i, d = ''] = v.split('.');
  return BigInt(i) * 100n + BigInt((d + '00').slice(0, 2));
}
const sum = (xs: string[]) => xs.reduce((s, x) => s + cents(x), 0n);

function assertBalanced(e: any) {
  assert.equal(sum(e.lines.map((l: any) => l.debit_base)), sum(e.lines.map((l: any) => l.credit_base)), `écriture ${e.entry_no} équilibrée`);
}

const line = (e: any, code: string, currency: string, side: 'D' | 'C') =>
  e.lines.filter((l: any) => l.account_code === code && l.currency === currency && (side === 'D' ? l.debit !== '0.00' : l.credit !== '0.00'));

const employee = (over: Record<string, unknown>) => ({
  lastName: 'Kabeya', firstName: 'Jean', gender: 'M', jobTitle: 'Enseignant', department: 'teaching', contractType: 'cdi',
  hireDate: '2023-09-01', payCurrency: 'USD', ...over,
});

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `pay-${k.toLowerCase()}`, name: `École paie ${k}`, baseCurrency: k === 'A' ? 'USD' : 'CDF',
      owner: { email: `pay-owner-${k.toLowerCase()}@school.test`, fullName: `Promoteur ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`pay-owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
  hr = await addMember(T.A.owner, T.A.id, 'pay-rh@school.test', 'hr_manager');
  accountant = await addMember(T.A.owner, T.A.id, 'pay-compta@school.test', 'accountant');
  secretary = await addMember(T.A.owner, T.A.id, 'pay-secr@school.test', 'secretary');
  cashier = await addMember(T.A.owner, T.A.id, 'pay-caisse@school.test', 'cashier');
  const a = T.A.owner;
  today = (await a.get('/school/rates/current')).body.today;
  assert.equal((await a.post('/school/rates', { rate: '2800', source: 'BCC' })).status, 201);
  assert.equal((await T.B.owner.post('/school/rates', { rate: '2800', source: 'BCC' })).status, 201);
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCDate(0); // dernier jour du mois précédent
  periodEnd = d.toISOString().slice(0, 10);
  period = periodEnd.slice(0, 7);
  periodDays = Number(periodEnd.slice(8, 10));
  for (const x of (await a.get('/school/accounting/accounts')).body.accounts) acc[x.code] = x.id;
  // Fonds de départ : apport du promoteur en caisse USD et CDF.
  for (const [code, currency, amount] of [['5711', 'USD', '5000'], ['5712', 'CDF', '5000000']]) {
    const r = await accountant.post('/school/accounting/entries', { label: 'Apport du promoteur', currency, lines: [
      { accountId: acc[code], debit: amount }, { accountId: acc['101'], credit: amount }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
});

after(async () => {
  await app?.close();
});

describe('Calcul (sans base)', () => {
  test('prorata et taux arrondis au centime, demi vers le haut', () => {
    assert.equal(prorate(90000000n, 20, 30), 60000000n);
    assert.equal(prorate(1000n, 1, 3), 333n);
    assert.equal(prorate(-1000n, 2, 3), -667n);
    assert.equal(applyRate(52000n, '5'), 2600n);
    assert.equal(applyRate(52000n, '0.3'), 156n);
    assert.equal(applyRate(333n, '0.15'), 0n); // 0,4995 centime → 0
    assert.equal(applyRate(334n, '0.15'), 1n); // 0,501 centime → 1
  });

  test('le net ne peut pas être négatif ; avance limitée au net disponible', () => {
    const accounts = { salaries: 's', payrollTax: 't', deductions: 'd', advances: 'a' };
    const base = { employeeName: 'X', workedDays: 30, periodDays: 30, adjustments: [], rules: [], accounts };
    assert.throws(() => computePayslip({ ...base, advances: [],
      components: [{ code: 'BASE', label: 'Base', kind: 'earning', amount: '100', contributable: true, is_tax: false },
        { code: 'RET', label: 'Retenue', kind: 'deduction', amount: '150', contributable: false, is_tax: false }] }), /dépassent/);
    const r = computePayslip({ ...base,
      components: [{ code: 'BASE', label: 'Base', kind: 'earning', amount: '100', contributable: true, is_tax: false }],
      advances: [{ id: 'adv', advance_no: '1', remaining: '500', installment: '300' }] });
    assert.equal(r.net, '0.00');
    assert.equal(r.deductions, '100.00');
  });
});

describe('Personnel', () => {
  test('permissions : RH crée, secrétaire consulte sans salaires, caissier exclu', async () => {
    const r = await hr.post('/school/employees', employee({ lastName: 'Kabeya', firstName: 'Jean', phone: '+243810000001' }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.employee_no, /^EMP\d{4}$/);
    ids.e1 = r.body.id;
    const e2 = await hr.post('/school/employees', employee({ lastName: 'Mukendi', firstName: 'Grâce', gender: 'F', jobTitle: 'Secrétaire',
      department: 'administration', contractType: 'cdd', hireDate: `${period}-11`, payCurrency: 'CDF', paymentMethod: 'mobile_money', paymentAccount: '+243820000002' }));
    assert.equal(e2.status, 201, JSON.stringify(e2.body));
    ids.e2 = e2.body.id;
    ids.e3 = (await hr.post('/school/employees', employee({ lastName: 'Tshala', firstName: 'Paul', jobTitle: 'Gardien', department: 'support' }))).body.id;
    assert.equal((await secretary.post('/school/employees', employee({}))).status, 403);
    assert.equal((await cashier.get('/school/employees')).status, 403);
    const list = await secretary.get('/school/employees');
    assert.equal(list.status, 200);
    assert.equal(list.body.rows.length, 3);
    const one = await secretary.get(`/school/employees/${ids.e1}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.pay, null, 'pas de salaires sans permission paie');
    assert.equal((await hr.post('/school/employees', employee({ hireDate: '2024-09-01', contractEnd: '2024-01-01' }))).status, 400);
  });

  test('éléments de salaire datés : changement = nouvel élément, jamais de modification', async () => {
    const set = (id: string, x: Record<string, unknown>) => hr.post(`/school/employees/${id}/components`, x);
    assert.equal((await set(ids.e1, { code: 'BASE', label: 'Salaire de base', kind: 'earning', amount: '450', effectiveFrom: '2023-09-01' })).status, 201);
    // Augmentation au 1er janvier 2024 : l'ancien élément est clos la veille.
    const up = await set(ids.e1, { code: 'BASE', label: 'Salaire de base', kind: 'earning', amount: '500', effectiveFrom: '2024-01-01' });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.ok(up.body.replaced);
    assert.equal((await set(ids.e1, { code: 'BASE', label: 'Salaire', kind: 'earning', amount: '1', effectiveFrom: '2023-12-01' })).status, 409, 'date antérieure');
    assert.equal((await set(ids.e1, { code: 'TRANSPORT', label: 'Indemnité de transport', kind: 'earning', amount: '50', contributable: false, effectiveFrom: '2023-09-01' })).status, 201);
    assert.equal((await set(ids.e1, { code: 'IPR', label: 'Impôt professionnel sur les rémunérations', kind: 'deduction', amount: '30', isTax: true, effectiveFrom: '2023-09-01' })).status, 201);
    assert.equal((await set(ids.e1, { code: 'X', label: 'Bad', kind: 'earning', amount: '1', effectiveFrom: '2023-09-01' })).status, 400, 'code trop court');
    assert.equal((await set(ids.e1, { code: 'AVANT', label: 'Avant embauche', kind: 'earning', amount: '1', effectiveFrom: '2020-01-01' })).status, 400);
    assert.equal((await set(ids.e2, { code: 'BASE', label: 'Salaire de base', kind: 'earning', amount: '900000', effectiveFrom: `${period}-11` })).status, 201);
    assert.equal((await set(ids.e3, { code: 'BASE', label: 'Salaire de base', kind: 'earning', amount: '200', effectiveFrom: '2023-09-01' })).status, 201);
    assert.equal((await secretary.post(`/school/employees/${ids.e1}/components`, { code: 'BONUS', label: 'Prime', kind: 'earning', amount: '5', effectiveFrom: today })).status, 403);
    const pay = (await hr.get(`/school/employees/${ids.e1}`)).body.pay;
    const base = pay.components.filter((c: any) => c.code === 'BASE');
    assert.deepEqual(base.map((c: any) => [c.amount, c.effective_from, c.effective_to]).sort(),
      [['450.00', '2023-09-01', '2023-12-31'], ['500.00', '2024-01-01', null]]);
    // Devise de paie figée une fois les éléments créés.
    const cur = await hr.patch(`/school/employees/${ids.e1}`, { payCurrency: 'CDF' });
    assert.equal(cur.status, 409);
    assert.equal(cur.body.code, 'PAY_CURRENCY_LOCKED');
  });

  test('on ne fixe pas son propre salaire', async () => {
    const users = (await T.A.owner.get('/school/employees/user-options')).body;
    const me = users.find((u: any) => u.email === 'pay-rh@school.test');
    const r = await hr.post('/school/employees', employee({ lastName: 'Ngoy', firstName: 'Rita', jobTitle: 'Responsable RH', department: 'administration', userId: me.id }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.eHr = r.body.id;
    const self = await hr.post(`/school/employees/${ids.eHr}/components`, { code: 'BASE', label: 'Base', kind: 'earning', amount: '5000', effectiveFrom: '2023-09-01' });
    assert.equal(self.status, 403);
    assert.equal(self.body.code, 'SELF_EDIT_FORBIDDEN');
    assert.equal((await T.A.owner.post(`/school/employees/${ids.eHr}/components`, { code: 'BASE', label: 'Base', kind: 'earning', amount: '700', effectiveFrom: today })).status, 201);
  });

  test('suspension motivée : la personne suspendue n\'est pas payée', async () => {
    assert.equal((await hr.post(`/school/employees/${ids.e3}/status`, { status: 'suspended', reason: '' })).status, 400);
    const r = await hr.post(`/school/employees/${ids.e3}/status`, { status: 'suspended', reason: 'Abandon de poste' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'suspended');
  });
});

describe('Cotisations', () => {
  test('taux paramétrables, gérés par la comptabilité', async () => {
    assert.equal((await hr.post('/school/payroll/rules/suggested')).status, 403);
    const r = await accountant.post('/school/payroll/rules/suggested');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.created, 4);
    assert.equal((await accountant.post('/school/payroll/rules/suggested')).body.created, 0, 'rechargement sans doublon');
    const rules = (await hr.get('/school/payroll/rules')).body.rules;
    ids.onem = rules.find((x: any) => x.code === 'ONEM').id;
    assert.equal(rules.find((x: any) => x.code === 'CNSS_SAL').account_code, '431');
    assert.equal((await accountant.post('/school/payroll/rules', { code: 'TAXE', label: 'Taxe', kind: 'employer', ratePercent: '1', liabilityAccountId: acc['6611'] })).status, 400, 'compte de dettes requis');
    assert.equal((await accountant.post('/school/payroll/rules', { code: 'TAXE', label: 'Taxe', kind: 'employer', ratePercent: '150', liabilityAccountId: acc['433'] })).status, 400);
  });
});

describe('Avances sur salaire', () => {
  test('versée depuis une caisse de la devise de paie, solde contrôlé, écriture 4211/caisse', async () => {
    const x = { employeeId: ids.e1, grantedOn: periodEnd, amount: '300', installment: '100', treasuryAccountId: acc['5711'], reason: 'Frais médicaux' };
    assert.equal((await hr.post('/school/payroll/advances', x)).status, 403, 'le RH ne décaisse pas');
    const cdf = await accountant.post('/school/payroll/advances', { ...x, treasuryAccountId: acc['5712'] });
    assert.equal(cdf.status, 400);
    assert.equal(cdf.body.code, 'CURRENCY_MISMATCH');
    const big = await accountant.post('/school/payroll/advances', { ...x, amount: '99999', installment: '100' });
    assert.equal(big.status, 409);
    assert.equal(big.body.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await accountant.post('/school/payroll/advances', { ...x, installment: '400' })).status, 400);
    const ref = randomUUID();
    const r = await accountant.post('/school/payroll/advances', { ...x, clientRef: ref });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.adv = r.body.id;
    const again = await accountant.post('/school/payroll/advances', { ...x, clientRef: ref });
    assert.equal(again.body.id, ids.adv);
    assert.equal(again.body.replayed, true);
    assert.equal(await balanceOf(accountant, '5711'), '4700.00');
    const [e] = await entriesFor(accountant, 'Avance sur salaire');
    assert.equal(e.source_type, 'advance');
    assert.equal(line(e, '4211', 'USD', 'D')[0].debit, '300.00');
    assert.equal(line(e, '5711', 'USD', 'C')[0].credit, '300.00');
  });
});

describe('Paie mensuelle', () => {
  test('préparation : bulletins calculés (prorata, cotisations, IPR, avance)', async () => {
    assert.equal((await hr.post('/school/payroll/runs', { period: '2999-01' })).status, 400);
    const r = await hr.post('/school/payroll/runs', { period });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.run = r.body.run.id;
    assert.equal(r.body.run.status, 'draft');
    assert.equal((await hr.post('/school/payroll/runs', { period })).body.code, 'RUN_EXISTS');
    const slips = r.body.payslips;
    assert.equal(slips.length, 2, 'suspendu exclu ; RH embauchée sans élément pour ce mois exclue');
    const s1 = slips.find((p: any) => p.employee_id === ids.e1);
    assert.deepEqual([s1.currency, s1.gross, s1.contributable, s1.deductions, s1.net, s1.employer_cost],
      ['USD', '550.00', '500.00', '155.00', '395.00', '71.00']); // 25 CNSS + 30 IPR + 100 avance ; 65 + 5 + 1
    const s2 = slips.find((p: any) => p.employee_id === ids.e2);
    const g2 = prorate(90000000n, periodDays - 10, periodDays);
    assert.equal(s2.currency, 'CDF');
    assert.equal(s2.worked_days, periodDays - 10);
    assert.equal(cents(s2.gross), g2);
    assert.equal(cents(s2.deductions), applyRate(g2, '5'));
    ids.s1 = s1.id;
    ids.s2 = s2.id;
    const slip = (await hr.get(`/school/payroll/payslips/${ids.s1}`)).body;
    assert.deepEqual(slip.lines.map((l: any) => [l.kind, l.code, l.amount]), [
      ['earning', 'BASE', '500.00'], ['earning', 'TRANSPORT', '50.00'], ['deduction', 'CNSS_SAL', '25.00'], ['employer', 'CNSS_PAT', '65.00'],
      ['employer', 'INPP', '5.00'], ['employer', 'ONEM', '1.00'], ['deduction', 'IPR', '30.00'], ['deduction', 'AVANCE', '100.00']]);
    assert.equal(slip.payslip.snapshot.name, 'Kabeya Jean');
  });

  test('éléments ponctuels : prime ajoutée en brouillon, bulletin recalculé', async () => {
    const r = await hr.post(`/school/payroll/runs/${ids.run}/adjustments`, { employeeId: ids.e1, kind: 'bonus', label: 'Prime d\'examens', amount: '20' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const s1 = r.body.payslips.find((p: any) => p.employee_id === ids.e1);
    assert.deepEqual([s1.gross, s1.contributable, s1.deductions, s1.net], ['570.00', '520.00', '156.00', '414.00']);
    const abs = await hr.post(`/school/payroll/runs/${ids.run}/adjustments`, { employeeId: ids.e1, kind: 'absence', label: 'Absences', amount: '9999' });
    assert.equal(abs.status, 409);
    assert.equal(abs.body.code, 'NEGATIVE_GROSS');
    assert.equal((await hr.post(`/school/payroll/runs/${ids.run}/adjustments`, { employeeId: ids.eHr, kind: 'bonus', label: 'Moi', amount: '1' })).body.code, 'SELF_EDIT_FORBIDDEN');
  });

  test('validation : jamais par le préparateur ; données modifiées → recalcul exigé', async () => {
    assert.equal((await hr.post(`/school/payroll/runs/${ids.run}/validate`)).status, 403);
    assert.equal((await accountant.patch(`/school/payroll/rules/${ids.onem}`, { ratePercent: '0.3' })).status, 200);
    const stale = await accountant.post(`/school/payroll/runs/${ids.run}/validate`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'RECOMPUTE_REQUIRED');
    const re = await hr.post(`/school/payroll/runs/${ids.run}/recompute`);
    assert.equal(re.status, 201, JSON.stringify(re.body));
    assert.equal(re.body.payslips.find((p: any) => p.employee_id === ids.e1).employer_cost, '74.36'); // 67,60 + 5,20 + 1,56
    // Le préparateur ne valide pas même avec la permission (le propriétaire qui aurait préparé non plus).
    const v = await accountant.post(`/school/payroll/runs/${ids.run}/validate`);
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.equal(v.body.run.status, 'validated');
    assert.equal(v.body.run.fx_usd_cdf, '2800.000000');
    assert.ok(v.body.run.entry_no);
  });

  test('écriture de paie : charges au débit, net et organismes au crédit, par devise', async () => {
    const run = (await accountant.get(`/school/payroll/runs/${ids.run}`)).body;
    const [e] = (await entriesFor(accountant, run.run.label)).filter((x: any) => x.source_type === 'payroll');
    assert.equal(e.journal, 'PA');
    assertBalanced(e);
    const s2 = run.payslips.find((p: any) => p.employee_id === ids.e2);
    assert.equal(line(e, '6611', 'USD', 'D')[0].debit, '570.00');
    assert.equal(line(e, '6611', 'CDF', 'D')[0].debit, s2.gross);
    assert.equal(line(e, '6641', 'USD', 'D')[0].debit, '74.36');
    assert.equal(line(e, '421', 'USD', 'C')[0].credit, '414.00');
    assert.equal(line(e, '421', 'CDF', 'C')[0].credit, s2.net);
    assert.equal(line(e, '447', 'USD', 'C')[0].credit, '30.00');
    assert.equal(line(e, '4211', 'USD', 'C')[0].credit, '100.00');
    assert.equal(line(e, '431', 'USD', 'C')[0].credit, '93.60'); // 26 + 67,60
    assert.equal(e.lines.filter((l: any) => ['676', '776'].includes(l.account_code)).length, 0);
    assert.equal(run.contributions.find((c: any) => c.code === 'IPR' && c.currency === 'USD').amount, '30.00');
    const adv = (await accountant.get('/school/payroll/advances')).body.find((a: any) => a.id === ids.adv);
    assert.deepEqual([adv.recovered, adv.remaining], ['100.00', '200.00']);
  });

  test('paie validée figée : ni élément ponctuel, ni changement de salaire dans le mois payé', async () => {
    assert.equal((await hr.post(`/school/payroll/runs/${ids.run}/adjustments`, { employeeId: ids.e1, kind: 'bonus', label: 'Tard', amount: '1' })).body.code, 'RUN_NOT_DRAFT');
    assert.equal((await hr.post(`/school/payroll/runs/${ids.run}/recompute`)).status, 409);
    const c = await hr.post(`/school/employees/${ids.e1}/components`, { code: 'BASE', label: 'Base', kind: 'earning', amount: '600', effectiveFrom: `${period}-15` });
    assert.equal(c.status, 409);
    assert.equal(c.body.code, 'PERIOD_PAID');
    const adv = await accountant.post(`/school/payroll/advances/${ids.adv}/cancel`, { reason: 'Erreur' });
    assert.equal(adv.body.code, 'ADVANCE_RECOVERED');
  });

  test('versement des nets : par devise de caisse, une seule fois, change au jour du versement', async () => {
    assert.equal((await cashier.post(`/school/payroll/runs/${ids.run}/pay`, { treasuryAccountId: acc['5711'] })).status, 403);
    assert.equal((await hr.post(`/school/payroll/runs/${ids.run}/pay`, { treasuryAccountId: acc['5711'] })).status, 403);
    const usd = await accountant.post(`/school/payroll/runs/${ids.run}/pay`, { treasuryAccountId: acc['5711'], clientRef: randomUUID() });
    assert.equal(usd.status, 201, JSON.stringify(usd.body));
    assert.equal(await balanceOf(accountant, '5711'), '4286.00'); // 4700 − 414
    assert.equal((await accountant.post(`/school/payroll/runs/${ids.run}/pay`, { treasuryAccountId: acc['5711'] })).body.code, 'NOTHING_DUE');
    // Le franc s'est déprécié depuis la validation : nouveau taux du jour.
    assert.equal((await T.A.owner.post('/school/rates', { rate: '2900', source: 'BCC' })).status, 201);
    const cdf = await accountant.post(`/school/payroll/runs/${ids.run}/pay`, { treasuryAccountId: acc['5712'] });
    assert.equal(cdf.status, 201, JSON.stringify(cdf.body));
    const p = cdf.body.payments.find((x: any) => x.currency === 'CDF');
    const [e] = await entriesFor(accountant, p.entry_no);
    assertBalanced(e);
    const net = cents(cdf.body.payslips.find((x: any) => x.employee_id === ids.e2).net);
    const at = (rate: bigint) => (net * 1_000_000n * 2n + rate * 1_000_000n) / (2n * rate * 1_000_000n);
    assert.equal(cents(line(e, '421', 'CDF', 'D')[0].debit_base), at(2800n), 'dette soldée au taux de la paie');
    assert.equal(cents(line(e, '5712', 'CDF', 'C')[0].credit_base), at(2900n), 'caisse au taux du jour');
    assert.equal(line(e, '776', 'USD', 'C').length, 1, 'gain de change');
    assert.ok(cdf.body.payslips.every((x: any) => x.payment_id));
  });

  test('annulation : impossible si versée ; sinon contre-passation, puis nouvelle paie du mois', async () => {
    const paid = await accountant.post(`/school/payroll/runs/${ids.run}/cancel`, { reason: 'Erreur de taux' });
    assert.equal(paid.status, 409);
    assert.equal(paid.body.code, 'RUN_PAID');
    const run = (await accountant.get(`/school/payroll/runs/${ids.run}`)).body;
    for (const p of run.payments) {
      const r = await accountant.post(`/school/payroll/payments/${p.id}/cancel`, { reason: 'Versement à refaire' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    assert.equal(await balanceOf(accountant, '5711'), '4700.00');
    assert.equal((await hr.post(`/school/payroll/runs/${ids.run}/cancel`, { reason: 'x' })).status, 403);
    const c = await accountant.post(`/school/payroll/runs/${ids.run}/cancel`, { reason: 'Prime saisie sur le mauvais mois' });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal(c.body.run.status, 'cancelled');
    assert.ok(c.body.run.reversal_entry_no);
    const adv = (await accountant.get('/school/payroll/advances')).body.find((a: any) => a.id === ids.adv);
    assert.equal(adv.remaining, '300.00', 'retenue annulée avec la paie');
    const again = await hr.post('/school/payroll/runs', { period });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    ids.run2 = again.body.run.id;
    const bal = (await accountant.get('/school/accounting/balance')).body;
    assert.equal(bal.balanced, true);
  });

  test('exports : journal de paie et état des cotisations', async () => {
    const csv = await accountant.get(`/school/payroll/runs/${ids.run2}/payslips.csv`);
    assert.equal(csv.status, 200);
    assert.match(String(csv.body), /Kabeya Jean/);
    const cot = await accountant.get(`/school/payroll/runs/${ids.run2}/contributions.csv`);
    assert.match(String(cot.body), /CNSS_SAL/);
    assert.equal((await secretary.get(`/school/payroll/runs/${ids.run2}/payslips.csv`)).status, 403);
    assert.equal((await secretary.get('/school/payroll/runs')).status, 403);
  });
});

describe('Départ et isolation', () => {
  test('départ : date et motif obligatoires, éléments clos, fiche figée', async () => {
    assert.equal((await hr.post(`/school/employees/${ids.e2}/leave`, { endDate: today, reason: '' })).status, 400);
    const r = await hr.post(`/school/employees/${ids.e2}/leave`, { endDate: today, reason: 'Fin du contrat à durée déterminée' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'left');
    const pay = (await hr.get(`/school/employees/${ids.e2}`)).body.pay;
    assert.ok(pay.components.every((c: any) => c.effective_to === today));
    assert.equal((await hr.patch(`/school/employees/${ids.e2}`, { phone: '+243' })).body.code, 'EMPLOYEE_LEFT');
  });

  test('une école ne voit ni le personnel ni les paies d\'une autre', async () => {
    const b = T.B.owner;
    assert.equal((await b.get('/school/employees')).body.rows.length, 0);
    assert.equal((await b.get(`/school/employees/${ids.e1}`)).status, 404);
    assert.equal((await b.get(`/school/payroll/runs/${ids.run}`)).status, 404);
    assert.equal((await b.get(`/school/payroll/payslips/${ids.s1}`)).status, 404);
    assert.equal((await b.post(`/school/payroll/runs/${ids.run2}/validate`)).status, 404);
    assert.equal((await b.post('/school/payroll/advances', { employeeId: ids.e1, amount: '1', installment: '1', treasuryAccountId: acc['5711'], reason: 'Intrusion' })).status, 404);
  });

  test('école en CDF : le propriétaire qui prépare ne valide pas lui-même', async () => {
    const b = T.B.owner;
    const e = (await b.post('/school/employees', employee({ payCurrency: 'CDF' }))).body.id;
    assert.equal((await b.post(`/school/employees/${e}/components`, { code: 'BASE', label: 'Base', kind: 'earning', amount: '500000', effectiveFrom: '2023-09-01' })).status, 201);
    const run = await b.post('/school/payroll/runs', { period });
    assert.equal(run.status, 201, JSON.stringify(run.body));
    const v = await b.post(`/school/payroll/runs/${run.body.run.id}/validate`);
    assert.equal(v.status, 403);
    assert.equal(v.body.code, 'SELF_VALIDATE_FORBIDDEN');
  });
});

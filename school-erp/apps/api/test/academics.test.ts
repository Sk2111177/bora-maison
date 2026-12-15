/**
 * Phase 2 — années scolaires, niveaux, classes, élèves, responsables,
 * inscriptions. Tests de bout en bout sur l'API réelle, y compris
 * l'isolation entre écoles, les doubles soumissions et la concurrence.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { adminTotp, ApiClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';

let app: TestApp;
const T: Record<'A' | 'B', { id: string; owner: ApiClient }> = {} as any;
const ids: Record<string, string> = {};

async function client(email: string, tenantId: string) {
  const c = new ApiClient(app.url);
  const r = await c.login(email);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.tenantId = tenantId;
  return c;
}

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `ecole-${k.toLowerCase()}`, name: `École ${k}`, baseCurrency: k === 'A' ? 'USD' : 'CDF',
      owner: { email: `owner-${k.toLowerCase()}@school.test`, fullName: `Propriétaire ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
});

after(async () => {
  await app?.close();
});

describe('Années scolaires et niveaux', () => {
  test('création d\'une année ; la première devient l\'année en cours', async () => {
    const a = T.A.owner;
    const r = await a.post('/school/years', { name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-07-02' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.is_current, true);
    assert.equal(r.body.starts_on, '2025-09-01', 'dates returned as plain strings, no timezone shift');
    ids.yA1 = r.body.id;
    const r2 = await a.post('/school/years', { name: '2026-2027', startsOn: '2026-09-01', endsOn: '2027-07-02' });
    assert.equal(r2.status, 201);
    assert.equal(r2.body.is_current, false);
    ids.yA2 = r2.body.id;
  });

  test('deux années qui se chevauchent sont refusées ; dates incohérentes refusées', async () => {
    const a = T.A.owner;
    const r = await a.post('/school/years', { name: '2026 bis', startsOn: '2026-06-01', endsOn: '2027-01-31' });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'OVERLAP');
    assert.equal((await a.post('/school/years', { name: 'Inverse', startsOn: '2030-07-01', endsOn: '2030-01-01' })).status, 400);
    assert.equal((await a.post('/school/years', { name: 'Mauvaise', startsOn: '2030-02-30', endsOn: '2031-01-01' })).status, 400);
  });

  test('l\'école B peut utiliser les mêmes dates et le même nom (isolation)', async () => {
    const r = await T.B.owner.post('/school/years', { name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-07-02' });
    assert.equal(r.status, 201);
    ids.yB1 = r.body.id;
    const listA = (await T.A.owner.get('/school/years')).body;
    assert.equal(listA.length, 2);
    assert.ok(!listA.some((y: any) => y.id === ids.yB1));
  });

  test('niveaux RDC chargés depuis le modèle, sans doublon', async () => {
    const r1 = await T.A.owner.post('/school/levels/defaults');
    assert.equal(r1.body.created, 15);
    const r2 = await T.A.owner.post('/school/levels/defaults');
    assert.equal(r2.body.created, 0);
    const levels = (await T.A.owner.get('/school/levels')).body;
    ids.levelP1 = levels.find((l: any) => l.code === 'P1').id;
    ids.levelP2 = levels.find((l: any) => l.code === 'P2').id;
    await T.B.owner.post('/school/levels/defaults');
    ids.levelB_P1 = (await T.B.owner.get('/school/levels')).body.find((l: any) => l.code === 'P1').id;
    assert.notEqual(ids.levelP1, ids.levelB_P1);
  });
});

describe('Classes', () => {
  test('création de classes ; nom unique par année', async () => {
    const a = T.A.owner;
    const c1 = await a.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelP1, name: '1re A', capacity: 2, room: 'Salle 1' });
    assert.equal(c1.status, 201, JSON.stringify(c1.body));
    ids.c1A = c1.body.id;
    ids.c1B = (await a.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelP1, name: '1re B', capacity: 30 })).body.id;
    ids.c2A = (await a.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelP2, name: '2e A' })).body.id;
    assert.equal((await a.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelP1, name: '1re A' })).status, 409);
  });

  test('impossible de créer une classe avec un niveau ou une année d\'une autre école', async () => {
    const a = T.A.owner;
    const r1 = await a.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelB_P1, name: 'Pirate' });
    assert.equal(r1.status, 404);
    const r2 = await a.post('/school/classes', { academicYearId: ids.yB1, levelId: ids.levelP1, name: 'Pirate' });
    assert.equal(r2.status, 404);
  });

  test('la structure des classes se recopie d\'une année à l\'autre', async () => {
    const r = await T.A.owner.post(`/school/years/${ids.yA2}/copy-classes`, { fromYearId: ids.yA1 });
    assert.equal(r.body.created, 3);
    const next = (await T.A.owner.get(`/school/classes?yearId=${ids.yA2}`)).body;
    assert.deepEqual(next.map((c: any) => c.name).sort(), ['1re A', '1re B', '2e A']);
    ids.c2A_next = next.find((c: any) => c.name === '2e A').id;
  });
});

describe('Élèves, responsables et inscriptions', () => {
  test('création d\'un élève avec responsables et inscription en une opération', async () => {
    const r = await T.A.owner.post('/school/students', {
      lastName: 'Kabila', postName: 'Mbuyi', firstName: 'Grâce', gender: 'F', birthDate: '2019-03-14', birthPlace: 'Goma',
      guardians: [
        { fullName: 'Jean Kabila', phone: '+243990000001', relationship: 'pere', isPrimary: true },
        { fullName: 'Marie Neema', phone: '+243990000002', relationship: 'mere' },
      ],
      enrollment: { classId: ids.c1A },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.matricule, /^\d{4}-00001$/);
    ids.s1 = r.body.id;
    const d = (await T.A.owner.get(`/school/students/${ids.s1}`)).body;
    assert.equal(d.last_name, 'KABILA');
    assert.equal(d.birth_date, '2019-03-14');
    assert.equal(d.guardians.length, 2);
    assert.equal(d.guardians[0].is_primary, true);
    assert.equal(d.enrollments.length, 1);
    assert.equal(d.enrollments[0].class_name, '1re A');
    assert.equal(d.enrollments[0].events[0].event, 'enrolled');
  });

  test('les matricules sont séquentiels et indépendants par école', async () => {
    const a2 = await T.A.owner.post('/school/students', { lastName: 'Mutombo', firstName: 'Paul', gender: 'M' });
    assert.match(a2.body.matricule, /-00002$/);
    ids.s2 = a2.body.id;
    const b1 = await T.B.owner.post('/school/students', { lastName: 'Bahati', firstName: 'Ruth', gender: 'F' });
    assert.match(b1.body.matricule, /-00001$/);
    ids.sB = b1.body.id;
  });

  test('un frère ou une sœur peut être rattaché au même responsable', async () => {
    const found = (await T.A.owner.get('/school/guardians?q=kabila')).body;
    assert.equal(found.length, 1);
    const r = await T.A.owner.post('/school/students', {
      lastName: 'Kabila', postName: 'Mbuyi', firstName: 'David', gender: 'M',
      guardians: [{ guardianId: found[0].id, relationship: 'pere', isPrimary: true }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.s3 = r.body.id;
    const g = (await T.A.owner.get('/school/guardians?q=kabila')).body[0];
    assert.match(g.children, /Grâce/);
    assert.match(g.children, /David/);
  });

  test('doublon probable signalé ; création possible après confirmation', async () => {
    const body = { lastName: 'kabila', postName: 'MBUYI', firstName: 'grâce', gender: 'F', birthDate: '2019-03-14' };
    const r = await T.A.owner.post('/school/students', body);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'POSSIBLE_DUPLICATE');
    assert.equal(r.body.matches[0].id, ids.s1);
    const ok = await T.A.owner.post('/school/students', { ...body, birthDate: '2018-01-01', confirmDuplicate: true });
    assert.equal(ok.status, 201);
  });

  test('double soumission (même clientRef, envois simultanés) : un seul élève créé', async () => {
    const clientRef = randomUUID();
    const body = { lastName: 'Lukusa', firstName: 'Ange', gender: 'F', clientRef };
    const results = await Promise.all([1, 2, 3].map(() => T.A.owner.post('/school/students', body)));
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.body)));
    assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
    assert.equal(results.filter((r) => r.body.replayed === false).length, 1);
    const list = (await T.A.owner.get('/school/students?q=lukusa')).body;
    assert.equal(list.total, 1);
  });

  test('capacité de classe respectée, même avec des inscriptions simultanées', async () => {
    // 1re A : capacité 2, déjà 1 inscrite. Trois inscriptions en parallèle → une seule passe.
    const extra = [];
    for (const n of ['Un', 'Deux', 'Trois']) {
      extra.push((await T.A.owner.post('/school/students', { lastName: 'Capacite', firstName: n, gender: 'M' })).body.id);
    }
    const res = await Promise.all(extra.map((studentId) => T.A.owner.post('/school/enrollments', { studentId, classId: ids.c1A })));
    assert.equal(res.filter((r) => r.status === 201).length, 1, JSON.stringify(res.map((r) => r.body.code)));
    assert.ok(res.filter((r) => r.status !== 201).every((r) => r.body.code === 'CLASS_FULL'));
    const cls = (await T.A.owner.get(`/school/classes/${ids.c1A}`)).body;
    assert.equal(cls.roster.filter((x: any) => x.enrollment_status === 'active').length, 2);
  });

  test('une seule inscription par élève et par année', async () => {
    const r1 = await T.A.owner.post('/school/enrollments', { studentId: ids.s2, classId: ids.c2A, enrolledOn: '2025-09-15' });
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    ids.e2 = r1.body.enrollment.id;
    const r2 = await T.A.owner.post('/school/enrollments', { studentId: ids.s2, classId: ids.c1B });
    assert.equal(r2.status, 409);
    assert.equal(r2.body.code, 'ALREADY_ENROLLED');
  });

  test('inscription idempotente (clientRef) en cas de renvoi', async () => {
    const clientRef = randomUUID();
    const r1 = await T.A.owner.post('/school/enrollments', { studentId: ids.s3, classId: ids.c1B, clientRef });
    const r2 = await T.A.owner.post('/school/enrollments', { studentId: ids.s3, classId: ids.c1B, clientRef });
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r2.body.replayed, true);
    assert.equal(r1.body.enrollment.id, r2.body.enrollment.id);
  });

  test('changement de classe : même année uniquement, motif obligatoire, historique conservé', async () => {
    const noReason = await T.A.owner.post(`/school/enrollments/${ids.e2}/transfer`, { classId: ids.c1B, reason: '' });
    assert.equal(noReason.status, 400);
    const otherYear = await T.A.owner.post(`/school/enrollments/${ids.e2}/transfer`, { classId: ids.c2A_next, reason: 'Erreur de classe' });
    assert.equal(otherYear.status, 400);
    assert.equal(otherYear.body.code, 'DIFFERENT_YEAR');
    const ok = await T.A.owner.post(`/school/enrollments/${ids.e2}/transfer`, { classId: ids.c1B, reason: 'Réorientation pédagogique' });
    assert.equal(ok.status, 201);
    const d = (await T.A.owner.get(`/school/students/${ids.s2}`)).body;
    const ev = d.enrollments[0].events;
    assert.deepEqual(ev.map((e: any) => e.event), ['enrolled', 'transferred']);
    assert.equal(ev[1].from_class, '2e A');
    assert.equal(ev[1].to_class, '1re B');
  });

  test('départ en cours d\'année : motif et date enregistrés, l\'élève reste dans l\'historique', async () => {
    const before = await T.A.owner.post(`/school/enrollments/${ids.e2}/withdraw`, { reason: 'Date incohérente', leftOn: '2025-09-01' });
    assert.equal(before.body.code, 'DATE_BEFORE_ENROLLMENT');
    const r = await T.A.owner.post(`/school/enrollments/${ids.e2}/withdraw`, { reason: 'Déménagement à Bukavu', leftOn: '2026-01-15', studentStatus: 'transferred' });
    assert.equal(r.status, 201);
    const d = (await T.A.owner.get(`/school/students/${ids.s2}`)).body;
    assert.equal(d.status, 'transferred');
    assert.equal(d.enrollments[0].status, 'withdrawn');
    assert.equal(d.enrollments[0].left_on, '2026-01-15');
    const again = await T.A.owner.post(`/school/enrollments/${ids.e2}/withdraw`, { reason: 'Encore' });
    assert.equal(again.body.code, 'ENROLLMENT_NOT_ACTIVE');
  });

  test('aucune route ne permet de supprimer un élève ou une inscription', async () => {
    assert.equal((await T.A.owner.del(`/school/students/${ids.s1}`)).status, 404);
    assert.equal((await T.A.owner.del(`/school/enrollments/${ids.e2}`)).status, 404);
  });

  test('recherche, filtres et pagination', async () => {
    const all = (await T.A.owner.get('/school/students?pageSize=3')).body;
    assert.equal(all.rows.length, 3);
    assert.ok(all.total >= 8);
    const byClass = (await T.A.owner.get(`/school/students?classId=${ids.c1A}`)).body;
    assert.equal(byClass.total, 2);
    const byMatricule = (await T.A.owner.get(`/school/students?q=00001`)).body;
    assert.equal(byMatricule.rows[0].id, ids.s1);
    const injection = await T.A.owner.get(`/school/students?q=${encodeURIComponent("' OR 1=1 --")}`);
    assert.equal(injection.status, 200);
    assert.equal(injection.body.total, 0);
    const wildcard = (await T.A.owner.get(`/school/students?q=${encodeURIComponent('%')}`)).body;
    assert.equal(wildcard.total, 0, 'LIKE wildcards are matched literally');
  });

  test('statistiques d\'effectifs par niveau et par sexe', async () => {
    const s = (await T.A.owner.get('/school/stats/enrollment')).body;
    assert.equal(s.year.id, ids.yA1);
    // 1re A : 2 actives ; 1re B : 1 ; l'élève parti n'est compté que dans « withdrawn ».
    assert.equal(s.totals.enrolled, 3);
    assert.equal(s.totals.girls + s.totals.boys, 3);
    assert.equal(s.totals.withdrawn, 1);
    const p1 = s.byLevel.find((l: any) => l.level === '1re primaire');
    assert.equal(p1.girls + p1.boys, 3);
  });

  test('export CSV : liste de classe et liste générale, protégées contre l\'injection de formules', async () => {
    await T.A.owner.post('/school/students', { lastName: '=HYPERLINK("http://evil")', firstName: 'X', gender: 'M', confirmDuplicate: true });
    const csv = await T.A.owner.get('/school/students/export.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
    const raw = new Uint8Array(await (await fetch(`${app.url}/school/students/export.csv`, {
      headers: { cookie: T.A.owner.cookie, 'x-tenant-id': T.A.id },
    })).arrayBuffer());
    assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM for Excel');
    assert.ok(csv.body.includes(`"'=HYPERLINK(""HTTP://EVIL"")"`), 'formula neutralised');
    assert.ok(!csv.body.includes('BAHATI'), 'no student from school B');
    const roster = await T.A.owner.get(`/school/classes/${ids.c1A}/roster.csv`);
    assert.equal(roster.status, 200);
    assert.match(roster.body, /KABILA;MBUYI;Grâce/);
  });
});

describe('Isolation entre écoles (Phase 2)', () => {
  test('l\'école A ne voit ni ne modifie les élèves de B', async () => {
    const a = T.A.owner;
    assert.equal((await a.get(`/school/students/${ids.sB}`)).status, 404);
    assert.equal((await a.patch(`/school/students/${ids.sB}`, { firstName: 'Piraté' })).status, 404);
    assert.equal((await a.post(`/school/students/${ids.sB}/guardians`, { fullName: 'Intrus', relationship: 'autre' })).status, 404);
    const list = (await a.get('/school/students?q=bahati')).body;
    assert.equal(list.total, 0);
    const bView = (await T.B.owner.get(`/school/students/${ids.sB}`)).body;
    assert.equal(bView.first_name, 'Ruth');
  });

  test('impossible d\'inscrire un élève de B dans une classe de A (et inversement)', async () => {
    const r1 = await T.A.owner.post('/school/enrollments', { studentId: ids.sB, classId: ids.c1B });
    assert.equal(r1.status, 404);
    const r2 = await T.B.owner.post('/school/enrollments', { studentId: ids.sB, classId: ids.c1B });
    assert.equal(r2.status, 404);
  });

  test('l\'en-tête d\'école falsifié ne donne accès à rien', async () => {
    const r = await T.A.owner.get('/school/students', { 'x-tenant-id': T.B.id });
    assert.equal(r.status, 403);
  });

  test('les exports de B ne contiennent aucun élève de A', async () => {
    const exp = (await T.B.owner.get('/school/export')).body;
    assert.equal(exp.students.length, 1);
    assert.ok(!JSON.stringify(exp).includes('KABILA'));
  });
});

describe('Permissions par rôle (Phase 2)', () => {
  test('enseignant : consultation seulement ; parent : aucun accès aux listes d\'élèves', async () => {
    const roles = (await T.A.owner.get('/school/roles')).body;
    const teacher = roles.find((r: any) => r.code === 'teacher').id;
    const parent = roles.find((r: any) => r.code === 'parent').id;
    const secretary = roles.find((r: any) => r.code === 'secretary').id;
    for (const [email, role] of [['prof@a.test', teacher], ['parent@a.test', parent], ['secretaire@a.test', secretary]] as const) {
      assert.equal((await T.A.owner.post('/school/users', { email, fullName: email, initialPassword: PASSWORD, roleIds: [role] })).status, 201);
    }
    const prof = await client('prof@a.test', T.A.id);
    assert.equal((await prof.get('/school/students')).status, 200);
    assert.equal((await prof.get(`/school/classes/${ids.c1A}`)).status, 200);
    assert.equal((await prof.post('/school/students', { lastName: 'Interdit', firstName: 'X', gender: 'M' })).status, 403);
    assert.equal((await prof.get('/school/students/export.csv')).status, 403);
    assert.equal((await prof.post(`/school/years/${ids.yA1}/close`, { reason: 'test non autorisé' })).status, 403);

    const parentC = await client('parent@a.test', T.A.id);
    assert.equal((await parentC.get('/school/students')).status, 403);
    assert.equal((await parentC.get(`/school/students/${ids.s1}`)).status, 403);

    const sec = await client('secretaire@a.test', T.A.id);
    const created = await sec.post('/school/students', { lastName: 'Secretariat', firstName: 'Ok', gender: 'F', enrollment: { classId: ids.c2A } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await sec.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelP1, name: 'Non' })).status, 403);
  });
});

describe('Clôture de l\'année', () => {
  test('la clôture termine les inscriptions actives et verrouille l\'année', async () => {
    const a = T.A.owner;
    assert.equal((await a.post(`/school/years/${ids.yA1}/close`, { reason: '' })).status, 400);
    const r = await a.post(`/school/years/${ids.yA1}/close`, { reason: 'Fin de l\'année scolaire' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(r.body.completedEnrollments >= 4);
    const d = (await a.get(`/school/students/${ids.s1}`)).body;
    assert.equal(d.enrollments[0].status, 'completed');
    assert.deepEqual(d.enrollments[0].events.map((e: any) => e.event), ['enrolled', 'completed']);

    const blocked = await a.post('/school/classes', { academicYearId: ids.yA1, levelId: ids.levelP1, name: 'Tardive' });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'YEAR_CLOSED');
    const s = (await a.post('/school/students', { lastName: 'Tardif', firstName: 'Z', gender: 'M' })).body.id;
    const late = await a.post('/school/enrollments', { studentId: s, classId: ids.c1B });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'YEAR_CLOSED');
    assert.equal((await a.patch(`/school/classes/${ids.c1B}`, { room: 'X' })).status, 409);
  });

  test('réinscription dans l\'année suivante à partir de la classe précédente', async () => {
    const a = T.A.owner;
    assert.equal((await a.post(`/school/years/${ids.yA2}/set-current`)).status, 201);
    const cands = (await a.get(`/school/enrollments/candidates?fromClassId=${ids.c1A}&toYearId=${ids.yA2}`)).body;
    assert.equal(cands.length, 2);
    const r = await a.post('/school/enrollments/bulk', { classId: ids.c2A_next, studentIds: [...cands.map((x: any) => x.id), ids.sB] });
    assert.equal(r.status, 201);
    assert.equal(r.body.enrolled.length, 2);
    assert.equal(r.body.skipped.length, 1, 'student of school B skipped');
    assert.equal(r.body.skipped[0].code, 'NOT_FOUND');
    const d = (await a.get(`/school/students/${ids.s1}`)).body;
    assert.equal(d.enrollments.length, 2);
    assert.equal(d.enrollments[0].kind, 'reenrollment');
  });

  test('réouverture exceptionnelle motivée et auditée', async () => {
    const a = T.A.owner;
    const r = await a.post(`/school/years/${ids.yA1}/reopen`, { reason: 'Correction de fin d\'année' });
    assert.equal(r.status, 201);
    const log = (await a.get('/school/audit?limit=100')).body;
    assert.ok(log.some((e: any) => e.action === 'school.year.reopened' && e.reason === 'Correction de fin d\'année'));
    assert.ok(log.some((e: any) => e.action === 'school.year.closed'));
  });
});

describe('Sections et classes parallèles (A, B, C…)', () => {
  const sec: Record<string, string> = {};

  test('sections proposées chargées une fois ; sections personnalisées ; isolation entre écoles', async () => {
    const a = T.A.owner;
    assert.equal((await a.post('/school/sections/defaults')).body.created, 5);
    assert.equal((await a.post('/school/sections/defaults')).body.created, 0);
    const mp = await a.post('/school/sections', { code: 'mp', name: 'Math-Physique' });
    assert.equal(mp.status, 201, JSON.stringify(mp.body));
    assert.equal(mp.body.code, 'MP');
    assert.equal((await a.post('/school/sections', { code: 'MP', name: 'Doublon' })).status, 409);
    const list = (await a.get('/school/sections')).body;
    sec.SC = list.find((s: any) => s.code === 'SC').id;
    assert.equal(list.length, 6);
    assert.equal((await T.B.owner.get('/school/sections')).body.length, 0, 'B does not see the sections of A');
    const bSec = await T.B.owner.post('/school/sections', { code: 'SC', name: 'Scientifique' });
    assert.equal(bSec.status, 201, 'same code allowed in another school');
    sec.B_SC = bSec.body.id;
    const levels = (await a.get('/school/levels')).body;
    sec.H1 = levels.find((l: any) => l.code === 'H1').id;
    const cross = await a.post('/school/classes', { academicYearId: ids.yA2, levelId: sec.H1, sectionId: sec.B_SC, division: 'A' });
    assert.equal(cross.status, 404, 'section of another school refused');
  });

  test('création groupée de classes A, B, C ; lettres déjà prises signalées', async () => {
    const a = T.A.owner;
    const r = await a.post('/school/classes/bulk', { academicYearId: ids.yA2, levelId: sec.H1, sectionId: sec.SC, divisions: ['A', 'b', 'C'], capacity: 45 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.created.map((c: any) => c.name), ['H1 SC A', 'H1 SC B', 'H1 SC C']);
    assert.ok(r.body.created.every((c: any) => c.capacity === 45 && c.section_id === sec.SC));
    const again = await a.post('/school/classes/bulk', { academicYearId: ids.yA2, levelId: sec.H1, sectionId: sec.SC, divisions: ['B', 'C', 'D'] });
    assert.deepEqual(again.body.created.map((c: any) => c.division), ['D']);
    assert.deepEqual(again.body.skipped.map((s: any) => s.division), ['B', 'C']);
    // Même lettre autorisée sans section (autre groupe de classes).
    const plain = await a.post('/school/classes/bulk', { academicYearId: ids.yA2, levelId: sec.H1, divisions: ['A', 'B'] });
    assert.deepEqual(plain.body.created.map((c: any) => c.name), ['H1 A', 'H1 B']);
    assert.equal((await a.post('/school/classes/bulk', { academicYearId: ids.yA2, levelId: sec.H1, divisions: ['A1'] })).status, 400);
  });

  test('« classe parallèle » : prend la première lettre libre, même avec deux clics simultanés', async () => {
    const a = T.A.owner;
    const list = (await a.get(`/school/classes?yearId=${ids.yA2}`)).body;
    const scA = list.find((c: any) => c.name === 'H1 SC A');
    assert.equal(scA.section_name, 'Scientifique');
    assert.equal(scA.division, 'A');
    const [r1, r2] = await Promise.all([a.post(`/school/classes/${scA.id}/parallel`), a.post(`/school/classes/${scA.id}/parallel`)]);
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    assert.equal(r2.status, 201, JSON.stringify(r2.body));
    assert.deepEqual([r1.body.division, r2.body.division].sort(), ['E', 'F']);
    assert.equal(r1.body.capacity, 45, 'capacity copied from the source class');
    // Classe d'origine sans lettre (« 1re A » créée librement) : la suivante reçoit une lettre libre.
    const old = list.find((c: any) => c.name === '1re A');
    const p = await a.post(`/school/classes/${old.id}/parallel`);
    assert.equal(p.status, 201, JSON.stringify(p.body));
    assert.equal(p.body.name, 'P1 B');
    // Ordre d'affichage : niveau, puis section, puis lettre.
    const h1 = (await a.get(`/school/classes?yearId=${ids.yA2}`)).body.filter((c: any) => c.level_code === 'H1').map((c: any) => c.name);
    assert.deepEqual(h1, ['H1 A', 'H1 B', 'H1 SC A', 'H1 SC B', 'H1 SC C', 'H1 SC D', 'H1 SC E', 'H1 SC F']);
  });

  test('section et lettre modifiables ; deux classes ne peuvent pas porter la même lettre', async () => {
    const a = T.A.owner;
    const list = (await a.get(`/school/classes?yearId=${ids.yA2}`)).body;
    const hB = list.find((c: any) => c.name === 'H1 B');
    const clash = await a.patch(`/school/classes/${hB.id}`, { division: 'A' });
    assert.equal(clash.status, 409);
    const mp = (await a.get('/school/sections')).body.find((s: any) => s.code === 'MP').id;
    const ok = await a.patch(`/school/classes/${hB.id}`, { sectionId: mp, name: 'H1 MP B' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.section_id, mp);
  });

  test('la recopie vers l\'année suivante conserve sections et lettres', async () => {
    const a = T.A.owner;
    const y3 = await a.post('/school/years', { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-07-02' });
    assert.equal(y3.status, 201, JSON.stringify(y3.body));
    const r = await a.post(`/school/years/${y3.body.id}/copy-classes`, { fromYearId: ids.yA2 });
    assert.ok(r.body.created >= 12);
    const copied = (await a.get(`/school/classes?yearId=${y3.body.id}`)).body.find((c: any) => c.name === 'H1 SC F');
    assert.equal(copied.section_code, 'SC');
    assert.equal(copied.division, 'F');
  });

  test('un enseignant ne peut ni créer de sections ni de classes', async () => {
    const prof = await client('prof@a.test', T.A.id);
    assert.equal((await prof.get('/school/sections')).status, 200);
    assert.equal((await prof.post('/school/sections', { code: 'X', name: 'Interdite' })).status, 403);
    assert.equal((await prof.post('/school/classes/bulk', { academicYearId: ids.yA2, levelId: sec.H1, divisions: ['Z'] })).status, 403);
  });
});

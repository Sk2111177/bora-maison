/**
 * Phase 6 — gestion pédagogique et bulletins. Tests de bout en bout sur
 * l'API réelle : cours et maxima, barèmes, saisie des cotes limitée aux
 * cours confiés, circuit brouillon → remise → validation (séparation des
 * tâches), historique, conduite, publication figée des bulletins, places
 * ex aequo, annulation motivée, isolation entre écoles.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminTotp, ApiClient, PASSWORD, resetDatabase, seedPlatformAdmin, startApp, type TestApp } from './helpers.js';
import { buildColumns, computeReport, percent1 } from '../src/pedagogy/report-calc.js';

let app: TestApp;
const T: Record<'A' | 'B', { id: string; owner: ApiClient }> = {} as any;
let teacher1: ApiClient;
let teacher2: ApiClient;
let prefect: ApiClient;
let secretary: ApiClient;
const ids: Record<string, string> = {};
const st: string[] = []; // inscriptions de la classe primaire (s1..s4)
const P: Record<string, string> = {}; // périodes du barème primaire par code

async function client(email: string, tenantId: string) {
  const c = new ApiClient(app.url);
  const r = await c.login(email);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.tenantId = tenantId;
  return c;
}

async function addMember(owner: ApiClient, tenantId: string, email: string, roleCode: string, fullName: string) {
  const role = (await owner.get('/school/roles')).body.find((r: any) => r.code === roleCode);
  const r = await owner.post('/school/users', { email, fullName, initialPassword: PASSWORD, roleIds: [role.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return client(email, tenantId);
}

const ok = (r: { status: number; body: any }, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body;
};

const sheetUrl = (course: string, period: string) => `/school/grade-sheets/${course}/${period}`;

before(async () => {
  await resetDatabase();
  await seedPlatformAdmin();
  app = await startApp();
  const admin = new ApiClient(app.url);
  assert.equal((await admin.login('admin@platform.test', PASSWORD, adminTotp())).status, 200);
  for (const k of ['A', 'B'] as const) {
    const r = await admin.post('/platform/tenants', {
      slug: `ped-${k.toLowerCase()}`, name: `École pédagogie ${k}`, baseCurrency: 'USD',
      owner: { email: `ped-owner-${k.toLowerCase()}@school.test`, fullName: `Promoteur ${k}`, password: PASSWORD },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    T[k] = { id: r.body.tenant.id, owner: await client(`ped-owner-${k.toLowerCase()}@school.test`, r.body.tenant.id) };
  }
  const a = T.A.owner;
  teacher1 = await addMember(a, T.A.id, 'ped-prof1@school.test', 'teacher', 'Prof Mathématiques');
  teacher2 = await addMember(a, T.A.id, 'ped-prof2@school.test', 'teacher', 'Prof Français');
  prefect = await addMember(a, T.A.id, 'ped-prefet@school.test', 'prefect', 'Préfet des études');
  secretary = await addMember(a, T.A.id, 'ped-secr@school.test', 'secretary', 'Secrétaire');

  for (const k of ['A', 'B'] as const) {
    const o = T[k].owner;
    const y = ok(await o.post('/school/years', { name: '2026-2027', startsOn: '2026-09-01', endsOn: '2027-07-02' }), 201);
    ok(await o.post(`/school/years/${y.id}/set-current`), 201);
    ids[`year${k}`] = y.id;
    ok(await o.post('/school/levels/defaults'), 201);
  }
  const levels = ok(await a.get('/school/levels'));
  const p1 = levels.find((l: any) => l.code === 'P1');
  const hum = levels.find((l: any) => l.cycle === 'humanites');
  ids.classP = ok(await a.post('/school/classes', { academicYearId: ids.yearA, levelId: p1.id, division: 'A' }), 201).id;
  ids.classP2 = ok(await a.post('/school/classes', { academicYearId: ids.yearA, levelId: p1.id, division: 'B' }), 201).id;
  ids.classH = ok(await a.post('/school/classes', { academicYearId: ids.yearA, levelId: hum.id, division: 'A' }), 201).id;
  const names = [['Amani', 'F'], ['Baraka', 'M'], ['Chance', 'F'], ['Dieumerci', 'M']];
  for (const [first, g] of names) {
    const s = ok(await a.post('/school/students', { lastName: 'Eleve', firstName: first, gender: g }), 201);
    st.push(ok(await a.post('/school/enrollments', { studentId: s.id, classId: ids.classP }), 201).enrollment.id);
  }
  const other = ok(await a.post('/school/students', { lastName: 'Autre', firstName: 'Classe', gender: 'M' }), 201);
  ids.otherEnrollment = ok(await a.post('/school/enrollments', { studentId: other.id, classId: ids.classP2 }), 201).enrollment.id;
  const bl = ok(await T.B.owner.get('/school/levels')).find((l: any) => l.code === 'P1');
  ids.classB = ok(await T.B.owner.post('/school/classes', { academicYearId: ids.yearB, levelId: bl.id, division: 'A' }), 201).id;
});

after(async () => {
  await app?.close();
});

describe('Calcul des bulletins (sans base)', () => {
  test('pourcentage au dixième, demi supérieur, en entiers', () => {
    assert.equal(percent1(2300, 3000), 76.7);
    assert.equal(percent1(1, 8), 12.5);
    assert.equal(percent1(1, 3), 33.3);
    assert.equal(percent1(2, 3), 66.7);
    assert.equal(percent1(0, 3000), 0);
  });

  test('colonnes : totaux de tranche et total général seulement quand complets', () => {
    const per = (code: string, kind: 'period' | 'exam', termNo: number, sortOrder: number) => ({ id: code, code, name: code, kind, termNo, sortOrder });
    const all = [per('P1', 'period', 1, 1), per('P2', 'period', 1, 2), per('EX1', 'exam', 1, 3), per('P3', 'period', 2, 4), per('P4', 'period', 2, 5), per('EX2', 'exam', 2, 6)];
    assert.deepEqual(buildColumns(all, 2, 'Semestre').map((c) => c.key), ['P1', 'P2']);
    assert.deepEqual(buildColumns(all, 3, 'Semestre').map((c) => c.key), ['P1', 'P2', 'EX1', 'T1']);
    assert.deepEqual(buildColumns(all, 6, 'Semestre').map((c) => c.key), ['P1', 'P2', 'EX1', 'T1', 'P3', 'P4', 'EX2', 'T2', 'ANNUAL']);
  });

  test('absences : non justifiée = 0 compté, justifiée exclue ; places ex aequo', () => {
    const r = computeReport({
      termLabel: 'Trimestre',
      allPeriods: [{ id: 'p1', code: 'P1', name: 'P1', kind: 'period', termNo: 1, sortOrder: 1 }],
      uptoPeriodId: 'p1',
      courses: [
        { id: 'm', code: 'MATH', name: 'Maths', domain: null, maxPeriod: '20.00', maxExam: '40.00' },
        { id: 'f', code: 'FRA', name: 'Français', domain: null, maxPeriod: '10.00', maxExam: '20.00' },
      ],
      students: ['a', 'b', 'c', 'd'].map((x) => ({ enrollmentId: x, studentId: x, matricule: x, name: x, gender: 'F' })),
      grades: [
        { courseId: 'm', periodId: 'p1', enrollmentId: 'a', score: '15.00', absence: null },
        { courseId: 'f', periodId: 'p1', enrollmentId: 'a', score: '8.00', absence: null },
        { courseId: 'm', periodId: 'p1', enrollmentId: 'b', score: '12.00', absence: null },
        { courseId: 'f', periodId: 'p1', enrollmentId: 'b', score: null, absence: 'justified' },
        { courseId: 'm', periodId: 'p1', enrollmentId: 'c', score: null, absence: 'unjustified' },
        { courseId: 'f', periodId: 'p1', enrollmentId: 'c', score: '9.00', absence: null },
        { courseId: 'm', periodId: 'p1', enrollmentId: 'd', score: '12.00', absence: null },
        { courseId: 'f', periodId: 'p1', enrollmentId: 'd', score: '6.00', absence: null },
      ],
    });
    const t = Object.fromEntries(r.students.map((s) => [s.enrollmentId, s.totals.p1]));
    assert.deepEqual(t.a, { points: 23, max: 30, percent: 76.7, rank: 1 });
    assert.deepEqual(t.b, { points: 12, max: 20, percent: 60, rank: 2 });
    assert.deepEqual(t.d, { points: 18, max: 30, percent: 60, rank: 2 });
    assert.deepEqual(t.c, { points: 9, max: 30, percent: 30, rank: 4 });
    assert.equal(r.students.find((s) => s.enrollmentId === 'b')!.cells.f.p1, 'AJ');
    assert.equal(r.students.find((s) => s.enrollmentId === 'c')!.cells.m.p1, 'NJ');
    assert.deepEqual(r.stats.p1, { ranked: 4, average: 56.7, passed: 3, best: 76.7, worst: 30 });
    assert.equal(r.maxTotals.p1, 30);
  });
});

describe('Organisation pédagogique', () => {
  test('catalogue des cours : modèle sans doublon, code unique, réservé aux gestionnaires', async () => {
    const a = T.A.owner;
    assert.equal(ok(await a.post('/school/subjects/defaults'), 201).created, 15);
    assert.equal(ok(await a.post('/school/subjects/defaults'), 201).created, 0);
    ok(await a.post('/school/subjects', { code: 'calc', name: 'Calcul mental', domain: 'Sciences' }), 201);
    assert.equal((await a.post('/school/subjects', { code: 'CALC', name: 'Doublon' })).body.code, 'SUBJECT_EXISTS');
    assert.equal((await teacher1.post('/school/subjects', { code: 'X1', name: 'Pirate' })).status, 403);
    const subjects = ok(await teacher1.get('/school/subjects'));
    ids.math = subjects.find((s: any) => s.code === 'MATH').id;
    ids.fra = subjects.find((s: any) => s.code === 'FRA').id;
    ids.calc = subjects.find((s: any) => s.code === 'CALC').id;
  });

  test('barèmes usuels : trimestres au primaire, semestres au secondaire', async () => {
    const r = ok(await T.A.owner.post('/school/grading-schemes/defaults', { academicYearId: ids.yearA }), 201);
    assert.equal(r.assigned, 3);
    const s = ok(await prefect.get('/school/grading-schemes'));
    const prim = s.schemes.find((x: any) => x.term_label === 'Trimestre');
    const sec = s.schemes.find((x: any) => x.term_label === 'Semestre');
    assert.equal(prim.periods.length, 9);
    assert.equal(sec.periods.length, 6);
    assert.deepEqual(prim.classes.map((c: any) => c.id).sort(), [ids.classP, ids.classP2].sort());
    assert.deepEqual(sec.classes.map((c: any) => c.id), [ids.classH]);
    assert.equal(s.unassigned.length, 0);
    for (const p of prim.periods) P[p.code] = p.id;
    ids.secP1 = sec.periods.find((p: any) => p.code === 'P1').id;
    assert.ok(prim.periods.every((p: any) => p.status === 'planned'));
    // Rappel : idempotent.
    assert.equal(ok(await T.A.owner.post('/school/grading-schemes/defaults', { academicYearId: ids.yearA }), 201).assigned, 0);
  });

  test('cours d’une classe : maxima (examen = 2 × période par défaut), enseignant, doublon refusé', async () => {
    const opts = ok(await prefect.get('/school/pedagogy/teacher-options'));
    ids.m1 = opts.find((o: any) => o.email === 'ped-prof1@school.test').membership_id;
    ids.m2 = opts.find((o: any) => o.email === 'ped-prof2@school.test').membership_id;
    const math = ok(await prefect.post('/school/class-courses', { classId: ids.classP, subjectId: ids.math, maxPeriod: 20, teacherMembershipId: ids.m1 }), 201);
    assert.equal(math.max_exam, '40.00');
    ids.ccMath = math.id;
    ids.ccFra = ok(await prefect.post('/school/class-courses', { classId: ids.classP, subjectId: ids.fra, maxPeriod: 10, maxExam: 20, teacherMembershipId: ids.m2 }), 201).id;
    assert.equal((await prefect.post('/school/class-courses', { classId: ids.classP, subjectId: ids.math, maxPeriod: 10 })).body.code, 'COURSE_EXISTS');
    assert.equal((await prefect.post('/school/class-courses', { classId: ids.classP, subjectId: ids.calc, maxPeriod: 10.555 })).status, 400);
    const bulk = ok(await prefect.post('/school/class-courses/bulk', { classIds: [ids.classP, ids.classP2, ids.classH], subjectId: ids.calc, maxPeriod: 10 }), 201);
    assert.equal(bulk.created.length, 3);
    // CALC retiré de la classe P (pas encore de cote) : suppression permise.
    const ccCalcP = bulk.created.find((x: any) => x.class_id === ids.classP).id;
    ok(await prefect.del(`/school/class-courses/${ccCalcP}`));
    const copy = ok(await prefect.post(`/school/classes/${ids.classP2}/copy-courses`, { fromClassId: ids.classP }), 201);
    assert.deepEqual(copy, { created: 2, skipped: 0 });
    const list = ok(await teacher1.get(`/school/classes/${ids.classP}/courses`));
    assert.deepEqual(list.courses.map((c: any) => c.subject_code).sort(), ['FRA', 'MATH']);
    assert.equal(list.courses.find((c: any) => c.subject_code === 'MATH').teacher_name, 'Prof Mathématiques');
  });

  test('titulaire de la classe', async () => {
    ok(await T.A.owner.patch(`/school/classes/${ids.classP}`, { homeroomMembershipId: ids.m2 }));
  });
});

describe('Saisie des cotes', () => {
  test('un enseignant ne voit et ne saisit que ses cours', async () => {
    const own = ok(await teacher1.get(sheetUrl(ids.ccMath, P.P1)));
    assert.equal(own.max, '20.00');
    assert.equal(own.students.length, 4);
    assert.equal(own.sheet, null);
    assert.equal(own.can.edit, false); // période encore « prévue »
    assert.equal((await teacher1.get(sheetUrl(ids.ccFra, P.P1))).body.code, 'NOT_YOUR_COURSE');
    assert.equal((await teacher1.put(`${sheetUrl(ids.ccFra, P.P1)}/grades`, { grades: [] })).body.code, 'NOT_YOUR_COURSE');
    assert.equal((await secretary.put(`${sheetUrl(ids.ccMath, P.P1)}/grades`, { grades: [] })).status, 403);
    assert.equal((await teacher1.get(sheetUrl(ids.ccMath, ids.secP1))).body.code, 'SCHEME_MISMATCH');
  });

  test('saisie impossible tant que la période n’est pas ouverte ; ouverture réservée au préfet', async () => {
    const g = [{ enrollmentId: st[0], score: 15, absence: null }];
    assert.equal((await teacher1.put(`${sheetUrl(ids.ccMath, P.P1)}/grades`, { grades: g })).body.code, 'PERIOD_NOT_OPEN');
    assert.equal((await teacher1.post(`/school/evaluation-periods/${P.P1}/status`, { status: 'open' })).status, 403);
    ok(await prefect.post(`/school/evaluation-periods/${P.P1}/status`, { status: 'open' }), 201);
  });

  test('cotes bornées par le maximum ; élève d’une autre classe refusé ; tout ou rien', async () => {
    const url = `${sheetUrl(ids.ccMath, P.P1)}/grades`;
    const over = await teacher1.put(url, { grades: [{ enrollmentId: st[0], score: 15, absence: null }, { enrollmentId: st[1], score: 20.5, absence: null }] });
    assert.equal(over.body.code, 'SCORE_ABOVE_MAX');
    const stranger = await teacher1.put(url, { grades: [{ enrollmentId: ids.otherEnrollment, score: 10, absence: null }] });
    assert.equal(stranger.body.code, 'NOT_IN_CLASS');
    assert.equal((await teacher1.put(url, { grades: [{ enrollmentId: st[0], score: 10, absence: 'justified' }] })).status, 400);
    const sheet = ok(await teacher1.get(sheetUrl(ids.ccMath, P.P1)));
    assert.ok(sheet.students.every((s: any) => s.score === null), 'aucune cote enregistrée par les essais refusés');
  });

  test('remise : fiche complète exigée ; ensuite verrouillée pour l’enseignant', async () => {
    const url = `${sheetUrl(ids.ccMath, P.P1)}/grades`;
    const r = ok(await teacher1.put(url, { grades: [
      { enrollmentId: st[0], score: 15, absence: null },
      { enrollmentId: st[1], score: 11, absence: null },
      { enrollmentId: st[2], score: null, absence: 'unjustified' },
    ] }));
    assert.deepEqual([r.changed, r.missing], [3, 1]);
    ids.sheetMath = r.sheetId;
    assert.equal((await teacher1.post(`/school/grade-sheets/${ids.sheetMath}/submit`)).body.code, 'SHEET_INCOMPLETE');
    ok(await teacher1.put(url, { grades: [{ enrollmentId: st[3], score: 12, absence: null }] }));
    const sub = ok(await teacher1.post(`/school/grade-sheets/${ids.sheetMath}/submit`), 201);
    assert.equal(sub.status, 'submitted');
    assert.equal((await teacher1.put(url, { grades: [{ enrollmentId: st[1], score: 12, absence: null }] })).body.code, 'SHEET_LOCKED');
    assert.equal((await teacher1.post(`/school/grade-sheets/${ids.sheetMath}/validate`)).status, 403);
  });

  test('renvoi motivé, correction, validation par le préfet ; historique complet', async () => {
    assert.equal((await prefect.post(`/school/grade-sheets/${ids.sheetMath}/return`, { reason: '' })).status, 400);
    ok(await prefect.post(`/school/grade-sheets/${ids.sheetMath}/return`, { reason: 'Cote de Baraka à vérifier' }), 201);
    ok(await teacher1.put(`${sheetUrl(ids.ccMath, P.P1)}/grades`, { grades: [{ enrollmentId: st[1], score: 12, absence: null }] }));
    ok(await teacher1.post(`/school/grade-sheets/${ids.sheetMath}/submit`), 201);
    const v = ok(await prefect.post(`/school/grade-sheets/${ids.sheetMath}/validate`), 201);
    assert.equal(v.status, 'validated');
    const h = ok(await teacher1.get(`/school/grade-sheets/${ids.sheetMath}/history`));
    const baraka = h.changes.filter((x: any) => x.first_name === 'Baraka');
    assert.deepEqual(baraka.map((x: any) => [x.old_score, x.new_score]), [['11.00', '12.00'], [null, '11.00']]);
    assert.equal(h.changes[0].actor, 'Prof Mathématiques');
    assert.deepEqual(h.workflow.map((w: any) => w.action.split('.').pop()), ['validated', 'submitted', 'returned', 'submitted']);
    assert.equal(h.workflow.find((w: any) => w.action.endsWith('returned')).reason, 'Cote de Baraka à vérifier');
  });

  test('séparation des tâches : qui remet une fiche ne la valide pas', async () => {
    const url = `${sheetUrl(ids.ccFra, P.P1)}/grades`;
    // Le préfet saisit pour le compte de l'enseignant absent (droit « valider »).
    const r = ok(await prefect.put(url, { grades: [
      { enrollmentId: st[0], score: 8, absence: null },
      { enrollmentId: st[1], score: null, absence: 'justified' },
      { enrollmentId: st[2], score: 9, absence: null },
      { enrollmentId: st[3], score: 6, absence: null },
    ] }));
    ids.sheetFra = r.sheetId;
    ok(await prefect.post(`/school/grade-sheets/${ids.sheetFra}/submit`), 201);
    assert.equal((await prefect.post(`/school/grade-sheets/${ids.sheetFra}/validate`)).body.code, 'SELF_VALIDATE_FORBIDDEN');
    ok(await T.A.owner.post(`/school/grade-sheets/${ids.sheetFra}/validate`), 201);
  });

  test('maxima figés dès qu’une fiche existe ; enseignant réaffectable ; cours non supprimable', async () => {
    assert.equal((await prefect.patch(`/school/class-courses/${ids.ccMath}`, { maxPeriod: 10 })).body.code, 'GRADES_EXIST');
    ok(await prefect.patch(`/school/class-courses/${ids.ccMath}`, { teacherMembershipId: ids.m1, sortOrder: 1 }));
    assert.equal((await prefect.del(`/school/class-courses/${ids.ccMath}`)).body.code, 'GRADES_EXIST');
    assert.equal((await prefect.post(`/school/classes/${ids.classP}/grading-scheme`, { schemeId: null })).body.code, 'GRADES_EXIST');
  });

  test('conduite : titulaire seulement', async () => {
    const entries = st.map((e, i) => ({ enrollmentId: e, conduct: i === 2 ? 'AB' : 'TB', absences: i, remark: i === 0 ? 'Très bon trimestre' : null }));
    assert.equal((await teacher1.put(`/school/classes/${ids.classP}/conduct/${P.P1}`, { entries })).body.code, 'NOT_HOMEROOM');
    assert.equal(ok(await teacher2.put(`/school/classes/${ids.classP}/conduct/${P.P1}`, { entries })).changed, 4);
    const c = ok(await teacher2.get(`/school/classes/${ids.classP}/conduct/${P.P1}`));
    assert.equal(c.canEdit, true);
    assert.equal(c.students.find((s: any) => s.enrollment_id === st[2]).conduct, 'AB');
  });

  test('« mes cours » : cours confiés et état des fiches', async () => {
    const r = ok(await teacher1.get('/school/pedagogy/my-courses'));
    const math = r.courses.find((c: any) => c.id === ids.ccMath);
    assert.ok(math);
    assert.equal(r.courses.filter((c: any) => c.subject_code === 'FRA').length, 0);
    assert.equal(math.periods.find((p: any) => p.code === 'P1').sheet_status, 'validated');
    assert.equal(math.periods.length, 9);
    assert.deepEqual(ok(await teacher2.get('/school/pedagogy/my-courses')).homeroom.map((c: any) => c.id), [ids.classP]);
  });
});

describe('Bulletins', () => {
  test('aperçu provisoire et vue d’ensemble', async () => {
    const pv = ok(await secretary.get(`/school/reports/classes/${ids.classP}/preview?periodId=${P.P1}`));
    assert.equal(pv.provisional, true);
    assert.equal(pv.missing.length, 0);
    assert.equal(pv.publication, null);
    assert.equal(pv.scheme.term_label, 'Trimestre');
    const p2 = ok(await secretary.get(`/school/reports/classes/${ids.classP}/preview?periodId=${P.P2}`));
    assert.equal(p2.missing.length, 2);
    const ov = ok(await secretary.get('/school/reports/overview'));
    assert.equal(ov.classes.find((c: any) => c.id === ids.classP).periods.find((p: any) => p.code === 'P1').validated, 2);
    assert.equal((await teacher1.get(`/school/reports/classes/${ids.classP}/preview?periodId=${P.P1}`)).status, 403);
  });

  test('publication : fiches validées exigées ; instantané avec places ex aequo', async () => {
    assert.equal((await prefect.post('/school/reports/publish', { classId: ids.classP, periodId: P.P2 })).body.code, 'NOT_READY');
    assert.equal((await secretary.post('/school/reports/publish', { classId: ids.classP, periodId: P.P1 })).status, 403);
    const pub = ok(await prefect.post('/school/reports/publish', { classId: ids.classP, periodId: P.P1 }), 201);
    ids.pub = pub.id;
    assert.equal((await prefect.post('/school/reports/publish', { classId: ids.classP, periodId: P.P1 })).body.code, 'ALREADY_PUBLISHED');
    const d = ok(await secretary.get(`/school/reports/publications/${ids.pub}`));
    assert.equal(d.provisional, false);
    assert.equal(d.school.name, 'École pédagogie A');
    assert.equal(d.class.homeroom_name, 'Prof Français');
    const t = Object.fromEntries(d.report.students.map((s: any) => [s.enrollmentId, s.totals[P.P1]]));
    assert.deepEqual(t[st[0]], { points: 23, max: 30, percent: 76.7, rank: 1 });
    assert.deepEqual(t[st[1]], { points: 12, max: 20, percent: 60, rank: 2 });
    assert.deepEqual(t[st[3]], { points: 18, max: 30, percent: 60, rank: 2 });
    assert.deepEqual(t[st[2]], { points: 9, max: 30, percent: 30, rank: 4 });
    assert.equal(d.report.students.find((s: any) => s.enrollmentId === st[0]).conduct[P.P1].remark, 'Très bon trimestre');
  });

  test('une publication fige la période : ni réouverture de fiche ni conduite', async () => {
    assert.equal((await prefect.post(`/school/grade-sheets/${ids.sheetMath}/reopen`, { reason: 'Erreur de report' })).body.code, 'PUBLISHED');
    const sheet = ok(await prefect.get(sheetUrl(ids.ccMath, P.P1)));
    assert.equal(sheet.published, true);
    assert.equal(sheet.can.reopen, false);
    const r = await teacher2.put(`/school/classes/${ids.classP}/conduct/${P.P1}`, { entries: [{ enrollmentId: st[0], conduct: 'E', absences: 0 }] });
    assert.equal(r.body.code, 'PUBLISHED');
  });

  test('palmarès CSV de la publication', async () => {
    const r = await prefect.get(`/school/reports/publications/${ids.pub}/results.csv`);
    assert.equal(r.status, 200);
    const lines = String(r.body).trim().split('\r\n');
    assert.equal(lines.length, 5);
    assert.match(lines[1], /^1;.*Amani/);
    assert.equal((await secretary.get(`/school/reports/publications/${ids.pub}/results.csv`)).status, 403);
  });

  test('annulation motivée (direction) puis correction et republication', async () => {
    assert.equal((await prefect.post(`/school/reports/publications/${ids.pub}/cancel`, { reason: 'Erreur' })).status, 403);
    assert.equal((await T.A.owner.post(`/school/reports/publications/${ids.pub}/cancel`, { reason: '' })).status, 400);
    ok(await T.A.owner.post(`/school/reports/publications/${ids.pub}/cancel`, { reason: 'Cote de Chance mal reportée' }), 201);
    assert.equal((await T.A.owner.post(`/school/reports/publications/${ids.pub}/cancel`, { reason: 'Encore' })).body.code, 'ALREADY_CANCELLED');
    ok(await prefect.post(`/school/grade-sheets/${ids.sheetMath}/reopen`, { reason: 'Cote de Chance mal reportée' }), 201);
    ok(await teacher1.put(`${sheetUrl(ids.ccMath, P.P1)}/grades`, { grades: [{ enrollmentId: st[2], score: 10, absence: null }] }));
    ok(await teacher1.post(`/school/grade-sheets/${ids.sheetMath}/submit`), 201);
    ok(await prefect.post(`/school/grade-sheets/${ids.sheetMath}/validate`), 201);
    const pub2 = ok(await prefect.post('/school/reports/publish', { classId: ids.classP, periodId: P.P1 }), 201);
    const d = ok(await prefect.get(`/school/reports/publications/${pub2.id}`));
    assert.deepEqual(d.report.students.find((s: any) => s.enrollmentId === st[2]).totals[P.P1], { points: 19, max: 30, percent: 63.3, rank: 2 });
    // L'ancienne publication reste consultable, marquée annulée, contenu inchangé.
    const old = ok(await prefect.get(`/school/reports/publications/${ids.pub}`));
    assert.equal(old.publication.status, 'cancelled');
    assert.equal(old.report.students.find((s: any) => s.enrollmentId === st[2]).totals[P.P1].points, 9);
    const list = ok(await prefect.get(`/school/reports/classes/${ids.classP}/publications`));
    assert.deepEqual(list.map((x: any) => x.status), ['published', 'cancelled']);
  });

  test('période clôturée : plus aucune saisie', async () => {
    ok(await prefect.post(`/school/evaluation-periods/${P.P1}/status`, { status: 'closed' }), 201);
    const r = await teacher1.put(`${sheetUrl(ids.ccMath, P.P2)}/grades`, { grades: [{ enrollmentId: st[0], score: 10, absence: null }] });
    assert.equal(r.body.code, 'PERIOD_NOT_OPEN');
    assert.equal((await prefect.post(`/school/evaluation-periods/${P.P1}/status`, { status: 'planned' })).body.code, 'GRADES_EXIST');
  });
});

describe('Isolation entre écoles', () => {
  test('une école ne voit ni ne modifie les cours, fiches et bulletins d’une autre', async () => {
    const b = T.B.owner;
    assert.equal((await b.get(sheetUrl(ids.ccMath, P.P1))).status, 404);
    assert.equal((await b.get(`/school/reports/publications/${ids.pub}`)).status, 404);
    assert.equal((await b.get(`/school/classes/${ids.classP}/courses`)).status, 404);
    assert.equal((await b.post(`/school/grade-sheets/${ids.sheetMath}/reopen`, { reason: 'Intrusion' })).status, 404);
    assert.equal((await b.post(`/school/reports/publications/${ids.pub}/cancel`, { reason: 'Intrusion' })).status, 404);
    // Un cours de B ne peut pas référencer la classe ni le cours de A.
    ok(await b.post('/school/subjects/defaults'), 201);
    const bMath = ok(await b.get('/school/subjects')).find((s: any) => s.code === 'MATH').id;
    assert.equal((await b.post('/school/class-courses', { classId: ids.classP, subjectId: bMath, maxPeriod: 10 })).status, 404);
    assert.equal((await b.post('/school/class-courses', { classId: ids.classB, subjectId: ids.math, maxPeriod: 10 })).status, 404);
    assert.equal(ok(await b.get('/school/grading-schemes')).schemes.length, 0);
    // L'en-tête X-Tenant-Id ne donne aucun droit : le préfet de A ne lit rien de B.
    const intruder = new ApiClient(app.url);
    await intruder.login('ped-prefet@school.test');
    intruder.tenantId = T.B.id;
    assert.equal((await intruder.get('/school/subjects')).status, 403);
  });
});

describe('Année clôturée', () => {
  test('plus aucune écriture pédagogique', async () => {
    ok(await T.A.owner.post(`/school/years/${ids.yearA}/close`, { reason: 'Fin des tests' }), 201);
    assert.equal((await T.A.owner.post(`/school/evaluation-periods/${P.P2}/status`, { status: 'open' })).body.code, 'YEAR_CLOSED');
    const r = await T.A.owner.put(`${sheetUrl(ids.ccMath, P.P2)}/grades`, { grades: [{ enrollmentId: st[0], score: 10, absence: null }] });
    assert.equal(r.status, 409);
    assert.equal((await T.A.owner.post('/school/class-courses', { classId: ids.classP, subjectId: ids.calc, maxPeriod: 10 })).body.code, 'YEAR_CLOSED');
  });
});

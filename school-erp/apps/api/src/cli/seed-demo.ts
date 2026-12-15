/**
 * Données FICTIVES de démonstration. Idempotent. Refuse de s'exécuter en production.
 * Connexion propriétaire (DATABASE_OWNER_URL) : le seed n'est pas une opération applicative.
 */
import 'reflect-metadata';
import pg from 'pg';
import { RDC_LEVELS, SUGGESTED_SECTIONS } from '../academics/years.service.js';
import { randomBytes } from 'node:crypto';
import { encryptSecret, hashPassword } from '../common/crypto.js';
import { SUGGESTED_FEE_TYPES } from '../finance/fees.service.js';
import { convert, fromCents, toCents, toMicro, type Currency } from '../finance/money.js';
import { seedPayroll, type PayrollSeedOptions } from './seed-payroll.js';
import { seedPedagogy, type PedagogySeedOptions } from './seed-pedagogy.js';
import { seedPhase7, type Phase7SeedOptions } from './seed-phase7.js';

export const DEMO_PASSWORD = 'Demo!2026-erp';
export const DEMO_PLATFORM_TOTP_SECRET = 'KRUGS4ZANFZSAYJAMRSW233TMVRXEZLU';

const SCHOOLS = [
  {
    slug: 'les-batisseurs', name: 'Institut Les Bâtisseurs', currency: 'USD', city: 'Goma', province: 'Nord-Kivu',
    users: [
      ['proprietaire@batisseurs.demo', 'Amani Kahindo', ['owner']],
      ['directeur@batisseurs.demo', 'Esther Mapendo', ['director']],
      ['comptable@batisseurs.demo', 'Patrick Muhindo', ['accountant']],
      ['caissier@batisseurs.demo', 'Grâce Kavira', ['cashier']],
      ['rh@batisseurs.demo', 'Néhémie Kasereka', ['hr_manager']],
      ['prefet@batisseurs.demo', 'Odile Kahambu', ['prefect']],
      ['enseignante@batisseurs.demo', 'Ruth Masika', ['teacher']],
      ['enseignant.partage@ecoles.demo', 'Jonas Baraka', ['teacher']],
      ['parent@batisseurs.demo', 'Sifa Neema', ['parent']],
      ['econome@batisseurs.demo', 'Fiston Kambale', ['storekeeper']],
      ['secretaire@batisseurs.demo', 'Aline Kavugho', ['secretary']],
    ],
  },
  {
    slug: 'la-colombe', name: 'Complexe Scolaire La Colombe', currency: 'CDF', city: 'Bukavu', province: 'Sud-Kivu',
    users: [
      ['proprietaire@colombe.demo', 'Dieudonné Bahati', ['owner']],
      ['directeur@colombe.demo', 'Clarisse Furaha', ['director']],
      ['comptable@colombe.demo', 'Héritier Mugisho', ['accountant', 'cashier']],
      ['rh@colombe.demo', 'Bienvenu Cirhuza', ['hr_manager']],
      ['enseignant.partage@ecoles.demo', 'Jonas Baraka', ['teacher', 'prefect']],
      ['parent@colombe.demo', 'Josué Akonkwa', ['parent']],
      ['econome@colombe.demo', 'Espoir Bisimwa', ['storekeeper']],
    ],
  },
] as const;

// Phase 6 : qui enseigne quoi, qui valide (séparation des tâches).
const PEDAGOGY: Record<string, Omit<PedagogySeedOptions, 'tenantId'>> = {
  'les-batisseurs': {
    prefectEmail: 'prefet@batisseurs.demo', directorEmail: 'directeur@batisseurs.demo', seed: 606,
    teachers: { MATH: 'enseignant.partage@ecoles.demo', FRA: 'enseignante@batisseurs.demo', SCI: 'enseignante@batisseurs.demo' },
  },
  'la-colombe': {
    prefectEmail: 'enseignant.partage@ecoles.demo', directorEmail: 'directeur@colombe.demo', seed: 707,
    teachers: { MATH: 'enseignant.partage@ecoles.demo' },
  },
};

// Phase 7 : espace parent, communiqués, stocks.
const PHASE7: Record<string, Omit<Phase7SeedOptions, 'tenantId'>> = {
  'les-batisseurs': {
    parentEmail: 'parent@batisseurs.demo', directorEmail: 'secretaire@batisseurs.demo', prefectEmail: 'prefet@batisseurs.demo',
    storekeeperEmail: 'econome@batisseurs.demo', validatorEmail: 'comptable@batisseurs.demo', currency: 'USD',
    costs: { 'CRAIE-B': '2.50', 'CAHIER-96': '0.45', 'RAME-A4': '6.00', 'ENCRE-IMP': '28.00', 'UNIF-P': '12.00' },
  },
  'la-colombe': {
    parentEmail: 'parent@colombe.demo', directorEmail: 'directeur@colombe.demo', prefectEmail: 'enseignant.partage@ecoles.demo',
    storekeeperEmail: 'econome@colombe.demo', validatorEmail: 'comptable@colombe.demo', currency: 'CDF',
    costs: { 'CRAIE-B': '7000.00', 'CAHIER-96': '1200.00', 'RAME-A4': '17000.00', 'ENCRE-IMP': '78000.00', 'UNIF-P': '35000.00' },
  },
};

const url = process.env.DATABASE_OWNER_URL;
const key = process.env.DATA_ENCRYPTION_KEY;
if (!url || !key) throw new Error('DATABASE_OWNER_URL and DATA_ENCRYPTION_KEY are required');
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'yes') {
  throw new Error('Refusing to seed demo data in production');
}

// ---------------------------------------------------------------------------
// Phase 2 : scolarité fictive (années, niveaux, classes, élèves, responsables,
// inscriptions). Générateur déterministe : mêmes données à chaque exécution.
// ---------------------------------------------------------------------------
const LAST = ['KAHINDO', 'MUHINDO', 'KAVIRA', 'BARAKA', 'MAPENDO', 'BAHATI', 'FURAHA', 'MUGISHO', 'AKONKWA', 'NEEMA', 'MASIKA', 'PALUKU', 'KAMBALE', 'MUMBERE', 'ZAWADI', 'BYAMUNGU', 'CIZA', 'MWAMINI', 'AMANI', 'BISIMWA'];
const POST = ['WA MUNGU', 'SIVYAMBI', 'KATEMBO', 'VAGHENI', 'MATUMO', 'NDOOLE', 'KIBWANA', 'MUKANIRWA', 'BIRINDWA', 'NTAMWENGE'];
const FIRST_F = ['Grâce', 'Esther', 'Ruth', 'Sarah', 'Naomie', 'Divine', 'Merveille', 'Gloria', 'Christelle', 'Joëlle', 'Rebecca', 'Plamedie'];
const FIRST_M = ['David', 'Josué', 'Emmanuel', 'Jonathan', 'Daniel', 'Samuel', 'Élie', 'Benjamin', 'Christian', 'Moïse', 'Gédéon', 'Patrick'];
const PROFESSIONS = ['Commerçant(e)', 'Enseignant(e)', 'Agriculteur', 'Infirmier(ère)', 'Chauffeur', 'Fonctionnaire', 'Couturière', 'Mécanicien'];

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
}

/** Année scolaire courante : à partir d'août, l'année qui commence. */
function currentSchoolYear(now = new Date()) {
  return now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
}

async function seedAcademics(c: pg.Client, tenantId: string, seed: number, levelCodes: string[], perClass: number) {
  const exists = (await c.query(`SELECT 1 FROM academic_years WHERE tenant_id = $1`, [tenantId])).rowCount;
  if (exists) return { skipped: true };
  const rand = rng(seed);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
  const Y = currentSchoolYear();
  const prev = (await c.query(
    `INSERT INTO academic_years(tenant_id, name, starts_on, ends_on, status, is_current) VALUES ($1, $2, $3, $4, 'open', false) RETURNING id`,
    [tenantId, `${Y - 1}-${Y}`, `${Y - 1}-09-01`, `${Y}-07-02`],
  )).rows[0].id;
  const cur = (await c.query(
    `INSERT INTO academic_years(tenant_id, name, starts_on, ends_on, status, is_current) VALUES ($1, $2, $3, $4, 'open', true) RETURNING id`,
    [tenantId, `${Y}-${Y + 1}`, `${Y}-09-01`, `${Y + 1}-07-02`],
  )).rows[0].id;

  const levelIds: Record<string, string> = {};
  for (const [i, [code, name, cycle]] of RDC_LEVELS.entries()) {
    levelIds[code] = (await c.query(
      `INSERT INTO levels(tenant_id, code, name, cycle, sort_order) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tenantId, code, name, cycle, (i + 1) * 10],
    )).rows[0].id;
  }
  for (const [i, [code, name]] of SUGGESTED_SECTIONS.entries()) {
    await c.query(`INSERT INTO sections(tenant_id, code, name, sort_order) VALUES ($1, $2, $3, $4)`, [tenantId, code, name, (i + 1) * 10]);
  }
  const classes: Record<string, { prev: string; cur: string }> = {};
  for (const code of levelCodes) {
    const name = `${code} A`;
    const mk = async (year: string) => (await c.query(
      `INSERT INTO classes(tenant_id, academic_year_id, level_id, division, name, capacity, room) VALUES ($1, $2, $3, 'A', $4, 40, $5) RETURNING id`,
      [tenantId, year, levelIds[code], name, `Salle ${code}`],
    )).rows[0].id;
    classes[code] = { prev: await mk(prev), cur: await mk(cur) };
  }

  let students = 0;
  let siblingGuardian: string | null = null;
  const enroll = async (studentId: string, year: string, classId: string, kind: string, on: string, status = 'active') => {
    const e = (await c.query(
      `INSERT INTO enrollments(tenant_id, student_id, academic_year_id, class_id, kind, enrolled_on) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [tenantId, studentId, year, classId, kind, on],
    )).rows[0].id;
    await c.query(`INSERT INTO enrollment_events(tenant_id, enrollment_id, event, to_class_id, at) VALUES ($1, $2, 'enrolled', $3, $4)`, [tenantId, e, classId, on]);
    if (status === 'completed') {
      await c.query(`UPDATE enrollments SET status = 'completed' WHERE id = $1`, [e]);
      await c.query(`INSERT INTO enrollment_events(tenant_id, enrollment_id, event, reason, at) VALUES ($1, $2, 'completed', 'Clôture de l''année', $3)`, [tenantId, e, `${Y}-07-02`]);
    }
    return e;
  };

  for (const [li, code] of levelCodes.entries()) {
    for (let k = 0; k < perClass; k++) {
      const gender = rand() < 0.52 ? 'F' : 'M';
      const last = pick(LAST);
      const age = 3 + RDC_LEVELS.findIndex(([c2]) => c2 === code);
      const birth = `${Y - age - 3}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`;
      const n = (await c.query(`SELECT app_next_counter('student_matricule') AS n`)).rows[0].n;
      const sid = (await c.query(
        `INSERT INTO students(tenant_id, matricule, last_name, post_name, first_name, gender, birth_date, birth_place, address)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [tenantId, `${Y}-${String(n).padStart(5, '0')}`, last, pick(POST), pick(gender === 'F' ? FIRST_F : FIRST_M), gender, birth,
         pick(['Goma', 'Bukavu', 'Butembo', 'Uvira', 'Kinshasa']), `Avenue ${pick(['de la Paix', 'du Lac', 'des Volcans', 'Kabila', 'Lumumba'])} n° ${1 + Math.floor(rand() * 120)}`],
      )).rows[0].id;
      students++;
      // Un élève sur six partage le responsable du précédent (fratrie).
      let gid: string | null = siblingGuardian && rand() < 0.17 ? siblingGuardian : null;
      if (!gid) {
        gid = (await c.query(
          `INSERT INTO guardians(tenant_id, full_name, phone, profession) VALUES ($1, $2, $3, $4) RETURNING id`,
          [tenantId, `${pick(rand() < 0.5 ? FIRST_M : FIRST_F)} ${last}`, `+243 9${Math.floor(10000000 + rand() * 89999999)}`, pick(PROFESSIONS)],
        )).rows[0].id;
      }
      siblingGuardian = gid;
      await c.query(
        `INSERT INTO student_guardians(tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, $4, true)`,
        [tenantId, sid, gid, pick(['pere', 'mere', 'mere', 'tuteur'])],
      );
      // Parcours : la plupart étaient au niveau précédent l'an dernier.
      const prevCode = levelCodes[li - 1];
      const returning = prevCode && rand() < 0.8;
      if (returning) await enroll(sid, prev, classes[prevCode].prev, 'new', `${Y - 1}-09-0${1 + Math.floor(rand() * 5)}`, 'completed');
      const e = await enroll(sid, cur, classes[code].cur, returning ? 'reenrollment' : 'new', `${Y}-09-0${1 + Math.floor(rand() * 5)}`);
      if (k === perClass - 1 && li % 2 === 1) {
        await c.query(
          `UPDATE enrollments SET status = 'withdrawn', left_on = $2, leave_reason = 'Déménagement de la famille' WHERE id = $1`,
          [e, `${Y}-11-15`],
        );
        await c.query(`INSERT INTO enrollment_events(tenant_id, enrollment_id, event, from_class_id, reason, at) VALUES ($1, $2, 'withdrawn', $3, 'Déménagement de la famille', $4)`,
          [tenantId, e, classes[code].cur, `${Y}-11-15`]);
        await c.query(`UPDATE students SET status = 'transferred' WHERE id = $1`, [sid]);
      }
    }
  }
  await c.query(`UPDATE academic_years SET status = 'closed', closed_at = now() WHERE id = $1`, [prev]);
  return { students };
}

// ---------------------------------------------------------------------------
// Phase 3 : frais, taux et paiements fictifs. Les conversions utilisent le
// même module que l'API (money.ts) : montants exacts, taux figé par paiement.
// ---------------------------------------------------------------------------
interface FeePlan { inscr: [string, Currency]; minerval: Record<string, [string, Currency]>; bulletin: [string, Currency] }

async function seedFinance(c: pg.Client, tenantId: string, seed: number, plan: FeePlan, cashierEmail: string, accountantEmail: string) {
  if ((await c.query(`SELECT 1 FROM fee_types WHERE tenant_id = $1`, [tenantId])).rowCount) return { skipped: true };
  const rand = rng(seed);
  const uid = async (email: string) => (await c.query(`SELECT id FROM users WHERE email = $1`, [email])).rows[0].id as string;
  const cashier = await uid(cashierEmail);
  const accountant = await uid(accountantEmail);
  const base: Currency = (await c.query(`SELECT base_currency FROM tenants WHERE id = $1`, [tenantId])).rows[0].base_currency;
  const today: string = (await c.query(`SELECT to_char((now() AT TIME ZONE 'Africa/Kinshasa')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
  const day = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  const year = (await c.query(`SELECT id, starts_on FROM academic_years WHERE tenant_id = $1 AND is_current`, [tenantId])).rows[0];
  const Y = Number(year.starts_on.slice(0, 4));

  // Taux : un relevé tous les 3 jours sur 66 jours, plus celui du jour.
  const rates: { id: string; date: string; rate: string }[] = [];
  for (let n = 66; n >= 0; n -= 3) {
    const rate = (2790 + (66 - n) * 0.9 + Math.floor(rand() * 8)).toFixed(2);
    const id = (await c.query(
      `INSERT INTO exchange_rates(tenant_id, rate_date, rate, source, created_by, created_at) VALUES ($1, $2, $3, 'Banque centrale du Congo', $4, $2::date + time '08:15')
       RETURNING id`, [tenantId, day(n), rate, accountant],
    )).rows[0].id;
    rates.push({ id, date: day(n), rate });
  }
  const rateOn = (d: string) => [...rates].reverse().find((r) => r.date <= d)!;

  const types: Record<string, string> = {};
  for (const [i, [code, name]] of SUGGESTED_FEE_TYPES.entries()) {
    types[code] = (await c.query(`INSERT INTO fee_types(tenant_id, code, name, sort_order) VALUES ($1, $2, $3, $4) RETURNING id`, [tenantId, code, name, (i + 1) * 10])).rows[0].id;
  }
  // Inscription → 7061, minerval → 7062 (plan comptable de la Phase 4).
  await c.query(`SELECT app_seed_tenant_accounts($1)`, [tenantId]);
  const levels = (await c.query(
    `SELECT l.id, l.code, l.cycle FROM levels l WHERE l.tenant_id = $1
        AND EXISTS (SELECT 1 FROM classes cl WHERE cl.level_id = l.id AND cl.academic_year_id = $2) ORDER BY l.sort_order`,
    [tenantId, year.id])).rows;
  const sched = async (type: string, label: string, [amount, ccy]: [string, Currency], due: string, levelId: string | null = null) => {
    await c.query(
      `INSERT INTO fee_schedules(tenant_id, academic_year_id, fee_type_id, level_id, label, amount, currency, due_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [tenantId, year.id, types[type], levelId, label, amount, ccy, due, accountant],
    );
  };
  await sched('INSCR', 'Frais d\'inscription', plan.inscr, `${Y}-09-15`);
  for (const l of levels) {
    const m = plan.minerval[l.cycle];
    if (!m) continue;
    await sched('MINERVAL', 'Minerval 1er trimestre', m, `${Y}-10-15`, l.id);
    await sched('MINERVAL', 'Minerval 2e trimestre', m, `${Y + 1}-01-15`, l.id);
    await sched('MINERVAL', 'Minerval 3e trimestre', m, `${Y + 1}-04-15`, l.id);
  }
  await sched('BULLETIN', 'Bulletin et carte d\'élève', plan.bulletin, `${Y}-12-20`);
  await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  const charges = (await c.query(
    `INSERT INTO student_charges(tenant_id, student_id, enrollment_id, academic_year_id, fee_schedule_id, fee_type_id, label, amount, currency, due_date, created_by, created_at)
     SELECT e.tenant_id, e.student_id, e.id, e.academic_year_id, fs.id, fs.fee_type_id, fs.label, fs.amount, fs.currency, fs.due_date, $3, e.enrolled_on
       FROM enrollments e JOIN classes cl ON cl.id = e.class_id
       JOIN fee_schedules fs ON fs.academic_year_id = e.academic_year_id AND (fs.level_id IS NULL OR fs.level_id = cl.level_id)
      WHERE e.tenant_id = $1 AND e.academic_year_id = $2 AND e.status = 'active'
     RETURNING id, student_id, fee_type_id, label, amount::text AS amount, currency, due_date`,
    [tenantId, year.id, accountant],
  )).rows as { id: string; student_id: string; label: string; amount: string; currency: Currency; due_date: string }[];

  // Paiements prévus (un frais par paiement), puis numérotés dans l'ordre chronologique.
  type Planned = { studentId: string; chargeId: string; paidOn: string; ccy: Currency; amountCents: bigint; appliedCents: bigint; method: string };
  const planned: Planned[] = [];
  const byStudent = new Map<string, typeof charges>();
  for (const ch of charges) byStudent.set(ch.student_id, [...(byStudent.get(ch.student_id) ?? []), ch]);
  const methods = ['cash', 'cash', 'cash', 'mobile_money', 'mobile_money', 'bank_transfer'];
  for (const list of byStudent.values()) {
    let offset = 25 + Math.floor(rand() * 30); // premier versement il y a 25 à 54 jours, puis dans l'ordre
    for (const ch of list.sort((a, b) => a.due_date.localeCompare(b.due_date))) {
      if (ch.due_date > day(-40)) continue; // pas d'avance sur les échéances lointaines
      const r = rand();
      const share = ch.label.startsWith('Minerval') ? (r < 0.62 ? 1 : r < 0.8 ? 0.5 : 0) : (r < 0.85 ? 1 : 0);
      if (!share) break; // les familles paient dans l'ordre des échéances
      const paidOn = day(offset);
      offset = Math.max(0, offset - Math.floor(rand() * 14));
      const applied = share === 1 ? toCents(ch.amount) : toCents(ch.amount) / 2n;
      const payCcy: Currency = rand() < 0.3 ? (ch.currency === 'USD' ? 'CDF' : 'USD') : ch.currency;
      const micro = toMicro(rateOn(paidOn).rate);
      // Montant reçu dans la devise du paiement ; le frais reçoit exactement « applied ».
      const amountCents = convert(applied, ch.currency, payCcy, micro);
      planned.push({ studentId: ch.student_id, chargeId: ch.id, paidOn, ccy: payCcy, amountCents, appliedCents: applied, method: methods[Math.floor(rand() * methods.length)] });
      if (share < 1) break;
    }
  }
  planned.sort((a, b) => a.paidOn.localeCompare(b.paidOn));
  const ids: string[] = [];
  for (const p of planned) {
    const chCcy = charges.find((x) => x.id === p.chargeId)!.currency;
    const needFx = p.ccy !== base || p.ccy !== chCcy;
    const rate = rateOn(p.paidOn);
    const amountRef = convert(p.amountCents, p.ccy, base, needFx ? toMicro(rate.rate) : null);
    const n = (await c.query(`SELECT app_next_counter($1) AS n`, [`receipt:${p.paidOn.slice(0, 4)}`])).rows[0].n;
    const id = (await c.query(
      `INSERT INTO payments(tenant_id, receipt_no, student_id, paid_on, amount, currency, method, reference, reference_currency, amount_reference,
                            fx_usd_cdf, fx_rate_id, fx_rate_date, fx_rate_source, verify_token, print_count, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 1, $16, $4::date + time '09:00' + ($17 || ' minutes')::interval)
       RETURNING id`,
      [tenantId, `${p.paidOn.slice(0, 4)}-${String(n).padStart(6, '0')}`, p.studentId, p.paidOn, fromCents(p.amountCents), p.ccy, p.method,
       p.method === 'cash' ? null : `TX${Math.floor(100000 + rand() * 899999)}`, base, fromCents(amountRef),
       needFx ? rate.rate : null, needFx ? rate.id : null, needFx ? rate.date : null, needFx ? 'Banque centrale du Congo' : null,
       randomBytes(18).toString('base64url'), cashier, String(Math.floor(rand() * 420))],
    )).rows[0].id;
    await c.query(`INSERT INTO payment_allocations(tenant_id, payment_id, charge_id, amount, applied_amount) VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, id, p.chargeId, fromCents(p.amountCents), fromCents(p.appliedCents)]);
    await c.query(`SELECT acc_post_payment($1)`, [id]);
    ids.push(id);
  }
  // Un paiement annulé (par le comptable, motif), une réduction accordée.
  if (ids.length > 3) {
    await c.query(`UPDATE payments SET status = 'cancelled', cancel_reason = 'Erreur d''élève : paiement ressaisi sur la bonne fiche', cancelled_by = $2, cancelled_at = created_at + interval '20 minutes' WHERE id = $1`,
      [ids[3], accountant]);
    await c.query(`SELECT acc_post_payment_cancel($1)`, [ids[3]]);
  }
  const paidCharges = new Set(planned.map((p) => p.chargeId));
  const open = charges.find((ch) => ch.label.startsWith('Minerval 2e') && !paidCharges.has(ch.id));
  if (open) {
    await c.query(`INSERT INTO charge_reductions(tenant_id, charge_id, amount, reason, created_by) VALUES ($1, $2, $3, 'Fratrie : 3e enfant inscrit', $4)`,
      [tenantId, open.id, fromCents(toCents(open.amount) / 4n), accountant]);
  }
  return { rates: rates.length, charges: charges.length, payments: ids.length };
}

/**
 * Phase 4 : dépenses (demandées par l'un, validées par un autre), dépôt en
 * banque, un change, arrêtés de caisse. Toutes les écritures passent par
 * acc_create_entry (équilibre et devises contrôlés par la base). Idempotent.
 */
async function seedAccounting(c: pg.Client, tenantId: string, seed: number, requesterEmail: string, validatorEmail: string) {
  if ((await c.query(`SELECT 1 FROM expenses WHERE tenant_id = $1`, [tenantId])).rowCount) return { skipped: true };
  const rand = rng(seed);
  const uid = async (email: string) => (await c.query(`SELECT id FROM users WHERE email = $1`, [email])).rows[0].id as string;
  const requester = await uid(requesterEmail);
  const validator = await uid(validatorEmail);
  const base: Currency = (await c.query(`SELECT base_currency FROM tenants WHERE id = $1`, [tenantId])).rows[0].base_currency;
  const today: string = (await c.query(`SELECT to_char((now() AT TIME ZONE 'Africa/Kinshasa')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
  const day = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  const acc = Object.fromEntries((await c.query(`SELECT code, id FROM ledger_accounts WHERE tenant_id = $1`, [tenantId])).rows.map((r) => [r.code, r.id as string]));
  const rateOn = async (d: string) => (await c.query(
    `SELECT id, rate::text AS rate, rate_date FROM exchange_rates WHERE tenant_id = $1 AND rate_date <= $2 ORDER BY rate_date DESC, created_at DESC LIMIT 1`, [tenantId, d])).rows[0];
  // Solde d'une caisse à une date (dans sa devise).
  const balanceAt = async (account: string, d: string) => {
    const v = (await c.query(
      `SELECT (coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0))::text AS b FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.account_id = $1 AND e.entry_date <= $2`, [account, d])).rows[0].b as string;
    return v.startsWith('-') ? -toCents(v.slice(1)) : toCents(v);
  };
  /** Lignes [compte, débit?, devise] → JSON pour acc_create_entry (contre-valeurs + écart de change). */
  const lines = async (d: string, ls: { account: string; debit?: bigint; credit?: bigint; ccy: Currency; label?: string }[]) => {
    const r = ls.some((l) => l.ccy !== base) ? await rateOn(d) : null;
    const m = r ? toMicro(r.rate) : null;
    let diff = 0n;
    const out: Record<string, unknown>[] = ls.map((l) => {
      const db = convert(l.debit ?? 0n, l.ccy, base, m);
      const cb = convert(l.credit ?? 0n, l.ccy, base, m);
      diff += db - cb;
      return { account_id: acc[l.account], label: l.label ?? null, debit: fromCents(l.debit ?? 0n), credit: fromCents(l.credit ?? 0n), currency: l.ccy,
        fx: l.ccy === base ? null : r.rate, debit_base: fromCents(db), credit_base: fromCents(cb) };
    });
    if (diff > 0n) out.push({ account_id: acc['776'], label: 'Résultat de change', credit: fromCents(diff), currency: base, credit_base: fromCents(diff) });
    if (diff < 0n) out.push({ account_id: acc['676'], label: 'Résultat de change', debit: fromCents(-diff), currency: base, debit_base: fromCents(-diff) });
    return { json: JSON.stringify(out), rate: r, base: out[0].debit_base as string };
  };
  const entry = async (d: string, journal: string, label: string, src: string, srcId: string, user: string, json: string) =>
    (await c.query(`SELECT acc_create_entry($1, $2, $3, $4, $5, $6, NULL, NULL, $7, $8::jsonb) AS id`, [tenantId, d, journal, label, src, srcId, user, json])).rows[0].id as string;

  // Dépenses courantes d'une école (montants USD ; CDF au taux du jour, arrondis).
  const catalogue: [string, string, string, number][] = [
    ['6047', 'Librairie Les Volcans', 'Rames de papier et craies', 18],
    ['6052', 'SNEL', 'Facture d\'électricité', 35],
    ['6051', 'REGIDESO', 'Facture d\'eau', 12],
    ['6053', 'Station Engen', 'Carburant du groupe électrogène', 40],
    ['6241', 'Atelier Kambale', 'Réparation de bancs', 25],
    ['6281', 'Vodacom', 'Forfait internet du secrétariat', 20],
    ['6041', 'Librairie Les Volcans', 'Cahiers de préparation des enseignants', 30],
    ['6381', 'Traiteur Maman Rose', 'Collation de la réunion des parents', 45],
    ['6181', 'Taxi-moto', 'Déplacement à la sous-division', 6],
    ['6311', 'Banque', 'Frais de tenue de compte', 5],
    ['6047', 'Imprimerie Lumière', 'Impression des fiches d\'inscription', 15],
    ['6241', 'Plombier Bahati', 'Réparation des robinets', 10],
  ];
  const cash: Record<Currency, string> = { USD: '5711', CDF: '5712' };
  type Plan = { n: number; tpl: (typeof catalogue)[number]; status: 'validated' | 'pending' | 'rejected' | 'cancelled' };
  const plans: Plan[] = catalogue.map((tpl, i) => ({
    n: 55 - i * 4 - Math.floor(rand() * 3), tpl,
    status: i === catalogue.length - 1 ? 'pending' : i === catalogue.length - 2 ? 'pending' : i === 4 ? 'rejected' : i === 2 ? 'cancelled' : 'validated',
  }));
  let created = 0;
  for (const p of plans) {
    const d = day(Math.max(p.n, 1));
    const [code, beneficiary, description, usd] = p.tpl;
    const r = await rateOn(d);
    // Devise : celle de la caisse qui a assez de fonds (CDF de préférence une fois sur deux).
    const order: Currency[] = rand() < 0.5 ? ['CDF', 'USD'] : ['USD', 'CDF'];
    let ccy: Currency | null = null;
    let cents = 0n;
    for (const k of order) {
      const amt = k === 'USD' ? BigInt(usd) * 100n : (convert(BigInt(usd) * 100n, 'USD', 'CDF', toMicro(r.rate)) / 50000n) * 50000n;
      if (amt > 0n && (p.status === 'pending' || p.status === 'rejected' || await balanceAt(acc[cash[k]], today) >= amt && await balanceAt(acc[cash[k]], d) >= amt)) {
        ccy = k;
        cents = amt;
        break;
      }
    }
    if (!ccy) continue;
    const treasury = code === '6311' ? (ccy === 'USD' ? '5211' : '5212') : cash[ccy];
    if (code === '6311' && p.status !== 'pending' && await balanceAt(acc[treasury], d) < cents) continue;
    const n = (await c.query(`SELECT app_next_counter($1) AS n`, [`expense:${d.slice(0, 4)}`])).rows[0].n;
    const no = `${d.slice(0, 4)}-${String(n).padStart(6, '0')}`;
    const id = (await c.query(
      `INSERT INTO expenses(tenant_id, expense_no, expense_date, account_id, treasury_account_id, amount, currency, beneficiary, reference, description,
                            requested_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $3::date + time '10:00') RETURNING id`,
      [tenantId, no, d, acc[code], acc[treasury], fromCents(cents), ccy, beneficiary, `FAC-${Math.floor(1000 + rand() * 8999)}`, description, requester],
    )).rows[0].id as string;
    created++;
    if (p.status === 'pending') continue;
    if (p.status === 'rejected') {
      await c.query(`UPDATE expenses SET status = 'rejected', decided_by = $2, decided_at = created_at + interval '3 hours', decision_note = 'Devis à renégocier' WHERE id = $1`, [id, validator]);
      continue;
    }
    const l = await lines(d, [{ account: code, debit: cents, ccy, label: description }, { account: treasury, credit: cents, ccy, label: beneficiary }]);
    await c.query(
      `UPDATE expenses SET status = 'validated', decided_by = $2, decided_at = created_at + interval '2 hours', reference_currency = $3, amount_base = $4,
              fx_usd_cdf = $5, fx_rate_id = $6, fx_rate_date = $7 WHERE id = $1`,
      [id, validator, base, l.base, ccy === base ? null : l.rate.rate, ccy === base ? null : l.rate.id, ccy === base ? null : l.rate.rate_date]);
    const eid = await entry(d, treasury.startsWith('52') ? 'BQ' : 'CA', `Dépense ${no} — ${beneficiary}`, 'expense', id, validator, l.json);
    if (p.status === 'cancelled') {
      await c.query(`UPDATE expenses SET status = 'cancelled', cancel_reason = 'Facture payée deux fois : remboursée par le fournisseur', cancelled_by = $2, cancelled_at = decided_at + interval '1 day' WHERE id = $1`, [id, validator]);
      await c.query(`SELECT acc_reverse_entry($1, $2, 'expense_cancel', $3, 'Facture payée deux fois : remboursée par le fournisseur', $4)`, [eid, day(Math.max(p.n - 1, 0)), id, validator]);
    }
  }

  // Dépôt en banque d'une partie de la caisse USD, puis un change USD → CDF.
  const transfer = async (n: number, from: string, to: string, out: bigint, inn: bigint, note: string) => {
    const d = day(n);
    const [fc, tc]: Currency[] = [from.endsWith('1') ? 'USD' : 'CDF', to.endsWith('1') ? 'USD' : 'CDF'];
    if (out <= 0n || await balanceAt(acc[from], d) < out || await balanceAt(acc[from], today) < out) return 0;
    const id = (await c.query(
      `INSERT INTO treasury_transfers(tenant_id, transfer_date, from_account_id, to_account_id, amount_out, currency_out, amount_in, currency_in, note, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $2::date + time '15:00') RETURNING id`,
      [tenantId, d, acc[from], acc[to], fromCents(out), fc, fromCents(inn), tc, note, validator])).rows[0].id as string;
    const l = await lines(d, [{ account: to, debit: inn, ccy: tc, label: `Depuis ${from}` }, { account: from, credit: out, ccy: fc, label: `Vers ${to}` }]);
    await entry(d, 'CA', fc === tc ? `Virement ${from} → ${to}` : `Change ${fc} → ${tc} (${from} → ${to})`, 'transfer', id, validator, l.json);
    return 1;
  };
  const usdCash = await balanceAt(acc['5711'], day(20));
  let transfers = await transfer(20, '5711', '5211', (usdCash / 2n / 10000n) * 10000n, (usdCash / 2n / 10000n) * 10000n, 'Dépôt hebdomadaire à la banque');
  const r = await rateOn(day(8));
  const chg = 5000n; // 50 USD
  transfers += await transfer(8, '5711', '5712', chg, (convert(chg, 'USD', 'CDF', toMicro(r.rate)) / 100000n) * 100000n - 100000n, 'Change au bureau de change du marché');

  // Arrêtés de caisse du jour : CDF juste, USD avec un petit manquant justifié.
  for (const [code, diff, note] of [['5712', 0n, null], ['5711', -100n, 'Billet de 1 USD déchiré refusé par la banque']] as [string, bigint, string | null][]) {
    const ccy: Currency = code === '5711' ? 'USD' : 'CDF';
    const expected = await balanceAt(acc[code], today);
    if (expected + diff < 0n) continue;
    const id = (await c.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    let eid: string | null = null;
    if (diff !== 0n) {
      const l = await lines(today, [{ account: '6581', debit: -diff, ccy, label: note! }, { account: code, credit: -diff, ccy, label: 'Manquant constaté' }]);
      eid = await entry(today, 'CA', `Arrêté de caisse ${code} — manquant`, 'cash_count', id, requester, l.json);
    }
    await c.query(
      `INSERT INTO cash_counts(id, tenant_id, treasury_account_id, count_date, currency, expected, counted, note, entry_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, tenantId, acc[code], today, ccy, fromCents(expected), fromCents(expected + diff), note, eid, requester]);
  }
  return { expenses: created, transfers };
}

// ---------------------------------------------------------------------------
// Phase 5 : personnel fictif. Salaires plausibles mais FICTIFS.
// ---------------------------------------------------------------------------
const teacher = (lastName: string, firstName: string, gender: 'M' | 'F', jobTitle: string, payCurrency: Currency, extra: object = {}) => ({
  lastName, firstName, gender, jobTitle, department: 'teaching' as const, contractType: 'cdi' as const, payCurrency,
  paymentMethod: 'mobile_money' as const, phone: `+24397${Math.abs([...lastName].reduce((h, ch) => h * 31 + ch.charCodeAt(0), 7)) % 10_000_000}`.padEnd(13, '0'),
  ...extra,
});
const PAYROLL: Record<string, Omit<PayrollSeedOptions, 'tenantId'>> = {
  'les-batisseurs': {
    hrEmail: 'rh@batisseurs.demo', validatorEmail: 'comptable@batisseurs.demo',
    staff: ({ m1 }) => [
      { employee: { ...teacher('MAPENDO', 'Esther', 'F', 'Directrice', 'USD'), department: 'administration', hireYearsAgo: 6 }, base: '450', transport: '40', ipr: '25', linkEmail: 'directeur@batisseurs.demo' },
      { employee: teacher('KAMBALE', 'David', 'M', 'Titulaire de 6e primaire', 'USD', { hireYearsAgo: 5 }), base: '200', transport: '20', ipr: '5' },
      { employee: teacher('MASIKA', 'Ruth', 'F', 'Titulaire de 5e primaire', 'USD', { hireYearsAgo: 4 }), base: '190', transport: '20', ipr: '4' },
      { employee: teacher('PALUKU', 'Samuel', 'M', 'Titulaire de 4e primaire', 'USD', { hireYearsAgo: 3 }), base: '180', transport: '20', ipr: '3' },
      { employee: teacher('ZAWADI', 'Gloria', 'F', 'Titulaire de 1re primaire', 'USD', { hireYearsAgo: 2 }), base: '170', transport: '20' },
      { employee: teacher('MUMBERE', 'Élie', 'M', 'Enseignant d\'éducation physique', 'USD', { contractType: 'cdd', hireDay: `${m1}-01`, contractEnd: `${m1}-20` }), base: '120', leaveOn: `${m1}-20` },
      { employee: { ...teacher('KAVIRA', 'Naomie', 'F', 'Secrétaire', 'USD'), department: 'administration', hireYearsAgo: 3 }, base: '150', transport: '20' },
      { employee: { ...teacher('BYAMUNGU', 'Moïse', 'M', 'Gardien', 'CDF'), department: 'support', paymentMethod: 'cash', hireYearsAgo: 4 }, base: '280000' },
    ],
    advance: { employeeIndex: 2, amount: '120', installment: '40', treasuryCode: '5711' },
    bonus: { employeeIndex: 1, label: 'Prime de fin de trimestre', amount: '25' },
  },
  'la-colombe': {
    hrEmail: 'rh@colombe.demo', validatorEmail: 'directeur@colombe.demo',
    staff: () => [
      { employee: { ...teacher('FURAHA', 'Clarisse', 'F', 'Directrice', 'USD'), department: 'administration', hireYearsAgo: 7 }, base: '380', transport: '40', ipr: '20', linkEmail: 'directeur@colombe.demo' },
      { employee: teacher('CIZA', 'Benjamin', 'M', 'Titulaire de 3e primaire', 'CDF', { hireYearsAgo: 4 }), base: '350000', transport: '30000', ipr: '8000' },
      { employee: teacher('MWAMINI', 'Divine', 'F', 'Titulaire de 2e primaire', 'CDF', { hireYearsAgo: 3 }), base: '330000', transport: '30000' },
      { employee: teacher('BISIMWA', 'Christian', 'M', 'Titulaire de 1re primaire', 'CDF', { hireYearsAgo: 2 }), base: '320000', transport: '30000' },
      { employee: teacher('NEEMA', 'Sarah', 'F', 'Éducatrice de maternelle', 'CDF', { hireYearsAgo: 2 }), base: '300000', transport: '25000' },
      { employee: { ...teacher('AMANI', 'Gédéon', 'M', 'Sentinelle', 'CDF'), department: 'support', paymentMethod: 'cash', hireYearsAgo: 5 }, base: '200000' },
    ],
    advance: { employeeIndex: 2, amount: '150000', installment: '50000', treasuryCode: '5712' },
    bonus: { employeeIndex: 3, label: 'Heures supplémentaires (remédiation)', amount: '45000' },
  },
};

const client = new pg.Client({ connectionString: url });
await client.connect();
const pw = await hashPassword(DEMO_PASSWORD);

async function user(email: string, name: string): Promise<string> {
  const r = await client.query(
    `INSERT INTO users(email, full_name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
    [email, name, pw],
  );
  return r.rows[0].id;
}

try {
  await client.query('BEGIN');
  const adminId = await user('superadmin@plateforme.demo', 'Super Administrateur (démo)');
  await client.query(
    `UPDATE users SET mfa_enabled = true, mfa_secret_enc = $2 WHERE id = $1 AND NOT mfa_enabled`,
    [adminId, encryptSecret(DEMO_PLATFORM_TOTP_SECRET, key)],
  );
  await client.query(
    `INSERT INTO platform_user_roles(user_id, role_code) VALUES ($1, 'platform_super_admin') ON CONFLICT DO NOTHING`, [adminId],
  );
  const auditorId = await user('auditeur@plateforme.demo', 'Auditeur Plateforme (démo)');
  await client.query(
    `INSERT INTO platform_user_roles(user_id, role_code) VALUES ($1, 'platform_auditor') ON CONFLICT DO NOTHING`, [auditorId],
  );

  for (const s of SCHOOLS) {
    let t = (await client.query('SELECT id FROM tenants WHERE slug = $1', [s.slug])).rows[0];
    if (!t) {
      t = (await client.query(
        `INSERT INTO tenants(slug, name, base_currency, city, province, country, status, phone, email)
         VALUES ($1, $2, $3, $4, $5, 'CD', 'active', '+243 000 000 000', $6) RETURNING id`,
        [s.slug, s.name, s.currency, s.city, s.province, `contact@${s.slug}.demo`],
      )).rows[0];
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [t.id]);
    await client.query('SELECT app_seed_tenant_roles($1)', [t.id]);
    for (const [email, name, roles] of s.users) {
      const uid = await user(email, name);
      const m = (await client.query(
        `INSERT INTO memberships(tenant_id, user_id) VALUES ($1, $2)
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET status = memberships.status RETURNING id`,
        [t.id, uid],
      )).rows[0];
      await client.query(
        `INSERT INTO membership_roles(tenant_id, membership_id, role_id)
         SELECT $1, $2, r.id FROM roles r WHERE r.tenant_id = $1 AND r.code = ANY($3::text[])
         ON CONFLICT DO NOTHING`,
        [t.id, m.id, roles],
      );
    }
    const acad = s.slug === 'les-batisseurs'
      ? await seedAcademics(client, t.id, 2026, ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'], 12)
      : await seedAcademics(client, t.id, 7331, ['M3', 'P1', 'P2', 'P3'], 10);
    const fin = s.slug === 'les-batisseurs'
      ? await seedFinance(client, t.id, 4242, {
        inscr: ['25', 'USD'], bulletin: ['15000', 'CDF'],
        minerval: { maternelle: ['60', 'USD'], primaire: ['80', 'USD'] },
      }, 'caissier@batisseurs.demo', 'comptable@batisseurs.demo')
      : await seedFinance(client, t.id, 1717, {
        inscr: ['15', 'USD'], bulletin: ['12000', 'CDF'],
        minerval: { maternelle: ['150000', 'CDF'], primaire: ['180000', 'CDF'] },
      }, 'comptable@colombe.demo', 'directeur@colombe.demo');
    const accounting = s.slug === 'les-batisseurs'
      ? await seedAccounting(client, t.id, 99, 'caissier@batisseurs.demo', 'comptable@batisseurs.demo')
      : await seedAccounting(client, t.id, 77, 'comptable@colombe.demo', 'directeur@colombe.demo');
    await client.query(
      `INSERT INTO audit_log(tenant_id, scope, action, details) VALUES ($1, 'system', 'demo.seeded', $2)`, [t.id, JSON.stringify({ ...acad, ...fin, ...accounting })],
    );
  }
  await client.query('COMMIT');
  // Phase 5 : personnel et paie, via les services de l'API (connexion applicative, RLS active).
  const appUrl = process.env.DATABASE_URL;
  if (!appUrl) {
    console.warn('DATABASE_URL absent : personnel et paie de démonstration non créés.');
  } else {
    for (const s of SCHOOLS) {
      const tenantId = (await client.query('SELECT id FROM tenants WHERE slug = $1', [s.slug])).rows[0].id as string;
      const r = await seedPayroll(appUrl, { tenantId, ...PAYROLL[s.slug] });
      console.log(`  ${s.name} — personnel et paie : ${JSON.stringify(r)}`);
      // Phase 6 : cours, cotes, bulletins.
      const p = await seedPedagogy(appUrl, { tenantId, ...PEDAGOGY[s.slug] });
      console.log(`  ${s.name} — pédagogie et bulletins : ${JSON.stringify(p)}`);
      // Phase 7 : espace parent, communiqués, stocks.
      const q = await seedPhase7(appUrl, { tenantId, ...PHASE7[s.slug] });
      console.log(`  ${s.name} — parents, communiqués, stocks : ${JSON.stringify(q)}`);
    }
  }
  console.log('Demo data ready.');
  console.log(`  Password for every demo account: ${DEMO_PASSWORD}`);
  console.log(`  Platform super admin: superadmin@plateforme.demo (TOTP secret ${DEMO_PLATFORM_TOTP_SECRET})`);
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  await client.end();
}

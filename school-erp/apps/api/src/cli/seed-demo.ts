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
      ['enseignant.partage@ecoles.demo', 'Jonas Baraka', ['teacher']],
      ['parent@batisseurs.demo', 'Sifa Neema', ['parent']],
    ],
  },
  {
    slug: 'la-colombe', name: 'Complexe Scolaire La Colombe', currency: 'CDF', city: 'Bukavu', province: 'Sud-Kivu',
    users: [
      ['proprietaire@colombe.demo', 'Dieudonné Bahati', ['owner']],
      ['directeur@colombe.demo', 'Clarisse Furaha', ['director']],
      ['comptable@colombe.demo', 'Héritier Mugisho', ['accountant', 'cashier']],
      ['enseignant.partage@ecoles.demo', 'Jonas Baraka', ['teacher', 'prefect']],
      ['parent@colombe.demo', 'Josué Akonkwa', ['parent']],
    ],
  },
] as const;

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
    ids.push(id);
  }
  // Un paiement annulé (par le comptable, motif), une réduction accordée.
  if (ids.length > 3) {
    await c.query(`UPDATE payments SET status = 'cancelled', cancel_reason = 'Erreur d''élève : paiement ressaisi sur la bonne fiche', cancelled_by = $2, cancelled_at = created_at + interval '20 minutes' WHERE id = $1`,
      [ids[3], accountant]);
  }
  const paidCharges = new Set(planned.map((p) => p.chargeId));
  const open = charges.find((ch) => ch.label.startsWith('Minerval 2e') && !paidCharges.has(ch.id));
  if (open) {
    await c.query(`INSERT INTO charge_reductions(tenant_id, charge_id, amount, reason, created_by) VALUES ($1, $2, $3, 'Fratrie : 3e enfant inscrit', $4)`,
      [tenantId, open.id, fromCents(toCents(open.amount) / 4n), accountant]);
  }
  return { rates: rates.length, charges: charges.length, payments: ids.length };
}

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
    await client.query(
      `INSERT INTO audit_log(tenant_id, scope, action, details) VALUES ($1, 'system', 'demo.seeded', $2)`, [t.id, JSON.stringify({ ...acad, ...fin })],
    );
  }
  await client.query('COMMIT');
  console.log('Demo data ready.');
  console.log(`  Password for every demo account: ${DEMO_PASSWORD}`);
  console.log(`  Platform super admin: superadmin@plateforme.demo (TOTP secret ${DEMO_PLATFORM_TOTP_SECRET})`);
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  await client.end();
}

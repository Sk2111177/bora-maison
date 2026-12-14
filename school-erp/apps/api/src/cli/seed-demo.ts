/**
 * Données FICTIVES de démonstration. Idempotent. Refuse de s'exécuter en production.
 * Connexion propriétaire (DATABASE_OWNER_URL) : le seed n'est pas une opération applicative.
 */
import 'reflect-metadata';
import pg from 'pg';
import { RDC_LEVELS, SUGGESTED_SECTIONS } from '../academics/years.service.js';
import { encryptSecret, hashPassword } from '../common/crypto.js';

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
    await client.query(
      `INSERT INTO audit_log(tenant_id, scope, action, details) VALUES ($1, 'system', 'demo.seeded', $2)`, [t.id, JSON.stringify(acad)],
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

/**
 * Phase 7 : espace parent, communiqués et stocks FICTIFS de démonstration.
 *
 * Comme pour la paie et la pédagogie, tout passe par les services de l'API
 * sur la connexion applicative (erp_app, RLS active) : mêmes contrôles
 * (stock jamais négatif, annulation et validation par une autre personne),
 * mêmes notifications, même audit. Idempotent : rien n'est fait si l'école a
 * déjà des articles en stock.
 */
import type { AppConfig } from '../config.js';
import type { RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';
import { FeesService } from '../finance/fees.service.js';
import { PaymentsService } from '../finance/payments.service.js';
import { NotificationsService } from '../parents/notifications.service.js';
import { PortalService } from '../parents/portal.service.js';
import { StockService, type MovementInput } from '../stock/stock.service.js';
import type { Currency } from '../finance/money.js';

export interface Phase7SeedOptions {
  tenantId: string;
  /** Compte parent à relier au responsable qui a le plus d'enfants inscrits. */
  parentEmail: string;
  /** Secrétariat ou direction : ouvre l'accès parent, publie le communiqué général. */
  directorEmail: string;
  /** Publie un communiqué pour une classe. */
  prefectEmail: string;
  /** Saisit les mouvements et compte l'inventaire. */
  storekeeperEmail: string;
  /** Annule un mouvement et valide l'inventaire (autre personne). */
  validatorEmail: string;
  currency: Currency;
  /** Coûts unitaires des achats, dans la devise de l'école. */
  costs: Record<string, string>;
}

const ITEMS: { code: string; name: string; category: string; unit: string; minQty: string }[] = [
  { code: 'CRAIE-B', name: 'Craie blanche (boîte de 100)', category: 'Fournitures', unit: 'boîte', minQty: '10' },
  { code: 'CAHIER-96', name: 'Cahier 96 pages', category: 'Fournitures', unit: 'pièce', minQty: '50' },
  { code: 'RAME-A4', name: 'Rame de papier A4', category: 'Bureau', unit: 'rame', minQty: '5' },
  { code: 'ENCRE-IMP', name: 'Cartouche d’encre imprimante', category: 'Bureau', unit: 'cartouche', minQty: '2' },
  { code: 'SAVON', name: 'Savon de ménage', category: 'Entretien', unit: 'pièce', minQty: '20' },
  { code: 'UNIF-P', name: 'Uniforme primaire (ensemble)', category: 'Uniformes', unit: 'ensemble', minQty: '5' },
];

export async function seedPhase7(databaseUrl: string, o: Phase7SeedOptions) {
  const db = new DbService({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 2 } as AppConfig);
  try {
    const raw = async <T>(sql: string, params: unknown[] = []) =>
      db.tx({ tenantId: o.tenantId, scope: 'tenant' }, async (c) => (await c.query(sql, params)).rows as T[]);
    if ((await raw(`SELECT 1 FROM stock_items LIMIT 1`)).length) return { skipped: true };
    const users = Object.fromEntries((await raw<{ email: string; id: string }>(
      `SELECT u.email, u.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = app_tenant_id()`)).map((u) => [u.email, u.id]));
    const ctx = (email: string): RequestContext => {
      if (!users[email]) throw new Error(`Compte de démonstration absent : ${email}`);
      return {
        requestId: 'demo-seed', ip: null, userAgent: 'seed-demo', userId: users[email], sessionId: 'demo-seed', email, fullName: email,
        mfaEnabled: false, mfaVerified: false, isPlatformUser: false, scope: 'tenant', tenantId: o.tenantId, tenantStatus: 'active',
        permissions: new Set<string>(),
      };
    };
    const director = ctx(o.directorEmail);
    const keeper = ctx(o.storekeeperEmail);
    const validator = ctx(o.validatorEmail);
    const portal = new PortalService(db, new FeesService(db), new PaymentsService(db));
    const notifications = new NotificationsService(db);
    const stock = new StockService(db);

    const [{ today }] = await raw<{ today: string }>(
      `SELECT to_char((now() AT TIME ZONE coalesce(timezone, 'Africa/Kinshasa'))::date, 'YYYY-MM-DD') AS today FROM tenants WHERE id = app_tenant_id()`);
    const daysAgo = (n: number) => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - n);
      return d.toISOString().slice(0, 10);
    };

    // 1. Espace parent : le responsable qui a le plus d'enfants actuellement inscrits.
    let parentLinked = false;
    const already = await raw(`SELECT 1 FROM guardians g JOIN users u ON u.id = g.user_id WHERE u.email = $1`, [o.parentEmail]);
    if (!already.length) {
      const [g] = await raw<{ id: string }>(
        `SELECT sg.guardian_id AS id FROM student_guardians sg
           JOIN enrollments e ON e.student_id = sg.student_id AND e.status = 'active'
           JOIN guardians g ON g.id = sg.guardian_id AND g.user_id IS NULL
          GROUP BY sg.guardian_id ORDER BY count(DISTINCT sg.student_id) DESC, sg.guardian_id LIMIT 1`);
      if (g) {
        await portal.openAccess(director, g.id, { email: o.parentEmail });
        parentLinked = true;
      }
    }

    // 2. Communiqués : un général, un pour une classe.
    await notifications.publish(director, {
      title: 'Réunion des parents — fin du trimestre',
      body: 'Chers parents, une réunion se tiendra le samedi prochain à 9 h dans la grande salle. '
        + 'Ordre du jour : résultats de la première période, calendrier des examens, frais du deuxième trimestre. '
        + 'Votre présence est vivement souhaitée.',
      audience: 'all',
    });
    const [cls] = await raw<{ id: string; name: string }>(
      `SELECT c.id, c.name FROM classes c JOIN academic_years y ON y.id = c.academic_year_id AND y.is_current
         JOIN enrollments e ON e.class_id = c.id AND e.status = 'active'
         JOIN student_guardians sg ON sg.student_id = e.student_id
         JOIN guardians g ON g.id = sg.guardian_id JOIN users u ON u.id = g.user_id AND u.email = $1
        ORDER BY c.name LIMIT 1`, [o.parentEmail]);
    if (cls) {
      await notifications.publish(ctx(o.prefectEmail), {
        title: `${cls.name} : sortie pédagogique`,
        body: 'Les élèves visiteront le musée régional jeudi. Prévoir une collation et l’uniforme complet. '
          + 'Départ à 8 h, retour vers 13 h.',
        audience: 'class', classId: cls.id,
      });
    }

    // 3. Stocks : articles, entrées, sorties, une annulation, un inventaire validé.
    const ids: Record<string, string> = {};
    for (const it of ITEMS) ids[it.code] = (await stock.createItem(keeper, it)).id;
    const cur = o.currency;
    const moves: (MovementInput & { at: number })[] = [
      { at: 40, itemId: ids['CRAIE-B'], kind: 'in', category: 'purchase', qty: '60', unitCost: o.costs['CRAIE-B'], currency: cur, party: 'Librairie du Lac', reference: 'FACT-1182' },
      { at: 40, itemId: ids['CAHIER-96'], kind: 'in', category: 'purchase', qty: '400', unitCost: o.costs['CAHIER-96'], currency: cur, party: 'Librairie du Lac', reference: 'FACT-1182' },
      { at: 38, itemId: ids['RAME-A4'], kind: 'in', category: 'purchase', qty: '25', unitCost: o.costs['RAME-A4'], currency: cur, party: 'Papeterie Centrale' },
      { at: 38, itemId: ids['ENCRE-IMP'], kind: 'in', category: 'purchase', qty: '4', unitCost: o.costs['ENCRE-IMP'], currency: cur, party: 'Papeterie Centrale' },
      { at: 35, itemId: ids['SAVON'], kind: 'in', category: 'donation', qty: '120', party: 'Association des parents' },
      { at: 35, itemId: ids['UNIF-P'], kind: 'in', category: 'purchase', qty: '30', unitCost: o.costs['UNIF-P'], currency: cur, party: 'Atelier Couture Espoir' },
      { at: 30, itemId: ids['CRAIE-B'], kind: 'out', category: 'issue', qty: '24', party: 'Enseignants du primaire' },
      { at: 30, itemId: ids['CAHIER-96'], kind: 'out', category: 'issue', qty: '180', party: 'Élèves P1 à P3' },
      { at: 25, itemId: ids['RAME-A4'], kind: 'out', category: 'issue', qty: '12', party: 'Secrétariat (bulletins)' },
      { at: 20, itemId: ids['SAVON'], kind: 'out', category: 'issue', qty: '60', party: 'Entretien' },
      { at: 18, itemId: ids['UNIF-P'], kind: 'out', category: 'issue', qty: '22', party: 'Nouveaux élèves' },
      { at: 15, itemId: ids['CAHIER-96'], kind: 'out', category: 'loss', qty: '15', notes: 'Carton abîmé par une fuite du toit' },
      { at: 12, itemId: ids['CRAIE-B'], kind: 'out', category: 'issue', qty: '20', party: 'Enseignants du primaire' },
      { at: 10, itemId: ids['ENCRE-IMP'], kind: 'out', category: 'issue', qty: '3', party: 'Secrétariat' },
    ];
    const created: { id: string }[] = [];
    for (const { at, ...m } of moves) created.push(await stock.move(keeper, { ...m, movedOn: daysAgo(at) }));
    // Une sortie saisie deux fois par erreur, annulée par le comptable.
    const dup = await stock.move(keeper, { itemId: ids['SAVON'], kind: 'out', category: 'issue', qty: '20', party: 'Entretien', movedOn: daysAgo(8) });
    await stock.reverse(validator, dup.id, 'Doublon : sortie déjà saisie le même jour');
    // Inventaire : compté par l'économe, validé par le comptable (deux craies manquantes).
    const count = await stock.createCount(keeper, { countedOn: daysAgo(5), notes: 'Inventaire de mi-trimestre' });
    const levels = (await stock.items(keeper)).items;
    const counted = levels.map((i) => ({ itemId: i.id as string, countedQty: i.code === 'CRAIE-B' ? (Number(i.qty) - 2).toFixed(3) : String(i.qty) }));
    await stock.saveCountLines(keeper, count.id, counted);
    await stock.validateCount(validator, count.id);
    // Après l'inventaire : une dernière sortie fait passer la craie sous le seuil (alerte).
    await stock.move(keeper, { itemId: ids['CRAIE-B'], kind: 'out', category: 'issue', qty: '6', party: 'Enseignants du primaire', movedOn: daysAgo(2) });

    return { parentLinked, announcements: cls ? 2 : 1, items: ITEMS.length, movements: moves.length + 3, count: 'validated' };
  } finally {
    await db.onModuleDestroy();
  }
}

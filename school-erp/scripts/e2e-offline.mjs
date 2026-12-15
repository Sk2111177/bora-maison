#!/usr/bin/env node
/**
 * Test de bout en bout du mode hors ligne, dans un vrai navigateur (Chromium).
 *
 *   BASE_URL=http://localhost:3000 EMAIL=caissier@batisseurs.demo PASSWORD='Demo!2026-erp' \
 *   SCHOOL=les-batisseurs node scripts/e2e-offline.mjs
 *
 * Prérequis : application construite et démarrée en mode production
 * (service worker actif), données de démonstration, Playwright installé
 * (`npm i -g playwright && npx playwright install chromium`).
 *
 * Scénario : préparation de l'appareil en ligne → coupure réseau → page hors
 * ligne servie par le service worker → encaissement enregistré sur
 * l'appareil (non encaissé, données chiffrées) → retour du réseau →
 * synchronisation automatique, reçu attribué → aucun doublon après une
 * nouvelle synchronisation → déconnexion : appareil purgé.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const EMAIL = process.env.EMAIL ?? 'caissier@batisseurs.demo';
const PASSWORD = process.env.PASSWORD ?? 'Demo!2026-erp';
const SCHOOL = process.env.SCHOOL ?? 'les-batisseurs';
const SHOTS = process.env.SHOTS_DIR;

const step = (m) => console.log(`✓ ${m}`);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
if (process.env.DEBUG) page.on('response', (r) => { if (r.url().includes('/api/')) console.log('  ', r.status(), r.request().method(), r.url()); });
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/offline-${name}.png`, fullPage: true }); };
const apiGet = (path, tid) => page.evaluate(async ([p, t]) => {
  const r = await fetch(`/api/v1${p}`, { headers: t ? { 'x-tenant-id': t } : {} });
  return r.json();
}, [path, tid]);

try {
  // 1. Connexion en ligne, enregistrement du service worker.
  await page.goto(`${BASE}/login?next=/hors-ligne`);
  await page.fill('input[type=email]', EMAIL);
  await page.fill('input[type=password]', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => u.pathname === '/hors-ligne');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload(); // la page est désormais contrôlée par le service worker
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'service worker actif');
  step('service worker installé et actif');

  const me = await apiGet('/auth/me');
  if (!me.tenants) throw new Error(`/auth/me : ${JSON.stringify(me)}`);
  const tenant = me.tenants.find((t) => t.slug === SCHOOL);
  assert.ok(tenant, `école ${SCHOOL}`);
  const debtor = (await apiGet('/school/finance/debtors', tenant.id)).rows.find((r) => r.currency === 'USD' && Number(r.balance) >= 5);
  assert.ok(debtor, 'un élève avec un reste à payer en USD');
  const paymentsBefore = (await apiGet(`/school/students/${debtor.student_id}/account`, tenant.id)).payments.length;

  // 2. Préparation de l'appareil.
  await page.getByRole('button', { name: new RegExp(`(Préparer|Actualiser) : ${tenant.name}`) }).click();
  await page.getByText(/Appareil prêt pour/).waitFor();
  step('appareil préparé (liste chiffrée)');

  // 3. Coupure du réseau : la page est servie par le service worker.
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Hors ligne', { exact: true }).waitFor();
  step('page « Saisie hors ligne » ouverte sans réseau');
  await shot('1-hors-ligne');

  // 4. Encaissement hors ligne.
  await page.getByPlaceholder('Rechercher…').fill(debtor.matricule);
  await page.getByRole('button', { name: new RegExp(debtor.matricule) }).click();
  await page.getByLabel('Montant').fill('5');
  await page.getByRole('button', { name: 'Enregistrer sur l’appareil' }).click();
  await page.getByText('En attente — non encaissé').waitFor();
  await page.getByText(/À confirmer : 5,00 USD/).waitFor();
  step('paiement enregistré sur l’appareil, marqué « non encaissé »');
  await shot('2-en-attente');

  // Les données de l'appareil sont chiffrées : aucun nom ni matricule lisible.
  const raw = await page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open('school-erp-offline');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('vault').objectStore('vault').getAll();
      tx.onsuccess = () => resolve(tx.result.map((x) => new TextDecoder('latin1').decode(new Uint8Array(x.data))).join(''));
    };
  }));
  assert.ok(raw.length > 0);
  assert.ok(!raw.includes(debtor.matricule) && !raw.includes(debtor.last_name), 'contenu chiffré');
  step('stockage de l’appareil chiffré (aucun nom ni matricule en clair)');

  // Une page jamais visitée, hors ligne : la page de saisie hors ligne est proposée.
  await page.goto(`${BASE}/ecole/${tenant.id}/finances/journal`).catch(() => undefined);
  await page.getByText('Saisie hors ligne').first().waitFor();
  await page.goto(`${BASE}/hors-ligne`);

  // 5. Retour du réseau : synchronisation automatique.
  await context.setOffline(false);
  await page.getByText('Confirmé par le serveur').waitFor({ timeout: 20_000 });
  const receipt = await page.getByText(/Reçu n°/).first().innerText();
  step(`synchronisé au retour du réseau : ${receipt.trim()}`);
  await shot('3-confirme');

  const acc = await apiGet(`/school/students/${debtor.student_id}/account`, tenant.id);
  assert.equal(acc.payments.length, paymentsBefore + 1, 'un seul paiement de plus');

  // 6. Nouvelle synchronisation : rien n'est renvoyé, aucun doublon.
  assert.ok(await page.getByRole('button', { name: 'Synchroniser maintenant' }).isDisabled());
  const again = await apiGet(`/school/students/${debtor.student_id}/account`, tenant.id);
  assert.equal(again.payments.length, paymentsBefore + 1);
  step('aucun doublon');

  // 7. Déconnexion : l'appareil est purgé.
  await page.goto(`${BASE}/espace`);
  await page.getByRole('button', { name: 'Déconnexion' }).click();
  await page.waitForURL((u) => u.pathname === '/login');
  const left = await page.evaluate(() => new Promise((resolve) => {
    const r = indexedDB.open('school-erp-offline');
    r.onsuccess = () => {
      const q = r.result.transaction('vault').objectStore('vault').count();
      q.onsuccess = () => resolve(q.result);
    };
  }));
  assert.equal(left, 0, 'coffre vide après déconnexion');
  step('déconnexion : données hors ligne effacées de l’appareil');

  assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
  console.log('OFFLINE E2E PASSED');
} finally {
  await browser.close();
}

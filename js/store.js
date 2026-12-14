/* HVN GESTION — données (même format que l'appli Android, pour échanger les sauvegardes). */
'use strict';

// ---------------------------------------------------------------- Dates (jours = « epoch day » comme sur Android)
const D = {
  today() { const n = new Date(); return D.ed(n.getFullYear(), n.getMonth() + 1, n.getDate()); },
  ed(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / 86400000); },
  ymd(e) { const t = new Date(e * 86400000); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; },
  iso(e) { const { y, m, d } = D.ymd(e); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; },
  fromIso(s) { const [y, m, d] = s.split('-').map(Number); return D.ed(y, m, d); },
  ym(e) { const { y, m } = D.ymd(e); return `${y}-${String(m).padStart(2, '0')}`; },
  ymAdd(ym, n) { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; },
  ymFirst(ym) { const [y, m] = ym.split('-').map(Number); return D.ed(y, m, 1); },
  ymLast(ym) { const [y, m] = ym.split('-').map(Number); return D.ed(y, m + 1, 1) - 1; },
  ymLen(ym) { return D.ymLast(ym) - D.ymFirst(ym) + 1; },
  dow(e) { return (new Date(e * 86400000).getUTCDay() + 6) % 7; } // 0 = lundi
};

// ---------------------------------------------------------------- Types et catégories
const KINDS = {
  REVENU: { fr: 'Revenu', plural: 'Revenus', sign: 1, color: 'var(--green)',
    cats: ['Salaire', 'Aides', 'Bourse', 'Vente / commerce', 'Cadeau reçu', 'Transfert reçu', 'Mon entreprise', 'Autre revenu'] },
  DEPENSE: { fr: 'Dépense', plural: 'Dépenses', sign: -1, color: 'var(--red)',
    cats: ['Loyer', 'Nourriture', 'Carburant', 'Études', 'Forfait internet', 'Transport', 'Électricité / eau', 'Santé',
      'Vêtements', 'Loisirs', 'Transfert envoyé', 'Frais Mobile Money', 'Autre dépense'] },
  EPARGNE: { fr: 'Épargne', plural: 'Épargne', sign: -1, color: 'var(--blue)', cats: ['Épargne', 'Tontine', 'Projet'] },
  DON: { fr: 'Don', plural: 'Dons', sign: -1, color: 'var(--purple)', cats: ['Don', 'Famille', 'Lieu de culte', 'Association', 'Aide à un proche'] }
};
const KIND_KEYS = Object.keys(KINDS);
const ME = 'Moi', CASH = 'cash';

const EMOJI = {
  Loyer: '🏠', Nourriture: '🍲', Carburant: '⛽', 'Études': '🎓', 'Forfait internet': '📶', Transport: '🚕',
  'Électricité / eau': '💡', 'Santé': '💊', 'Vêtements': '👕', Loisirs: '🎉', Salaire: '💼', Aides: '🤝', Bourse: '🎓',
  'Vente / commerce': '🛒', 'Cadeau reçu': '🎁', 'Mon entreprise': '🔥', 'Épargne': '🐷', Tontine: '👥', Projet: '🎯',
  Don: '❤️', Famille: '👪', 'Lieu de culte': '🙏', Association: '🤲', 'Aide à un proche': '🫶',
  'Transfert reçu': '📥', 'Transfert envoyé': '📤', 'Frais Mobile Money': '💳'
};
function emojiFor(t) { return EMOJI[t.c] || { REVENU: '💰', DEPENSE: '🧾', EPARGNE: '🐷', DON: '❤️' }[t.k]; }

const ACC_COLORS = { cash: '#66BB6A', mpesa: '#00A651', orange: '#FF7900', airtel: '#E40000', bank: '#42A5F5', other: '#9E9E9E' };
const accEmoji = (type) => ({ cash: '💵', bank: '🏦', other: '👛' }[type] || '📱');

// ---------------------------------------------------------------- Le magasin de données
const KEY = 'hvn_gestion_data';
const S = {
  d: null,

  blank() {
    return {
      version: 6, currency: 'FC', rate: 2400, rateDate: -1, theme: 'or', lang: (navigator.language || 'fr').startsWith('en') ? 'en' : 'fr',
      people: [], transactions: [], tasks: [], visits: [], goals: [], debts: [], recurring: [], budgets: {},
      accounts: [
        { id: CASH, name: 'Espèces', type: 'cash', init: 0 }, { id: 'mpesa', name: 'M-Pesa', type: 'mpesa', init: 0 },
        { id: 'orange', name: 'Orange Money', type: 'orange', init: 0 }, { id: 'airtel', name: 'Airtel Money', type: 'airtel', init: 0 }
      ],
      transfers: [], lastBackup: -1, lastAccount: CASH,
      biz: { name: 'Mon entreprise de gaz', cash: 0, products: [
        { id: 1, name: 'Bouteille de gaz 6 kg', sell: 11, buy: 0, stock: 0, alert: 3 },
        { id: 2, name: 'Bouteille de gaz 12 kg', sell: 22, buy: 0, stock: 0, alert: 3 }
      ], sales: [], restocks: [], moves: [] },
      trades: [], tradingRules: [], tradingCapital: 0, rateAuto: false,
      reminders: { daily: true, dailyTime: '20:00', visits: true, tasks: true, backup: true }
    };
  },

  load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* stockage bloqué */ }
    S.d = S.blank();
    if (raw) { try { S.merge(JSON.parse(raw)); } catch (e) { console.error(e); } }
  },

  /** Charge une sauvegarde (Android ou web) en gardant les valeurs par défaut pour ce qui manque. */
  merge(o) {
    const b = S.blank();
    const d = Object.assign(b, o);
    d.biz = Object.assign(S.blank().biz, o.biz || {});
    if (!d.biz.products || !d.biz.products.length) d.biz.products = S.blank().biz.products;
    if (!d.accounts || !d.accounts.length) d.accounts = S.blank().accounts;
    d.reminders = Object.assign(S.blank().reminders, o.reminders || {});
    if (d.currency === 'FCFA' && (o.version || 1) < 3) d.currency = 'FC';
    if (!(d.rate > 0)) d.rate = 2400;
    for (const k of ['people', 'transactions', 'tasks', 'visits', 'goals', 'debts', 'recurring', 'transfers', 'trades', 'tradingRules'])
      if (!Array.isArray(d[k])) d[k] = [];
    d.transactions.forEach(t => { t.p = t.p || ME; t.n = t.n || ''; t.g = t.g || 0; t.u = t.u || 0; t.acc = t.acc || CASH; });
    S.d = d;
  },

  save() {
    S.d.version = 6;
    try { localStorage.setItem(KEY, JSON.stringify(S.d)); } catch (e) { UI && UI.toast && UI.toast(T('Échec de la sauvegarde')); }
    if (typeof Sync !== 'undefined') Sync.changed();
  },

  newId() { S._c = ((S._c || 0) + 1) % 100; return Date.now() * 100 + S._c; },

  // ---------- Opérations
  signed(t) { return KINDS[t.k].sign * t.a; },
  upsert(list, x) { const a = S.d[list]; const i = a.findIndex(y => y.id === x.id); if (i >= 0) a[i] = x; else a.push(x); S.save(); },
  remove(list, x) { S.d[list] = S.d[list].filter(y => y.id !== x.id); S.save(); },
  inMonth(ym) { return S.d.transactions.filter(t => D.ym(t.d) === ym).sort((a, b) => b.d - a.d || b.id - a.id); },
  totals(list) { const r = {}; KIND_KEYS.forEach(k => r[k] = list.filter(t => t.k === k).reduce((s, t) => s + t.a, 0)); return r; },
  initialSum() { return S.d.accounts.reduce((s, a) => s + (a.init || 0), 0); },
  balanceAt(e) { return S.initialSum() + S.d.transactions.filter(t => t.d <= e).reduce((s, t) => s + S.signed(t), 0); },
  savingsAt(e) { return S.d.transactions.filter(t => t.k === 'EPARGNE' && t.d <= e).reduce((s, t) => s + t.a, 0); },

  // ---------- Comptes
  account(id) { return S.d.accounts.find(a => a.id === id) || S.d.accounts[0]; },
  accName(a) { return a.type === 'cash' ? T(a.name) : a.name; },
  accountBalance(id, upTo = 1e9) {
    const a = S.d.accounts.find(x => x.id === id); if (!a) return 0;
    return (a.init || 0) + S.d.transactions.filter(t => t.acc === id && t.d <= upTo).reduce((s, t) => s + S.signed(t), 0)
      + S.d.transfers.filter(t => t.to === id && t.d <= upTo).reduce((s, t) => s + t.a, 0)
      - S.d.transfers.filter(t => t.from === id && t.d <= upTo).reduce((s, t) => s + t.a, 0);
  },

  // ---------- Opérations automatiques (loyer, salaire…)
  applyRecurring() {
    const created = []; const today = D.today(); const now = D.ym(today);
    S.d.recurring.forEach(r => {
      let m = D.ymAdd(r.last, 1);
      while (m <= now) {
        const day = D.ymFirst(m) + Math.min(r.day, D.ymLen(m)) - 1;
        if (day > today) break;
        const t = { id: S.newId(), k: r.k, c: r.c, a: r.a, d: day, p: r.p || ME, n: ((r.n || '') + ' 🔁').trim(), g: 0, u: 0, acc: r.acc || CASH };
        S.d.transactions.push(t); created.push(t); r.last = m; m = D.ymAdd(m, 1);
      }
    });
    if (created.length) S.save();
    return created;
  },

  // ---------- Mon entreprise
  product(id) { return S.d.biz.products.find(p => p.id === id); },
  saleTotal(s) { return s.items.reduce((a, i) => a + i.q * i.pr, 0); },
  saleProfit(s) { return s.items.reduce((a, i) => a + i.q * (i.pr - (i.c || 0)), 0); },
  saleQty(s) { return s.items.reduce((a, i) => a + i.q, 0); },
  stock(p, upTo = 1e9) {
    const b = S.d.biz;
    return (p.stock || 0) + b.restocks.filter(r => r.p === p.id && r.d <= upTo).reduce((s, r) => s + r.q, 0)
      - b.sales.filter(s => s.d <= upTo).reduce((s, x) => s + x.items.filter(i => i.p === p.id).reduce((a, i) => a + i.q, 0), 0);
  },
  bizCash(upTo = 1e9) {
    const b = S.d.biz;
    return (b.cash || 0) + b.sales.filter(s => s.d <= upTo).reduce((a, s) => a + S.saleTotal(s), 0)
      - b.restocks.filter(r => r.d <= upTo).reduce((a, r) => a + r.q * r.c, 0)
      - b.moves.filter(m => m.d <= upTo).reduce((a, m) => a + m.a, 0);
  },
  stockValue() { return S.d.biz.products.reduce((a, p) => a + Math.max(0, S.stock(p)) * (p.buy || 0), 0); },
  bizUpsert(list, x) { const a = S.d.biz[list]; const i = a.findIndex(y => y.id === x.id); if (i >= 0) a[i] = x; else a.push(x); S.save(); },
  bizRemove(list, x) {
    S.d.biz[list] = S.d.biz[list].filter(y => y.id !== x.id);
    if (list === 'moves' && x.tx) S.d.transactions = S.d.transactions.filter(t => t.id !== x.tx);
    S.save();
  }
};

// ---------------------------------------------------------------- Compte utilisateur (compatible avec l'appli Android)
const SESSION = 'hvn_gestion_session';
const Auth = {
  get hasAccount() { return !!(S.d.account && S.d.account.hash); },
  get loggedIn() { try { return localStorage.getItem(SESSION) === '1'; } catch (e) { return false; } },
  set loggedIn(v) { try { v ? localStorage.setItem(SESSION, '1') : localStorage.removeItem(SESSION); } catch (e) { /* */ } },
  hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); },
  unhex(s) { return new Uint8Array(s.match(/../g).map(h => parseInt(h, 16))); },
  newSalt() { return Auth.hex(crypto.getRandomValues(new Uint8Array(16))); },
  /** PBKDF2-SHA256, 20 000 tours, 256 bits : identique à l'appli Android. */
  async hash(password, saltHex) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Auth.unhex(saltHex), iterations: 20000 }, key, 256);
    return Auth.hex(bits);
  },
  normalize(login) { const t = login.trim(); return t.includes('@') ? t.toLowerCase() : t.replace(/\D/g, '').slice(-9); },
  isValid(login) { const t = login.trim(); return t.includes('@') ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t) : t.replace(/\D/g, '').length >= 9; },
  async create(name, login, password) {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const r = crypto.getRandomValues(new Uint8Array(12));
    const code = [...r].map(x => A[x % A.length]).join('').match(/.{4}/g).join('-');
    const acc = { login: login.trim(), name: name.trim(), salt: Auth.newSalt(), rsalt: Auth.newSalt() };
    acc.hash = await Auth.hash(password, acc.salt);
    acc.rhash = await Auth.hash(code.replace(/-/g, ''), acc.rsalt);
    S.d.account = acc; S.save(); Auth.loggedIn = true;
    return code;
  },
  async check(login, password) {
    const a = S.d.account; if (!a) return false;
    return Auth.normalize(login) === Auth.normalize(a.login) && (await Auth.hash(password, a.salt)) === a.hash;
  },
  async checkRecovery(code) {
    const a = S.d.account; if (!a || !a.rhash) return false;
    return (await Auth.hash(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), a.rsalt)) === a.rhash;
  },
  async setPassword(p) { const a = S.d.account; a.salt = Auth.newSalt(); a.hash = await Auth.hash(p, a.salt); S.save(); }
};

// ---------------------------------------------------------------- Lecture d'un SMS Mobile Money (même logique que sur Android)
const MM = {
  parseNumber(raw) {
    let s = raw.replace(/[  ]/g, '');
    const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    else if (comma >= 0) s = s.length - comma - 1 === 3 ? s.replace(/,/g, '') : s.replace(',', '.');
    else if (dot >= 0 && s.length - dot - 1 === 3 && s.split('.')[0].length <= 3) s = s.replace(/\./g, '');
    const v = parseFloat(s); return isNaN(v) ? null : v;
  },
  parse(text) {
    const CUR = '(USD|US\\$|CDF|FCFA|FC|Fc|\\$)';
    const NUM = '([0-9]{1,3}(?:[ .,\\u00A0][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)';
    const low = text.toLowerCase(); const found = [];
    const isUsd = c => /^(usd|us\$|\$)$/i.test(c);
    for (const m of text.matchAll(new RegExp(CUR + '\\s*' + NUM, 'gi'))) { const v = MM.parseNumber(m[2]); if (v != null) found.push({ s: m.index, v, usd: isUsd(m[1]) }); }
    for (const m of text.matchAll(new RegExp(NUM + '\\s*' + CUR, 'gi'))) {
      if (found.every(f => Math.abs(f.s - m.index) >= 6)) { const v = MM.parseNumber(m[1]); if (v != null) found.push({ s: m.index, v, usd: isUsd(m[2]) }); }
    }
    found.sort((a, b) => a.s - b.s);
    let amount = null, fee = null;
    for (const f of found) {
      const ctx = low.slice(Math.max(0, f.s - 28), f.s);
      if (/solde|balance|bal\./.test(ctx)) continue;
      if (/frais|fee|commission|charge/.test(ctx)) { fee = fee || f; continue; }
      amount = amount || f;
    }
    const op = /m-pesa|mpesa|vodacom/.test(low) ? 'mpesa' : /orange/.test(low) ? 'orange' : /airtel/.test(low) ? 'airtel' : null;
    const withdraw = /retrait|withdraw|cash ?out|retiré/.test(low);
    const deposit = !withdraw && /dépôt|depot|deposit|cash ?in/.test(low);
    const received = /reçu|recu |received|crédité|credite|credited|vous a envoy|sent you|has sent/.test(low);
    const nm = text.match(/(?:\bde|\bfrom|\bà|\bto|\bvers|\bpar|\bby)\s+([A-Z][A-Za-zÀ-ÿ'.-]+(?:\s+[A-Z][A-Za-zÀ-ÿ'.-]+){0,2})/);
    let party = nm && !/m-pesa|orange|airtel/i.test(nm[1]) ? nm[1] : null;
    if (!party) { const ph = text.match(/(?:\+?243|0)[0-9]{8,9}/); party = ph ? ph[0] : null; }
    const rf = text.match(/(?:r[ée]f(?:[ée]rence)?|trans(?:action)?\s*id|txn\s*id|\bid)\s*[:#.]?\s*([A-Z0-9][A-Z0-9.]{5,})/i);
    const a = amount || found[0] || null;
    const acc = op ? (S.d.accounts.find(x => x.type === op) || {}).id : null;
    return {
      kind: received || deposit ? 'REVENU' : 'DEPENSE', withdraw, deposit, account: acc,
      amount: a ? a.v : null, usd: a ? a.usd : false, fee: fee && fee.v > 0 ? fee.v : null,
      note: [party, rf ? 'réf. ' + rf[1] : null].filter(Boolean).join(' · ')
    };
  }
};

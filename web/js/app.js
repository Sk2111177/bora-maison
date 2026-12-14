/* HVN GESTION — navigation, connexion, sauvegardes, démarrage. */
'use strict';

const App = {
  THEMES: [
    { key: 'or', name: 'Noir et or (HVN)' }, { key: 'nuit', name: 'Bleu nuit (Forex)' }, { key: 'foret', name: 'Vert forêt' },
    { key: 'violet', name: 'Violet royal' }, { key: 'bordeaux', name: 'Bordeaux' }, { key: 'ocean', name: 'Bleu océan' }
  ],
  ROUTES: {
    home: { title: () => 'HVN GESTION', tab: 'home', fab: ['Ajouter', () => Forms.transaction(null, { kind: App.state.kind || 'DEPENSE' })] },
    ops: { title: () => T('Mes opérations'), tab: 'ops', fab: ['Ajouter', () => Forms.transaction(null, { kind: App.state.kind || 'DEPENSE' })] },
    biz: { title: () => '🔥 ' + T(S.d.biz.name), tab: 'biz', fab: () => App.state.bizTab === 2 ? ['Produit', () => Forms.product()] : App.state.bizTab === 3 ? null : ['Vente', () => Forms.sale()] },
    charts: { title: () => T('Mon évolution 📊'), tab: 'charts' },
    more: { title: () => T('Plus'), tab: 'more' },
    accounts: { title: () => T('Mes comptes'), back: true, fab: ['Compte', () => Forms.account()] },
    convert: { title: () => T('Dollar ⇄ Franc congolais'), back: true },
    plan: { title: () => T('Planning de la journée'), back: true, fab: ['Tâche', () => Forms.task(null, App.state.planDay)] },
    visits: { title: () => T('Visites des amis'), back: true, fab: ['Visite', () => Forms.visit(null, App.state.visitDay)] },
    backup: { title: () => T('Sauvegarde et export'), back: true }
  },
  state: { route: 'home', month: null, kind: null, acc: null, chartMonths: 6, bizTab: 0, bizPeriod: 1, bizEvo: 1, planDay: 0, visitDay: 0, visitMonth: null },

  defaultDate() { return App.state.month === D.ym(D.today()) ? D.today() : D.ymFirst(App.state.month); },
  applyTheme() { document.documentElement.dataset.theme = S.d.theme || 'or'; document.documentElement.lang = S.d.lang; },

  go(route) {
    if (!App.ROUTES[route]) route = 'home';
    if (location.hash !== '#' + route) location.hash = route; else App.render();
  },

  render() {
    const st = App.state, r = App.ROUTES[st.route] || App.ROUTES.home;
    const app = document.getElementById('app');
    const keep = st.route === App._last ? window.scrollY : 0;
    App._last = st.route;
    document.title = 'HVN GESTION';
    const fab = typeof r.fab === 'function' ? r.fab() : r.fab;
    app.replaceChildren(
      h('header', { class: 'top' },
        r.back ? h('button', { class: 'icon-btn', 'aria-label': T('Retour'), onclick: () => history.length > 1 ? history.back() : App.go('more') }, '←') : null,
        h('h1', null, r.title()),
        Cloud.signedIn ? h('button', { id: 'sync-dot', class: 'sync-dot', onclick: () => App.syncInfo() }) : null),
      h('main', { class: 'page' }, Pages[st.route]()),
      fab ? h('button', { class: 'fab', onclick: fab[1] }, '+ ' + T(fab[0])) : null,
      h('nav', { class: 'tabs' }, [['home', '🏠', 'Accueil'], ['ops', '🧾', 'Opérations'], ['biz', '🔥', 'Entreprise'], ['charts', '📊', 'Graphiques'], ['more', '☰', 'Plus']]
        .map(([k, i, l]) => h('button', { class: 'tab' + ((r.tab || 'more') === k ? ' on' : ''), 'aria-current': (r.tab || 'more') === k ? 'page' : null, onclick: () => App.go(k) },
          h('span', { class: 'tab-i' }, i), h('span', null, T(l))))));
    window.scrollTo(0, keep);
    const dot = document.getElementById('sync-dot'); if (dot) Sync.paint(dot);
  },

  syncInfo() {
    const s = Cloud.session;
    UI.sheet({ title: T('☁️ Compte en ligne'), body: h('div', null,
      h('p', null, h('b', null, S.d.profile && S.d.profile.name ? S.d.profile.name : ''), h('br'), Cloud.displayLogin(s.email)),
      h('p', null, { ok: T('Synchronisé'), pending: T('Envoi en attente'), syncing: T('Synchronisation…'),
        offline: T("Hors ligne : envoi dès le retour d'internet"), error: T('Problème de synchronisation'), idle: '' }[Sync.status] +
        (Sync.lastOk ? ' · ' + new Date(Sync.lastOk).toLocaleTimeString(F.loc(), { hour: '2-digit', minute: '2-digit' }) : '')),
      h('p', { class: 'muted small' }, T('Vos données sont enregistrées dans votre compte en ligne et sur ce téléphone. Connectez-vous avec le même e-mail ou numéro sur un autre appareil pour les retrouver.'))),
    buttons: [{ label: T('Fermer') }, { label: T('Synchroniser maintenant'), kind: 'primary', onClick: () => { Sync.start(); } }] });
  },

  // ------------------------------------------------------------ Connexion en ligne (Firebase)
  cloudAuthView(mode) {
    mode = mode || (S.d.account && S.d.account.hash ? 'create' : 'login');
    const creating = mode === 'create';
    const old = S.d.account || {};
    const name = UI.input(S.d.profile && S.d.profile.name || old.name || '', { placeholder: T('Votre nom'), autocomplete: 'name' });
    const login = UI.input(old.login || '', { placeholder: T('E-mail ou numéro de téléphone'), autocomplete: 'username', inputmode: 'email' });
    const pass = UI.input('', { type: 'password', placeholder: T('Mot de passe (6 caractères minimum)'), autocomplete: creating ? 'new-password' : 'current-password' });
    const pass2 = UI.input('', { type: 'password', placeholder: T('Confirmer le mot de passe'), autocomplete: 'new-password' });
    const btn = h('button', { class: 'btn primary', type: 'submit' }, creating ? T('Créer mon compte') : T('Se connecter'));
    const go = async e => {
      e.preventDefault();
      if (creating && !name.value.trim()) return UI.err(name, T('Entrez votre nom'));
      if (!Auth.isValid(login.value)) return UI.err(login, T('E-mail ou numéro invalide'));
      if (pass.value.length < 6) return UI.err(pass, T('6 caractères minimum'));
      if (creating && pass.value !== pass2.value) return UI.err(pass2, T('Les mots de passe ne correspondent pas'));
      btn.disabled = true; btn.textContent = T('Connexion…');
      try {
        if (creating) { await Cloud.signUp(login.value, pass.value); S.d.profile = { name: name.value.trim() }; }
        else await Cloud.signIn(login.value, pass.value);
        try { localStorage.removeItem(SYNC_KEY); } catch (x) { /* */ }
        if (creating) S.save();
        App.start(true);
        await Sync.start();
        // Bienvenue seulement pour un compte vraiment nouveau (rien en ligne, rien sur ce téléphone)
        if (!S.d.onboarded && !S.d.transactions.length) App.welcome();
      } catch (x) {
        btn.disabled = false; btn.textContent = creating ? T('Créer mon compte') : T('Se connecter');
        UI.toast(Cloud.errorText(x.message));
      }
    };
    const form = h('form', { class: 'card auth', onsubmit: go },
      UI.chips([{ value: 'login', label: T('Se connecter') }, { value: 'create', label: T('Créer un compte') }], mode, v => App.cloudAuthView(v)),
      h('h2', null, creating ? T('👋 Créer mon compte') : T('👋 Se connecter')),
      h('p', { class: 'muted' }, creating ? T("Votre compte en ligne garde vos données à l'abri et vous permet de les retrouver sur tous vos appareils.")
        : T('Connectez-vous avec votre e-mail ou numéro de téléphone.')),
      old.hash && creating ? h('p', { class: 'gold small' }, T('Nouveau : les comptes sont maintenant en ligne. Créez-le une fois (même e-mail ou numéro) : vos données de ce téléphone y seront envoyées.')) : null,
      creating ? name : null, login, pass, creating ? pass2 : null, btn,
      creating ? null : h('button', { class: 'link', type: 'button', onclick: () => App.cloudForgot(login.value) }, T('Mot de passe oublié ?')),
      creating ? h('p', { class: 'hint' }, T('Avec un numéro de téléphone, le mot de passe ne pourra pas être réinitialisé par e-mail : préférez votre e-mail si vous en avez un.')) : null);
    document.getElementById('app').replaceChildren(h('main', { class: 'page auth-page' },
      h('div', { class: 'brand' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 72, height: 72 }), h('h1', null, 'HVN GESTION'),
        h('p', { class: 'muted' }, T('Budget · Mobile Money · Entreprise · Trading'))), form));
  },

  cloudForgot(prefill) {
    const email = UI.input(prefill && prefill.includes('@') ? prefill : '', { placeholder: T('Votre e-mail'), inputmode: 'email' });
    UI.sheet({ title: T('Mot de passe oublié'), body: h('div', null, h('p', { class: 'muted' }, T('Vous allez recevoir un e-mail avec un lien pour choisir un nouveau mot de passe.')), email,
      h('p', { class: 'hint' }, T("Compte créé avec un numéro de téléphone : la réinitialisation par e-mail n'est pas possible."))),
    buttons: [{ label: T('Annuler') }, { label: T('Envoyer le lien'), kind: 'primary', onClick: async () => {
      if (!email.value.includes('@')) return UI.err(email, T('E-mail ou numéro invalide'));
      try { await Cloud.resetPassword(email.value); UI.toast(T('📧 E-mail envoyé. Pensez à regarder dans les spams.')); }
      catch (x) { UI.toast(Cloud.errorText(x.message)); return false; }
    } }] });
  },

  // ------------------------------------------------------------ Connexion
  authView() {
    const creating = !Auth.hasAccount;
    const name = UI.input('', { placeholder: T('Votre nom'), autocomplete: 'name' });
    const login = UI.input('', { placeholder: T('E-mail ou numéro de téléphone'), autocomplete: 'username', inputmode: 'email' });
    const pass = UI.input('', { type: 'password', placeholder: T('Mot de passe (6 caractères minimum)'), autocomplete: creating ? 'new-password' : 'current-password' });
    const pass2 = UI.input('', { type: 'password', placeholder: T('Confirmer le mot de passe'), autocomplete: 'new-password' });
    const go = async e => {
      e.preventDefault();
      if (creating) {
        if (!name.value.trim()) return UI.err(name, T('Entrez votre nom'));
        if (!Auth.isValid(login.value)) return UI.err(login, T('E-mail ou numéro invalide'));
        if (pass.value.length < 6) return UI.err(pass, T('6 caractères minimum'));
        if (pass.value !== pass2.value) return UI.err(pass2, T('Les mots de passe ne correspondent pas'));
        const code = await Auth.create(name.value, login.value, pass.value);
        UI.sheet({ title: T('🔑 Votre code de secours'), body: h('div', null,
          h('p', null, T("Notez ce code et gardez-le en lieu sûr (papier, WhatsApp à vous-même…). Il vous permettra de choisir un nouveau mot de passe si vous l'oubliez.")),
          h('div', { class: 'hero accent center' }, code)),
        buttons: [{ label: T('📋 Copier'), onClick: () => { navigator.clipboard?.writeText(code); App.start(); } }, { label: T("Je l'ai noté"), kind: 'primary', onClick: () => App.start() }] });
      } else if (await Auth.check(login.value, pass.value)) { Auth.loggedIn = true; App.start(); }
      else UI.err(pass, T('E-mail/numéro ou mot de passe incorrect'));
    };
    const form = h('form', { class: 'card auth', onsubmit: go },
      h('h2', null, creating ? T('👋 Créer mon compte') : TF('👋 Bon retour, {0}', S.d.account.name)),
      h('p', { class: 'muted' }, creating ? T("Votre compte protège vos données sur ce téléphone. Rien n'est envoyé sur internet.") : T('Connectez-vous avec votre e-mail ou numéro de téléphone.')),
      creating ? name : null, login, pass, creating ? pass2 : null,
      h('button', { class: 'btn primary', type: 'submit' }, creating ? T('Créer mon compte') : T('Se connecter')),
      creating ? h('button', { class: 'link', type: 'button', onclick: () => App.importJson() }, T("J'ai déjà l'appli Android : restaurer ma sauvegarde"))
        : h('button', { class: 'link', type: 'button', onclick: () => App.forgot() }, T('Mot de passe oublié ?')));
    document.getElementById('app').replaceChildren(h('main', { class: 'page auth-page' },
      h('div', { class: 'brand' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 72, height: 72 }), h('h1', null, 'HVN GESTION'),
        h('p', { class: 'muted' }, T('Budget · Mobile Money · Entreprise · Trading'))), form));
  },

  forgot() {
    const code = UI.input('', { placeholder: T('Code de secours (ex. K7QM-3XRA-PZ9T)') });
    const p1 = UI.input('', { type: 'password', placeholder: T('Nouveau mot de passe') });
    const p2 = UI.input('', { type: 'password', placeholder: T('Confirmer le mot de passe') });
    UI.sheet({ title: T('Mot de passe oublié'), body: h('div', null, h('p', { class: 'muted' }, T('Entrez le code de secours reçu à la création du compte, puis votre nouveau mot de passe.')), code, p1, p2),
      buttons: [{ label: T('Annuler') }, { label: T('Valider'), kind: 'primary', onClick: async () => {
        if (!(await Auth.checkRecovery(code.value))) return UI.err(code, T('Code de secours incorrect'));
        if (p1.value.length < 6) return UI.err(p1, T('6 caractères minimum'));
        if (p1.value !== p2.value) return UI.err(p2, T('Les mots de passe ne correspondent pas'));
        await Auth.setPassword(p1.value); Auth.loggedIn = true; UI.toast(T('✅ Nouveau mot de passe enregistré')); App.start();
      } }] });
  },

  changePassword() {
    if (Cloud.signedIn) {
      const p1 = UI.input('', { type: 'password', placeholder: T('Nouveau mot de passe') });
      const p2 = UI.input('', { type: 'password', placeholder: T('Confirmer le mot de passe') });
      UI.sheet({ title: T('🔒 Changer le mot de passe'), body: h('div', null, p1, p2), buttons: [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: async () => {
        if (p1.value.length < 6) return UI.err(p1, T('6 caractères minimum'));
        if (p1.value !== p2.value) return UI.err(p2, T('Les mots de passe ne correspondent pas'));
        try { await Cloud.changePassword(p1.value); UI.toast(T('✅ Nouveau mot de passe enregistré')); }
        catch (x) { UI.toast(/CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(x.message) ? T('Par sécurité, déconnectez-vous puis reconnectez-vous avant de changer le mot de passe.') : Cloud.errorText(x.message)); return false; }
      } }] });
      return;
    }
    const p0 = UI.input('', { type: 'password', placeholder: T('Mot de passe actuel') });
    const p1 = UI.input('', { type: 'password', placeholder: T('Nouveau mot de passe') });
    const p2 = UI.input('', { type: 'password', placeholder: T('Confirmer le mot de passe') });
    UI.sheet({ title: T('🔒 Changer le mot de passe'), body: h('div', null, p0, p1, p2), buttons: [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: async () => {
      if (!(await Auth.check(S.d.account.login, p0.value))) return UI.err(p0, T('Mot de passe incorrect'));
      if (p1.value.length < 6) return UI.err(p1, T('6 caractères minimum'));
      if (p1.value !== p2.value) return UI.err(p2, T('Les mots de passe ne correspondent pas'));
      await Auth.setPassword(p1.value); UI.toast(T('✅ Nouveau mot de passe enregistré'));
    } }] });
  },

  /** Premier lancement : langue, monnaie, taux, soldes de départ. */
  welcome() {
    const lang = UI.chips([{ value: 'fr', label: '🇫🇷 Français' }, { value: 'en', label: '🇬🇧 English' }], S.d.lang, v => { S.d.lang = v; S.save(); App.applyTheme(); });
    const cur = UI.input(S.d.currency), rate = UI.number(S.d.rate);
    const fields = S.d.accounts.map(a => [a, UI.number(a.init || null, { placeholder: accEmoji(a.type) + ' ' + S.accName(a) })]);
    UI.sheet({ title: T('👋 Bienvenue dans HVN GESTION'), body: h('div', null,
      h('p', { class: 'muted' }, T('Quelques réglages pour commencer. Vous pourrez tout changer plus tard dans le menu ⋮.')),
      UI.field(T('Langue / Language'), lang), UI.field(T('Monnaie principale'), cur), UI.field(T('Taux du dollar (combien de FC pour 1 $)'), rate),
      h('p', { class: 'field-label' }, T("Combien avez-vous aujourd'hui sur chaque compte ? (facultatif)")), fields.map(([a, f]) => UI.field(accEmoji(a.type) + ' ' + S.accName(a), f))),
    buttons: [{ label: T('Commencer'), kind: 'primary', onClick: () => {
      S.d.currency = cur.value.trim() || 'FC';
      const r = F.parse(rate.value); if (r > 0) { S.d.rate = r; S.d.rateDate = D.today(); }
      fields.forEach(([a, f]) => a.init = F.parse(f.value) || 0);
      S.d.onboarded = true; S.save(); App.applyTheme(); App.render();
    } }] });
  },

  start(noWelcome) {
    document.querySelectorAll('.backdrop').forEach(b => b.remove());
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const created = S.applyRecurring();
    App.state.route = (location.hash || '#home').slice(1);
    if (!App.ROUTES[App.state.route]) App.state.route = 'home';
    App.render();
    if (!noWelcome && !S.d.onboarded && !S.d.transactions.length) App.welcome();
    else if (created.length) UI.toast(TF('🔁 {0} opération(s) automatique(s) ajoutée(s) : ', created.length) + [...new Set(created.map(t => T(t.c)))].join(', '));
  },

  // ------------------------------------------------------------ Sauvegarde
  download(name, text, type) {
    const blob = new Blob([text], { type });
    const file = new File([blob], name, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(() => {});
    } else {
      const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
    }
  },
  exportJson() {
    S.d.lastBackup = D.today(); S.save();
    App.download(`hvn-gestion-${D.iso(D.today())}.json`, JSON.stringify(S.d, null, 2), 'application/json');
    UI.toast(T('✅ Sauvegarde enregistrée')); if (App.state.route === 'backup') App.render();
  },
  exportCsv() {
    const q = s => '"' + String(s).replace(/"/g, '""') + '"';
    const rows = [`Date;Type;Catégorie;Montant (${S.d.currency});Montant ($);Compte;Pour qui;Note`];
    [...S.d.transactions].sort((a, b) => a.d - b.d).forEach(t => rows.push([D.iso(t.d), T(KINDS[t.k].fr), q(t.c), S.signed(t).toFixed(2).replace('.', ','),
      (KINDS[t.k].sign * (t.u > 0 ? t.u : t.a / S.d.rate)).toFixed(2).replace('.', ','), q(S.account(t.acc).name), q(t.p), q(t.n)].join(';')));
    App.download(`hvn-gestion-${D.iso(D.today())}.csv`, '﻿' + rows.join('\n'), 'text/csv');
  },
  importJson() {
    const inp = h('input', { type: 'file', accept: '.json,application/json,text/plain' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      let o; try { o = JSON.parse(await f.text()); } catch (e) { o = null; }
      if (!o || !('transactions' in o)) { UI.toast(T('Ce fichier n\'est pas une sauvegarde HVN GESTION')); return; }
      UI.confirm(T('Toutes les données actuelles seront remplacées par celles du fichier.'), T('Restaurer'), () => {
        S.merge(o); S.d.onboarded = true; S.save(); App.applyTheme();
        if (Cloud.enabled) { if (Cloud.session) { App.start(); UI.toast(T('✅ Données restaurées')); } else App.cloudAuthView('create'); return; }
        if (Auth.hasAccount && !Auth.loggedIn) { UI.toast(T('✅ Données restaurées') + ' — ' + T('Connectez-vous avec votre e-mail ou numéro de téléphone.')); App.authView(); return; }
        if (!Auth.hasAccount) { App.authView(); return; }
        App.start(); UI.toast(T('✅ Données restaurées'));
      });
    });
    inp.click();
  },

  // ------------------------------------------------------------ Taux par internet
  async fetchRate() {
    UI.toast(T('Recherche du taux…'));
    try {
      const r = await (await fetch('https://open.er-api.com/v6/latest/USD')).json();
      const v = Math.round(r.rates.CDF * 100) / 100;
      UI.confirm(TF('1 $ = {0} FC (taux officiel du jour). Le taux de la rue peut être différent. Utiliser ce taux ?', F.num(v)), T('Utiliser'), () => {
        S.d.rate = v; S.d.rateDate = D.today(); S.save(); App.render();
      });
    } catch (e) { UI.toast(T('Pas de connexion internet')); }
  },

  installHelp() {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    UI.sheet({ title: T("📲 Installer l'appli"), body: h('div', null, ios
      ? h('ol', null, h('li', null, T('Ouvrez cette page dans Safari.')), h('li', null, T('Touchez le bouton Partager (carré avec une flèche).')),
        h('li', null, T('Choisissez « Sur l\'écran d\'accueil », puis « Ajouter ».')))
      : h('ol', null, h('li', null, T('Ouvrez le menu du navigateur (⋮).')), h('li', null, T('Choisissez « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».'))),
    h('p', { class: 'muted' }, T("L'icône HVN GESTION apparaît alors sur votre écran, et l'appli s'ouvre en plein écran, même sans internet."))),
    buttons: [{ label: T('Fermer') }] });
  }
};

// ---------------------------------------------------------------- Démarrage
window.addEventListener('hashchange', () => {
  if (Cloud.enabled ? !Cloud.session : !Auth.loggedIn) return;
  App.state.route = location.hash.slice(1) || 'home';
  if (!App.ROUTES[App.state.route]) App.state.route = 'home';
  App.render();
});

document.addEventListener('DOMContentLoaded', () => {
  S.load();
  const today = D.today();
  Object.assign(App.state, { month: D.ym(today), planDay: today, visitDay: today, visitMonth: D.ym(today) });
  App.applyTheme();
  if (Cloud.enabled) { if (Cloud.session) { App.start(); Sync.start(); } else App.cloudAuthView(); }
  else if (Auth.hasAccount && Auth.loggedIn) App.start(); else App.authView();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
});

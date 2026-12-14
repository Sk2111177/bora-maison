/* HVN GESTION — compte en ligne et synchronisation (Firebase, par simples appels internet). */
'use strict';

/* Identifiants PUBLICS du projet Firebase (ils ne sont pas secrets : la sécurité vient des règles Firestore).
   Tant qu'ils sont vides, l'appli garde l'ancien compte enregistré sur le téléphone. */
// ready : passer à true une fois Authentication (e-mail) et Firestore (avec les règles) activés dans Firebase.
const CLOUD_CONFIG = { apiKey: 'AIzaSyClYpEQZYm_2nZrr92KMlVHJnyxsyrWRvA', projectId: 'heaven-sarl', ready: false };

const SESSION_KEY = 'hvn_cloud_session', SYNC_KEY = 'hvn_cloud_sync';

const Cloud = {
  get enabled() { return !!(CLOUD_CONFIG.ready && CLOUD_CONFIG.apiKey && CLOUD_CONFIG.projectId); },

  // ---------- Session (gardée dans le navigateur : on reste connecté, même hors ligne)
  get session() { try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch (e) { return null; } },
  set session(s) { try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch (e) { /* */ } },
  get signedIn() { return Cloud.enabled && !!Cloud.session; },

  /** E-mail tel quel ; un numéro devient un identifiant interne « 243XXXXXXXXX@tel.hvn-gestion.app ». */
  loginToEmail(login) {
    const t = login.trim();
    if (t.includes('@')) return t.toLowerCase();
    return '243' + t.replace(/\D/g, '').slice(-9) + '@tel.hvn-gestion.app';
  },
  isPhoneLogin(email) { return /@tel\.hvn-gestion\.app$/.test(email || ''); },
  displayLogin(email) { return Cloud.isPhoneLogin(email) ? '+' + email.split('@')[0] : email; },

  errorText(code) {
    const c = String(code || '');
    if (c.startsWith('EMAIL_EXISTS')) return T('Un compte existe déjà avec cet e-mail ou ce numéro. Connectez-vous.');
    if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND/.test(c)) return T('E-mail/numéro ou mot de passe incorrect');
    if (c.startsWith('WEAK_PASSWORD')) return T('6 caractères minimum');
    if (c.startsWith('INVALID_EMAIL')) return T('E-mail ou numéro invalide');
    if (c.startsWith('TOO_MANY_ATTEMPTS')) return T('Trop d\'essais. Réessayez dans quelques minutes.');
    if (c.startsWith('USER_DISABLED')) return T('Ce compte a été désactivé.');
    if (c.startsWith('OPERATION_NOT_ALLOWED')) return T('La connexion par e-mail n\'est pas activée dans Firebase.');
    if (c === 'NETWORK') return T('Pas de connexion internet');
    return T('Erreur du service en ligne') + ' (' + c + ')';
  },

  async post(url, body, form) {
    let r;
    try {
      r = await fetch(url, form
        ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { throw new Error('NETWORK'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP_' + r.status);
    return j;
  },
  authUrl(m) { return `https://identitytoolkit.googleapis.com/v1/accounts:${m}?key=${CLOUD_CONFIG.apiKey}`; },
  keep(j) {
    Cloud.session = { uid: j.localId, email: j.email, idToken: j.idToken, refreshToken: j.refreshToken,
      expiresAt: Date.now() + (parseInt(j.expiresIn, 10) || 3600) * 1000 };
  },

  async signUp(login, password) {
    Cloud.keep(await Cloud.post(Cloud.authUrl('signUp'), { email: Cloud.loginToEmail(login), password, returnSecureToken: true }));
  },
  async signIn(login, password) {
    Cloud.keep(await Cloud.post(Cloud.authUrl('signInWithPassword'), { email: Cloud.loginToEmail(login), password, returnSecureToken: true }));
  },
  async resetPassword(email) { await Cloud.post(Cloud.authUrl('sendOobCode'), { requestType: 'PASSWORD_RESET', email: email.trim().toLowerCase() }); },
  async changePassword(newPassword) {
    const s = Cloud.session;
    Cloud.keep(Object.assign({ localId: s.uid, email: s.email },
      await Cloud.post(Cloud.authUrl('update'), { idToken: await Cloud.token(), password: newPassword, returnSecureToken: true })));
  },

  /** Jeton valide (renouvelé automatiquement toutes les heures). */
  async token() {
    const s = Cloud.session; if (!s) throw new Error('SIGNED_OUT');
    if (Date.now() < s.expiresAt - 60000) return s.idToken;
    const j = await Cloud.post(`https://securetoken.googleapis.com/v1/token?key=${CLOUD_CONFIG.apiKey}`,
      { grant_type: 'refresh_token', refresh_token: s.refreshToken }, true);
    Cloud.session = Object.assign(s, { idToken: j.id_token, refreshToken: j.refresh_token, expiresAt: Date.now() + (parseInt(j.expires_in, 10) || 3600) * 1000 });
    return j.id_token;
  },

  docUrl() { return `https://firestore.googleapis.com/v1/projects/${CLOUD_CONFIG.projectId}/databases/(default)/documents/users/${Cloud.session.uid}`; },

  /** Données en ligne : { data, updateTime } ou null si rien n'est encore en ligne. */
  async pull() {
    let r;
    try { r = await fetch(Cloud.docUrl(), { headers: { Authorization: 'Bearer ' + await Cloud.token() } }); }
    catch (e) { throw new Error(e.message === 'SIGNED_OUT' ? 'SIGNED_OUT' : 'NETWORK'); }
    if (r.status === 404) return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.status) || 'HTTP_' + r.status);
    return { data: JSON.parse(j.fields.data.stringValue), updateTime: j.updateTime };
  },

  /** Envoie les données. base = version en ligne connue (sinon : le document ne doit pas encore exister). */
  async push(data, base) {
    const pre = base ? 'currentDocument.updateTime=' + encodeURIComponent(base) : 'currentDocument.exists=false';
    let r;
    try {
      r = await fetch(Cloud.docUrl() + '?' + pre, { method: 'PATCH', headers: { Authorization: 'Bearer ' + await Cloud.token(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { data: { stringValue: JSON.stringify(data) }, updatedAt: { integerValue: String(Date.now()) }, app: { stringValue: 'web' } } }) });
    } catch (e) { throw new Error('NETWORK'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 400 && j.error && j.error.status === 'FAILED_PRECONDITION') throw new Error('CONFLICT');
    if (r.status === 409) throw new Error('CONFLICT');
    if (!r.ok) throw new Error((j.error && j.error.status) || 'HTTP_' + r.status);
    return j.updateTime;
  }
};

// ---------------------------------------------------------------- Synchronisation
const Sync = {
  get st() { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (e) { return {}; } },
  set st(v) { try { localStorage.setItem(SYNC_KEY, JSON.stringify(v)); } catch (e) { /* */ } },
  status: 'idle', // idle | pending | syncing | ok | offline | error
  lastOk: 0,
  timer: null,

  setStatus(s) { Sync.status = s; if (s === 'ok') Sync.lastOk = Date.now(); const el = document.getElementById('sync-dot'); if (el) Sync.paint(el); },
  paint(el) {
    const m = { ok: ['☁️✓', T('Synchronisé')], pending: ['☁️…', T('Envoi en attente')], syncing: ['☁️⟳', T('Synchronisation…')],
      offline: ['☁️✕', T('Hors ligne : envoi dès le retour d\'internet')], error: ['☁️!', T('Problème de synchronisation')], idle: ['☁️', ''] }[Sync.status];
    el.textContent = m[0]; el.title = m[1]; el.setAttribute('aria-label', m[1] || T('Compte en ligne'));
  },

  /** Appelé après chaque enregistrement local. */
  changed() {
    if (!Cloud.signedIn || Sync.applying) return;
    const st = Sync.st; st.dirty = true; Sync.st = st;
    Sync.setStatus('pending');
    clearTimeout(Sync.timer); Sync.timer = setTimeout(() => Sync.push(), 2500);
  },

  async push() {
    if (!Cloud.signedIn || Sync.busy) return;
    const st = Sync.st; if (!st.dirty) { Sync.setStatus('ok'); return; }
    Sync.busy = true; Sync.setStatus('syncing');
    try {
      const t = await Cloud.push(S.d, st.base);
      Sync.st = { base: t, dirty: false };
      Sync.setStatus('ok');
    } catch (e) {
      if (e.message === 'CONFLICT') { Sync.busy = false; return Sync.start(true); }
      Sync.setStatus(e.message === 'NETWORK' ? 'offline' : 'error');
    } finally { Sync.busy = false; }
  },

  /** À l'ouverture (et au retour en ligne) : récupère la version en ligne et décide quoi garder. */
  async start(conflict) {
    if (!Cloud.signedIn) return;
    Sync.setStatus('syncing');
    let remote;
    try { remote = await Cloud.pull(); }
    catch (e) { Sync.setStatus(e.message === 'NETWORK' ? 'offline' : 'error'); return; }
    const st = Sync.st;
    if (!remote) { Sync.st = { base: null, dirty: true }; return Sync.push(); }
    if (remote.updateTime === st.base) { return st.dirty ? Sync.push() : Sync.setStatus('ok'); }
    const localHasData = S.d.transactions.length || S.d.biz.sales.length || S.d.tasks.length || S.d.visits.length;
    if (!st.dirty || !localHasData) return Sync.apply(remote);
    // Les deux ont changé : on demande
    UI.sheet({ title: T('☁️ Quelles données garder ?'), body: h('div', null,
      h('p', null, conflict ? T('Vos données ont été modifiées sur un autre appareil pendant que vous les modifiiez ici.')
        : T('Ce téléphone et votre compte en ligne contiennent des données différentes.')),
      h('p', { class: 'muted' }, T('« Celles en ligne » remplace les données de ce téléphone. « Celles de ce téléphone » remplace les données en ligne.'))),
    buttons: [
      { label: T('Celles de ce téléphone'), onClick: () => { Sync.st = { base: remote.updateTime, dirty: true }; Sync.push(); } },
      { label: T('Celles en ligne'), kind: 'primary', onClick: () => Sync.apply(remote) }] });
  },

  apply(remote) {
    Sync.applying = true;
    const keepLang = S.d.lang;
    S.merge(remote.data); S.d.onboarded = true; if (!S.d.lang) S.d.lang = keepLang;
    S.save();
    Sync.applying = false;
    Sync.st = { base: remote.updateTime, dirty: false };
    Sync.setStatus('ok');
    App.applyTheme(); App.render();
  },

  /** Déconnexion : envoie ce qui reste, puis efface les données de ce téléphone. */
  async signOut() {
    if (Sync.st.dirty) { await Sync.push(); }
    const go = () => { Cloud.session = null; try { localStorage.removeItem(SYNC_KEY); localStorage.removeItem('hvn_gestion_data'); } catch (e) { /* */ } location.reload(); };
    if (Sync.st.dirty) UI.confirm(T('Certaines modifications ne sont pas encore en ligne (pas d\'internet). Elles seront perdues si vous vous déconnectez maintenant.'), T('Se déconnecter'), go);
    else go();
  }
};

window.addEventListener('online', () => { if (Cloud.signedIn) Sync.start(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Cloud.signedIn && !Sync.busy) Sync.start(); });

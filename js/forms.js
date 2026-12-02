/* HVN GESTION — fenêtres de saisie. */
'use strict';

const Forms = {
  dateField(e) { return UI.date(e); },
  readDate(inp, fallback) { return inp.value ? D.fromIso(inp.value) : fallback; },

  accountOptions() { return S.d.accounts.map(a => ({ value: a.id, label: accEmoji(a.type) + ' ' + S.accName(a) })); },

  // ------------------------------------------------------------ Opération
  transaction(existing, preset = {}) {
    let kind = existing ? existing.k : (preset.kind || 'DEPENSE');
    const dateIn = UI.date(existing ? existing.d : (preset.date || App.defaultDate()));
    const money = existing ? UI.money(existing.a, existing.u || 0) : (preset.usd ? UI.money(null, preset.amount || 0) : UI.money(preset.amount, 0));
    const catWrap = h('div');
    let catSel;
    const drawCats = (sel) => {
      catSel = UI.select(KINDS[kind].cats.map(c => ({ value: c, label: (EMOJI[c] || '') + ' ' + T(c) })), sel);
      catWrap.replaceChildren(UI.field(T('Catégorie'), catSel));
    };
    drawCats(existing ? existing.c : preset.category);
    const kinds = UI.chips(KIND_KEYS.map(k => ({ value: k, label: T(KINDS[k].fr) })), kind, k => { kind = k; drawCats(null); });
    const acc = UI.select(Forms.accountOptions(), existing ? existing.acc : (preset.account || S.d.lastAccount));
    const fee = UI.number(preset.fee, { placeholder: T('Frais') });
    const feeField = UI.field(T("Frais de l'opération (facultatif)"), fee);
    const updFee = () => { feeField.hidden = !!existing || (S.account(acc.value).type === 'cash' && !preset.fee); };
    acc.addEventListener('change', updFee); updFee();
    const person = UI.select([ME, ...S.d.people].map(p => ({ value: p, label: T(p) })), existing ? existing.p : ME);
    const note = UI.input(existing ? existing.n : (preset.note || ''), { placeholder: T('Note (facultatif)') });
    const repeat = h('input', { type: 'checkbox' });
    const body = h('div', null,
      kinds, UI.field(T('Montant'), money), catWrap,
      UI.field(T('Payé avec / reçu sur'), acc), feeField,
      S.d.people.length ? UI.field(T('Pour qui ?'), person) : null,
      UI.field(T('Date'), dateIn), UI.field(T('Note'), note),
      existing ? null : h('label', { class: 'check' }, repeat, T('🔁 Répéter chaque mois (loyer, forfait, salaire…)')));
    const save = () => {
      const v = money.local();
      if (v == null) return UI.err(money.input, T('Entrez un montant'));
      const d = Forms.readDate(dateIn, D.today());
      const raw = note.value.trim();
      const t = { id: existing ? existing.id : S.newId(), k: kind, c: catSel.value, a: v, d, p: person.value || ME,
        n: repeat.checked ? (raw + ' 🔁').trim() : raw, g: existing ? existing.g || 0 : 0, u: money.usd(), acc: acc.value };
      S.d.lastAccount = acc.value;
      S.upsert('transactions', t);
      const f = feeField.hidden ? null : F.parse(fee.value);
      if (f > 0) S.upsert('transactions', { id: S.newId(), k: 'DEPENSE', c: 'Frais Mobile Money', a: money.isUsd() ? f * S.d.rate : f,
        d, p: ME, n: t.c, g: 0, u: money.isUsd() ? f : 0, acc: acc.value });
      if (repeat.checked) S.upsert('recurring', { id: S.newId(), k: kind, c: t.c, a: v, p: t.p, n: raw, day: D.ymd(d).d, last: D.ym(d), acc: acc.value });
      App.render();
      const warn = Forms.budgetWarning(t);
      UI.toast(warn || (repeat.checked ? TF('🔁 Sera ajoutée automatiquement le {0} de chaque mois', D.ymd(d).d) : T('✅ Enregistré')));
    };
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: save }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      S.remove('transactions', existing); App.render();
      UI.toast(T('Opération supprimée'), T('ANNULER'), () => { S.upsert('transactions', existing); App.render(); });
    } });
    UI.sheet({ title: existing ? T("Modifier l'opération") : T('Nouvelle opération'), body, buttons });
  },

  budgetWarning(t) {
    if (t.k !== 'DEPENSE') return null;
    const ym = D.ym(t.d);
    for (const cat of [t.c, '*TOTAL*']) {
      const lim = S.d.budgets[cat]; if (!lim) continue;
      const spent = S.d.transactions.filter(x => x.k === 'DEPENSE' && D.ym(x.d) === ym && (cat === '*TOTAL*' || x.c === cat)).reduce((a, x) => a + x.a, 0);
      const name = cat === '*TOTAL*' ? T('global') : T(cat);
      if (spent > lim) return TF('⚠️ Budget {0} dépassé : {1} / {2}', name, F.money(spent), F.money(lim));
      if (spent >= lim * 0.8) return TF('⚠️ Budget {0} utilisé à {1} % (reste {2})', name, Math.round(spent / lim * 100), F.money(lim - spent));
    }
    return null;
  },

  // ------------------------------------------------------------ Transfert entre comptes
  transfer(preset = {}) {
    const from = UI.select(Forms.accountOptions(), preset.from || (S.d.accounts.find(a => a.type !== 'cash') || {}).id);
    const to = UI.select(Forms.accountOptions(), preset.to || CASH);
    const money = preset.usd ? UI.money(null, preset.amount || 0) : UI.money(preset.amount, 0);
    const fee = UI.number(preset.fee, { placeholder: '0' });
    const dateIn = UI.date(D.today());
    const note = UI.input(preset.note || '', { placeholder: T('Note (facultatif)') });
    UI.sheet({ title: T('⇄ Transfert entre comptes'), body: h('div', null,
      UI.field(T('De'), from), UI.field(T('Vers'), to), UI.field(T('Montant'), money),
      UI.field(T('Frais (facultatif, dans la même monnaie)'), fee), UI.field(T('Date'), dateIn), UI.field(T('Note'), note),
      h('p', { class: 'hint' }, T("Exemple : retrait M-Pesa chez un agent → de « M-Pesa » vers « Espèces ». Le total de votre argent ne change pas, seuls les frais sont comptés comme dépense."))),
    buttons: [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const v = money.local();
      if (v == null) return UI.err(money.input, T('Entrez un montant'));
      if (from.value === to.value) { UI.toast(T('Choisissez deux comptes différents')); return false; }
      const d = Forms.readDate(dateIn, D.today());
      const tr = { id: S.newId(), from: from.value, to: to.value, a: v, d, n: note.value.trim(), u: money.usd() };
      S.upsert('transfers', tr);
      const f = F.parse(fee.value);
      if (f > 0) S.upsert('transactions', { id: S.newId(), k: 'DEPENSE', c: 'Frais Mobile Money', a: money.isUsd() ? f * S.d.rate : f, d,
        p: ME, n: T('Frais de transfert'), g: 0, u: money.isUsd() ? f : 0, acc: from.value });
      App.render();
      UI.toast(TF('⇄ {0} transféré', F.money(v)), T('ANNULER'), () => { S.remove('transfers', tr); App.render(); });
    } }] });
  },

  // ------------------------------------------------------------ Compte (espèces, M-Pesa…)
  account(existing) {
    let type = existing ? existing.type : 'mpesa';
    const name = UI.input(existing ? S.accName(existing) : '', { placeholder: T('Nom du compte (ex. : M-Pesa USD, Banque, Coffre)') });
    const init = UI.number(existing && existing.init ? existing.init : null, { placeholder: '0' });
    const types = UI.chips([{ value: 'mpesa', label: 'M-Pesa' }, { value: 'orange', label: 'Orange Money' }, { value: 'airtel', label: 'Airtel Money' },
      { value: 'bank', label: T('Banque') }, { value: 'other', label: T('Autre') }], type, v => type = v);
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const n = name.value.trim(); if (!n) return UI.err(name, T('Donnez un nom'));
      const keep = existing && existing.type === 'cash' && n === S.accName(existing) ? existing.name : n;
      const a = { id: existing ? existing.id : 'acc' + S.newId(), name: keep, type: existing && existing.type === 'cash' ? 'cash' : type, init: F.parse(init.value) || 0 };
      S.upsert('accounts', a); App.render();
    } }];
    if (existing && existing.type !== 'cash') buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      UI.confirm(TF('Supprimer le compte « {0} » ? Ses opérations passeront sur « Espèces ».', S.accName(existing)), T('Supprimer'), () => {
        S.d.accounts = S.d.accounts.filter(a => a.id !== existing.id);
        S.d.transactions.forEach(t => { if (t.acc === existing.id) t.acc = CASH; });
        S.d.transfers = S.d.transfers.filter(t => t.from !== existing.id && t.to !== existing.id);
        S.save(); App.render();
      });
    } });
    UI.sheet({ title: existing ? T('Modifier le compte') : T('Nouveau compte'), body: h('div', null,
      UI.field(T('Nom'), name), existing && existing.type === 'cash' ? null : UI.field(T('Type'), types),
      UI.field(TF('Solde de départ ({0})', S.d.currency), init, T("Ce qu'il y avait avant d'utiliser l'appli")),
      existing ? h('p', { class: 'accent' }, TF('Solde actuel : {0}', F.money(S.accountBalance(existing.id)))) : null), buttons });
  },

  // ------------------------------------------------------------ Import d'un SMS Mobile Money
  async sms() {
    let clip = '';
    try { clip = await navigator.clipboard.readText(); } catch (e) { /* refusé */ }
    const text = h('textarea', { rows: 5, placeholder: T('Texte du SMS') });
    if (/\d/.test(clip) && clip.length >= 20 && clip.length <= 1000) text.value = clip;
    UI.sheet({ title: T('📩 Importer un SMS'), body: h('div', null,
      h('p', null, T('Collez ici le SMS reçu de M-Pesa, Orange Money ou Airtel Money :')), text,
      h('p', { class: 'hint' }, T("Sur iPhone : appui long sur le SMS → Copier, puis collez-le ici."))),
    buttons: [{ label: T('Annuler') }, { label: T('Analyser'), kind: 'primary', onClick: () => {
      const p = MM.parse(text.value);
      if (p.amount == null) { UI.toast(T('Montant introuvable dans ce message')); return false; }
      setTimeout(() => {
        if (p.withdraw) Forms.transfer({ from: p.account, to: CASH, amount: p.amount, usd: p.usd, fee: p.fee, note: p.note });
        else if (p.deposit) Forms.transfer({ from: CASH, to: p.account, amount: p.amount, usd: p.usd, fee: p.fee, note: p.note });
        else Forms.transaction(null, { kind: p.kind, category: p.kind === 'REVENU' ? 'Transfert reçu' : 'Transfert envoyé',
          amount: p.amount, usd: p.usd, account: p.account, note: p.note, fee: p.fee });
        UI.toast(T('Vérifiez les informations puis enregistrez'));
      }, 50);
    } }] });
  },

  // ------------------------------------------------------------ Taux du dollar
  rate() {
    const r = UI.number(S.d.rate);
    UI.sheet({ title: T('💱 Taux du dollar'), body: h('div', null,
      UI.field(TF('Combien de {0} pour 1 dollar ?', S.d.currency), r),
      h('p', { class: 'hint' }, T('Les opérations déjà saisies en $ gardent le taux du jour où elles ont été notées.'))),
    buttons: [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const v = F.parse(r.value); if (!(v > 0)) return UI.err(r, T('Entrez un taux'));
      S.d.rate = v; S.d.rateDate = D.today(); S.save(); App.render();
      UI.toast(TF('💱 Nouveau taux : 1 $ = {0} {1}', F.num(v), S.d.currency));
    } }] });
  },

  // ------------------------------------------------------------ Tâche et visite
  task(existing, day) {
    const title = UI.input(existing ? existing.t : '', { placeholder: T('Que faut-il faire ?') });
    const time = h('input', { type: 'time', value: existing ? existing.h : '' });
    const dateIn = UI.date(existing ? existing.d : day);
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      if (!title.value.trim()) return UI.err(title, T('Écrivez la tâche'));
      S.upsert('tasks', { id: existing ? existing.id : S.newId(), d: Forms.readDate(dateIn, day), h: time.value, t: title.value.trim(), ok: existing ? existing.ok : false });
      App.render();
    } }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      S.remove('tasks', existing); App.render(); UI.toast(T('Tâche supprimée'), T('ANNULER'), () => { S.upsert('tasks', existing); App.render(); });
    } });
    UI.sheet({ title: existing ? T('Modifier la tâche') : T('Nouvelle tâche'), body: h('div', null,
      UI.field(T('Tâche'), title), UI.field(T('Heure (facultatif)'), time), UI.field(T('Date'), dateIn)), buttons });
  },

  visit(existing, day) {
    const friends = [...new Set(S.d.visits.map(v => v.f))].sort();
    const name = UI.input(existing ? existing.f : '', { placeholder: T("Nom de l'ami(e)"), list: 'friends' });
    const dl = h('datalist', { id: 'friends' }, friends.map(f => h('option', { value: f })));
    const time = h('input', { type: 'time', value: existing ? existing.h : '' });
    const dateIn = UI.date(existing ? existing.d : day);
    const note = UI.input(existing ? existing.n : '', { placeholder: T('Note : repas, motif, à préparer…') });
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      if (!name.value.trim()) return UI.err(name, T('Entrez le nom'));
      const d = Forms.readDate(dateIn, day);
      S.upsert('visits', { id: existing ? existing.id : S.newId(), d, h: time.value, f: name.value.trim(), n: note.value.trim() });
      App.state.visitDay = d; App.render();
    } }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      S.remove('visits', existing); App.render(); UI.toast(T('Visite supprimée'), T('ANNULER'), () => { S.upsert('visits', existing); App.render(); });
    } });
    UI.sheet({ title: existing ? T('Modifier la visite') : T('Nouvelle visite'), body: h('div', null,
      UI.field(T('Ami(e)'), name), dl, UI.field(T('Date'), dateIn), UI.field(T('Heure (facultatif)'), time), UI.field(T('Note'), note)), buttons });
  },

  // ------------------------------------------------------------ Paramètres
  settings() {
    const cur = UI.input(S.d.currency);
    const people = h('textarea', { rows: 4 }); people.value = S.d.people.join('\n');
    const lang = UI.chips([{ value: 'fr', label: '🇫🇷 Français' }, { value: 'en', label: '🇬🇧 English' }], S.d.lang);
    const theme = UI.chips(App.THEMES.map(t => ({ value: t.key, label: T(t.name) })), S.d.theme);
    UI.sheet({ title: T('⚙ Paramètres'), body: h('div', null,
      UI.field(T('Langue / Language'), lang), UI.field(T('🎨 Couleurs de l\'appli'), theme),
      UI.field(T('Monnaie'), cur),
      h('button', { class: 'btn', type: 'button', onclick: () => Forms.rate() }, TF('💱 Taux du dollar : 1 $ = {0} {1}', F.num(S.d.rate), S.d.currency)),
      UI.field(T('Personnes à charge / pour qui je dépense'), people, T('Une personne par ligne (ex. : Maman, Junior, Petit frère)'))),
    buttons: [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      S.d.currency = cur.value.trim() || 'FC';
      S.d.people = [...new Set(people.value.split('\n').map(x => x.trim()).filter(x => x && x.toLowerCase() !== 'moi'))];
      S.d.lang = lang.getValue(); S.d.theme = theme.getValue();
      S.save(); App.applyTheme(); App.render();
    } }] });
  },

  // ================================================================== Mon entreprise
  sale(existing) {
    const qty = {}; (existing ? existing.items : []).forEach(i => qty[i.p] = (qty[i.p] || 0) + i.q);
    const price = p => (existing && (existing.items.find(i => i.p === p.id) || {}).pr) ?? p.sell;
    const cost = p => (existing && (existing.items.find(i => i.p === p.id) || {}).c) ?? (p.buy || 0);
    const total = h('div', { class: 'big accent center' }), sub = h('div', { class: 'muted center' });
    const upd = () => {
      const t = S.d.biz.products.reduce((a, p) => a + (qty[p.id] || 0) * price(p), 0);
      const pr = S.d.biz.products.reduce((a, p) => a + (qty[p.id] || 0) * (price(p) - cost(p)), 0);
      total.textContent = TF('Total : {0}', F.usd(t));
      sub.textContent = '≈ ' + F.money(t * S.d.rate) + ' · ' + TF('bénéfice {0}', F.usd(pr));
    };
    const rows = S.d.biz.products.map(p => {
      const stockNow = S.stock(p) + (existing ? existing.items.filter(i => i.p === p.id).reduce((a, i) => a + i.q, 0) : 0);
      const n = h('span', { class: 'qty' }, String(qty[p.id] || 0));
      const step = d => { qty[p.id] = Math.max(0, (qty[p.id] || 0) + d); n.textContent = qty[p.id]; upd();
        if (d > 0 && qty[p.id] > stockNow) UI.toast(TF('⚠️ Stock insuffisant : {0}', stockNow)); };
      return h('div', { class: 'stepper' },
        h('div', { class: 'grow' }, h('b', null, T(p.name)), h('div', { class: stockNow <= p.alert ? 'small red' : 'small muted' }, TF('{0} · stock : {1}', F.usd(price(p)), stockNow))),
        h('button', { type: 'button', class: 'round', 'aria-label': '−', onclick: () => step(-1) }, '−'), n,
        h('button', { type: 'button', class: 'round', 'aria-label': '+', onclick: () => step(1) }, '+'));
    });
    const pay = UI.chips(['cash', 'mpesa', 'orange', 'airtel'].map(tp => {
      const a = S.d.accounts.find(x => x.type === tp); return { value: tp, label: accEmoji(tp) + ' ' + (a ? S.accName(a) : tp) };
    }), existing ? existing.pay : 'cash');
    const clients = [...new Set(S.d.biz.sales.map(s => s.client).filter(Boolean))];
    const client = UI.input(existing ? existing.client : '', { placeholder: T('Client (facultatif)'), list: 'clients' });
    const dateIn = UI.date(existing ? existing.d : D.today());
    const note = UI.input(existing ? existing.n : '', { placeholder: T('Note (facultatif)') });
    upd();
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const items = S.d.biz.products.filter(p => (qty[p.id] || 0) > 0).map(p => ({ p: p.id, q: qty[p.id], pr: price(p), c: cost(p) }));
      if (!items.length) { UI.toast(T('Choisissez au moins une bouteille')); return false; }
      const x = { id: existing ? existing.id : S.newId(), d: Forms.readDate(dateIn, D.today()), items, pay: pay.getValue(), client: client.value.trim(), n: note.value.trim() };
      S.bizUpsert('sales', x); App.render();
      const low = S.d.biz.products.filter(p => items.some(i => i.p === p.id) && S.stock(p) <= p.alert);
      UI.toast(TF('✅ Vente enregistrée : {0}', F.usd(S.saleTotal(x))) + (low.length ? ' · ' + TF('⚠️ Stock bas : {0}', low.map(p => T(p.name)).join(', ')) : ''));
    } }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      S.bizRemove('sales', existing); App.render();
      UI.toast(T('Vente supprimée'), T('ANNULER'), () => { S.bizUpsert('sales', existing); App.render(); });
    } });
    UI.sheet({ title: existing ? T('🧾 Modifier la vente') : T('🧾 Nouvelle vente'), body: h('div', null,
      rows, total, sub, UI.field(T('Paiement'), pay), UI.field(T('Client'), client),
      h('datalist', { id: 'clients' }, clients.map(c => h('option', { value: c }))),
      UI.field(T('Date'), dateIn), UI.field(T('Note'), note)), buttons });
  },

  restock(existing, preset) {
    const ps = S.d.biz.products;
    if (!ps.length) { UI.toast(T("Ajoutez d'abord un produit")); return; }
    const start = existing ? S.product(existing.p) : (preset || ps[0]);
    const prod = UI.select(ps.map(p => ({ value: p.id, label: T(p.name) })), start ? start.id : ps[0].id);
    const q = UI.number(existing ? existing.q : null, { inputmode: 'numeric', placeholder: '0' });
    const c = UI.number(existing ? existing.c : (start && start.buy > 0 ? start.buy : null), { placeholder: '0' });
    prod.addEventListener('change', () => { const p = S.product(+prod.value); if (p && p.buy > 0 && !existing) c.value = F.plain(p.buy); });
    const upd = h('input', { type: 'checkbox', checked: !existing });
    const dateIn = UI.date(existing ? existing.d : D.today());
    const note = UI.input(existing ? existing.n : '', { placeholder: T('Note : fournisseur, transport…') });
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const n = parseInt(q.value, 10); if (!(n > 0)) return UI.err(q, T('Entrez le nombre de bouteilles'));
      const cost = F.parse(c.value) || 0, pid = +prod.value;
      S.bizUpsert('restocks', { id: existing ? existing.id : S.newId(), d: Forms.readDate(dateIn, D.today()), p: pid, q: n, c: cost, n: note.value.trim() });
      if (upd.checked && cost > 0) { const p = S.product(pid); if (p) { p.buy = cost; S.save(); } }
      App.render(); UI.toast(TF('📦 +{0} en stock · −{1} de la caisse', n, F.usd(n * cost)));
    } }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      S.bizRemove('restocks', existing); App.render(); UI.toast(T('Supprimé'), T('ANNULER'), () => { S.bizUpsert('restocks', existing); App.render(); });
    } });
    UI.sheet({ title: existing ? T("📦 Modifier l'approvisionnement") : T('📦 Approvisionner'), body: h('div', null,
      UI.field(T('Produit'), prod), UI.field(T('Nombre de bouteilles'), q), UI.field(T("Prix d'achat par bouteille ($)"), c),
      h('label', { class: 'check' }, upd, T("Utiliser ce prix comme nouveau prix d'achat du produit")),
      UI.field(T('Date'), dateIn), UI.field(T('Note'), note),
      h('p', { class: 'hint' }, T("Le montant est retiré de la caisse et les bouteilles s'ajoutent au stock."))), buttons });
  },

  bizMove(existing, withdrawal) {
    const labels = ['Transport', 'Loyer du dépôt', 'Salaire', 'Réparation', 'Taxes', 'Communication', 'Autre'];
    let lbl = existing ? existing.l : 'Transport';
    const chips = withdrawal ? null : UI.chips(labels.map(l => ({ value: l, label: T(l) })), labels.includes(lbl) ? lbl : 'Autre', v => lbl = v);
    const amount = UI.number(existing ? existing.a : null, { placeholder: '0' });
    const dateIn = UI.date(existing ? existing.d : D.today());
    const note = UI.input(existing ? existing.n : '', { placeholder: T('Note (facultatif)') });
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const v = F.parse(amount.value); if (!(v > 0)) return UI.err(amount, T('Entrez un montant'));
      const d = Forms.readDate(dateIn, D.today());
      let tx = existing ? existing.tx || 0 : 0;
      if (withdrawal) {
        tx = tx || S.newId();
        S.upsert('transactions', { id: tx, k: 'REVENU', c: 'Mon entreprise', a: v * S.d.rate, d, p: ME, n: S.d.biz.name, g: 0, u: v, acc: CASH });
      }
      S.bizUpsert('moves', { id: existing ? existing.id : S.newId(), d, l: withdrawal ? 'Retrait pour moi' : lbl, a: v, n: note.value.trim(), w: !!withdrawal, tx });
      App.render();
      if (withdrawal) UI.toast(TF('👤 {0} ajouté à votre budget personnel', F.usd(v)));
    } }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      const tx = S.d.transactions.find(t => t.id === existing.tx);
      S.bizRemove('moves', existing); App.render();
      UI.toast(T('Supprimé'), T('ANNULER'), () => { if (tx) S.upsert('transactions', tx); S.bizUpsert('moves', existing); App.render(); });
    } });
    UI.sheet({ title: withdrawal ? T('👤 Retrait pour moi') : (existing ? T('💸 Modifier la dépense') : T("💸 Dépense de l'entreprise")), body: h('div', null,
      withdrawal ? h('p', { class: 'accent' }, TF('Caisse actuelle : {0}', F.usd(S.bizCash() + (existing ? existing.a : 0)))) : UI.field(T('Type'), chips),
      UI.field(withdrawal ? T('Montant retiré ($)') : T('Montant ($)'), amount), UI.field(T('Date'), dateIn), UI.field(T('Note'), note),
      withdrawal ? h('p', { class: 'hint' }, T("Ce montant sort de la caisse de l'entreprise et s'ajoute comme revenu « Mon entreprise » dans votre budget personnel (compte Espèces).")) : null),
    buttons });
  },

  product(existing) {
    const name = UI.input(existing ? T(existing.name) : '', { placeholder: T('Nom (ex. Bouteille de gaz 6 kg)') });
    const sell = UI.number(existing ? existing.sell : null, { placeholder: '0' });
    const buy = UI.number(existing && existing.buy > 0 ? existing.buy : null, { placeholder: '0' });
    const init = UI.number(existing ? existing.stock : null, { inputmode: 'numeric', placeholder: '0' });
    const alert = UI.number(existing ? existing.alert : 3, { inputmode: 'numeric' });
    const buttons = [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const n = name.value.trim(); if (!n) return UI.err(name, T('Donnez un nom'));
      const sp = F.parse(sell.value); if (!(sp > 0)) return UI.err(sell, T('Entrez le prix de vente'));
      const keep = existing && n === T(existing.name) ? existing.name : n;
      S.bizUpsert('products', { id: existing ? existing.id : S.newId(), name: keep, sell: sp, buy: F.parse(buy.value) || 0,
        stock: parseInt(init.value, 10) || 0, alert: parseInt(alert.value, 10) || 0 });
      App.render();
    } }];
    if (existing) buttons.unshift({ label: T('Supprimer'), kind: 'danger', onClick: () => {
      UI.confirm(TF('Supprimer « {0} » ? Les ventes déjà enregistrées restent.', T(existing.name)), T('Supprimer'), () => { S.bizRemove('products', existing); App.render(); });
    } });
    UI.sheet({ title: existing ? T('🛢️ Modifier le produit') : T('🛢️ Nouveau produit'), body: h('div', null,
      UI.field(T('Nom'), name), UI.field(T('Prix de vente ($)'), sell), UI.field(T("Prix d'achat / de recharge ($)"), buy),
      UI.field(T('Stock de départ (bouteilles déjà là)'), init), UI.field(T('Alerte quand il reste… (ex. 3)'), alert),
      existing ? h('p', { class: 'accent' }, TF('Stock actuel : {0}', S.stock(existing))) : null), buttons });
  },

  bizSettings() {
    const name = UI.input(T(S.d.biz.name));
    const cash = UI.number(S.d.biz.cash || null, { placeholder: '0' });
    UI.sheet({ title: T('⚙ Mon entreprise'), body: h('div', null, UI.field(T("Nom de l'entreprise"), name),
      UI.field(T('Fonds de caisse ($)'), cash, T("Fonds de caisse au départ ($) — l'argent qu'il y avait déjà"))),
    buttons: [{ label: T('Annuler') }, { label: T('Enregistrer'), kind: 'primary', onClick: () => {
      const n = name.value.trim(); if (n && n !== T(S.d.biz.name)) S.d.biz.name = n;
      S.d.biz.cash = F.parse(cash.value) || 0; S.save(); App.render();
    } }] });
  }
};

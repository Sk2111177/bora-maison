/* HVN GESTION — écrans. Chaque fonction renvoie le contenu de la page. */
'use strict';

const card = (...kids) => h('section', { class: 'card' }, ...kids);
const title = (t, extra) => h('div', { class: 'card-title' }, h('h3', null, t), extra || null);
const nav = (label, onPrev, onNext, onLabel) => h('div', { class: 'nav' },
  h('button', { class: 'icon-btn', 'aria-label': T('Précédent'), onclick: onPrev }, '‹'),
  h('button', { class: 'nav-label', onclick: onLabel }, label),
  h('button', { class: 'icon-btn', 'aria-label': T('Suivant'), onclick: onNext }, '›'));

function txRow(t, showDate) {
  const a = S.account(t.acc);
  const sub = [showDate ? F.shortDay(t.d) : null, t.u > 0 ? '💵 ' + F.usd(t.u) : null,
    t.acc !== CASH ? accEmoji(a.type) + ' ' + S.accName(a) : null, t.p !== ME ? TF('pour {0}', t.p) : null, t.n || null].filter(Boolean).join(' · ');
  return h('button', { class: 'row', onclick: () => Forms.transaction(t) },
    h('span', { class: 'emo' }, emojiFor(t)),
    h('span', { class: 'grow' }, h('b', null, T(t.c)), sub ? h('small', null, sub) : null),
    h('span', { class: 'amt', style: `color:${KINDS[t.k].color}` }, F.signed(S.signed(t))));
}

const Pages = {
  // ================================================================== ACCUEIL
  home() {
    const st = App.state, ym = st.month, list = S.inMonth(ym), tot = S.totals(list);
    const net = list.reduce((a, t) => a + S.signed(t), 0), end = D.ymLast(ym), today = D.today();
    const out = [nav(F.month(ym), () => { st.month = D.ymAdd(ym, -1); App.render(); }, () => { st.month = D.ymAdd(ym, 1); App.render(); },
      () => { st.month = D.ym(today); App.render(); })];

    const lastDay = ym === D.ym(today) ? D.ymd(today).d : D.ymLen(ym);
    let run = S.balanceAt(D.ymFirst(ym) - 1);
    const daily = []; for (let d = 1; d <= lastDay; d++) { run += list.filter(t => D.ymd(t.d).d === d).reduce((a, t) => a + S.signed(t), 0); daily.push(run); }
    const avail = S.balanceAt(end);
    const big = card(h('div', { class: 'muted small' }, T('Reste du mois (revenus − sorties)')),
      h('div', { class: 'hero', style: `color:${net >= 0 ? 'var(--green)' : 'var(--red)'}` }, F.signed(net)),
      h('div', { class: 'muted' }, '≈ ' + (net < 0 ? '−' : '') + F.toUsd(Math.abs(net))),
      h('p', null, T('💵 Argent disponible au total : ') + F.money(avail) + '  (≈ ' + F.toUsd(avail) + ')'),
      h('p', { style: 'color:var(--blue)' }, T('🐷 Épargne accumulée : ') + F.money(S.savingsAt(end))),
      list.length ? Chart.line(daily, daily.map((_, i) => String(i + 1)), net >= 0 ? 'var(--green)' : 'var(--red)', T('Solde du mois')) : null,
      h('button', { class: 'link', onclick: () => App.go('convert') }, TF('💱 1 $ = {0} {1} · convertir', F.num(S.d.rate), S.d.currency)));
    out.push(big);

    out.push(h('div', { class: 'tiles' }, KIND_KEYS.map(k => h('button', { class: 'tile', onclick: () => Forms.transaction(null, { kind: k }) },
      h('small', null, T(KINDS[k].plural)), h('b', { style: `color:${KINDS[k].color}` }, F.money(tot[k])),
      h('small', { class: 'muted' }, '≈ ' + F.toUsd(tot[k])), h('small', { class: 'muted' }, T('+ ajouter'))))));

    out.push(Pages.bizCard());

    out.push(card(title(T('📱 Mes comptes'), h('span', null,
      h('button', { class: 'link', onclick: () => Forms.sms() }, T('📩 SMS')), ' ',
      h('button', { class: 'link', onclick: () => Forms.transfer() }, '⇄'))),
      S.d.accounts.map(a => legend(ACC_COLORS[a.type], accEmoji(a.type) + ' ' + S.accName(a), F.money(S.accountBalance(a.id, end)))),
      h('button', { class: 'link', onclick: () => App.go('accounts') }, T('Voir les comptes →'))));

    const lb = S.d.lastBackup;
    if (S.d.transactions.length >= 10 && (lb < 0 || lb < today - 30))
      out.push(card(h('p', { class: 'gold' }, '💾 ' + (lb < 0 ? T("Vous n'avez encore jamais sauvegardé vos données.") : TF("Dernière sauvegarde il y a plus d'un mois ({0}).", F.dateYear(lb)))),
        h('button', { class: 'btn primary', onclick: () => App.exportJson() }, T('Sauvegarder maintenant'))));

    const dep = list.filter(t => t.k === 'DEPENSE');
    if (dep.length) {
      const total = dep.reduce((a, t) => a + t.a, 0);
      const by = {}; dep.forEach(t => by[t.c] = (by[t.c] || 0) + t.a);
      out.push(card(title(T('🔥 Où part mon argent ce mois-ci')), Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, v]) =>
        h('div', null, legend('var(--red)', (EMOJI[c] || '') + ' ' + T(c), `${F.money(v)}  (${Math.round(v / total * 100)} %)`), bar(v / total, 'var(--red)')))));
    }

    const todo = S.d.tasks.filter(t => t.d === today), next = S.d.visits.filter(v => v.d >= today).sort((a, b) => a.d - b.d || (a.h || '99').localeCompare(b.h || '99')).slice(0, 3);
    if (todo.length || next.length) out.push(card(title(T("📅 Aujourd'hui et bientôt")),
      todo.length ? h('button', { class: 'row', onclick: () => App.go('plan') }, TF("✅ {0}/{1} tâches faites aujourd'hui", todo.filter(t => t.ok).length, todo.length)) : null,
      next.map(v => h('button', { class: 'row', onclick: () => { App.state.visitDay = v.d; App.go('visits'); } }, `🏡 ${F.shortDay(v.d)} ${v.h || ''} — ${v.f}`))));

    out.push(card(title(T('🕑 Dernières opérations')), list.length ? list.slice(0, 6).map(t => txRow(t, true))
      : h('p', { class: 'muted' }, T('Aucune opération ce mois-ci.\nAppuyez sur « Ajouter » pour commencer.')),
      list.length > 6 ? h('button', { class: 'link', onclick: () => App.go('ops') }, TF('Tout voir ({0})', list.length)) : null));
    return out;
  },

  bizCard() {
    const b = S.d.biz, today = D.today(), ts = b.sales.filter(s => s.d === today);
    const low = b.products.filter(p => S.stock(p) <= p.alert);
    return h('button', { class: 'card clickable', onclick: () => App.go('biz') },
      title('🔥 ' + T(b.name), h('span', { class: 'link', role: 'button', onclick: e => { e.stopPropagation(); Forms.sale(); } }, T('+ Vente'))),
      !b.sales.length && !b.restocks.length ? h('p', { class: 'muted' }, T('Suivez vos ventes de gaz, votre stock, votre caisse et vos bénéfices.')) : [
        legend('var(--accent)', T('💰 Argent en caisse'), F.usd(S.bizCash())),
        legend('var(--green)', T("Ventes aujourd'hui"), TF('{0} · {1} bouteille(s)', F.usd(ts.reduce((a, s) => a + S.saleTotal(s), 0)), ts.reduce((a, s) => a + S.saleQty(s), 0))),
        low.length ? h('p', { class: 'red' }, TF('⚠️ Stock bas : {0}', low.map(p => T(p.name)).join(', '))) : null]);
  },

  // ================================================================== OPÉRATIONS
  ops() {
    const st = App.state, ym = st.month;
    const out = [nav(F.month(ym), () => { st.month = D.ymAdd(ym, -1); App.render(); }, () => { st.month = D.ymAdd(ym, 1); App.render(); }, () => { st.month = D.ym(D.today()); App.render(); })];
    out.push(UI.chips([{ value: null, label: T('Tout') }, ...KIND_KEYS.map(k => ({ value: k, label: T(KINDS[k].plural) }))], st.kind, v => { st.kind = v; App.render(); }));
    out.push(UI.chips([{ value: null, label: T('Tous les comptes') }, ...S.d.accounts.map(a => ({ value: a.id, label: accEmoji(a.type) + ' ' + S.accName(a) }))], st.acc, v => { st.acc = v; App.render(); }));
    const list = S.inMonth(ym).filter(t => (!st.kind || t.k === st.kind) && (!st.acc || t.acc === st.acc));
    out.push(h('p', { class: 'muted small pad' }, TF('{0} opération(s) · total {1}', list.length, F.signed(list.reduce((a, t) => a + S.signed(t), 0)))));
    if (!list.length) out.push(card(h('p', { class: 'muted' }, T("Rien à afficher.\nAppuyez sur « Ajouter » pour saisir un revenu, une dépense (loyer, nourriture, carburant, études, internet…), de l'épargne ou un don."))));
    const days = [...new Set(list.map(t => t.d))];
    days.forEach(d => {
      const items = list.filter(t => t.d === d);
      out.push(card(h('div', { class: 'day-head' }, h('span', null, F.day(d)), h('span', null, F.signed(items.reduce((a, t) => a + S.signed(t), 0)))), items.map(t => txRow(t))));
    });
    return out;
  },

  // ================================================================== GRAPHIQUES
  charts() {
    const st = App.state, now = D.ym(D.today());
    const first = S.d.transactions.length ? D.ym(Math.min(...S.d.transactions.map(t => t.d))) : now;
    const span = Math.max(1, (+now.slice(0, 4) - +first.slice(0, 4)) * 12 + (+now.slice(5) - +first.slice(5)) + 1);
    const n = st.chartMonths || span;
    const months = []; for (let i = n - 1; i >= 0; i--) months.push(D.ymAdd(now, -i));
    const labels = months.map(F.shortMonth);
    const out = [UI.chips([3, 6, 12, 0].map(m => ({ value: m, label: m ? TF('{0} mois', m) : T('Tout') })), st.chartMonths, v => { st.chartMonths = v; App.render(); })];

    const candles = months.map(m => {
      const open = S.balanceAt(D.ymFirst(m) - 1); let run = open, hi = open, lo = open;
      const byDay = {}; S.d.transactions.filter(t => D.ym(t.d) === m).forEach(t => byDay[t.d] = (byDay[t.d] || 0) + S.signed(t));
      Object.keys(byDay).sort((a, b) => a - b).forEach(d => { run += byDay[d]; hi = Math.max(hi, run); lo = Math.min(lo, run); });
      return { label: F.shortMonth(m), open, close: run, hi, lo };
    });
    const last = candles[candles.length - 1], ch = last.close - last.open;
    out.push(card(title(T('📈 Mon argent disponible (bougies)')),
      h('p', { style: `color:${ch >= 0 ? 'var(--green)' : 'var(--red)'}` }, TF('Maintenant : {0}   {1} ce mois', F.money(last.close), F.signed(ch))),
      Chart.candles(candles, T('Bougies')),
      h('p', { class: 'hint' }, T("Une bougie = un mois. Verte : le mois finit plus haut qu'il n'a commencé. Rouge : j'ai plus dépensé que gagné. Les traits montrent le plus haut et le plus bas du mois."))));

    const per = months.map(m => S.totals(S.inMonth(m)));
    const cols = ['var(--green)', 'var(--red)', 'var(--blue)', 'var(--purple)'];
    out.push(card(title(T('📊 Entrées et sorties par mois')), Chart.bars(per.map(t => KIND_KEYS.map(k => t[k])), labels, cols),
      KIND_KEYS.map((k, i) => legend(cols[i], T(KINDS[k].plural), T('total ') + F.money(per.reduce((a, t) => a + t[k], 0))))));

    out.push(card(title(T('🐷 Mon épargne qui grandit')), Chart.line(months.map(m => S.savingsAt(D.ymLast(m))), labels, 'var(--blue)')));

    const dep = S.d.transactions.filter(t => t.k === 'DEPENSE' && months.includes(D.ym(t.d)));
    if (dep.length) {
      const by = {}; dep.forEach(t => by[t.c] = (by[t.c] || 0) + t.a);
      const arr = Object.entries(by).sort((a, b) => b[1] - a[1]), total = dep.reduce((a, t) => a + t.a, 0);
      out.push(card(title(T('🍩 Répartition de mes dépenses')),
        Chart.donut(arr.map(([c, v], i) => ({ value: v, color: PALETTE[i % PALETTE.length] })), F.compact(total), S.d.currency),
        arr.map(([c, v], i) => legend(PALETTE[i % PALETTE.length], T(c), `${F.money(v)} · ${Math.round(v / total * 100)} %`))));
    }
    const byAcc = S.d.accounts.map(a => [a, S.accountBalance(a.id)]).filter(x => x[1] > 0);
    if (byAcc.length) {
      const tot = byAcc.reduce((a, x) => a + x[1], 0);
      out.push(card(title(T('📱 Où est mon argent')), Chart.donut(byAcc.map(([a, v]) => ({ value: v, color: ACC_COLORS[a.type] })), F.compact(tot), S.d.currency),
        byAcc.map(([a, v]) => legend(ACC_COLORS[a.type], accEmoji(a.type) + ' ' + S.accName(a), `${F.money(v)} · ${Math.round(v / tot * 100)} %`))));
    }
    return out;
  },

  // ================================================================== MON ENTREPRISE
  biz() {
    const st = App.state;
    const tabs = UI.chips([{ value: 0, label: T('🏠 Résumé') }, { value: 1, label: T('🧾 Ventes') }, { value: 2, label: T('📦 Stock') }, { value: 3, label: T('📈 Évolution') }],
      st.bizTab, v => { st.bizTab = v; App.render(); });
    return [tabs, ...[Pages.bizSummary, Pages.bizSales, Pages.bizStock, Pages.bizEvo][st.bizTab]()];
  },

  bizSummary() {
    const b = S.d.biz, today = D.today(), cash = S.bizCash(), sv = S.stockValue(), ym = D.ym(today);
    const out = [card(h('div', { class: 'muted small' }, T('💰 Argent en caisse')),
      h('div', { class: 'hero accent' }, F.usd(cash)), h('div', { class: 'muted' }, '≈ ' + F.money(cash * S.d.rate)),
      legend('var(--blue)', T("📦 Valeur du stock (prix d'achat)"), F.usd(sv)), legend('var(--green)', T('Total : caisse + stock'), F.usd(cash + sv)))];
    out.push(h('div', { class: 'grid2' },
      h('button', { class: 'btn', onclick: () => Forms.sale() }, T('🧾 + Vente')), h('button', { class: 'btn', onclick: () => Forms.restock() }, T('📦 Approvisionner')),
      h('button', { class: 'btn', onclick: () => Forms.bizMove(null, false) }, T('💸 Dépense')), h('button', { class: 'btn', onclick: () => Forms.bizMove(null, true) }, T('👤 Retrait pour moi'))));
    const ts = b.sales.filter(s => s.d === today);
    out.push(card(title(T("📅 Aujourd'hui")), ts.length ? [
      ...b.products.map(p => { const q = ts.reduce((a, s) => a + s.items.filter(i => i.p === p.id).reduce((x, i) => x + i.q, 0), 0);
        return q ? legend('var(--accent)', T(p.name), TF('{0} vendue(s)', q)) : null; }),
      legend('var(--green)', T("Chiffre d'affaires"), F.usd(ts.reduce((a, s) => a + S.saleTotal(s), 0))),
      legend('var(--gold)', T('Bénéfice'), F.usd(ts.reduce((a, s) => a + S.saleProfit(s), 0)))] : h('p', { class: 'muted' }, T("Aucune vente pour l'instant aujourd'hui."))));
    const ms = b.sales.filter(s => D.ym(s.d) === ym), mm = b.moves.filter(m => D.ym(m.d) === ym);
    const rev = ms.reduce((a, s) => a + S.saleTotal(s), 0), gross = ms.reduce((a, s) => a + S.saleProfit(s), 0), exp = mm.filter(m => !m.w).reduce((a, m) => a + m.a, 0);
    out.push(card(title('🗓️ ' + F.month(ym)),
      legend('var(--green)', T("Chiffre d'affaires"), F.usd(rev)), legend('var(--accent)', T('Bouteilles vendues'), String(ms.reduce((a, s) => a + S.saleQty(s), 0))),
      legend('var(--gold)', T('Bénéfice sur les ventes'), F.usd(gross)), legend('var(--red)', T("Dépenses de l'entreprise"), F.usd(exp)),
      legend(gross - exp >= 0 ? 'var(--green)' : 'var(--red)', T('Bénéfice net'), F.usd(gross - exp) + '  (≈ ' + F.money((gross - exp) * S.d.rate) + ')'),
      legend('var(--purple)', T('Retraits pour moi'), F.usd(mm.filter(m => m.w).reduce((a, m) => a + m.a, 0)))));
    out.push(h('button', { class: 'card clickable', onclick: () => { App.state.bizTab = 2; App.render(); } }, title(T('📦 Stock')),
      b.products.map(p => { const q = S.stock(p); return legend(q <= p.alert ? 'var(--red)' : 'var(--green)', T(p.name), q <= p.alert ? TF('⚠️ {0} (stock bas)', q) : String(q)); })));
    if (b.products.some(p => !(p.buy > 0))) out.push(h('button', { class: 'card clickable gold', onclick: () => { App.state.bizTab = 2; App.render(); } },
      T("⚠️ Indiquez le prix d'achat de chaque produit (onglet Stock) pour que le bénéfice soit juste.")));
    const mv = [
      ...b.sales.map(s => ({ d: s.d, id: s.id, t: '🧾 ' + Pages.saleSummary(s), a: S.saleTotal(s), open: () => Forms.sale(s) })),
      ...b.restocks.map(r => ({ d: r.d, id: r.id, t: '📦 ' + TF('{0} × {1}', r.q, T((S.product(r.p) || { name: '?' }).name)), a: -r.q * r.c, open: () => Forms.restock(r) })),
      ...b.moves.map(m => ({ d: m.d, id: m.id, t: (m.w ? '👤 ' : '💸 ') + T(m.l), a: -m.a, open: () => Forms.bizMove(m, m.w) }))
    ].sort((x, y) => y.d - x.d || y.id - x.id).slice(0, 10);
    if (mv.length) out.push(card(title(T('🕑 Derniers mouvements')), mv.map(x => h('button', { class: 'row', onclick: x.open },
      h('span', { class: 'grow' }, h('b', null, x.t), h('small', null, F.shortDay(x.d))),
      h('span', { class: 'amt', style: `color:${x.a >= 0 ? 'var(--green)' : 'var(--red)'}` }, F.signedUsd(x.a))))));
    out.push(h('button', { class: 'link center', onclick: () => Forms.bizSettings() }, T("⚙ Nom de l'entreprise et fonds de caisse")));
    return out;
  },

  saleSummary(s) { return s.items.map(i => `${i.q} × ` + T((S.product(i.p) || { name: '?' }).name)).join(', '); },

  bizSales() {
    const st = App.state, today = D.today();
    const out = [UI.chips([T("Aujourd'hui"), T('7 jours'), T('Ce mois'), T('Tout')].map((l, i) => ({ value: i, label: l })), st.bizPeriod, v => { st.bizPeriod = v; App.render(); })];
    const list = S.d.biz.sales.filter(s => [s.d === today, s.d >= today - 6, D.ym(s.d) === D.ym(today), true][st.bizPeriod]).sort((a, b) => b.d - a.d || b.id - a.id);
    out.push(card(h('b', null, TF('{0} vente(s) · {1} bouteille(s)', list.length, list.reduce((a, s) => a + S.saleQty(s), 0))),
      legend('var(--green)', T("Chiffre d'affaires"), F.usd(list.reduce((a, s) => a + S.saleTotal(s), 0))),
      legend('var(--gold)', T('Bénéfice'), F.usd(list.reduce((a, s) => a + S.saleProfit(s), 0)))));
    if (!list.length) out.push(card(h('p', { class: 'muted' }, T('Aucune vente sur cette période. Appuyez sur « Vente » pour en ajouter une.'))));
    [...new Set(list.map(s => s.d))].forEach(d => {
      const items = list.filter(s => s.d === d);
      out.push(card(h('div', { class: 'day-head' }, h('span', null, F.day(d)),
        h('span', null, TF('{0} · bénéfice {1}', F.usd(items.reduce((a, s) => a + S.saleTotal(s), 0)), F.usd(items.reduce((a, s) => a + S.saleProfit(s), 0))))),
        items.map(s => h('button', { class: 'row', onclick: () => Forms.sale(s) }, h('span', { class: 'emo' }, accEmoji(s.pay)),
          h('span', { class: 'grow' }, h('b', null, Pages.saleSummary(s)), s.client || s.n ? h('small', null, [s.client, s.n].filter(Boolean).join(' · ')) : null),
          h('span', { class: 'amt green' }, F.usd(S.saleTotal(s)))))));
    });
    return out;
  },

  bizStock() {
    const out = S.d.biz.products.map(p => {
      const q = S.stock(p), m = p.sell - (p.buy || 0);
      return card(title('🛢️ ' + T(p.name), h('span', { class: 'hero-sm', style: `color:${q <= p.alert ? 'var(--red)' : 'var(--accent)'}` }, String(q))),
        q <= p.alert ? h('p', { class: 'red small' }, TF('⚠️ Stock bas (alerte à {0})', p.alert)) : null,
        legend('var(--green)', T('Prix de vente'), F.usd(p.sell)), legend('var(--blue)', T("Prix d'achat"), p.buy > 0 ? F.usd(p.buy) : T('à indiquer')),
        p.buy > 0 ? [legend('var(--gold)', T('Bénéfice par unité'), `${F.usd(m)} · ${Math.round(m / p.sell * 100)} %`), legend('var(--muted)', T('Valeur du stock'), F.usd(Math.max(0, q) * p.buy))] : null,
        h('div', { class: 'grid2' }, h('button', { class: 'btn', onclick: () => Forms.restock(null, p) }, T('📦 Approvisionner')), h('button', { class: 'btn', onclick: () => Forms.product(p) }, T('✏️ Modifier'))));
    });
    const hist = [...S.d.biz.restocks].sort((a, b) => b.d - a.d).slice(0, 15);
    if (hist.length) out.push(card(title(T('📦 Derniers approvisionnements')), hist.map(r => h('button', { class: 'row', onclick: () => Forms.restock(r) },
      h('span', { class: 'grow' }, h('b', null, TF('{0} × {1}', r.q, T((S.product(r.p) || { name: '?' }).name))), h('small', null, F.shortDay(r.d) + ' · ' + TF("{0} l'unité", F.usd(r.c)) + (r.n ? ' · ' + r.n : ''))),
      h('span', { class: 'amt red' }, '−' + F.usd(r.q * r.c))))));
    return out;
  },

  bizEvo() {
    const st = App.state, today = D.today(), daily = st.bizEvo <= 1;
    const out = [UI.chips([T('7 jours'), T('30 jours'), T('6 mois'), T('12 mois')].map((l, i) => ({ value: i, label: l })), st.bizEvo, v => { st.bizEvo = v; App.render(); })];
    let buckets;
    if (daily) { const n = st.bizEvo === 0 ? 7 : 30; buckets = []; for (let i = n - 1; i >= 0; i--) { const d = today - i; buckets.push({ l: String(D.ymd(d).d), from: d, to: d }); } }
    else { const n = st.bizEvo === 2 ? 6 : 12; buckets = []; for (let i = n - 1; i >= 0; i--) { const m = D.ymAdd(D.ym(today), -i); buckets.push({ l: F.shortMonth(m), from: D.ymFirst(m), to: D.ymLast(m) }); } }
    const from = buckets[0].from, ps = S.d.biz.sales.filter(s => s.d >= from);
    const inB = (d, b) => d >= b.from && d <= b.to;
    out.push(card(title(T("📊 Chiffre d'affaires et bénéfice")),
      Chart.bars(buckets.map(b => { const s = ps.filter(x => inB(x.d, b)); return [s.reduce((a, x) => a + S.saleTotal(x), 0), s.reduce((a, x) => a + S.saleProfit(x), 0)]; }),
        buckets.map(b => b.l), ['var(--green)', 'var(--gold)']),
      legend('var(--green)', T("Chiffre d'affaires"), F.usd(ps.reduce((a, x) => a + S.saleTotal(x), 0))),
      legend('var(--gold)', T('Bénéfice sur les ventes'), F.usd(ps.reduce((a, x) => a + S.saleProfit(x), 0)))));
    out.push(card(title(T('💰 Argent en caisse')), Chart.line(buckets.map(b => S.bizCash(b.to)), buckets.map(b => b.l), 'var(--accent)')));
    if (ps.length) {
      const by = S.d.biz.products.map((p, i) => ({ p, q: ps.reduce((a, s) => a + s.items.filter(x => x.p === p.id).reduce((y, x) => y + x.q, 0), 0),
        v: ps.reduce((a, s) => a + s.items.filter(x => x.p === p.id).reduce((y, x) => y + x.q * x.pr, 0), 0), c: PALETTE[(i + 3) % PALETTE.length] })).filter(x => x.q > 0);
      const tot = by.reduce((a, x) => a + x.v, 0);
      out.push(card(title(T('🍩 Ventes par produit')), Chart.donut(by.map(x => ({ value: x.v, color: x.c })), F.usd(tot), TF('{0} vendues', by.reduce((a, x) => a + x.q, 0))),
        by.map(x => legend(x.c, T(x.p.name), TF('{0} · {1} vendue(s)', F.usd(x.v), x.q)))));
      const days = {}; ps.forEach(s => days[s.d] = (days[s.d] || 0) + S.saleTotal(s));
      const best = Object.entries(days).sort((a, b) => b[1] - a[1])[0];
      const nDays = Math.max(1, today - from + 1);
      out.push(card(title(T('⭐ En résumé')),
        legend('var(--accent)', T('Moyenne par jour'), F.usd(tot / nDays)),
        legend('var(--accent)', T('Bouteilles par jour'), F.num(Math.round(by.reduce((a, x) => a + x.q, 0) * 10 / nDays) / 10)),
        legend('var(--accent)', T('Vente moyenne'), F.usd(tot / ps.length)),
        best ? legend('var(--green)', T('Meilleur jour'), F.shortDay(+best[0]) + ' · ' + F.usd(best[1])) : null));
    }
    const exp = S.d.biz.moves.filter(m => !m.w && m.d >= from);
    if (exp.length) {
      const by = {}; exp.forEach(m => by[m.l] = (by[m.l] || 0) + m.a);
      out.push(card(title(T("💸 Dépenses de l'entreprise")), Object.entries(by).sort((a, b) => b[1] - a[1]).map(([l, v]) => legend('var(--red)', T(l), F.usd(v)))));
    }
    return out;
  },

  // ================================================================== COMPTES
  accounts() {
    const total = S.d.accounts.reduce((a, x) => a + S.accountBalance(x.id), 0), ym = D.ym(D.today());
    const out = [card(h('div', { class: 'muted small' }, T('Total de tous mes comptes')), h('div', { class: 'hero accent' }, F.money(total)),
      h('div', { class: 'muted' }, '≈ ' + F.toUsd(total)),
      h('div', { class: 'grid2' }, h('button', { class: 'btn', onclick: () => Forms.transfer() }, T('⇄ Transfert')), h('button', { class: 'btn', onclick: () => Forms.sms() }, T('📩 Coller un SMS'))))];
    S.d.accounts.forEach(a => {
      const m = S.d.transactions.filter(t => t.acc === a.id && D.ym(t.d) === ym);
      const inn = m.filter(t => S.signed(t) > 0).reduce((x, t) => x + S.signed(t), 0), outt = -m.filter(t => S.signed(t) < 0).reduce((x, t) => x + S.signed(t), 0);
      const bal = S.accountBalance(a.id);
      out.push(h('button', { class: 'card clickable acc', onclick: () => Forms.account(a) },
        h('span', { class: 'acc-dot', style: `border-color:${ACC_COLORS[a.type]};background:${ACC_COLORS[a.type]}33` }, accEmoji(a.type)),
        h('span', { class: 'grow' }, h('b', null, S.accName(a)), h('small', null, TF('Ce mois : +{0} / −{1}', F.compact(inn), F.compact(outt)))),
        h('span', { class: 'right' }, h('b', { style: bal < 0 ? 'color:var(--red)' : '' }, F.money(bal)), h('small', null, '≈ ' + F.toUsd(bal)))));
    });
    const tr = [...S.d.transfers].sort((a, b) => b.d - a.d).slice(0, 10);
    if (tr.length) out.push(card(title(T('⇄ Derniers transferts')), tr.map(x => h('button', { class: 'row', onclick: () =>
      UI.confirm(T('Supprimer ce transfert ?'), T('Supprimer'), () => { S.remove('transfers', x); App.render(); UI.toast(T('Transfert supprimé'), T('ANNULER'), () => { S.upsert('transfers', x); App.render(); }); }) },
    h('span', { class: 'grow' }, h('b', null, `${S.accName(S.account(x.from))} → ${S.accName(S.account(x.to))}`), h('small', null, [F.shortDay(x.d), x.u > 0 ? '💵 ' + F.usd(x.u) : null, x.n].filter(Boolean).join(' · '))),
    h('span', { class: 'amt accent' }, F.money(x.a))))));
    out.push(card(title(T('📩 Importer un SMS Mobile Money')), h('p', { class: 'muted' },
      T("Sur iPhone : appui long sur le SMS → Copier, puis « Coller un SMS » ici. L'appli reconnaît l'opérateur, le montant ($ ou FC), les frais, reçu/envoyé/retrait/dépôt — vous vérifiez avant d'enregistrer."))));
    return out;
  },

  // ================================================================== CONVERTISSEUR
  convert() {
    const cur = S.d.currency;
    const usd = UI.number(null, { placeholder: T('Dollars ($)') }), loc = UI.number(null, { placeholder: TF('Francs congolais ({0})', cur) });
    usd.addEventListener('input', () => { const v = F.parse(usd.value); loc.value = v == null ? '' : F.plain(v * S.d.rate); });
    loc.addEventListener('input', () => { const v = F.parse(loc.value); usd.value = v == null ? '' : F.plain(v / S.d.rate); });
    const today = D.today(), m = S.totals(S.inMonth(D.ym(today)));
    return [card(h('div', { class: 'muted small' }, T('Taux utilisé')), h('div', { class: 'hero accent' }, `1 $ = ${F.num(S.d.rate)} ${cur}`),
      h('p', { class: 'muted small' }, S.d.rateDate >= 0 ? T('Mis à jour le ') + F.day(S.d.rateDate) : T('Taux par défaut — modifiez-le selon le marché')),
      h('div', { class: 'grid2' }, h('button', { class: 'btn', onclick: () => Forms.rate() }, T('✏️ Modifier le taux')),
        h('button', { class: 'btn', onclick: () => App.fetchRate() }, T('🌐 Taux du jour sur internet')))),
    card(title(T('🧮 Convertir')), UI.field(T('En dollars'), usd), h('div', { class: 'center accent big' }, '⇅'), UI.field(TF('En {0}', cur), loc)),
    card(title(T('📋 Tableau rapide')), [1, 5, 10, 20, 50, 100, 500, 1000].map(d => h('button', { class: 'row', onclick: () => { usd.value = d; usd.dispatchEvent(new Event('input')); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
      h('b', { class: 'grow' }, F.usd(d)), h('span', { class: 'accent' }, F.money(d * S.d.rate))))),
    card(title(T('💵 Mon argent en dollars')), legend('var(--accent)', T('Argent disponible'), F.toUsd(S.balanceAt(today))),
      legend('var(--blue)', T('Épargne accumulée'), F.toUsd(S.savingsAt(today))), legend('var(--green)', T('Revenus ce mois'), F.toUsd(m.REVENU)),
      legend('var(--red)', T('Dépenses ce mois'), F.toUsd(m.DEPENSE)))];
  },

  // ================================================================== PLANNING
  plan() {
    const st = App.state, day = st.planDay, today = D.today();
    const tasks = S.d.tasks.filter(t => t.d === day).sort((a, b) => (a.h || '99').localeCompare(b.h || '99') || a.id - b.id);
    const done = tasks.filter(t => t.ok).length;
    const out = [nav(F.day(day), () => { st.planDay--; App.render(); }, () => { st.planDay++; App.render(); }, () => { st.planDay = today; App.render(); })];
    if (day !== today) out.push(h('button', { class: 'link center', onclick: () => { st.planDay = today; App.render(); } }, T("↩ Revenir à aujourd'hui")));
    out.push(card(h('b', null, tasks.length ? TF('{0} / {1} tâches faites', done, tasks.length) : T('Aucune tâche prévue')),
      bar(tasks.length ? done / tasks.length : 0, 'var(--accent)'), tasks.length && done === tasks.length ? h('p', { class: 'gold' }, T('🎉 Bravo, journée terminée !')) : null));
    out.push(card(tasks.length ? tasks.map(t => h('div', { class: 'task' + (t.ok ? ' done' : '') },
      h('label', { class: 'check grow' }, h('input', { type: 'checkbox', checked: t.ok, onchange: e => { t.ok = e.target.checked; S.save(); App.render(); } }),
        (t.h ? t.h + '  ·  ' : '') + t.t),
      h('button', { class: 'icon-btn', 'aria-label': T('Modifier'), onclick: () => Forms.task(t, day) }, '✏️')))
      : h('p', { class: 'muted' }, T('Planifiez votre journée : appuyez sur « Tâche » pour ajouter ce que vous devez faire (cours, courses, rendez-vous…).'))));
    const late = tasks.filter(t => !t.ok);
    if (late.length && day <= today) out.push(h('button', { class: 'btn', onclick: () => { late.forEach(t => t.d = day + 1); S.save(); App.render(); } },
      TF('➡ Reporter les {0} tâche(s) non faite(s) à demain', late.length)));
    return out;
  },

  // ================================================================== VISITES
  visits() {
    const st = App.state, ym = st.visitMonth || D.ym(st.visitDay), today = D.today();
    const first = D.ymFirst(ym), startCell = first - D.dow(first);
    const counts = {}; S.d.visits.forEach(v => counts[v.d] = (counts[v.d] || 0) + 1);
    const wd = S.d.lang === 'en' ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
    const cal = h('div', { class: 'cal' }, wd.map(w => h('span', { class: 'cal-h' }, w)),
      Array.from({ length: 42 }, (_, i) => { const d = startCell + i, inM = D.ym(d) === ym;
        return h('button', { class: 'cal-d' + (inM ? '' : ' out') + (d === today ? ' today' : '') + (d === st.visitDay ? ' sel' : ''),
          'aria-label': F.day(d), onclick: () => { st.visitDay = d; st.visitMonth = D.ym(d); App.render(); } },
        String(D.ymd(d).d), counts[d] ? h('i', null, '•'.repeat(Math.min(3, counts[d]))) : null); }));
    const out = [nav(F.month(ym), () => { st.visitMonth = D.ymAdd(ym, -1); App.render(); }, () => { st.visitMonth = D.ymAdd(ym, 1); App.render(); },
      () => { st.visitDay = today; st.visitMonth = D.ym(today); App.render(); }), card(cal)];
    const day = S.d.visits.filter(v => v.d === st.visitDay).sort((a, b) => (a.h || '99').localeCompare(b.h || '99'));
    const vRow = (v, sd) => h('button', { class: 'row', onclick: () => Forms.visit(v, v.d) }, h('b', { class: 'gold', style: 'width:56px' }, v.h || '—'),
      h('span', { class: 'grow' }, h('b', null, v.f), [sd ? F.shortDay(v.d) : null, v.n].filter(Boolean).length ? h('small', null, [sd ? F.shortDay(v.d) : null, v.n].filter(Boolean).join(' · ')) : null));
    out.push(card(title('🏡 ' + F.day(st.visitDay)), day.length ? day.map(v => vRow(v)) : h('p', { class: 'muted' }, T('Aucune visite ce jour-là. Appuyez sur « Visite » pour en ajouter une.'))));
    const next = S.d.visits.filter(v => v.d >= today).sort((a, b) => a.d - b.d || (a.h || '').localeCompare(b.h || '')).slice(0, 8);
    if (next.length) out.push(card(title(T('⏭ Prochaines visites')), next.map(v => vRow(v, true))));
    return out;
  },

  // ================================================================== SAUVEGARDE
  backup() {
    const lb = S.d.lastBackup;
    return [card(h('p', null, T('Vos données ne sont que dans ce téléphone. Faites une sauvegarde de temps en temps (sur Google Drive, WhatsApp à vous-même, carte SD…) pour ne rien perdre si vous changez de téléphone.')),
      h('p', { class: lb < 0 ? 'gold' : 'green' }, lb < 0 ? T("⚠️ Aucune sauvegarde faite pour l'instant") : TF('✅ Dernière sauvegarde : {0}', F.day(lb)))),
    card(h('button', { class: 'btn primary', onclick: () => App.exportJson() }, T('💾 Sauvegarder toutes mes données')),
      h('button', { class: 'btn', onclick: () => App.importJson() }, T('📂 Restaurer une sauvegarde')),
      h('button', { class: 'btn', onclick: () => App.exportCsv() }, T('📊 Exporter mes opérations pour Excel (CSV)'))),
    card(title(T('📲 Passer de l\'appli Android à l\'iPhone')), h('p', { class: 'muted' },
      T("Sur Android : menu ⋮ > Sauvegarde > « Sauvegarder toutes mes données », envoyez-vous le fichier (WhatsApp, e-mail…). Sur l'iPhone : ouvrez ici « Restaurer une sauvegarde » et choisissez ce fichier. Votre compte et votre mot de passe sont repris.")))];
  },

  // ================================================================== PLUS
  more() {
    const item = (emo, label, fn) => h('button', { class: 'row menu', onclick: fn }, h('span', { class: 'emo' }, emo), h('span', { class: 'grow' }, label), h('span', { class: 'muted' }, '›'));
    const who = Cloud.signedIn ? [(S.d.profile && S.d.profile.name) || '', Cloud.displayLogin(Cloud.session.email)] : [S.d.account ? S.d.account.name : '', S.d.account ? S.d.account.login : ''];
    return [h('button', { class: 'card clickable', onclick: () => Cloud.signedIn && App.syncInfo() }, h('b', null, (Cloud.signedIn ? '☁️ ' : '👤 ') + who[0]), h('small', { class: 'muted block' }, who[1])),
      card(item('📱', T('Mes comptes / Mobile Money'), () => App.go('accounts')), item('📩', T('Importer un SMS Mobile Money'), () => Forms.sms()),
        item('💱', T('Dollar ⇄ Franc congolais'), () => App.go('convert')), item('✅', T('Planning de la journée'), () => App.go('plan')),
        item('🏡', T('Visites des amis'), () => App.go('visits'))),
      card(item('💾', T('Sauvegarde et export'), () => App.go('backup')), item('⚙', T('Paramètres'), () => Forms.settings()),
        item('📲', T("Installer l'appli sur l'écran d'accueil"), () => App.installHelp()),
        item('🔒', T('Changer le mot de passe'), () => App.changePassword()), item('🚪', T('Se déconnecter'), () => Cloud.signedIn ? Sync.signOut() : (Auth.loggedIn = false, location.reload()))),
      card(h('p', { class: 'muted small' }, Cloud.signedIn ? T('HVN GESTION — version web. Vos données sont dans votre compte en ligne (Firebase) et sur ce téléphone ; vous seul y avez accès.')
        : T("HVN GESTION — version web. Vos données restent dans ce navigateur, sur ce téléphone. Rien n'est envoyé sur internet.")),
        h('p', { class: 'muted small' }, T("Le Trading Premium n'existe que dans l'appli Android pour l'instant.")))];
  }
};

/* HVN GESTION — outils d'affichage : éléments, formats, fenêtres, graphiques SVG. */
'use strict';

/** Crée un élément : h('div', {class: 'card', onclick: f}, enfant1, 'texte', …) */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- Formats
const F = {
  num(v) {
    const r = Math.round(v * 100) / 100;
    const [i, d] = Math.abs(r).toFixed(2).split('.');
    const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const dec = d === '00' ? '' : ',' + d.replace(/0$/, '');
    return (r < 0 ? '−' : '') + g + dec;
  },
  plain(v) { return v == null || v === '' ? '' : String(Math.round(v * 100) / 100); },
  money(v) { return F.num(v) + ' ' + S.d.currency; },
  usd(v) { return F.num(v) + ' $'; },
  signed(v) { return (v > 0 ? '+' : v < 0 ? '−' : '') + F.money(Math.abs(v)); },
  signedUsd(v) { return (v > 0 ? '+' : v < 0 ? '−' : '') + F.usd(Math.abs(v)); },
  toUsd(v) { return F.usd(v / S.d.rate); },
  compact(v) {
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e6) return s + (a / 1e6).toFixed(1).replace('.', ',') + 'M';
    if (a >= 1e4) return s + Math.round(a / 1e3) + 'k';
    if (a >= 1e3) return s + (a / 1e3).toFixed(1).replace('.', ',') + 'k';
    return s + Math.round(a);
  },
  loc() { return S.d.lang === 'en' ? 'en-GB' : 'fr-FR'; },
  _d(e, o) { return new Intl.DateTimeFormat(F.loc(), Object.assign({ timeZone: 'UTC' }, o)).format(new Date(e * 86400000)); },
  cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); },
  day(e) { return F.cap(F._d(e, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })); },
  shortDay(e) { return F.cap(F._d(e, { weekday: 'short', day: 'numeric', month: 'short' })); },
  dateYear(e) { return F._d(e, { day: 'numeric', month: 'short', year: 'numeric' }); },
  month(ym) { return F.cap(F._d(D.ymFirst(ym), { month: 'long', year: 'numeric' })); },
  shortMonth(ym) { return F._d(D.ymFirst(ym), { month: 'short', year: '2-digit' }); },
  parse(s) { if (s == null) return null; const v = parseFloat(String(s).replace(/[\s ]/g, '').replace(',', '.')); return isNaN(v) ? null : v; }
};

// ---------------------------------------------------------------- Messages et fenêtres
const UI = {
  toast(msg, action, onAction) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = h('div', { class: 'toast', role: 'status' }, h('span', null, msg),
      action ? h('button', { class: 'toast-btn', onclick: () => { t.remove(); onAction(); } }, action) : null);
    document.body.append(t);
    setTimeout(() => t.remove(), action ? 6000 : 3500);
  },

  /** Fenêtre (feuille du bas). buttons : [{label, kind: 'primary'|'danger'|'', onClick}] — onClick renvoie false pour garder la fenêtre. */
  sheet({ title, body, buttons = [] }) {
    const close = () => { back.remove(); document.body.classList.remove('noscroll'); };
    const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'icon-btn', 'aria-label': T('Fermer'), onclick: close }, '✕')),
      h('div', { class: 'sheet-body' }, body),
      buttons.length ? h('div', { class: 'sheet-foot' }, buttons.map(b =>
        h('button', { class: 'btn ' + (b.kind || ''), onclick: async () => { if ((await b.onClick?.()) !== false) close(); } }, b.label))) : null);
    const back = h('div', { class: 'backdrop', onclick: e => { if (e.target === back) close(); } }, sheet);
    document.body.append(back); document.body.classList.add('noscroll');
    const first = sheet.querySelector('input:not([type=hidden]),select,textarea'); if (first && !first.value) setTimeout(() => first.focus(), 50);
    return close;
  },

  confirm(message, okLabel, onOk) {
    UI.sheet({ title: T('Confirmer'), body: h('p', null, message), buttons: [
      { label: T('Annuler') }, { label: okLabel, kind: 'danger', onClick: onOk }] });
  },

  // ---------- Champs de formulaire
  field(label, input, hint) {
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('small', { class: 'hint' }, hint) : null);
  },
  input(value, attrs = {}) { return h('input', Object.assign({ value: value ?? '', type: 'text', autocomplete: 'off' }, attrs)); },
  number(value, attrs = {}) { return h('input', Object.assign({ value: F.plain(value), type: 'text', inputmode: 'decimal', autocomplete: 'off' }, attrs)); },
  date(e) { return h('input', { type: 'date', value: D.iso(e) }); },
  select(options, value) {
    return h('select', null, options.map(o => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label)));
  },
  /** Boutons à choix unique. options : [{value, label}] */
  chips(options, value, onChange) {
    const wrap = h('div', { class: 'chips', role: 'radiogroup' });
    let cur = value;
    const draw = () => {
      wrap.replaceChildren(...options.map(o => h('button', {
        type: 'button', class: 'chip' + (o.value === cur ? ' on' : ''), role: 'radio', 'aria-checked': String(o.value === cur),
        onclick: () => { cur = o.value; draw(); onChange && onChange(cur); }
      }, o.label)));
    };
    draw();
    wrap.getValue = () => cur;
    return wrap;
  },
  /** Montant avec choix FC / $ et conversion au taux du jour. */
  money(existingLocal, existingUsd) {
    let usd = existingUsd > 0;
    const inp = UI.number(usd ? existingUsd : existingLocal, { placeholder: '0' });
    const conv = h('div', { class: 'conv' });
    const upd = () => {
      const v = F.parse(inp.value);
      inp.placeholder = usd ? T('Montant en dollars ($)') : TF('Montant ({0})', S.d.currency);
      conv.textContent = v == null ? TF('1 $ = {0} {1}', F.num(S.d.rate), S.d.currency) : usd ? '= ' + F.money(v * S.d.rate) : '≈ ' + F.toUsd(v);
    };
    const cur = UI.chips([{ value: false, label: S.d.currency }, { value: true, label: '$ Dollar' }], usd, v => {
      const x = F.parse(inp.value);
      if (x != null && v !== usd) inp.value = F.plain(v ? x / S.d.rate : x * S.d.rate);
      usd = v; upd();
    });
    inp.addEventListener('input', upd); upd();
    const el = h('div', { class: 'money' }, cur, inp, conv);
    el.isUsd = () => usd;
    el.typed = () => { const v = F.parse(inp.value); return v != null && v > 0 ? v : null; };
    el.local = () => {
      const v = el.typed(); if (v == null) return null;
      if (!usd) return v;
      if (existingUsd > 0 && v === existingUsd && existingLocal != null) return existingLocal;
      return v * S.d.rate;
    };
    el.usd = () => usd ? (el.typed() || 0) : 0;
    el.input = inp;
    return el;
  },
  err(input, msg) {
    input.classList.add('bad'); input.focus();
    UI.toast(msg);
    input.addEventListener('input', () => input.classList.remove('bad'), { once: true });
    return false;
  }
};

// ---------------------------------------------------------------- Graphiques (SVG)
const Chart = {
  W: 340, H: 190, L: 6, R: 44, T: 12, B: 22,
  frame(min, max, zero = true) {
    let lo = min, hi = max;
    if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const y = v => Chart.T + (hi - v) / (hi - lo) * (Chart.H - Chart.T - Chart.B);
    return { lo, hi, y };
  },
  grid(f) {
    let s = '';
    const r = Chart.W - Chart.R;
    for (let i = 0; i <= 4; i++) {
      const v = f.lo + (f.hi - f.lo) * i / 4, yy = f.y(v);
      s += `<line x1="${Chart.L}" x2="${r}" y1="${yy}" y2="${yy}" class="grid"/><text x="${r + 4}" y="${yy + 3}" class="ax">${esc(F.compact(v))}</text>`;
    }
    if (f.lo < 0 && f.hi > 0) s += `<line x1="${Chart.L}" x2="${r}" y1="${f.y(0)}" y2="${f.y(0)}" class="zero"/>`;
    return s;
  },
  xlabels(labels) {
    const w = Chart.W - Chart.R - Chart.L, slot = w / labels.length;
    const step = Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor(w / 40))));
    return labels.map((l, i) => (labels.length - 1 - i) % step === 0
      ? `<text x="${Chart.L + slot * (i + 0.5)}" y="${Chart.H - 6}" class="ax" text-anchor="middle">${esc(l)}</text>` : '').join('');
  },
  svg(inner, label) {
    return h('div', { class: 'chart', role: 'img', 'aria-label': label || '', html:
      `<svg viewBox="0 0 ${Chart.W} ${Chart.H}" preserveAspectRatio="none">${inner}</svg>` });
  },
  empty() { return h('div', { class: 'chart empty' }, T('Pas encore de données')); },

  line(values, labels, color, label) {
    if (!values.length || values.every(v => v === 0)) return Chart.empty();
    const f = Chart.frame(Math.min(...values), Math.max(...values));
    const w = Chart.W - Chart.R - Chart.L, slot = w / values.length;
    const pts = values.map((v, i) => [Chart.L + slot * (i + 0.5), f.y(v)]);
    const path = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const base = Chart.H - Chart.B;
    const id = 'g' + Math.random().toString(36).slice(2, 8);
    const last = pts[pts.length - 1];
    return Chart.svg(`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>`
      + Chart.grid(f)
      + `<path d="${path} L${last[0]} ${base} L${pts[0][0]} ${base} Z" fill="url(#${id})"/>`
      + `<path d="${path}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`
      + `<circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="${color}"/>`
      + Chart.xlabels(labels), label);
  },

  bars(groups, labels, colors, label) {
    const all = groups.flat();
    if (!all.length || all.every(v => v === 0)) return Chart.empty();
    const f = Chart.frame(Math.min(...all), Math.max(...all));
    const w = Chart.W - Chart.R - Chart.L, slot = w / groups.length, gw = slot * 0.72, bw = gw / groups[0].length;
    let s = Chart.grid(f);
    groups.forEach((g, i) => g.forEach((v, j) => {
      const x = Chart.L + slot * i + (slot - gw) / 2 + bw * j, y0 = f.y(0), y1 = f.y(v);
      s += `<rect x="${(x + 0.6).toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${Math.max(0.8, bw - 1.2).toFixed(1)}" height="${Math.abs(y1 - y0).toFixed(1)}" rx="1.5" fill="${colors[j]}"/>`;
    }));
    return Chart.svg(s + Chart.xlabels(labels), label);
  },

  candles(cs, label) {
    if (!cs.length || cs.every(c => c.hi === 0 && c.lo === 0)) return Chart.empty();
    const f = Chart.frame(Math.min(...cs.map(c => c.lo)), Math.max(...cs.map(c => c.hi)));
    const w = Chart.W - Chart.R - Chart.L, slot = w / cs.length, bw = Math.min(slot * 0.6, 22);
    let s = Chart.grid(f);
    cs.forEach((c, i) => {
      const x = Chart.L + slot * (i + 0.5), col = c.close >= c.open ? 'var(--green)' : 'var(--red)';
      let top = f.y(Math.max(c.open, c.close)), bot = f.y(Math.min(c.open, c.close));
      if (bot - top < 2) { top -= 1; bot += 1; }
      s += `<line x1="${x}" x2="${x}" y1="${f.y(c.hi)}" y2="${f.y(c.lo)}" stroke="${col}" stroke-width="1.5"/><rect x="${x - bw / 2}" y="${top}" width="${bw}" height="${bot - top}" fill="${col}"/>`;
    });
    return Chart.svg(s + Chart.xlabels(cs.map(c => c.label)), label);
  },

  /** Anneau. slices : [{value, color, label}] */
  donut(slices, center, sub) {
    const total = slices.reduce((a, x) => a + x.value, 0);
    const R = 70, C = 2 * Math.PI * R;
    let off = 0, arcs = '';
    if (total > 0) slices.forEach(x => {
      const len = x.value / total * C;
      arcs += `<circle r="${R}" cx="100" cy="100" fill="none" stroke="${x.color}" stroke-width="26" stroke-dasharray="${Math.max(0, len - 1.5)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 100 100)"/>`;
      off += len;
    });
    else arcs = `<circle r="${R}" cx="100" cy="100" fill="none" stroke="var(--grid)" stroke-width="26"/>`;
    return h('div', { class: 'donut', role: 'img', 'aria-label': center, html:
      `<svg viewBox="0 0 200 200">${arcs}<text x="100" y="100" text-anchor="middle" class="d-c">${esc(center)}</text><text x="100" y="122" text-anchor="middle" class="d-s">${esc(sub || '')}</text></svg>` });
  }
};

const PALETTE = ['#EF5350', '#FFA726', '#FFCA28', '#66BB6A', '#26A69A', '#42A5F5', '#5C6BC0', '#AB47BC', '#EC407A', '#8D6E63', '#78909C'];

/** Ligne de légende : pastille, nom, valeur. */
function legend(color, name, value) {
  return h('div', { class: 'legend' }, h('span', { class: 'dot', style: `background:${color}` }), h('span', { class: 'grow' }, name), h('span', { class: 'muted' }, value));
}
/** Barre de progression. */
function bar(ratio, color) {
  return h('div', { class: 'bar' }, h('div', { style: `width:${Math.max(2, Math.min(100, Math.abs(ratio) * 100))}%;background:${color}` }));
}

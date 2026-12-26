// All outside text goes in through textContent (function h), never as HTML.
export const main = document.getElementById('main');

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false));
  return el;
}

export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch('/api' + path, opts.body ? { ...opts, method: 'POST', headers: { 'content-type': 'application/json', ...opts.headers }, body: JSON.stringify(opts.body) } : opts);
  } catch { throw new Error('Can’t reach the site. Check your internet connection.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something failed. Try again.'), { status: res.status });
  return data;
}

/* Formatting */
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
export const money = v => '$' + (Number.isInteger(v) ? v : v.toFixed(2)); // prices we charge
export const usd = v => v == null ? '–' : '$' + (Math.abs(v) < 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 2 : 0 }) : compact.format(v));
export const count = v => v == null ? '–' : v < 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : compact.format(v);
// 0.0000020184 becomes 0.0₅2018: the small digit is the number of zeros left out.
function priceParts(v) {
  if (v == null) return ['–'];
  if (v >= 1) return ['$' + v.toLocaleString('en-US', { maximumFractionDigits: v < 100 ? 4 : 2 })];
  if (v <= 0) return ['$0'];
  const zeros = Math.max(0, -Math.floor(Math.log10(v)) - 1);
  if (zeros < 4) return ['$' + v.toLocaleString('en-US', { maximumSignificantDigits: 4 })];
  return ['$0.0', zeros, v.toExponential(3).slice(0, 5).replace('.', '')];
}
export const price = v => { const p = priceParts(v); return p.length === 1 ? p[0] : h('span', { title: '$' + v.toFixed(Math.min(20, p[1] + 5)) }, p[0], h('sub', { class: 'z' }, p[1]), p[2]); };
export const priceText = v => { const p = priceParts(Math.abs(v)); return p.length === 1 ? p[0] : p[0] + String(p[1]).replace(/\d/g, d => '₀₁₂₃₄₅₆₇₈₉'[d]) + p[2]; };
export const pct = v => v == null ? h('span', { class: 'muted' }, '–') : h('span', { class: v > 0 ? 'up' : v < 0 ? 'down' : 'muted' }, (v > 0 ? '+' : '') + (Math.abs(v) >= 1000 ? compact.format(v) : v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 100 ? 1 : 0 })) + '%');
export function age(date) {
  const s = Math.max(0, (Date.now() - new Date(date)) / 1000);
  if (s < 60) return Math.floor(s) + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 86400 * 60) return Math.floor(s / 86400) + 'd';
  return s < 86400 * 730 ? Math.floor(s / 2592000) + 'mo' : Math.floor(s / 31536000) + 'y';
}
export const short = a => a.slice(0, 4) + '…' + a.slice(-4);
export const cap = p => p.mcap || p.fdv;

export function avatar(src, sym, size = '') {
  const letter = () => h('span', { class: 'avatar ' + size, 'aria-hidden': 'true' }, [...(sym || '?').replace('$', '')][0]?.toUpperCase() ?? '?');
  const list = [src].flat().filter(Boolean);
  if (!list.length) return letter();
  const img = h('img', { class: 'avatar ' + size, src: list.shift(), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => { if (list.length) img.src = list.shift(); else img.replaceWith(letter()); });
  return img;
}
export const paidTag = () => h('span', { class: 'tag', title: 'Someone paid for this token’s profile' }, 'DEX paid');
export const ext = (href, text, cls = 'btn') => h('a', { class: cls, href, target: '_blank', rel: 'noopener nofollow ugc' }, text);
export function copyBtn(text, label = 'Copy') {
  const b = h('button', { type: 'button', class: 'btn' }, label);
  b.onclick = async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Copy it manually'; } setTimeout(() => b.textContent = label, 1500); };
  return b;
}

/* State and routes */
export let cfg, profiles = new Map();
let stop = [], router = () => {};
export const onLeave = (...fns) => stop.push(...fns);
export const setConfig = v => { cfg = v; };
export const setRouter = fn => { router = fn; };
export function route() { stop.forEach(f => f()); stop = []; document.title = cfg.siteName; router(); }
export const every = (ms, fn) => { const t = setInterval(() => document.hidden || fn(), ms); stop.push(() => clearInterval(t)); };
export const net = id => cfg.networks.find(n => n.id === id);
export const profileOf = p => profiles.get(p.net + p.base.address);
export async function loadProfiles() { try { profiles = new Map((await api('/profiles')).map(p => [p.net + p.token, p])); } catch { /* keep the previous ones */ } }

export function go(path, replace) { history[replace ? 'replaceState' : 'pushState'](null, '', path); route(); scrollTo(0, 0); }
/* Saved coins live in this browser only */
const SAVED = 'pumdex:saved';
const readSaved = () => { try { return JSON.parse(localStorage.getItem(SAVED)).filter(x => /^[a-z]+:\w{30,70}$/.test(x)).slice(0, 60); } catch { return []; } };
export const saved = new Set(readSaved());
export function starBtn(p, text) {
  const id = `${p.net}:${p.address}`, b = h('button', { type: 'button', class: text ? 'btn' : 'star', title: 'Save this coin' });
  const paint = () => { const on = saved.has(id); b.setAttribute('aria-pressed', String(on)); b.textContent = (on ? '★' : '☆') + (text ? (on ? ' Saved' : ' Save') : ''); if (!text) b.setAttribute('aria-label', `Save ${p.base.symbol}`); };
  b.onclick = () => {
    if (!saved.delete(id)) { if (saved.size >= 60) { b.title = 'You can save up to 60 coins'; return; } saved.add(id); }
    try { localStorage.setItem(SAVED, JSON.stringify([...saved])); } catch { /* kept for this visit */ }
    paint(); dispatchEvent(new Event('saved'));
  };
  paint(); return b;
}
/* Shared pieces */
export function tabs(cls, options, current, pick, label) {
  const el = h('div', { class: 'tabs ' + cls, role: 'group', 'aria-label': label }, Object.entries(options).map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === current), onclick: e => {
    for (const b of el.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    pick(k);
  } }, t)));
  return el;
}

export function tokenCell(p, link = true) {
  const pr = profileOf(p);
  return h(link ? 'a' : 'span', { class: 'tok', ...(link && { href: `/${p.net}/${p.address}`, 'data-link': true }) }, h('span', { class: 'face' }, avatar(pr?.logo ?? p.base.image, p.base.symbol), h('i', { class: 'on ' + p.net })),
    h('span', {}, h('b', {}, p.base.symbol), pr && paidTag(), h('span', { class: 'sub' }, `${p.base.name} on ${net(p.net).name}`)));
}

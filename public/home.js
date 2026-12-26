import { main, cfg, profiles, h, api, usd, price, pct, age, cap, avatar, every, profileOf, loadProfiles, go, tabs, tokenCell, onLeave, saved, starBtn } from './core.js';

import { intro } from './intro.js';

/* Home */
const MAJORS = new Set('SOL WSOL ETH WETH BNB WBNB BTC WBTC CBBTC BTCB USDC USDT USD1 DAI USDE USDS FDUSD PYUSD BUSD USDBC EURC FRAX STETH WSTETH CBETH RETH WEETH JITOSOL MSOL BSOL JUPSOL BNSOL JLP LINK UNI AAVE CAKE JUP RAY AERO ZEC XRP ADA LTC DOT AVAX TRX TON SUI HYPE'.split(' '));
const BASE = { liq: 0, vol: 0, age: 0, meme: true, paid: false };
export const S = { net: 'all', view: 'trending', tf: 'h24', saved: false, sort: null, dir: -1, ...BASE };
export const VIEWS = { trending: 'Trending', new: 'New', gainers: 'Gainers', losers: 'Losers', volume: 'Volume', pump: 'Pump.fun live' };
const TF = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' };
const MOVERS_MIN = 5000; // below this liquidity, a single trade makes a "gainer"

// key, label, value (sorting and change detection), cell, class
const cols = tf => [
  ['price', 'Price', p => p.price, p => price(p.price)],
  ['change', `Change ${TF[tf]}`, p => p.change[tf], p => pct(p.change[tf])],
  ['cap', 'Market cap', cap, p => usd(cap(p)), 'hide-s'],
  ['vol', `Volume ${TF[tf]}`, p => p.volume[tf], p => usd(p.volume[tf]), 'hide-s'],
  ['liq', 'Liquidity', p => p.liquidity, p => usd(p.liquidity), 'hide-m'],
  ['age', 'Age', p => Date.parse(p.createdAt), p => age(p.createdAt), 'hide-m'],
];

// Lists already seen show at once while fresh data loads. The last default list survives a reload.
const lists = new Map(), KEEP = 'pumdex:list';
try { const x = JSON.parse(localStorage.getItem(KEEP)); if (Date.now() - x.updatedAt < 15 * 60000) lists.set(x.url, x); } catch { /* nothing kept */ }
const source = () => {
  if (S.saved) return saved.size ? `/pools?ids=${[...saved].sort().join(',')}` : null;
  return `/pools?net=${S.net}&view=${S.view === 'gainers' || S.view === 'losers' ? 'movers' : S.view}`;
};
async function fetchList(url) {
  const d = await api(url); lists.set(url, d);
  if (lists.size > 24) lists.delete(lists.keys().next().value);
  if (url === '/pools?net=all&view=trending') try { localStorage.setItem(KEEP, JSON.stringify({ ...d, url })); } catch { /* storage is off */ }
  return d;
}
// Called before the settings arrive, so the list and the settings load side by side.
let early = null;
export const warm = () => { const p = fetchList(source()); p.catch(() => {}); early = p; };

export function home() {
  let url, data = null, error = null, run = 0, C = cols(S.tf), rows = new Map();
  const table = h('div', { class: 'scroll' }), stamp = h('p', { class: 'stamp', role: 'status' }), paid = h('div', { class: 'paid' }), slot = h('div', { class: 'hero-search' });
  const form = document.getElementById('search'), place = document.getElementById('search-slot');
  slot.append(form); onLeave(() => place.append(form));

  const views = tabs('views', VIEWS, S.saved ? null : S.view, v => { if (v === 'pump') return go('/pump'); S.view = v; S.saved = false; S.sort = null; star(); load(); }, 'List');
  const frames = tabs('frames', TF, S.tf, v => { setTf(v); draw(); }, 'Period');
  function setTf(v) { S.tf = v; C = cols(v); rows = new Map(); Object.keys(TF).forEach((k, i) => frames.children[i].setAttribute('aria-pressed', String(k === v))); }
  const mine = h('button', { type: 'button', class: 'pill', onclick: () => { S.saved = !S.saved; S.sort = null; star(); load(); } });
  function star() { mine.setAttribute('aria-pressed', String(S.saved)); mine.textContent = saved.size ? `★ Saved ${saved.size}` : '☆ Saved';
    [...views.children].forEach((b, i) => b.setAttribute('aria-pressed', String(!S.saved && Object.keys(VIEWS)[i] === S.view))); }
  const chain = h('select', { class: 'pill', 'aria-label': 'Network', onchange: e => { S.net = e.target.value; load(); } }, [['all', 'All chains'], ...cfg.networks.map(n => [n.id, n.name])].map(([v, t]) => h('option', { value: v, selected: S.net === v }, t)));

  const sum = h('summary', { class: 'pill' }), menu = h('details', { class: 'menu' }, sum, h('div', { class: 'sheet' })), sheet = menu.lastChild;
  const count = () => { const n = Object.keys(BASE).filter(k => S[k] !== BASE[k]).length; sum.textContent = n ? `Filters (${n})` : 'Filters'; };
  function filters() {
    const pick = (key, label, opts) => h('label', {}, label, h('select', { onchange: e => { S[key] = Number(e.target.value); count(); draw(); } }, opts.map(([v, t]) => h('option', { value: v, selected: S[key] === v }, t))));
    const check = (key, label) => h('label', {}, label, h('input', { type: 'checkbox', checked: S[key], onchange: e => { S[key] = e.target.checked; count(); draw(); } }));
    sheet.replaceChildren(pick('liq', 'Min liquidity', [[0, 'Any'], [1e4, '$10K'], [5e4, '$50K'], [25e4, '$250K']]), pick('vol', 'Min 24h volume', [[0, 'Any'], [1e4, '$10K'], [1e5, '$100K'], [1e6, '$1M']]),
      pick('age', 'Max age', [[0, 'Any'], [1, '1 hour'], [24, '1 day'], [168, '7 days']]), check('meme', 'Memecoins only'), check('paid', 'DEX paid only'),
      h('button', { type: 'button', class: 'btn', onclick: () => { Object.assign(S, BASE); filters(); draw(); } }, 'Reset filters'));
    count();
  }
  const outside = e => { if (menu.open && (e.key === 'Escape' || (e.type === 'click' && !menu.contains(e.target) && e.target.isConnected))) { menu.open = false; if (e.key) sum.focus(); } };
  document.addEventListener('click', outside); document.addEventListener('keydown', outside);
  onLeave(() => { document.removeEventListener('click', outside); document.removeEventListener('keydown', outside); });

  const opening = intro();
  main.replaceChildren(...(opening ? [opening] : []), h('div', { class: 'hero', id: 'coins' }, h('h1', {}, 'Memecoins, live'), slot), paid,
    h('section', { class: 'panel', 'aria-label': 'Memecoins' }, h('div', { class: 'bar' }, views, h('div', { class: 'tools' }, frames, mine, chain, menu)), table), stamp);

  function visible() {
    let list = data.pools;
    if (S.saved) list = list.filter(p => saved.has(`${p.net}:${p.address}`));
    else {
      const movers = S.view === 'gainers' ? 1 : S.view === 'losers' ? -1 : 0;
      list = list.filter(p => (!S.meme || !MAJORS.has(p.base.symbol.toUpperCase())) && (p.liquidity ?? 0) >= S.liq && (p.volume.h24 ?? 0) >= S.vol
        && (!S.age || Date.now() - Date.parse(p.createdAt) <= S.age * 36e5) && (!S.paid || profileOf(p)) && (!movers || (p.change[S.tf] * movers > 0 && p.liquidity >= MOVERS_MIN)));
      if (movers) list = list.toSorted((a, b) => (b.change[S.tf] - a.change[S.tf]) * movers);
      if (S.view === 'volume') list = list.toSorted((a, b) => (b.volume[S.tf] ?? 0) - (a.volume[S.tf] ?? 0));
    }
    const c = C.find(x => x[0] === S.sort);
    if (c) list = list.toSorted((a, b) => ((c[2](a) ?? -Infinity) - (c[2](b) ?? -Infinity)) * S.dir || 0);
    return list.slice(0, 100);
  }
  // Each row is built once; later only the cells whose value changed are touched.
  function row(p) {
    const key = p.net + p.address, logo = profileOf(p)?.logo ?? p.base.image; let r = rows.get(key);
    if (!r || r.logo !== logo) {
      const cells = C.map(c => h('td', { class: 'num ' + (c[4] ?? '') }));
      r = { logo, cells, was: [], el: h('tr', { class: 'row', 'data-to': `/${p.net}/${p.address}` }, h('td', {}, tokenCell(p)), cells, h('td', { class: 'end hide-s' }, starBtn(p))) };
      rows.set(key, r);
    }
    r.cells[0].classList.remove('flash');
    C.forEach((c, i) => {
      const v = c[0] === 'age' ? age(p.createdAt) : c[2](p), old = r.was[i];
      if (r.was.length > i && v === old) return;
      r.cells[i].replaceChildren(c[3](p) ?? ''); r.was[i] = v;
      if (c[0] === 'price' && old != null) { void r.cells[i].offsetWidth; r.cells[i].classList.add('flash'); }
    });
    return r.el;
  }
  const body = h('tbody', { onclick: e => { const tr = e.target.closest('tr'); if (tr && !e.target.closest('a,button')) go(tr.dataset.to); } });
  const say = (text, again) => table.replaceChildren(h('div', { class: 'empty' }, text, again && h('div', {}, h('button', { class: 'btn', onclick: () => load() }, 'Try again'))));
  function draw() {
    const pr = [...profiles.values()].filter(p => S.net === 'all' || p.net === S.net).slice(0, 12);
    paid.hidden = !pr.length;
    paid.replaceChildren(h('span', { class: 'tag' }, 'DEX paid'), ...pr.map(p => h('a', { href: `/${p.net}/t:${p.token}`, 'data-link': true }, avatar(p.logo, p.symbol, 's'), p.symbol)));
    if (S.saved && !saved.size) return say('Nothing saved yet. Click the star next to a coin to keep it here.');
    if (!data) return error ? say(error, true) : table.replaceChildren(h('div', { class: 'wait', role: 'status', 'aria-label': 'Loading coins' }, Array.from({ length: 10 }, () => h('i'))));
    const list = visible();
    if (!list.length) return say(S.saved ? 'Your saved coins have no data right now.' : 'No coins match. Loosen the filters or pick another period.');
    const els = list.map(row);
    if (els.length !== body.children.length || els.some((el, i) => body.children[i] !== el)) body.replaceChildren(...els);
    table.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Coin'), C.map(([k, t, , , cls]) => h('th', { scope: 'col', class: cls, 'aria-sort': S.sort === k ? (S.dir < 0 ? 'descending' : 'ascending') : null },
      h('button', { onclick: () => { if (S.sort === k) S.dir *= -1; else { S.sort = k; S.dir = -1; } draw(); } }, t, S.sort === k ? (S.dir < 0 ? ' ↓' : ' ↑') : ''))), h('th', { class: 'end hide-s' }, h('span', { class: 'skip' }, 'Save')))), body));
  }
  function tick() { stamp.textContent = data ? (error ? 'Not updating right now. ' : '') + `Updated ${age(data.updatedAt)} ago` + (data.missing.length ? `. No data from ${data.missing.join(', ')}` : '') : ''; }
  async function load() {
    const id = ++run, next = source();
    if (next !== url) { url = next; data = lists.get(url) ?? null; error = null; if (rows.size > 400) rows = new Map(); }
    draw(); tick();
    if (!url) return;
    const first = early; early = null;
    try { const [d] = await Promise.all([first ?? fetchList(url), first ? null : loadProfiles()]); if (id !== run) return; data = d; error = null; }
    catch (e) { if (id !== run) return; error = e.message; }
    draw(); tick();
  }
  const changed = () => { star(); if (S.saved) load(); }; addEventListener('saved', changed); onLeave(() => removeEventListener('saved', changed));
  filters(); star(); load(); every(30000, load); every(1000, tick);
}

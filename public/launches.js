import { main, cfg, profiles, h, api, count, age, short, avatar, paidTag, ext, copyBtn, every, net, loadProfiles, go, onLeave, tabs } from './core.js';
import { S, VIEWS } from './home.js';

/* Pump.fun launches */
export const seen = new Map(); // launches received in this visit, by contract
const remember = t => { seen.delete(t.mint); seen.set(t.mint, t); if (seen.size > 1500) seen.delete(seen.keys().next().value); };
export function pumpPage() {
  document.title = `Pump.fun launches | ${cfg.siteName}`;
  let items = new Map(), next = null, waiting = [], live = null, over = false, q = '', grad = false, run = 0, timer;
  const grid = h('div', { class: 'grid', onpointerenter: e => { over = e.pointerType === 'mouse'; }, onpointerleave: () => { over = false; flush(); } });
  const stamp = h('span', { class: 'stamp', role: 'status' }), more = h('button', { class: 'btn', hidden: true, onclick: () => load(false) }, 'Load more'), empty = h('p', { class: 'empty', hidden: true });
  const fresh = h('button', { class: 'fresh', hidden: true, onclick: () => { scrollTo(0, 0); over = false; flush(true); } });
  const box = h('input', { type: 'search', placeholder: 'Filter launches', 'aria-label': 'Filter launches by name, symbol or contract', oninput: () => { clearTimeout(timer); timer = setTimeout(() => { q = box.value.trim(); load(true); }, 350); } });
  main.replaceChildren(h('div', { class: 'hero' }, h('h1', {}, 'Launching on Pump.fun now')), h('div', { class: 'bar' }, tabs('views', VIEWS, 'pump', v => { if (v === 'pump') return; S.view = v; S.saved = false; S.sort = null; go('/'); }, 'List')),
    h('div', { class: 'filters' }, box, h('label', {}, h('input', { type: 'checkbox', onchange: e => { grad = e.target.checked; load(true); } }), 'Graduated only'), stamp), fresh, grid, empty, more);

  const photoBox = t => { const pr = profiles.get('solana' + t.mint); return h('span', { class: 'photo' }, avatar(pr?.logo ?? t.image, t.symbol, 'photo-img'), pr && paidTag()); };
  function tile(t) {
    const time = h('span', {}, age(t.createdAt)), el = h('a', { class: 'tile', href: `/solana/t:${t.mint}`, 'data-link': true }, photoBox(t), h('b', {}, t.symbol), h('span', { class: 'sub' }, t.name),
      h('span', { class: 'sub num' }, time, t.mcapSol && `, launched at ${count(t.mcapSol)} SOL`), t.graduated && h('span', { class: 'grad' }, 'Graduated'));
    return { t, el, time };
  }
  const match = t => (!grad || t.graduated) && (!q || `${t.symbol} ${t.name} ${t.mint}`.toLowerCase().includes(q.toLowerCase()));
  function add(t, top) {
    if (items.has(t.mint)) return;
    const x = tile(t); x.el.dataset.at = t.createdAt; items.set(t.mint, x);
    let at = top ? grid.firstElementChild : null; // keep newest first even when old ones arrive late
    if (top) while (at && Number(at.dataset.at) > t.createdAt) at = at.nextElementSibling;
    grid.insertBefore(x.el, at);
    if (top && items.size > 600) { const old = grid.lastElementChild; for (const [k, v] of items) if (v.el === old) { items.delete(k); next = v.t.createdAt + 1; break; } old.remove(); more.hidden = false; }
  }
  // While someone is reading or about to click, new tokens wait behind a button.
  function flush(force) {
    if (!force && (over || scrollY > 200)) { fresh.hidden = !waiting.length; fresh.textContent = `Show ${waiting.length} new ${waiting.length === 1 ? 'token' : 'tokens'}`; return; }
    for (const t of waiting) add(t, true);
    waiting = []; fresh.hidden = true; empty.hidden = items.size > 0;
  }
  function draw(s) { live = s; stamp.replaceChildren(s.connected ? h('span', { class: 'live' }, 'Live') : s.enabled ? 'Reconnecting to the live feed…' : 'The live feed is turned off.'); }
  function say() { empty.hidden = items.size > 0; empty.textContent = q || grad ? 'No launches match this filter.' : 'Waiting for the next launch. New tokens show up here on their own.'; }
  async function load(reset) {
    const mine = ++run;
    if (reset) { next = null; waiting = []; }
    more.disabled = true;
    if (cfg.hosted) { // no shared history there: filter what this visit has received
      items = new Map(); grid.replaceChildren(); more.hidden = true;
      [...seen.values()].filter(match).sort((a, b) => b.createdAt - a.createdAt).forEach(t => add(t, false)); say();
      return;
    }
    try {
      const d = await api(`/launches?${new URLSearchParams({ ...(next && { before: next }), ...(q && { q }), ...(grad && { graduated: 1 }) })}`);
      if (mine !== run) return;
      if (reset) { items = new Map(); grid.replaceChildren(); }
      d.items.forEach(t => add(t, false)); next = d.next; more.hidden = !next; draw(d.status);
      d.items.forEach(remember); say();
      flush();
    } catch (e) { if (mine === run) { empty.hidden = false; empty.textContent = e.message; } }
    finally { more.disabled = false; }
  }
  const es = new EventSource('/api/stream'); onLeave(() => es.close(), () => clearTimeout(timer));
  const on = (name, fn) => es.addEventListener(name, e => fn(JSON.parse(e.data)));
  es.onerror = () => { if (es.readyState !== EventSource.OPEN) stamp.textContent = 'Reconnecting to the live feed…'; };
  on('status', draw);
  on('snapshot', list => { for (const t of list.reverse()) { if (items.has(t.mint)) { if (t.image) setPhoto(t.mint, t.image); continue; } remember(t); if (match(t) && !waiting.some(w => w.mint === t.mint)) waiting.push(t); } flush(!items.size); });
  on('launch', t => { remember(t); if (!match(t)) return; waiting.push(t); if (waiting.length > 300) waiting.shift(); flush(); });
  const setPhoto = (mint, image) => { if (seen.has(mint)) seen.get(mint).image = image; const x = items.get(mint); if (x && x.t.photo !== image[0]) { x.t.image = image; x.t.photo = image[0]; x.el.querySelector('.photo').replaceWith(photoBox(x.t)); } };
  on('photo', d => { const w = waiting.find(t => t.mint === d.mint); if (w) w.image = d.image; setPhoto(d.mint, d.image); });
  on('graduated', d => { if (seen.has(d.mint)) seen.get(d.mint).graduated = true; const x = items.get(d.mint); if (x && !x.el.querySelector('.grad')) { x.t.graduated = true; x.el.append(h('span', { class: 'grad' }, 'Graduated')); } });
  on('hide', d => { seen.delete(d.mint); waiting = waiting.filter(t => t.mint !== d.mint); items.get(d.mint)?.el.remove(); items.delete(d.mint); });
  every(1000, () => { for (const x of items.values()) { const a = age(x.t.createdAt); if (x.time.textContent !== a) x.time.textContent = a; } });
  every(60000, loadProfiles);
  const onScroll = () => { if (scrollY <= 200 && waiting.length) flush(); }; addEventListener('scroll', onScroll, { passive: true }); onLeave(() => removeEventListener('scroll', onScroll));
  load(true);
}

// A token this new may not have a chart yet: show what is known and keep checking.
export function launchPage(t) {
  document.title = `${t.symbol} | ${cfg.siteName}`;
  const pr = profiles.get('solana' + t.mint);
  main.replaceChildren(h('div', { class: 'fresh-token' }, h('span', { class: 'photo' }, avatar(pr?.logo ?? t.image, t.symbol, 'photo-img')), h('div', {}, h('h1', {}, t.symbol), h('p', { class: 'muted' }, `${t.name}, launched on Pump.fun ${age(t.createdAt)} ago `, pr && paidTag()),
    h('p', { class: 'note' }, 'The chart opens here as soon as this token has market data. This page checks every 30 seconds.'),
    h('dl', { class: 'kv' }, t.mcapSol && [h('dt', {}, 'Market cap at launch'), h('dd', {}, `${count(t.mcapSol)} SOL`)], t.creator && [h('dt', {}, 'Creator'), h('dd', {}, ext(net('solana').account + t.creator, short(t.creator), ''))], h('dt', {}, 'Contract'), h('dd', {}, ext(net('solana').account + t.mint, short(t.mint), ''))),
    h('div', { class: 'links' }, copyBtn(t.mint, 'Copy contract'), !pr && h('a', { class: 'tag tag-btn', href: `/pay?network=solana&token=${t.mint}`, 'data-link': true }, 'Pay DEX')))));
  every(30000, async () => { try { const p = await api(`/token/solana/${t.mint}/pool`); if (p && location.pathname.endsWith(t.mint)) go(`/solana/${p.address}`, true); } catch { /* not indexed yet */ } });
}

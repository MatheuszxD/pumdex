import { main, cfg, h, api, usd, net, loadProfiles, go, route, tokenCell, setConfig, setRouter } from './core.js';
import { home, warm } from './home.js';

// The other pages load when first opened.
let visit = 0;
const page = (file, run) => async () => {
  const mine = ++visit; main.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
  try { const m = await import(file); if (mine === visit) run(m); }
  catch { if (mine === visit) main.replaceChildren(h('div', { class: 'empty' }, 'This page didn’t load. Check your connection and reload.')); }
};

document.addEventListener('click', e => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault(); closeResults(); go(a.getAttribute('href'));
});
addEventListener('popstate', route);

setRouter(() => {
  const [a, b] = location.pathname.split('/').filter(Boolean);
  document.querySelectorAll('.nav a').forEach(x => x.toggleAttribute('aria-current', x.getAttribute('href') === location.pathname));
  if (!a) { visit++; return home(); }
  if (a === 'pump') return page('./launches.js', m => m.pumpPage())();
  if (a === 'pay') return page('./pay.js', m => m.payPage())();
  if (a === 'order' && b) return page('./pay.js', m => m.orderPage(b))();
  if (a === 'admin') return page('./pay.js', m => m.adminPage())();
  if (net(a) && b) return page('./token.js', m => m.pairPage(a, b))();
  visit++;
  main.replaceChildren(h('div', { class: 'empty' }, h('h1', {}, 'This page doesn’t exist'), h('p', {}, h('a', { href: '/', 'data-link': true }, 'See the memecoin list'))));
});

/* Search */
const box = document.getElementById('results'), input = document.getElementById('q'); let sRun = 0, sTimer;
function closeResults() { box.hidden = true; sRun++; }
async function doSearch() {
  const q = input.value.trim(), mine = ++sRun; if (q.length < 2) return closeResults();
  box.hidden = false; box.replaceChildren(h('p', { class: 'muted' }, 'Searching…'));
  try { const list = await api('/search?q=' + encodeURIComponent(q)); if (mine !== sRun) return;
    box.replaceChildren(...(list.length ? list.slice(0, 15).map(p => h('a', { href: `/${p.net}/${p.address}`, 'data-link': true }, tokenCell(p, false), h('span', { class: 'num' }, usd(p.liquidity), h('span', { class: 'muted' }, ' liquidity')))) : [h('p', { class: 'muted' }, 'Nothing found on Solana, Ethereum, Base or BNB Chain.')]));
  } catch (e) { if (mine === sRun) box.replaceChildren(h('p', { class: 'muted' }, e.message)); }
}
input.addEventListener('input', () => { clearTimeout(sTimer); sTimer = setTimeout(doSearch, 450); });
document.getElementById('search').addEventListener('submit', e => { e.preventDefault(); clearTimeout(sTimer); doSearch(); });
document.addEventListener('click', e => { if (!e.target.closest('#search')) closeResults(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeResults(); });

if (location.pathname === '/') warm();
try { const [c] = await Promise.all([api('/config'), loadProfiles()]); setConfig(c); document.getElementById('brand').textContent = cfg.siteName; route(); }
catch (e) { main.replaceChildren(h('div', { class: 'empty' }, e.message)); }

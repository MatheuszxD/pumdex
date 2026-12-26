import { money, main, cfg, h, api, usd, count, price, priceText, pct, age, short, cap, avatar, paidTag, ext, copyBtn, every, net, go, onLeave, route, tabs, starBtn } from './core.js';
import { seen, launchPage } from './launches.js';

// The chart library is only downloaded on token pages.
let lib;
const chartLib = () => lib ??= new Promise((ok, no) => {
  const s = h('script', { src: '/vendor/lightweight-charts.standalone.production.js' }); s.onload = () => ok(window.LightweightCharts);
  s.onerror = () => { lib = null; s.remove(); no(new Error('The chart didn’t load. Reload the page.')); }; document.head.append(s);
});

/* Token page */
export async function pairPage(netId, addr) {
  const N = net(netId); let alive = true; onLeave(() => { alive = false; });
  main.replaceChildren(h('div', { class: 'empty' }, 'Loading pair…'));
  let d;
  try {
    if (addr.startsWith('t:')) {
      const mint = addr.slice(2);
      const p = await api(`/token/${netId}/${mint}/pool`).catch(async e => { if (netId !== 'solana') throw e; return null; });
      if (!alive) return;
      if (!p) {
        const t = netId === 'solana' && (seen.get(mint) ?? await api('/launches/' + mint).catch(() => null));
        if (!alive) return;
        if (t) return launchPage(t);
        throw new Error('This token has no trading pair yet.');
      }
      return go(`/${netId}/${p.address}`, true);
    }
    d = await api(`/pool/${netId}/${addr}`);
  } catch (e) { if (alive) main.replaceChildren(h('div', { class: 'empty' }, e.message, h('div', {}, h('button', { class: 'btn', onclick: route }, 'Try again')))); return; }
  if (!alive) return;

  const priceBox = h('div', { class: 'price num' }), stats = h('section'), chartEl = h('div', { id: 'chart' }), trades = h('div', { class: 'trades' }, h('p', { class: 'muted' }, 'Loading transactions…')), safety = h('section', {}, h('h2', {}, 'Security'), h('p', { class: 'muted' }, 'Checking…'));
  const { pool } = d, pr = d.profile, tokenAddr = pool.base.address;
  const payHref = `/pay?network=${netId}&token=${tokenAddr}`;
  let tf = '15m', mode = 'price', chart, candles, volume, loaded = [];

  main.replaceChildren(
    h('div', { class: 'head' }, avatar(pr?.logo ?? pool.base.image, pool.base.symbol, 'l'), h('div', {}, h('h1', {}, pool.base.symbol, h('span', { class: 'muted' }, '/' + (pool.quote?.symbol ?? ''))),
      h('p', { class: 'muted' }, `${pool.base.name} on ${pool.dex} (${N.name}) `, pr && paidTag())), priceBox),
    h('div', { class: 'pair' },
      h('div', {},
        h('div', { class: 'chartbar' }, tabs('', { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d' }, tf, v => { tf = v; loadChart(true); }, 'Candle interval'),
          tabs('', { price: 'Price', cap: 'Market cap' }, mode, v => { mode = v; paint(true); }, 'Chart scale')),
        chartEl, h('h2', {}, 'Transactions'), trades),
      h('aside', { class: 'side' },
        h('section', { class: 'profile' }, pr ? [pr.banner && h('img', { class: 'cover', src: pr.banner, alt: '' }), paidTag(), h('p', {}, pr.description), h('div', { class: 'links' }, pr.website && ext(pr.website, 'Website'), pr.x && ext(pr.x, 'X'), pr.telegram && ext(pr.telegram, 'Telegram')), h('p', { class: 'muted' }, `Is this your token? Open your order link to update this profile for ${money(cfg.updatePriceUsd)}.`)]
          : [h('h2', {}, 'This token hasn’t paid DEX'), h('p', { class: 'muted' }, `Add a logo, description and links to this page for ${money(cfg.priceUsd)}.`), h('div', { class: 'links' }, h('a', { class: 'tag tag-btn', href: payHref, 'data-link': true }, 'Pay DEX'))]),
        stats, safety,
        h('section', {}, h('h2', {}, 'Addresses'), h('dl', { class: 'kv' }, h('dt', {}, 'Token'), h('dd', {}, ext(N.account + tokenAddr, short(tokenAddr), '')), h('dt', {}, 'Pair'), h('dd', {}, pool.address.length > 44 ? short(pool.address) : ext(N.account + pool.address, short(pool.address), ''))),
          h('div', { class: 'links' }, copyBtn(tokenAddr, 'Copy contract'), starBtn(pool, true))))));

  function drawStats() {
    const p = d.pool, tot = p.txns.buys + p.txns.sells;
    document.title = `${p.base.symbol} ${priceText(p.price ?? 0)} | ${cfg.siteName}`;
    priceBox.replaceChildren(price(p.price), h('small', {}, pct(p.change.h24), ' in 24h'));
    stats.replaceChildren(h('div', { class: 'changes num' }, [['5m', 'm5'], ['1h', 'h1'], ['6h', 'h6'], ['24h', 'h24']].map(([t, k]) => h('div', {}, h('span', {}, t), h('b', {}, pct(p.change[k]))))),
      h('dl', { class: 'kv num', style: 'margin-top:16px' }, [[!p.mcap ? 'Fully diluted value' : 'Market cap', usd(cap(p))], ['Liquidity', usd(p.liquidity)], ['24h volume', usd(p.volume.h24)],
        ['24h buys', `${count(p.txns.buys)} (${tot ? Math.round(p.txns.buys / tot * 100) : 0}%)`], ['24h sells', count(p.txns.sells)], ['24h active wallets', count(p.txns.traders)], ['Pair age', age(p.createdAt)]].map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
  }

  function paint(fit) {
    if (!chart || !loaded.length) return;
    const p = d.pool, k = mode === 'cap' && p.price && cap(p) ? cap(p) / p.price : 1;
    candles.applyOptions({ priceFormat: { type: 'custom', minMove: k > 1 ? 1 : 1 / 10 ** Math.min(15, Math.max(2, 5 - Math.floor(Math.log10(p.price || 1)))), formatter: v => k > 1 ? usd(v) : priceText(v) } });
    candles.setData(loaded.map(c => ({ time: c[0], open: c[1] * k, high: c[2] * k, low: c[3] * k, close: c[4] * k })));
    volume.setData(loaded.map(c => ({ time: c[0], value: c[5], color: c[4] >= c[1] ? '#35d07f55' : '#ff5f6b55' })));
    if (fit) chart.timeScale().setVisibleLogicalRange({ from: loaded.length - 110, to: loaded.length + 4 });
  }
  async function loadChart(fit) {
    const want = tf;
    try {
      const [list] = await Promise.all([api(`/pool/${netId}/${addr}/candles?tf=${want}`), chartLib()]);
      if (!alive || want !== tf) return;
      loaded = list;
      if (!chart) {
        const L = window.LightweightCharts; // loaded with the candles
        chartEl.replaceChildren();
        chart = L.createChart(chartEl, { autoSize: true, layout: { background: { color: '#000' }, textColor: '#a19d95', fontFamily: 'Archivo, sans-serif' }, grid: { vertLines: { color: '#141312' }, horzLines: { color: '#141312' } },
          rightPriceScale: { borderColor: '#2a2826' }, timeScale: { borderColor: '#2a2826', timeVisible: true }, crosshair: { mode: 0 }, localization: { locale: 'en-US' } });
        onLeave(() => chart.remove());
        candles = chart.addSeries(L.CandlestickSeries, { upColor: '#35d07f', downColor: '#ff5f6b', wickUpColor: '#35d07f', wickDownColor: '#ff5f6b', borderVisible: false });
        volume = chart.addSeries(L.HistogramSeries, { priceScaleId: 'v', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
        chart.priceScale('v').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
      }
      if (!list.length) { candles.setData([]); volume.setData([]); return; }
      paint(fit);
    } catch { if (alive && !chart) { chartEl.replaceChildren(h('p', { class: 'muted' }, 'The chart is taking longer than usual. Trying again…')); clearTimeout(chartLib.t); chartLib.t = setTimeout(() => { if (alive && !chart) loadChart(true); }, 12000); } }
  }
  async function loadTrades() {
    try {
      const list = await api(`/pool/${netId}/${addr}/trades`);
      if (!alive) return;
      trades.replaceChildren(list.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Age', 'Type', 'Value', 'Amount', 'Price', 'Wallet'].map((t, i) => h('th', { scope: 'col', class: i === 3 || i === 5 ? 'hide-s' : '' }, t)))),
        h('tbody', {}, list.map(t => h('tr', {}, h('td', { class: 'num' }, ext(N.tx + t.tx, age(t.at), 'muted')), h('td', { class: t.kind === 'buy' ? 'up' : 'down' }, t.kind === 'buy' ? 'Buy' : 'Sell'), h('td', { class: 'num' }, usd(t.usd)),
          h('td', { class: 'num hide-s' }, count(t.amount)), h('td', { class: 'num' }, price(t.price)), h('td', { class: 'num hide-s' }, ext(N.account + t.wallet, short(t.wallet), 'muted')))))) : h('p', { class: 'muted' }, 'No transactions in the last 24 hours.'));
    } catch (e) { if (alive && !trades.querySelector('table')) trades.replaceChildren(h('p', { class: 'muted' }, 'Transactions unavailable. ' + e.message)); }
  }
  async function loadSafety() {
    try {
      const i = await api(`/token/${netId}/${tokenAddr}`);
      const f = (v, bad, good) => v === 'yes' ? h('span', { class: 'down' }, bad) : v === 'no' ? h('span', { class: 'up' }, good) : h('span', { class: 'muted' }, 'No data');
      const rows = [['Mint more tokens', f(i.mint, 'Possible', 'Disabled')], netId === 'solana' && ['Freeze wallets', f(i.freeze, 'Possible', 'Disabled')], netId !== 'solana' && ['Honeypot (blocks selling)', f(i.honeypot, 'Detected', 'Not detected')],
        ['Top 10 wallets', i.top10 == null ? h('span', { class: 'muted' }, 'No data') : h('span', { class: i.top10 > 50 ? 'down' : '' }, i.top10.toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%')], ['Holders', count(i.holders)]];
      safety.replaceChildren(h('h2', {}, 'Security'), h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
    } catch { safety.replaceChildren(h('h2', {}, 'Security'), h('p', { class: 'muted' }, 'No security data for this token.')); }
  }
  drawStats(); loadChart(true); loadTrades(); loadSafety();
  every(30000, async () => { try { const n = await api(`/pool/${netId}/${addr}`); if (alive) { d = n; drawStats(); } } catch { /* try on the next cycle */ } });
  every(45000, () => { loadChart(false); loadTrades(); });
}

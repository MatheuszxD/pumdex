// GeckoTerminal/CoinGecko client: one server-side cache serves every visitor.
import { config, NETWORKS, UserError, checkAddress } from './config.js';

const cache = new Map(); // path -> { at, value }
const inflight = new Map();
const MAX_ENTRIES = 2000;
const { rpm, base, headers } = config.market;
let tokens = rpm, last = Date.now(), pausedUntil = 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function takeSlot(maxWait) {
  const deadline = Date.now() + maxWait;
  for (;;) {
    const now = Date.now();
    tokens = Math.min(rpm, tokens + ((now - last) / 60000) * rpm);
    last = now;
    if (now >= pausedUntil && tokens >= 1) { tokens -= 1; return; }
    if (now > deadline) throw new UserError('Data source limit reached. Try again in a minute.', 503);
    await sleep(250);
  }
}

async function request(path) {
  await takeSlot(12000);
  let res;
  try {
    res = await fetch(base + path, { headers, signal: AbortSignal.timeout(12000) });
  } catch {
    throw new UserError('The data source did not respond.', 502);
  }
  if (res.status === 429) {
    pausedUntil = Date.now() + 30000;
    throw new UserError('Data source limit reached. Try again in a minute.', 503);
  }
  if (res.status === 404) throw new UserError('Not found on this network.', 404);
  if (res.status === 401 || res.status === 403) {
    console.error(`[market] HTTP ${res.status}: check COINGECKO_PLAN and COINGECKO_API_KEY.`);
    throw new UserError('The data source denied access.', 502);
  }
  if (!res.ok) throw new UserError('The data source failed.', 502);
  return res.json();
}

function refresh(path) {
  if (!inflight.has(path)) {
    inflight.set(path, request(path).then(value => {
      cache.delete(path);
      cache.set(path, { at: Date.now(), value });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
      return cache.get(path);
    }).finally(() => inflight.delete(path)));
  }
  return inflight.get(path);
}

// Serve fresh data; once stale, return the last value and refresh in the background.
async function get(path, ttl) {
  const hit = cache.get(path);
  if (!hit) return refresh(path);
  const age = Date.now() - hit.at;
  if (age < ttl) return hit;
  const next = refresh(path);
  if (age < ttl * 5) { next.catch(() => {}); return hit; }
  try { return await next; } catch (err) { if (err.status === 404) throw err; return hit; }
}

const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const nums = o => Object.fromEntries(['m5', 'h1', 'h6', 'h24'].map(k => [k, num(o?.[k])]));
const httpsUrl = u => (typeof u === 'string' && u.startsWith('https://') ? u : null);
const splitId = id => { const i = id.indexOf('_'); return [id.slice(0, i), id.slice(i + 1)]; };

function mapPool(p, included) {
  const a = p.attributes, r = p.relationships ?? {};
  const tok = rel => {
    const id = r[rel]?.data?.id;
    if (!id) return null;
    const t = included.get(id) ?? {};
    return { address: splitId(id)[1], symbol: t.symbol ?? '', name: t.name ?? '', image: httpsUrl(t.image_url) };
  };
  const baseTok = tok('base_token'), quoteTok = tok('quote_token');
  const [bSym, qSym] = (a.name ?? '').split(' / ');
  if (baseTok) baseTok.symbol ||= bSym;
  if (quoteTok) quoteTok.symbol ||= (qSym ?? '').split(' ')[0];
  return {
    net: splitId(p.id)[0], address: a.address, base: baseTok, quote: quoteTok,
    dex: included.get(r.dex?.data?.id)?.name ?? r.dex?.data?.id ?? '', dexId: r.dex?.data?.id ?? '',
    price: num(a.base_token_price_usd), createdAt: a.pool_created_at,
    fdv: num(a.fdv_usd), mcap: num(a.market_cap_usd), liquidity: num(a.reserve_in_usd),
    change: nums(a.price_change_percentage), volume: nums(a.volume_usd),
    txns: { buys: a.transactions?.h24?.buys ?? 0, sells: a.transactions?.h24?.sells ?? 0, traders: a.transactions?.h24?.unique_traders ?? null },
  };
}

const mapPools = json => {
  const inc = new Map((json.included ?? []).map(i => [i.id, i.attributes]));
  return [].concat(json.data ?? []).map(p => mapPool(p, inc)).filter(p => p.base && NETWORKS[p.net]);
};

const INC = 'include=base_token,quote_token,dex';
const VIEWS = { trending: `trending_pools?${INC}`, new: `new_pools?${INC}`, volume: `pools?${INC}&sort=h24_volume_usd_desc` };

// Gainers and losers come from the trending and volume lists, already cached: no extra calls.
async function movers(net) {
  const parts = await Promise.allSettled([listPools(net, 'trending'), listPools(net, 'volume')]), ok = parts.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!ok.length) throw parts[0].reason;
  const pools = [...new Map(ok.flatMap(r => r.pools).map(p => [p.net + p.address, p])).values()];
  return { pools, updatedAt: Math.min(...ok.map(r => r.updatedAt)), missing: ok.map(r => r.missing).reduce((a, b) => a.filter(x => b.includes(x))) };
}

// Saved coins: one call per network, up to 30 pairs each.
export async function pickPools(ids) {
  const byNet = new Map();
  for (const id of ids) { const [net, addr] = id.split(':'); const a = checkAddress(net, addr ?? '', { pool: true }); if (!byNet.has(net)) byNet.set(net, new Set()); byNet.get(net).add(a); }
  const calls = [...byNet].flatMap(([net, set]) => { const all = [...set].sort(), out = []; for (let i = 0; i < all.length; i += 30) out.push([net, all.slice(i, i + 30)]); return out; });
  const res = await Promise.allSettled(calls.map(([net, a]) => get(`/networks/${net}/pools/multi/${a.join(',')}?${INC}`, 60000)));
  const ok = res.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!ok.length) throw res[0].reason;
  return { pools: ok.flatMap(r => mapPools(r.value)), updatedAt: Math.min(...ok.map(r => r.at)), missing: [...new Set(calls.filter((_, i) => res[i].status === 'rejected').map(([n]) => NETWORKS[n].name))] };
}

export async function listPools(net, view) {
  if (view === 'movers') return movers(net);
  if (!Object.hasOwn(VIEWS, view)) throw new UserError('Unknown list.');
  const nets = net === 'all' ? Object.keys(NETWORKS) : [net];
  const results = await Promise.allSettled(nets.map(n => get(`/networks/${n}/${VIEWS[view]}`, 60000)));
  const ok = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!ok.length) throw results[0].reason;
  const lists = ok.map(r => mapPools(r.value));
  // Interleave networks so none dominates the top.
  const pools = [];
  for (let i = 0; i < Math.max(...lists.map(l => l.length)); i++) for (const l of lists) if (l[i]) pools.push(l[i]);
  return {
    pools, updatedAt: Math.min(...ok.map(r => r.at)),
    missing: nets.filter((_, i) => results[i].status === 'rejected').map(n => NETWORKS[n].name),
  };
}

export async function search(q) {
  const r = await get(`/search/pools?query=${encodeURIComponent(q)}&${INC}`, 60000);
  return mapPools(r.value);
}

export async function getPool(net, addr) {
  const r = await get(`/networks/${net}/pools/${addr}?${INC}`, 30000);
  const pool = mapPools(r.value)[0];
  if (!pool) throw new UserError('Pair not found.', 404);
  return { pool, updatedAt: r.at };
}

const TF = { '1m': ['minute', 1], '5m': ['minute', 5], '15m': ['minute', 15], '1h': ['hour', 1], '4h': ['hour', 4], '1d': ['day', 1] };
export async function getCandles(net, addr, tf) {
  if (!Object.hasOwn(TF, tf)) throw new UserError('Unknown interval.');
  const [unit, agg] = TF[tf];
  const r = await get(`/networks/${net}/pools/${addr}/ohlcv/${unit}?aggregate=${agg}&limit=300&currency=usd`, 45000);
  const seen = new Map(r.value.data.attributes.ohlcv_list.map(c => [c[0], c.map(Number)]));
  return [...seen.values()].sort((a, b) => a[0] - b[0]);
}

export async function getTrades(net, addr) {
  const r = await get(`/networks/${net}/pools/${addr}/trades`, 30000);
  return r.value.data.slice(0, 100).map(({ attributes: t }) => {
    const buy = t.kind === 'buy';
    return { at: t.block_timestamp, kind: buy ? 'buy' : 'sell', usd: num(t.volume_in_usd), amount: num(buy ? t.to_token_amount : t.from_token_amount),
      price: num(buy ? t.price_to_in_usd : t.price_from_in_usd), wallet: t.tx_from_address, tx: t.tx_hash };
  });
}

const flag = v => (v === 'no' || v === false ? 'no' : v === 'yes' || v === true ? 'yes' : v && v !== 'unknown' ? 'yes' : 'unknown');
export async function getTokenInfo(net, addr) {
  const r = await get(`/networks/${net}/tokens/${addr}/info`, 600000);
  const a = r.value.data.attributes;
  return {
    address: a.address, name: a.name, symbol: a.symbol, image: httpsUrl(a.image_url),
    holders: num(a.holders?.count), top10: num(a.holders?.distribution_percentage?.top_10),
    mint: flag(a.mint_authority), freeze: flag(a.freeze_authority), honeypot: flag(a.is_honeypot), devHolding: num(a.developer_holding_percentage),
  };
}

// Pictures for up to 30 tokens in one call. Not cached: only tokens without a picture are asked for.
export async function getPictures(net, addrs) {
  const r = await request(`/networks/${net}/tokens/multi/${addrs.slice(0, 30).join(',')}`);
  return (r.data ?? []).map(t => [t.attributes?.address, httpsUrl(t.attributes?.image_url)]).filter(([a, u]) => a && u);
}

export async function getTopPool(net, addr) {
  const r = await get(`/networks/${net}/tokens/${addr}/pools?${INC}`, 60000);
  return mapPools(r.value)[0] ?? null;
}

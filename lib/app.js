import fs from 'node:fs';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { config, hosted, durable, NETWORKS, ROOT, UserError, checkAddress, checkNetwork } from './config.js';
import * as market from './market.js';
import * as orders from './orders.js';
import * as launches from './launches.js';
import { bump, attempts } from './store.js';

const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
};

const hits = new Map();
function limit(ip, bucket, max, windowMs) {
  const key = `${bucket}:${ip}`, now = Date.now();
  let h = hits.get(key);
  if (!h || now > h.until) hits.set(key, h = { n: 0, until: now + windowMs });
  if (++h.n > max) throw new UserError('Too many attempts. Wait a bit and try again.', 429);
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now > h.until) hits.delete(k); }, 60000).unref();

async function limitAll(ip, bucket, max, windowMs) {
  if (await bump(`${bucket}:${ip}`, windowMs) > max) throw new UserError('Too many attempts. Wait a bit and try again.', 429);
}

const clientIp = req => (config.ipHeader && req.headers[config.ipHeader]) || (config.trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;

async function body(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new UserError('Send the data as JSON.', 415);
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 3.2e6) throw new UserError('Upload too large. Each picture must be 1 MB or smaller.', 413); chunks.push(c); }
  try { const v = JSON.parse(Buffer.concat(chunks)); if (v && typeof v === 'object') return v; } catch { /* handled below */ }
  throw new UserError('Invalid data.');
}

// Shared cache times on Vercel's network, in seconds: one lookup serves every visitor.
function cacheTime(p) {
  if (p[0] === 'pools') return 120;
  if (p[0] === 'search') return 45;
  if (p[0] === 'pool') return p[3] === 'candles' ? 45 : 25;
  if (p[0] === 'token') return p[3] === 'pool' ? 25 : 300;
  return p[0] === 'config' ? 60 : 0;
}

const sha = s => createHash('sha256').update(s).digest();
async function requireAdmin(req, ip) {
  if (!durable) throw new UserError('The admin panel needs a permanent database, which this deployment does not have yet.', 403);
  if (config.adminPassword.length < 12) throw new UserError('Admin panel disabled. Set ADMIN_PASSWORD (12+ characters) in the settings.', 403);
  const given = decodeURIComponent((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  if (await attempts(`login:${ip}`) >= 10) throw new UserError('Too many attempts. Wait a bit and try again.', 429);
  if (!timingSafeEqual(sha(given), sha(config.adminPassword))) { await bump(`login:${ip}`, 15 * 60000); throw new UserError('Wrong password.', 401); }
}

// Removes hidden tokens and fills in photos the market source doesn't have yet.
const dress = pools => pools.filter(p => !launches.isHidden(p.net, p.base.address)).map(p => ({ ...p, mcap: p.mcap || null,
  base: p.base.image || p.net !== 'solana' ? p.base : { ...p.base, image: launches.photoOf(p.base.address) } }));

async function api(req, url, ip) {
  const p = url.pathname.split('/').slice(2).map(decodeURIComponent);
  const m = req.method;
  limit(ip, 'api', 240, 60000);
  if (m === 'GET') {
    if (p[0] === 'config') return { siteName: config.siteName, priceUsd: config.priceUsd, updatePriceUsd: config.updatePriceUsd, autoApprove: config.autoApprove, hosted,
      networks: Object.entries(NETWORKS).map(([id, n]) => ({ id, name: n.name, coin: n.coin, pay: !!n.wallet, tx: n.tx, account: n.account })) };
    if (p[0] === 'profiles') return durable ? orders.listProfiles() : [];
    if (p[0] === 'pools') {
      const ids = url.searchParams.get('ids');
      if (ids !== null) {
        const want = ids.split(',').filter(Boolean);
        if (!want.length || want.length > 60) throw new UserError('Choose 1 to 60 coins.');
        const list = await market.pickPools(want);
        return { ...list, pools: dress(list.pools) };
      }
      const net = url.searchParams.get('net') ?? 'all';
      if (net !== 'all') checkNetwork(net);
      const list = await market.listPools(net, url.searchParams.get('view') ?? 'trending');
      return { ...list, pools: dress(list.pools) };
    }
    if (p[0] === 'launches') {
      if (p[1]) return launches.getLaunch(p[1]);
      return launches.listLaunches({ before: url.searchParams.get('before'), q: (url.searchParams.get('q') ?? '').trim().slice(0, 60), graduated: url.searchParams.get('graduated') === '1' });
    }
    if (p[0] === 'search') {
      limit(ip, 'search', 30, 60000);
      const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
      return q.length < 2 ? [] : dress(await market.search(q));
    }
    if (p[0] === 'pool') {
      const addr = checkAddress(p[1], p[2] ?? '', { pool: true });
      if (p[3] === 'candles') return market.getCandles(p[1], addr, url.searchParams.get('tf') ?? '15m');
      if (p[3] === 'trades') return market.getTrades(p[1], addr);
      const r = await market.getPool(p[1], addr);
      [r.pool] = dress([r.pool]);
      if (!r.pool) throw new UserError('This token is not available here.', 404);
      return { ...r, profile: durable ? await orders.getProfile(p[1], r.pool.base.address) : null };
    }
    if (p[0] === 'token') {
      const addr = checkAddress(p[1], p[2] ?? '');
      if (p[3] === 'pool') { const top = await market.getTopPool(p[1], addr); return top && (dress([top])[0] ?? null); }
      return { ...await market.getTokenInfo(p[1], addr), paid: durable && !!await orders.getProfile(p[1], addr) };
    }
    if (p[0] === 'orders' && p[1] && durable) return orders.viewOrder(p[1]);
    if (p[0] === 'admin' && p[1] === 'hidden' && !hosted) { await requireAdmin(req, ip); return launches.listHidden(); }
    if (p[0] === 'admin' && p[1] === 'orders') { await requireAdmin(req, ip); return orders.adminList(); }
  }
  if (m === 'POST' && durable) {
    if (p[0] === 'orders' && !p[1]) { await limitAll(ip, 'order', 20, 60 * 60000); return orders.createOrder(await body(req)); }
    if (p[0] === 'orders' && p[2] === 'verify') { await limitAll(ip, 'verify', 30, 10 * 60000); return orders.confirmOrder(p[1], (await body(req)).tx); }
    if (p[0] === 'admin' && p[1] === 'hidden' && !hosted) { await requireAdmin(req, ip); const b = await body(req); checkNetwork(b.net); return launches.setHidden(b.net, b.token, b.hide === true); }
    if (p[0] === 'admin' && p[1] === 'orders' && p[2]) { await requireAdmin(req, ip); const b = await body(req); return orders.adminAct(p[2], b.action, b.note); }
  }
  throw new UserError('Not found.', 404);
}

function sendFile(res, file, cache, req) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, SECURITY).end('Not found'); return; }
    // Unchanged files answer 304, so a second visit downloads almost nothing.
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    if (req?.headers['if-none-match'] === etag) { res.writeHead(304, { ...SECURITY, etag, 'cache-control': cache }).end(); return; }
    res.writeHead(200, { ...SECURITY, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': st.size, 'cache-control': cache, etag });
    fs.createReadStream(file).pipe(res);
  });
}

export async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/stream' && req.method === 'GET') {
      const ip = clientIp(req); limit(ip, 'stream', 60, 60000);
      res.writeHead(200, { ...SECURITY, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      try { launches.subscribe(res, ip); } catch { res.end(); }
      return;
    }
    if (url.pathname.startsWith('/api/logo/') && durable) {
      const file = path.basename(url.pathname), data = await orders.getLogo(file);
      res.writeHead(200, { ...SECURITY, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=86400, s-maxage=604800' }).end(data);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const cache = hosted && req.method === 'GET' ? cacheTime(url.pathname.split('/').slice(2)) : 0;
      const data = await api(req, url, clientIp(req));
      res.writeHead(200, { ...SECURITY, 'content-type': 'application/json; charset=utf-8', 'cache-control': cache ? `public, max-age=0, s-maxage=${cache}, stale-while-revalidate=${cache * 4}` : 'no-store' }).end(JSON.stringify(data));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new UserError('Method not allowed.', 405);
    if (url.pathname.startsWith('/uploads/')) return sendFile(res, path.join(orders.UPLOADS, path.basename(url.pathname)), 'public, max-age=86400');
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (path.extname(file) && file.startsWith(PUBLIC + path.sep)) return sendFile(res, file, /[\\/](vendor|fonts)[\\/]/.test(file) ? 'public, max-age=2592000' : 'no-cache', req);
    sendFile(res, path.join(PUBLIC, 'index.html'), 'no-cache', req);
  } catch (err) {
    const known = err instanceof UserError, bad = err instanceof URIError || err.code === 'ERR_INVALID_URL';
    if (!known && !bad) console.error(err);
    res.writeHead(known ? err.status : bad ? 400 : 500, { ...SECURITY, 'content-type': 'application/json; charset=utf-8' })
      .end(JSON.stringify({ error: known ? err.message : bad ? 'Invalid address.' : 'Internal error. Try again.' }));
  }
}

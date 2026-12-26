// Every token created on Pump.fun, live from PumpPortal, stored and pushed to visitors.
import { config, hosted, UserError, checkAddress } from './config.js';
import { db } from './db.js';
import { fetchPublicJson } from './safefetch.js';
import * as market from './market.js';

db.exec(`CREATE TABLE IF NOT EXISTS launches (
  mint TEXT PRIMARY KEY, name TEXT NOT NULL, symbol TEXT NOT NULL, uri TEXT, image TEXT, mcap_sol REAL, creator TEXT,
  created_at INTEGER NOT NULL, graduated_at INTEGER);
CREATE INDEX IF NOT EXISTS launches_time ON launches(created_at DESC);
CREATE TABLE IF NOT EXISTS hidden (net TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (net, token));`);

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const { url, apiKey, enabled, hours, gateways, photoEveryMs } = config.pump;
const insert = db.prepare('INSERT OR IGNORE INTO launches (mint, name, symbol, uri, image, mcap_sol, creator, created_at) VALUES (?,?,?,?,?,?,?,?)');
const byMint = db.prepare('SELECT * FROM launches WHERE mint = ?');
const setImage = db.prepare('UPDATE launches SET image = ? WHERE mint = ?');
const setGrad = db.prepare('UPDATE launches SET graduated_at = ? WHERE mint = ? AND graduated_at IS NULL');

/* Hidden tokens */
const hidden = new Set(db.prepare('SELECT net, token FROM hidden').all().map(r => r.net + r.token));
const always = new Set(config.hiddenTokens); // from the HIDDEN_TOKENS setting
export const isHidden = (net, token) => hidden.has(net + token) || always.has(token);
export const listHidden = () => db.prepare('SELECT net, token, at FROM hidden ORDER BY at DESC').all();
export function setHidden(net, raw, on) {
  const token = checkAddress(net, String(raw ?? '').trim());
  if (on) { db.prepare('INSERT OR IGNORE INTO hidden VALUES (?,?,?)').run(net, token, Date.now()); hidden.add(net + token); push('hide', { mint: token }); }
  else { db.prepare('DELETE FROM hidden WHERE net = ? AND token = ?').run(net, token); hidden.delete(net + token); }
  return listHidden();
}

/* Photos */
// IPFS links work on any gateway, so keep only "ipfs:<cid/path>" and choose gateways later.
export function normalizeUrl(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 500) return null;
  const CID = '(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,100})';
  const m = new RegExp(`^ipfs://(?:ipfs/)?(${CID}(?:/[^?#]*)?)`).exec(s) ?? new RegExp(`^https?://[^/]+/ipfs/(${CID}(?:/[^?#]*)?)`).exec(s);
  if (m) return 'ipfs:' + m[1];
  const sub = new RegExp(`^https?://(${CID})\\.ipfs\\.[^/]+(/[^?#]*)?`).exec(s);
  if (sub) return 'ipfs:' + sub[1] + (sub[2] && sub[2] !== '/' ? sub[2] : '');
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username ? u.href : null; } catch { return null; }
}
const urls = v => !v ? [] : v.startsWith('ipfs:') ? gateways.map(g => g + v.slice(5)) : [v];
const photo = v => { const list = urls(v).filter(u => u.startsWith('https://')); return list.length ? list : null; };
export const photoOf = mint => photo(byMint.get(mint)?.image);

async function readMetadata(uri) {
  let last;
  for (const u of urls(uri)) {
    try {
      if (!uri.startsWith('ipfs:')) return await fetchPublicJson(u);
      const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); // gateway chosen by the site owner
      if (!r.ok) throw new Error('http ' + r.status);
      const t = await r.text();
      if (t.length > 65536) throw new Error('too large');
      return JSON.parse(t);
    } catch (e) { last = e; }
  }
  throw last ?? new Error('no url');
}

const queue = []; let running = 0;
const RETRY = [4000, 20000, 90000];
function wantPhoto(mint, uri, attempt = 0) {
  if (!uri) return;
  if (queue.length >= 3000) queue.shift();
  queue.push({ mint, uri, attempt }); pump();
}
function pump() {
  while (running < 8 && queue.length) {
    const job = queue.pop(); running++; // newest first
    readMetadata(job.uri).then(meta => {
      savePhoto(job.mint, meta?.image);
    }).catch(() => {
      if (job.attempt < RETRY.length) setTimeout(() => wantPhoto(job.mint, job.uri, job.attempt + 1), RETRY[job.attempt]).unref();
    }).finally(() => { running--; pump(); });
  }
}

function savePhoto(mint, raw) {
  const image = normalizeUrl(raw);
  if (!image) return;
  setImage.run(image, mint);
  if (!isHidden('solana', mint)) push('photo', { mint, image: photo(image) });
}
// Public IPFS gateways are slow and limited. GeckoTerminal has most pictures within a minute, 30 per call.
const missing = db.prepare('SELECT mint FROM launches WHERE image IS NULL AND created_at BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 120');
const tries = new Map();
let filling = false;
async function fillPhotos() {
  if (filling || !clients.size || !market.spare()) return; // nobody watching: save the calls
  const now = Date.now(), want = missing.all(now - 18e5, now - Math.min(15000, photoEveryMs)).map(r => r.mint).filter(m => (tries.get(m) ?? 0) < 6).slice(0, 30);
  if (!want.length) return;
  filling = true;
  try {
    const found = await market.getPictures('solana', want);
    if (tries.size > 5000) tries.clear();
    for (const m of want) tries.set(m, (tries.get(m) ?? 0) + 1);
    for (const [mint, url] of found) if (want.includes(mint)) savePhoto(mint, url);
  } catch { /* data source busy: next round */ } finally { filling = false; }
}

/* Feed */
// Drops control and text-direction characters used to disguise names.
const clean = (v, max) => [...String(v ?? '').replace(/[\p{Cc}\p{Cs}\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, '').trim()].slice(0, max).join('');
const view = r => ({ mint: r.mint, name: r.name, symbol: r.symbol, image: photo(r.image), mcapSol: r.mcap_sol, creator: r.creator, createdAt: r.created_at, graduated: !!r.graduated_at });
const state = { connected: false };

export function handleMessage(m) {
  if (!m || typeof m !== 'object' || !MINT.test(m.mint ?? '')) return;
  if (m.txType === 'create' && (m.pool === undefined || m.pool === 'pump')) {
    const symbol = clean(m.symbol, 20) || '?', name = clean(m.name, 60) || symbol, uri = normalizeUrl(m.uri);
    const mcap = Number.isFinite(m.marketCapSol) && m.marketCapSol > 0 ? m.marketCapSol : null;
    if (!insert.run(m.mint, name, symbol, uri, null, mcap, MINT.test(m.traderPublicKey ?? '') ? m.traderPublicKey : null, Date.now()).changes) return;
    if (!isHidden('solana', m.mint)) push('launch', view(byMint.get(m.mint)));
    wantPhoto(m.mint, uri);
  } else if (m.txType === 'migrate' && setGrad.run(Date.now(), m.mint).changes && !isHidden('solana', m.mint)) push('graduated', { mint: m.mint });
}

let backoff = 1000, warned = false, active = null;
function connect() {
  if (hosted && !clients.size) return;
  const ws = new WebSocket(url + (apiKey ? `?api-key=${encodeURIComponent(apiKey)}` : ''));
  let heard = Date.now(), done = false;
  // Pump.fun launches several tokens a minute: long silence means a dead connection.
  const watch = setInterval(() => { if (Date.now() - heard > 180000) finish(); }, 15000);
  const finish = () => {
    if (done) return; done = true;
    clearInterval(watch); state.connected = false; try { ws.close(); } catch { /* already closed */ }
    if (!warned) { console.log('Pump.fun feed disconnected. Reconnecting...'); warned = true; }
    active = null;
    if (hosted && !clients.size) return; // nobody watching: let the function sleep
    push('status', status());
    setTimeout(connect, backoff).unref(); backoff = Math.min(backoff * 2, 60000);
  };
  ws.onopen = () => {
    ws.send(JSON.stringify({ method: 'subscribeNewToken' })); ws.send(JSON.stringify({ method: 'subscribeMigration' }));
    state.connected = true; push('status', status());
  };
  ws.onmessage = e => {
    if (done) return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.mint) { heard = Date.now(); backoff = 1000; if (warned || !state.seen) console.log('Pump.fun feed is live.'); warned = false; state.seen = true; }
    else if (m.errors || m.error) console.log('Pump.fun feed says:', String(m.errors ?? m.error).slice(0, 200));
    try { handleMessage(m); } catch (err) { console.error(err); }
  };
  ws.onclose = finish; ws.onerror = finish; active = finish;
}

/* Visitors */
const clients = new Map();
export function subscribe(res, ip) {
  if (clients.size >= 3000 || [...clients.values()].filter(v => v === ip).length >= 8) throw new UserError('Too many live connections. Close other tabs and try again.', 429);
  clients.set(res, ip);
  res.on('close', () => { clients.delete(res); if (hosted && !clients.size) active?.(); });
  res.write(`retry: ${hosted ? 1000 : 5000}\nevent: status\ndata: ${JSON.stringify(status())}\n\n`);
  res.write(snapshot());
  if (hosted) {
    start(); if (!active) connect();
    setTimeout(() => res.end(), 285000).unref(); // before the 300 s limit; the browser reconnects
  }
}
const snapshot = () => `event: snapshot\ndata: ${JSON.stringify(db.prepare('SELECT * FROM launches ORDER BY created_at DESC LIMIT 120').all().filter(r => !isHidden('solana', r.mint)).map(view))}\n\n`;
function push(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients.keys()) { if (res.writableLength > 262144) res.destroy(); else res.write(msg); }
}
export const status = () => ({ enabled, connected: state.connected });

export function listLaunches({ before, q, graduated }) {
  const where = ['created_at < ?'], args = [Number(before) > 0 ? Number(before) : Date.now() + 1000];
  if (graduated) where.push('graduated_at IS NOT NULL');
  if (q) { const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'; where.push("(symbol LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR mint = ?)"); args.push(like, like, q); }
  const rows = db.prepare(`SELECT * FROM launches WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 60`).all(...args);
  return { items: rows.filter(r => !isHidden('solana', r.mint)).map(view), next: rows.length === 60 ? rows.at(-1).created_at : null, status: status() };
}
export function getLaunch(mint) {
  const r = byMint.get(mint);
  if (!r || isHidden('solana', mint)) throw new UserError('Token not found among recent launches.', 404);
  return view(r);
}

let started = false;
export async function start() {
  if (!enabled || started) return;
  started = true;
  const trim = () => db.prepare('DELETE FROM launches WHERE created_at < ?').run(Date.now() - hours * 36e5);
  trim(); setInterval(trim, 36e5).unref();
  setInterval(() => { for (const res of clients.keys()) res.write(': ping\n\n'); }, 25000).unref();
  for (const r of db.prepare('SELECT mint, uri FROM launches WHERE image IS NULL AND created_at > ? LIMIT 500').all(Date.now() - 36e5)) wantPhoto(r.mint, r.uri);
  setInterval(fillPhotos, photoEveryMs).unref();
  if (!hosted) connect();
  // Fill the page with the latest known launches while the live feed warms up.
  try {
    for (const p of (await market.listPools('solana', 'new')).pools) if (p.dexId === 'pump-fun' && MINT.test(p.base.address))
      insert.run(p.base.address, clean(p.base.name, 60) || '?', clean(p.base.symbol, 20) || '?', null, normalizeUrl(p.base.image), null, null, Date.parse(p.createdAt) || Date.now());
    for (const res of clients.keys()) res.write(snapshot());
  } catch { /* the live feed fills it anyway */ }
}

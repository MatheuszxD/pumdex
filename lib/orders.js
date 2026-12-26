import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { config, NETWORKS, UserError, checkAddress, checkNetwork } from './config.js';
import { q, one, isDuplicate } from './store.js';
import * as market from './market.js';
import { getLaunch } from './launches.js';
import { quote, getCoinPrice, formatUnits, checkTxFormat, verifyPayment } from './payments.js';

export const UPLOADS = path.join(config.dataDir, 'uploads'); // logos from versions before the store

// status: waiting -> review -> live | rejected ; live -> removed
const byId = async id => {
  const o = await one('SELECT * FROM orders WHERE id = ?', id);
  if (!o) throw new UserError('Order not found.', 404);
  return o;
};
const publicProfile = o => o && { net: o.net, token: o.token, name: o.name, symbol: o.symbol, description: o.description,
  website: o.website, x: o.x, telegram: o.telegram, logo: o.logo, banner: o.banner, since: o.live_at };
const liveOrder = (net, token) => one("SELECT * FROM orders WHERE net = ? AND token = ? AND status = 'live' ORDER BY live_at DESC LIMIT 1", net, token);
export const getProfile = async (net, token) => publicProfile(await liveOrder(net, token));
// The order link is the proof of ownership: only orders in the same chain as the published profile can update it.
const rootOf = o => o.root || o.id;
async function updatable(o) {
  const live = await liveOrder(o.net, o.token);
  return live && rootOf(live) === rootOf(o) ? live : null;
}
export async function listProfiles() {
  const seen = new Set();
  return (await q("SELECT * FROM orders WHERE status = 'live' ORDER BY live_at DESC LIMIT 500")).filter(o => { const k = o.net + o.token; return !seen.has(k) && seen.add(k); }).map(publicProfile);
}
export async function getLogo(file) {
  const r = await one('SELECT data FROM logos WHERE file = ?', file);
  if (!r) throw new UserError('Not found.', 404);
  return Buffer.from(r.data);
}

function link(value, hosts, label) {
  const v = String(value ?? '').trim();
  if (!v || /^https?:\/\/$/i.test(v)) return null;
  const bad = `The ${label} link needs a full address, like ${hosts ? hosts[0] + '/yourcoin' : 'yourcoin.com'}${hosts ? '' : '. No website? Leave it empty and add X or Telegram'}.`;
  let u;
  try { u = new URL('https://' + v.replace(/^https?:\/\//i, '')); } catch { throw new UserError(bad); }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.') || u.href.length > 200) throw new UserError(bad);
  if (hosts && !hosts.includes(u.hostname.replace(/^www\./, ''))) throw new UserError(`The ${label} link must be on ${hosts[0]}.`);
  return u.href;
}
const social = (v, prefix) => { const s = String(v ?? '').trim(); return /^@?\w{1,64}$/.test(s) ? prefix + s.replace('@', '') : s; };

function decodeImage(dataUrl, label) {
  const m = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) throw new UserError(`Choose a PNG, JPG or WebP ${label}.`);
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 1024 * 1024) throw new UserError(`The ${label} must be 1 MB or smaller.`);
  // The type is decided by content, not by what the browser declared.
  if (buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return [buf, 'png'];
  if (buf.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return [buf, 'jpg'];
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return [buf, 'webp'];
  throw new UserError(`The ${label} is not a valid image.`);
}

// When the market source is busy, a recent Pump.fun launch is still known from the live feed.
export async function lookup(net, token) {
  try { return await market.getTokenInfo(net, token); }
  catch (err) {
    if (net === 'solana') try { const t = getLaunch(token); return { address: token, name: t.name, symbol: t.symbol, image: null, holders: null, top10: null, mint: 'unknown', freeze: 'unknown', honeypot: 'unknown', devHolding: null }; } catch { /* not a recent launch */ }
    throw err;
  }
}
export async function createOrder(b) {
  const from = b.update ? await byId(String(b.update)) : null, current = from && await updatable(from);
  if (from && !current) throw new UserError('This order’s profile is not published right now, so it can’t be updated.', 409);
  if (from) b = { ...b, net: from.net, token: from.token }; // an update never moves to another token
  const priceUsd = from ? config.updatePriceUsd : config.priceUsd;
  checkNetwork(b.net);
  const payNet = checkNetwork(b.payNet);
  if (!payNet.wallet) throw new UserError(`Payment on ${payNet.name} is not enabled.`);
  const token = checkAddress(b.net, String(b.token ?? '').trim());
  const description = String(b.description ?? '').trim();
  if (description.length < 10 || description.length > 400) throw new UserError('The description must be 10 to 400 characters.');
  const website = link(b.website, null, 'website');
  const x = link(social(b.x, 'https://x.com/'), ['x.com', 'twitter.com'], 'X');
  const telegram = link(social(b.telegram, 'https://t.me/'), ['t.me'], 'Telegram');
  if (!website && !x && !telegram) throw new UserError('Add at least one link: website, X or Telegram.');
  // An update without a new picture keeps a copy of the current one.
  const image = async (key, label) => {
    if (!b[key] && current?.[key]) return [await getLogo(path.basename(current[key])), path.extname(current[key]).slice(1)];
    return key === 'banner' && !b.banner ? null : decodeImage(b[key], label);
  };
  const logo = await image('logo', 'coin picture'), banner = await image('banner', 'banner');
  // Name and symbol come from the network, never from the form.
  const info = await lookup(b.net, token);
  const coinPrice = await getCoinPrice(b.payNet);

  const id = randomBytes(16).toString('hex'), now = Date.now();
  const units = await quote(priceUsd, coinPrice, u => one('SELECT id FROM orders WHERE pay_net = ? AND wallet = ? AND amount_units = ?', b.payNet, payNet.wallet, u));
  const save = async img => {
    if (!img) return null;
    const file = `${randomBytes(12).toString('hex')}.${img[1]}`;
    await q('INSERT INTO logos (file, data) VALUES (?, ?)', file, img[0]);
    return `/api/logo/${file}`;
  };
  const logoUrl = await save(logo), bannerUrl = await save(banner);
  await q(`INSERT INTO orders (id, net, token, name, symbol, description, website, x, telegram, logo, pay_net, wallet, amount_units, price_usd, status, created_at, expires_at, root, banner)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'waiting',?,?,?,?)`,
    id, b.net, token, info.name, info.symbol, description, website, x, telegram, logoUrl, b.payNet, payNet.wallet, units, priceUsd, now, now + config.quoteMinutes * 60000, from && rootOf(from), bannerUrl);
  return viewOrder(id);
}

function view(o) {
  const n = NETWORKS[o.pay_net];
  return { id: o.id, profile: publicProfile(o), status: o.status, note: o.note, tx: o.tx, isUpdate: !!o.root, priceUsd: o.price_usd, createdAt: o.created_at, expiresAt: o.expires_at,
    pay: { net: o.pay_net, name: n.name, coin: n.coin, kind: n.kind, chainId: n.chainId ?? null, wallet: o.wallet, amount: formatUnits(o.amount_units),
      weiHex: n.kind === 'evm' ? '0x' + (BigInt(o.amount_units) * 10n ** 9n).toString(16) : null } };
}
export async function viewOrder(id) {
  const o = await byId(id), live = await updatable(o);
  return { ...view(o), current: publicProfile(live) }; // current = the published profile this order may update
}

export async function confirmOrder(id, rawTx) {
  const o = await byId(id);
  if (o.status !== 'waiting') return viewOrder(id);
  const tx = checkTxFormat(o.pay_net, String(rawTx ?? '').trim());
  const paidAt = await verifyPayment(o, tx);
  const late = paidAt > o.expires_at;
  // Someone else's order never replaces a published profile without a review.
  const live = await liveOrder(o.net, o.token), replaces = !!live && rootOf(live) !== rootOf(o);
  const auto = config.autoApprove && !late && !replaces;
  try {
    await q("UPDATE orders SET status = ?, tx = ?, paid_at = ?, live_at = ?, note = ? WHERE id = ? AND status = 'waiting'",
      auto ? 'live' : 'review', tx, paidAt, auto ? Date.now() : null, late ? 'Paid after the quote expired.' : null, id);
  } catch (err) {
    if (isDuplicate(err)) throw new UserError('This transaction was already used for another order.');
    throw err;
  }
  return viewOrder(id);
}

export async function adminList() {
  await cleanup();
  const list = await q("SELECT * FROM orders ORDER BY CASE status WHEN 'review' THEN 0 ELSE 1 END, created_at DESC LIMIT 300"), out = [];
  for (const o of list) {
    const live = o.status === 'review' ? await liveOrder(o.net, o.token) : null;
    out.push({ ...view(o), paidAt: o.paid_at, replaces: !!live && rootOf(live) !== rootOf(o) });
  }
  return out;
}

const MOVES = { approve: [['review', 'removed'], 'live'], reject: [['review'], 'rejected'], remove: [['live'], 'removed'], markPaid: [['waiting'], 'review'] };
export async function adminAct(id, action, note) {
  const o = await byId(id);
  if (!Object.hasOwn(MOVES, action) || !MOVES[action][0].includes(o.status)) throw new UserError('This action doesn’t apply to the order’s current status.', 409);
  const next = MOVES[action][1];
  const text = String(note ?? '').trim().slice(0, 300) || (action === 'markPaid' ? 'Payment marked manually in the admin panel.' : null);
  await q('UPDATE orders SET status = ?, note = ?, live_at = ? WHERE id = ? AND status = ?', next, text, next === 'live' ? Date.now() : o.live_at, id, o.status);
  return viewOrder(id);
}

// Unpaid orders lose their logo after 30 days; the record stays.
export async function cleanup() {
  for (const o of await q("SELECT id, logo, banner FROM orders WHERE status = 'waiting' AND logo IS NOT NULL AND created_at < ?", Date.now() - 30 * 864e5)) {
    for (const f of [o.logo, o.banner]) if (f) await q('DELETE FROM logos WHERE file = ?', path.basename(f));
    await q('UPDATE orders SET logo = NULL, banner = NULL WHERE id = ?', o.id);
  }
}

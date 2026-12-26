// Mimics GeckoTerminal and the RPCs, using the real response format. Tests only.
import http from 'node:http';
import { createHash } from 'node:crypto';
export const SOLW = 'So11111111111111111111111111111111111111112';
export const MERCHANT = { sol: '7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5', evm: '0x1111111111111111111111111111111111111111' };
export const TOKEN = 'Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk';
export const chain = { sol: new Map(), evm: new Map() };
const NAMES = [['TEST1', 'Test Capybara'], ['TEST2', 'Test Cheese Bread'], ['TEST3', 'Test Mutt'], ['TEST4', 'Test Cat'], ['TEST5', '<img src=x onerror=alert(1)>'], ['TEST6', 'Test Chicken'], ['SOL', 'Wrapped SOL']];
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const addr = (net, i) => net === 'solana' ? (i === 0 ? TOKEN : 'A'.repeat(40) + B58[i] + 'pum') : '0x' + String(i + 1).padStart(40, 'a');
const pairOf = (net, i) => net === 'solana' ? addr(net, i).slice(0, -1) + 'Q' : addr(net, i).replace('0xa', '0xf');
const pool = (net, i) => { const pr = [2.0184e-6, 8.67e-4, 0.1237, 1.08e-4, 2.86e-5, 0.0178, 60][i]; const t = k => ({ buys: 900 * k, sells: 640 * k, buyers: 9, sellers: 8, unique_traders: 400 * k });
  return { id: `${net}_${pairOf(net, i)}`, type: 'pool', attributes: { address: pairOf(net, i), name: `${NAMES[i][0]} / SOL`, base_token_price_usd: String(pr), quote_token_price_usd: '60.1',
    pool_created_at: new Date(Date.now() - (i + 1) ** 3 * 21e5).toISOString(), fdv_usd: String(pr * 1e9), market_cap_usd: i % 2 ? null : String(pr * 1e9), reserve_in_usd: String(2e4 * (i + 1) ** 2),
    price_change_percentage: { m5: String(i - 2), h1: '-9.408', h6: '25.1', h24: String(700 - i * 160) }, volume_usd: { m5: '10', h1: '4e4', h6: '3e5', h24: String(5.4e6 / (i + 1)) }, transactions: { m5: t(1), h1: t(1), h6: t(2), h24: t(i + 1) } },
    relationships: { base_token: { data: { id: `${net}_${addr(net, i)}`, type: 'token' } }, quote_token: { data: { id: `${net}_Q`, type: 'token' } }, dex: { data: { id: 'pumpswap', type: 'dex' } } } }; };
const included = net => [...NAMES.map((n, i) => ({ id: `${net}_${addr(net, i)}`, type: 'token', attributes: { address: addr(net, i), symbol: n[0], name: n[1], image_url: null } })), { id: `${net}_Q`, type: 'token', attributes: { symbol: 'SOL', name: 'Wrapped SOL' } }, { id: 'pumpswap', type: 'dex', attributes: { name: 'PumpSwap' } }];
// Minimal WebSocket server standing in for PumpPortal.
const sockets = new Set(); export const received = [];
export const mintOf = i => 'P'.repeat(36) + B58[Math.floor(i / 58)] + B58[i % 58] + 'pump';
export const CID = 'Qmaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const emit = o => { const b = Buffer.from(JSON.stringify(o)); const hd = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]); for (const s of sockets) s.write(Buffer.concat([hd, b])); };
export const dropSockets = () => { for (const s of sockets) s.destroy(); };
function upgrade(req, s) {
  const key = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {});
  s.on('data', d => { while (d.length > 6) { const n = d[1] & 127, m = d.subarray(2, 6); if ((d[0] & 15) === 1) received.push(Buffer.from(d.subarray(6, 6 + n).map((x, i) => x ^ m[i % 4])).toString()); d = d.subarray(6 + n); } });
}
export const busy = { on: false };
let calls = 0; export const callCount = () => calls;
export function startFake(port = 0) {
  const s = http.createServer(async (req, res) => {
    const send = (o, c = 200) => res.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    if (req.method === 'POST') {
      let b = ''; for await (const c of req) b += c; const { method, params } = JSON.parse(b); const e = chain.evm.get(params[0]);
      return send({ result: { getTransaction: () => chain.sol.get(params[0]) ?? null, eth_getTransactionByHash: () => e?.tx ?? null, eth_getTransactionReceipt: () => e?.receipt ?? null, eth_blockNumber: () => '0x100', eth_getBlockByNumber: () => ({ timestamp: '0x' + Math.floor(Date.now() / 1000).toString(16) }) }[method]() });
    }
    if (req.url.startsWith('/ipfs/')) return send({ name: 'x', image: `https://ipfs.io/ipfs/${CID}/${req.url.split('/').at(-1)}.png` });
    if (req.url.startsWith('/spot/')) return send({ data: { amount: '60.2' } });
    calls++;
    if (busy.on) return send({}, 429);
    const u = new URL(req.url, 'http://x'), p = u.pathname.split('/').slice(1);
    if (p[0] === 'simple') return send({ data: { attributes: { token_prices: { [p[4]]: '60.15' } } } });
    if (p[0] === 'search') return send({ data: NAMES.map((_, i) => pool('solana', i)), included: included('solana') });
    const net = p[1];
    if (p[4] === 'ohlcv') { let c = 2e-6; const step = 900, t0 = Math.floor(Date.now() / 1000 / step) * step; const l = []; for (let i = 299; i >= 0; i--) { const o = c; c = Math.max(4e-7, o * (1 + Math.sin(i * 1.7) * .035 + Math.sin(i / 23) * .012)); l.unshift([t0 - i * step, o, Math.max(o, c) * 1.015, Math.min(o, c) * .985, c, 2000 + 1800 * Math.abs(Math.sin(i * 3.1))]); } return send({ data: { attributes: { ohlcv_list: l } } }); }
    if (p[4] === 'trades') return send({ data: Array.from({ length: 40 }, (_, i) => ({ attributes: { block_timestamp: new Date(Date.now() - i * 47e3).toISOString(), tx_hash: 'x' + i, tx_from_address: MERCHANT.sol, kind: i % 3 ? 'buy' : 'sell', from_token_amount: '232.19', to_token_amount: '112719.86', price_from_in_usd: '2.01e-6', price_to_in_usd: '2.02e-6', volume_in_usd: String(12 + i * 31) } })) });
    if (p[2] === 'tokens' && p[3] === 'multi') return send({ data: p[4].split(',').map(a => ({ attributes: { address: a, image_url: `https://img.example/${a}.png` } })) });
    if (p[2] === 'tokens') { const i = NAMES.findIndex((_, k) => addr(net, k) === p[3]); if (i < 0) return send({}, 404); if (p[4] === 'pools') return send({ data: [pool(net, i)], included: included(net) });
      return send({ data: { attributes: { address: p[3], name: NAMES[i][1], symbol: NAMES[i][0], image_url: null, holders: { count: 73900, distribution_percentage: { top_10: '40.221' } }, mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'unknown' } } }); }
    if (p[3] === 'multi') { const want = p[4].split(','); return send({ data: NAMES.map((_, i) => pool(net, i)).filter(x => want.includes(x.attributes.address)), included: included(net) }); }
    if (p[3]) { const i = NAMES.findIndex((_, k) => pool(net, k).attributes.address === p[3]); return i < 0 ? send({}, 404) : send({ data: pool(net, i), included: included(net) }); }
    send({ data: NAMES.map((_, i) => pool(net, i)), included: included(net) });
  });
  s.on('upgrade', upgrade);
  return new Promise(r => s.listen(port, '127.0.0.1', () => r(s)));
}

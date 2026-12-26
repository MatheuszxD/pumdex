import test, { after } from 'node:test'; import assert from 'node:assert/strict';
import { fake, server, base, LOGO } from './setup.js'; import { emit, dropSockets, received, mintOf, CID, TOKEN, MERCHANT, chain, callCount, busy } from './fake.js';
after(() => { server.close(); fake.close(); setTimeout(() => process.exit(), 100).unref(); });
const call = async (p, body, headers = {}) => { const r = await fetch(base + '/api' + p, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } : { headers }); return { s: r.status, d: await r.json() }; };
const order = (o = {}) => call('/orders', { net: 'solana', token: TOKEN, payNet: 'solana', description: 'Test description', x: '@test', logo: LOGO, ...o });
const admin = { authorization: 'Bearer ' + encodeURIComponent('test-only-password') };
const units = o => BigInt(o.pay.amount.replace('.', ''));
const solTx = (amt, o = {}) => ({ blockTime: Math.floor(Date.now() / 1000), meta: { err: null, preBalances: [9e9, 5], postBalances: [1, 5 + Number(amt)], ...o }, transaction: { message: { accountKeys: [{ pubkey: 'x' }, { pubkey: MERCHANT.sol }] } } });
const sig = c => c.repeat(88);

test('list merges the four networks and uses the cache', async () => {
  const { d } = await call('/pools?net=all&view=trending'); assert.equal(d.pools.length, 28); assert.equal(d.pools[0].base.symbol, 'TEST1'); assert.equal(new Set(d.pools.slice(0, 4).map(p => p.net)).size, 4);
  const n = callCount(); await call('/pools?net=all&view=trending'); assert.equal(callCount(), n);
});
test('movers reuse cached lists; saved coins are fetched together and validated', async () => {
  await call('/pools?net=solana&view=volume'); const n = callCount(); const m = (await call('/pools?net=solana&view=movers')).d.pools; assert.equal(callCount(), n); assert.equal(m.length, 7);
  const ids = m.slice(0, 2).map(p => `solana:${p.address}`); const r = await call('/pools?ids=' + ids.join(',')); assert.equal(r.d.pools.length, 2); assert.equal(callCount(), n + 1);
  for (const bad of ['', 'solana:../x', '__proto__:x', 'solana']) assert.equal((await call('/pools?ids=' + encodeURIComponent(bad))).s, 400, bad);
});
test('unchanged files answer 304', async () => { const a = await fetch(base + '/core.js'); await a.text(); assert.equal((await fetch(base + '/core.js', { headers: { 'if-none-match': a.headers.get('etag') } })).status, 304); });
test('candles in order, invalid address rejected, unknown network rejected', async () => {
  const { d } = await call('/pools?net=solana'); const c = (await call(`/pool/solana/${d.pools[0].address}/candles?tf=15m`)).d; assert.ok(c.length === 300 && c[0][0] < c[299][0]);
  assert.equal((await call('/pool/solana/..%2Fx')).s, 400); assert.equal((await call('/pools?net=__proto__')).s, 400);
});
test('Solana payment: wrong amount, failure, success, review, publish and reuse', async () => {
  const a = (await order()).d; assert.equal(a.status, 'waiting'); assert.match(a.pay.amount, /^0\.008\d{6}$/);
  chain.sol.set(sig('a'), solTx(units(a) - 1n)); assert.equal((await call(`/orders/${a.id}/verify`, { tx: sig('a') })).s, 400);
  chain.sol.set(sig('b'), solTx(units(a), { err: {} })); assert.equal((await call(`/orders/${a.id}/verify`, { tx: sig('b') })).s, 400);
  assert.equal((await call(`/orders/${a.id}/verify`, { tx: sig('z') })).s, 409);
  chain.sol.set(sig('d'), { ...solTx(units(a)), blockTime: 1000 }); assert.equal((await call(`/orders/${a.id}/verify`, { tx: sig('d') })).s, 400);
  chain.sol.set(sig('c'), solTx(units(a))); const ok = await call(`/orders/${a.id}/verify`, { tx: sig('c') }); assert.equal(ok.d.status, 'review');
  assert.equal((await call('/profiles')).d.length, 0);
  const b = (await order()).d; assert.notEqual(b.pay.amount, a.pay.amount); assert.equal((await call(`/orders/${b.id}/verify`, { tx: sig('c') })).s, 400);
  assert.equal((await call('/admin/orders')).s, 401); assert.equal((await call(`/admin/orders/${a.id}`, { action: 'approve' })).s, 401);
  assert.equal((await call(`/admin/orders/${b.id}`, { action: 'approve' }, admin)).s, 409);
  assert.equal((await call(`/admin/orders/${a.id}`, { action: 'approve' }, admin)).d.status, 'live');
  const pr = (await call('/profiles')).d; assert.equal(pr[0].symbol, 'TEST1'); assert.equal((await fetch(base + pr[0].logo)).status, 200);
  await call(`/admin/orders/${a.id}`, { action: 'remove', note: 'x' }, admin); assert.equal((await call('/profiles')).d.length, 0);
});
test('update: costs 0.50, needs the order link, keeps token and logo, survives takedown and full-price replacement', async () => {
  const pay = async (o, c) => { chain.sol.set(sig(c), solTx(units(o))); assert.equal((await call(`/orders/${o.id}/verify`, { tx: sig(c) })).d.status, 'review'); return call(`/admin/orders/${o.id}`, { action: 'approve' }, admin); };
  const a = (await order({ description: 'First version', banner: LOGO })).d; assert.equal(a.priceUsd, 0.5); assert.equal(a.current, null);
  assert.equal((await order({ update: a.id })).s, 409); assert.equal((await order({ update: 'f'.repeat(32) })).s, 404);
  await pay(a, 'e'); assert.equal((await call('/orders/' + a.id)).d.current.description, 'First version');
  const u = (await order({ update: a.id, net: 'eth', token: 'other', logo: undefined, description: 'Second version' })).d;
  assert.equal(u.priceUsd, 0.5); assert.equal(u.isUpdate, true); assert.equal(u.profile.token, a.profile.token); assert.equal(u.profile.net, 'solana'); assert.notEqual(u.profile.logo, a.profile.logo);
  assert.equal((await fetch(base + u.profile.logo)).status, 200);
  assert.ok(u.profile.banner && u.profile.banner !== a.profile.banner); assert.equal((await order({ banner: 'data:image/png;base64,' + btoa('<svg onload=1>') })).s, 400);
  assert.equal((await call('/profiles')).d[0].description, 'First version');
  await pay(u, 'f'); assert.deepEqual((await call('/profiles')).d.map(p => p.description), ['Second version']);
  assert.equal((await order({ update: a.id })).s, 200); assert.equal((await order({ update: u.id })).s, 200);
  const other = (await order({ description: 'Another owner' })).d; assert.equal(other.isUpdate, false); chain.sol.set(sig('g'), solTx(units(other))); await call(`/orders/${other.id}/verify`, { tx: sig('g') }); assert.equal((await call('/admin/orders', null, admin)).d.find(o => o.id === other.id).replaces, true); await call(`/admin/orders/${other.id}`, { action: 'approve' }, admin);
  assert.equal((await order({ update: a.id })).s, 409); assert.equal((await order({ update: other.id })).s, 200);
  for (const o of [other, u, a]) await call(`/admin/orders/${o.id}`, { action: 'remove' }, admin); assert.equal((await call('/profiles')).d.length, 0);
});
test('EVM payment: requires confirmations, recipient and exact amount', async () => {
  const o = (await order({ payNet: 'eth' })).d, tx = '0x' + 'ab'.repeat(32), e = { tx: { to: MERCHANT.evm, value: o.pay.weiHex }, receipt: { status: '0x1', blockNumber: '0xff' } };
  chain.evm.set(tx, e); assert.equal((await call(`/orders/${o.id}/verify`, { tx })).s, 409);
  e.receipt.blockNumber = '0x10'; e.tx.to = '0x' + '2'.repeat(40); assert.equal((await call(`/orders/${o.id}/verify`, { tx })).s, 400);
  e.tx.to = MERCHANT.evm; assert.equal((await call(`/orders/${o.id}/verify`, { tx })).d.status, 'review');
});
test('form rejects dangerous links and logos', async () => {
  for (const o of [{ website: 'javascript:alert(1)' }, { website: '@mycoin' }, { website: 'mycoin' }, { telegram: 'https://t.me.scam.com/x' }, { x: '' }, { logo: 'data:image/png;base64,' + btoa('<svg onload=1>') }, { token: 'nothing' }]) assert.equal((await order(o)).s, 400, JSON.stringify(o));
});
const until = async fn => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail('timed out'); };
const create = (i, o = {}) => ({ txType: 'create', pool: 'pump', mint: mintOf(i), symbol: 'P' + i, name: 'Pump ' + i, uri: `https://ipfs.io/ipfs/${CID}/${i}`, marketCapSol: 28.5, traderPublicKey: MERCHANT.sol, ...o });
test('Pump.fun feed: stores, finds photos, streams, reconnects, ignores junk and hides', async () => {
  await until(() => received.length >= 2); assert.ok(received.some(x => x.includes('subscribeNewToken')) && received.some(x => x.includes('subscribeMigration')));
  const es = await fetch(base + '/api/stream'), rd = es.body.getReader(); let seen = ''; (async () => { for (;;) { const { value, done } = await rd.read(); if (done) return; seen += Buffer.from(value); } })().catch(() => {});
  emit(create(1)); emit(create(1)); emit(create(2, { pool: 'bonk' })); emit(create(3, { mint: '../../x' })); emit({ message: 'ok' }); emit(create(4, { name: 'a\u202eb', uri: 'https://127.0.0.1/x' }));
  const one = await until(async () => { const d = (await call('/launches')).d.items; const t = d.find(x => x.mint === mintOf(1)); return t?.image && d.some(x => x.mint === mintOf(4)) && d; });
  assert.equal(one.filter(x => x.symbol === 'P1').length, 1); assert.ok(!one.some(x => ['P2', 'P3'].includes(x.symbol)));
  assert.equal(one.find(x => x.mint === mintOf(1)).image[0], `https://ipfs.filebase.io/ipfs/${CID}/1.png`); assert.equal(one.find(x => x.mint === mintOf(4)).name, 'ab');
  await until(() => seen.includes('event: launch') && seen.includes('event: photo'));
  emit(create(6, { uri: null })); await until(async () => (await call('/launches?q=P6')).d.items[0]?.image?.[0] === `https://img.example/${mintOf(6)}.png`);
  emit({ txType: 'migrate', mint: mintOf(1) }); await until(async () => (await call('/launches?graduated=1')).d.items.length === 1);
  dropSockets(); const n = received.length; await until(() => received.length >= n + 2); emit(create(5)); await until(async () => (await call('/launches?q=P5')).d.items.length === 1);
  assert.equal((await call('/launches?q=%25')).d.items.length, 0);
  assert.equal((await call('/admin/hidden', { net: 'solana', token: mintOf(5), hide: true })).s, 401);
  await call('/admin/hidden', { net: 'solana', token: mintOf(5), hide: true }, admin); assert.equal((await call('/launches?q=P5')).d.items.length, 0); assert.equal((await call('/launches/' + mintOf(5))).s, 404);
  await rd.cancel();
});
test('metadata fetcher blocks internal addresses', async () => {
  const { fetchPublicJson } = await import('../lib/safefetch.js'); const { normalizeUrl } = await import('../lib/launches.js');
  for (const u of ['http://example.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://example.com:8080/']) await assert.rejects(fetchPublicJson(u), u);
  assert.equal(normalizeUrl(`https://cf-ipfs.com/ipfs/${CID}`), 'ipfs:' + CID); assert.equal(normalizeUrl(`https://${'b' + 'a'.repeat(58)}.ipfs.dweb.link/`), 'ipfs:b' + 'a'.repeat(58)); assert.equal(normalizeUrl('javascript:alert(1)'), null);
});
test('server files do not leak', async () => { for (const p of ['/%2e%2e/server.js', '/..%2f.env', '/uploads/..%2f..%2fpumdex.db']) { const t = await (await fetch(base + p)).text(); assert.ok(!t.includes('createServer') && !t.includes('SQLite')); } });
test('busy data source: lists stay up and a recent launch can still be paid for', async () => {
  busy.on = true; await (await import('../lib/store.js')).q('DELETE FROM rate'); // the tests before used up the hourly orders
  assert.equal((await call('/token/solana/' + mintOf(1))).d.symbol, 'P1');
  const o = await order({ token: mintOf(1) }); assert.equal(o.s, 200, JSON.stringify(o.d)); assert.ok(Number(o.d.pay.amount) >= 0.5 / 60.2 && Number(o.d.pay.amount) < 0.0084);
  assert.equal((await call('/pools?net=all&view=trending')).d.pools.length, 28);
  busy.on = false;
});

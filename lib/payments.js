// Verifies payments by reading the blockchain. Never uses or needs a private key.
import { randomInt } from 'node:crypto';
import { config, NETWORKS, UserError } from './config.js';
import { request } from './market.js';

export const DECIMALS = 9; // amounts stored in lamports / gwei

// Rounds up to 0.00001 and adds a random fraction: every order has a unique amount.
export async function quote(usd, coinPrice, isTaken) {
  const steps = BigInt(Math.ceil((usd / coinPrice) * 1e5));
  for (let i = 0; i < 200; i++) {
    const units = steps * 10000n + BigInt(randomInt(1, 10000));
    if (!await isTaken(units.toString())) return units.toString();
  }
  throw new UserError('Too many open orders right now. Try again shortly.', 503);
}

// Always asks for a fresh price: a stale one must never set what a customer pays.
// A second, independent source answers when the first one is busy.
const spot = async net => Number((await (await fetch(`${config.market.spotUrl}/${NETWORKS[net].coin}-USD/spot`, { signal: AbortSignal.timeout(8000) })).json()).data.amount);
const onchain = async net => Number(Object.values((await request(`/simple/networks/${net}/token_price/${NETWORKS[net].wrapped}`, 1000)).data.attributes.token_prices)[0]);
export async function getCoinPrice(net) {
  for (const ask of [onchain, spot]) {
    try { const price = await ask(net); if (price > 0) return price; } catch { /* the next source */ }
  }
  throw new UserError('Couldn’t get a coin price right now. Try again in a minute.', 503);
}

export function formatUnits(units) {
  const s = units.padStart(DECIMALS + 1, '0');
  return `${s.slice(0, -DECIMALS)}.${s.slice(-DECIMALS)}`;
}

async function rpc(url, method, params) {
  let json;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12000) });
    json = await res.json();
  } catch {
    throw new UserError('The network did not respond. Your payment is not lost: try verifying again.', 502);
  }
  if (json.error) throw new UserError('The network refused the lookup. Try verifying again shortly.', 502);
  return json.result;
}

const PENDING = 'The transaction is not confirmed yet. Wait a minute and verify again.';
const WRONG = 'This transaction did not send the exact order amount to the given wallet.';

export function checkTxFormat(net, tx) {
  const ok = NETWORKS[net].kind === 'evm' ? /^0x[0-9a-fA-F]{64}$/.test(tx) : /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(tx);
  if (!ok) throw new UserError('That doesn’t look like a transaction hash for this network.');
  return NETWORKS[net].kind === 'evm' ? tx.toLowerCase() : tx;
}

// Throws UserError on any mismatch; returns the block time (ms) if valid.
export async function verifyPayment(order, tx) {
  const net = NETWORKS[order.pay_net];
  const due = BigInt(order.amount_units);
  let time;
  if (net.kind === 'solana') {
    const t = await rpc(net.rpc, 'getTransaction', [tx, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }]);
    if (!t) throw new UserError(PENDING, 409);
    if (!t.meta || t.meta.err) throw new UserError('This transaction failed on the network.');
    const i = t.transaction.message.accountKeys.findIndex(k => (k.pubkey ?? k) === order.wallet);
    if (i < 0 || BigInt(t.meta.postBalances[i]) - BigInt(t.meta.preBalances[i]) !== due) throw new UserError(WRONG);
    time = t.blockTime * 1000;
  } else {
    const [t, receipt, head] = await Promise.all([
      rpc(net.rpc, 'eth_getTransactionByHash', [tx]), rpc(net.rpc, 'eth_getTransactionReceipt', [tx]), rpc(net.rpc, 'eth_blockNumber', []),
    ]);
    if (!t || !receipt) throw new UserError(PENDING, 409);
    if (receipt.status !== '0x1') throw new UserError('This transaction failed on the network.');
    if (t.to?.toLowerCase() !== order.wallet.toLowerCase() || BigInt(t.value) !== due * 10n ** 9n) throw new UserError(WRONG);
    if (Number(BigInt(head) - BigInt(receipt.blockNumber)) < net.confirmations) throw new UserError(PENDING, 409);
    const block = await rpc(net.rpc, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
    if (!block) throw new UserError(PENDING, 409);
    time = Number(BigInt(block.timestamp)) * 1000;
  }
  if (time < order.created_at - 120000) throw new UserError('This transaction is older than the order.');
  return time;
}

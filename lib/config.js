import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && !process.env.PUMDEX_NO_ENV_FILE) process.loadEnvFile(envFile);

const e = (k, d = '') => (process.env[k] ?? '').trim() || d;
const SOL_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RE = /^0x[0-9a-fA-F]{40}$/;

// Vercel has no permanent disk: profile sales open there only once a Postgres database is connected.
export const hosted = !!process.env.VERCEL;
const databaseUrl = e('DATABASE_URL') || e('POSTGRES_URL');
// Render's disk is also erased on every restart, so orders need Postgres there too.
const onRender = !!process.env.RENDER;
export const durable = !(hosted || onRender) || !!databaseUrl;
const solWallet = durable ? e('WALLET_SOLANA') : '';
const evmWallet = durable ? e('WALLET_EVM') : '';
if (solWallet && !SOL_RE.test(solWallet)) throw new Error('WALLET_SOLANA does not look like a Solana address. Use the wallet’s public address.');
if (evmWallet && !EVM_RE.test(evmWallet)) throw new Error('WALLET_EVM does not look like a valid 0x address. Use the wallet’s public address.');

const plan = e('COINGECKO_PLAN', 'keyless');
if (!['keyless', 'demo', 'pro'].includes(plan)) throw new Error('COINGECKO_PLAN must be keyless, demo or pro.');
if (plan !== 'keyless' && !e('COINGECKO_API_KEY')) throw new Error(`COINGECKO_PLAN=${plan} requires COINGECKO_API_KEY.`);
const price = Number(e('PRICE_USD', '0.5'));
if (!(price > 0)) throw new Error('PRICE_USD must be a number greater than zero.');

const updatePrice = Number(e('UPDATE_PRICE_USD', '0.5'));
if (!(updatePrice > 0)) throw new Error('UPDATE_PRICE_USD must be a number greater than zero.');

export const config = {
  databaseUrl,
  siteName: e('SITE_NAME', 'Pumdex'),
  port: Number(e('PORT', '3000')),
  host: e('HOST') || undefined, // set to 127.0.0.1 behind a proxy
  priceUsd: price,
  updatePriceUsd: updatePrice,
  adminPassword: e('ADMIN_PASSWORD'),
  autoApprove: e('AUTO_APPROVE') === 'true',
  // Render sits behind Cloudflare, which sets this header itself: visitors can't fake it.
  ipHeader: onRender ? 'cf-connecting-ip' : null,
  trustProxy: hosted || e('TRUST_PROXY') === 'true',
  hiddenTokens: e('HIDDEN_TOKENS').split(/[\s,]+/).filter(Boolean),
  dataDir: e('DATA_DIR', hosted ? '/tmp/pumdex' : path.join(ROOT, 'data')),
  quoteMinutes: 60,
  pump: {
    enabled: e('PUMP_FEED', 'true') === 'true',
    url: e('PUMPPORTAL_URL', 'wss://pumpportal.fun/api/data'),
    apiKey: e('PUMPPORTAL_API_KEY'),
    hours: Number(e('LAUNCH_HOURS', '48')),
    photoEveryMs: Number(e('PHOTO_EVERY_MS', '20000')),
    gateways: [...new Set([e('IPFS_GATEWAY') && e('IPFS_GATEWAY').replace(/\/*$/, '/'), 'https://ipfs.filebase.io/ipfs/', 'https://gateway.pinata.cloud/ipfs/'].filter(Boolean))],
  },
  market: {
    base: e('MARKET_BASE_URL', {
      keyless: 'https://api.geckoterminal.com/api/v2',
      demo: 'https://api.coingecko.com/api/v3/onchain',
      pro: 'https://pro-api.coingecko.com/api/v3/onchain',
    }[plan]),
    headers: {
      accept: 'application/json',
      ...(plan === 'demo' && { 'x-cg-demo-api-key': e('COINGECKO_API_KEY') }),
      ...(plan === 'pro' && { 'x-cg-pro-api-key': e('COINGECKO_API_KEY') }),
    },
    rpm: Number(e('UPSTREAM_RPM', { keyless: '10', demo: '90', pro: '250' }[plan])),
    // With COINGECKO_PLAN=keyless and a free Demo key, the key (10,000 calls a month) is used only while the keyless source refuses.
    reserve: plan === 'keyless' && (e('COINGECKO_API_KEY') || e('MARKET_RESERVE_URL')) ? { base: e('MARKET_RESERVE_URL', 'https://api.coingecko.com/api/v3/onchain'), headers: { accept: 'application/json', 'x-cg-demo-api-key': e('COINGECKO_API_KEY') }, rpm: 30 } : null,
    spotUrl: e('SPOT_URL', 'https://api.coinbase.com/v2/prices'),
  },
};

// id = identifier used by GeckoTerminal
export const NETWORKS = {
  solana: { name: 'Solana', coin: 'SOL', kind: 'solana', wallet: solWallet, rpc: e('RPC_SOLANA', 'https://api.mainnet-beta.solana.com'),
    wrapped: 'So11111111111111111111111111111111111111112', tx: 'https://solscan.io/tx/', account: 'https://solscan.io/account/' },
  eth: { name: 'Ethereum', coin: 'ETH', kind: 'evm', chainId: 1, confirmations: 3, wallet: evmWallet, rpc: e('RPC_ETH', 'https://ethereum-rpc.publicnode.com'),
    wrapped: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', tx: 'https://etherscan.io/tx/', account: 'https://etherscan.io/address/' },
  base: { name: 'Base', coin: 'ETH', kind: 'evm', chainId: 8453, confirmations: 10, wallet: evmWallet, rpc: e('RPC_BASE', 'https://base-rpc.publicnode.com'),
    wrapped: '0x4200000000000000000000000000000000000006', tx: 'https://basescan.org/tx/', account: 'https://basescan.org/address/' },
  bsc: { name: 'BNB Chain', coin: 'BNB', kind: 'evm', chainId: 56, confirmations: 10, wallet: evmWallet, rpc: e('RPC_BSC', 'https://bsc-rpc.publicnode.com'),
    wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', tx: 'https://bscscan.com/tx/', account: 'https://bscscan.com/address/' },
};

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function checkNetwork(id) {
  if (!Object.hasOwn(NETWORKS, id)) throw new UserError('Unsupported network.');
  return NETWORKS[id];
}

// Uniswap v4 pools use 32-byte ids, hence the alternative length.
export function checkAddress(net, addr, { pool = false } = {}) {
  const evm = checkNetwork(net).kind === 'evm';
  const ok = evm ? (EVM_RE.test(addr) || (pool && /^0x[0-9a-fA-F]{64}$/.test(addr))) : SOL_RE.test(addr);
  if (!ok) throw new UserError(`This address is not valid on ${NETWORKS[net].name}.`);
  return evm ? addr.toLowerCase() : addr;
}

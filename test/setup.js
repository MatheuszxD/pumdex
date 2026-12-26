import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { startFake, MERCHANT } from './fake.js';
export const fake = await startFake();
const u = `http://127.0.0.1:${fake.address().port}`;
Object.assign(process.env, { PUMDEX_NO_ENV_FILE: '1', PORT: process.env.TEST_PORT ?? '0', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'pumdex-')), MARKET_BASE_URL: u, PUMPPORTAL_URL: u.replace('http', 'ws'), IPFS_GATEWAY: u + '/ipfs', RPC_SOLANA: u, RPC_ETH: u, RPC_BASE: u, RPC_BSC: u,
  WALLET_SOLANA: MERCHANT.sol, WALLET_EVM: MERCHANT.evm, ADMIN_PASSWORD: 'test-only-password', UPSTREAM_RPM: '1000', PHOTO_EVERY_MS: '200', SPOT_URL: u + '/spot' });
export const { server } = await import('../local.js');
if (!server.listening) await new Promise(r => server.once('listening', r));
export const base = `http://127.0.0.1:${server.address().port}`;
export const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

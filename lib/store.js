// Orders, logos and limits. Uses Postgres when DATABASE_URL is set, otherwise the local SQLite file.
import { config } from './config.js';

// Added after the first version: root (the order that first bought the profile this one updates) and banner.
const SCHEMA = `CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, net TEXT NOT NULL, token TEXT NOT NULL, name TEXT, symbol TEXT,
  description TEXT, website TEXT, x TEXT, telegram TEXT, logo TEXT,
  pay_net TEXT NOT NULL, wallet TEXT NOT NULL, amount_units TEXT NOT NULL, price_usd DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL, note TEXT, tx TEXT,
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, paid_at BIGINT, live_at BIGINT);
CREATE TABLE IF NOT EXISTS snaps (path TEXT PRIMARY KEY, at BIGINT NOT NULL, value TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS orders_tx ON orders(pay_net, tx) WHERE tx IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_amount ON orders(pay_net, wallet, amount_units);
CREATE INDEX IF NOT EXISTS orders_live ON orders(net, token, status);
CREATE TABLE IF NOT EXISTS logos (file TEXT PRIMARY KEY, data BYTEA NOT NULL);
CREATE TABLE IF NOT EXISTS rate (id TEXT PRIMARY KEY, n INTEGER NOT NULL, until BIGINT NOT NULL);`;

async function openPostgres() {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, Number); // 64-bit integers hold timestamps here, safe as numbers
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 4, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
  pool.on('error', err => console.error('[store]', err.message));
  // The lock stops two cold starts from creating the tables at the same moment.
  await pool.query(`BEGIN; SELECT pg_advisory_xact_lock(74201); ${SCHEMA} ALTER TABLE orders ADD COLUMN IF NOT EXISTS root TEXT, ADD COLUMN IF NOT EXISTS banner TEXT; COMMIT;`);
  return async (sql, args) => { let i = 0; return (await pool.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };
}
async function openLocal() {
  const { db } = await import('./db.js');
  db.exec(SCHEMA);
  const have = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
  for (const c of ['root', 'banner']) if (!have.includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} TEXT`);
  return async (sql, args) => db.prepare(sql).all(...args);
}

let opening;
export async function q(sql, ...args) {
  opening ??= (config.databaseUrl ? openPostgres() : openLocal()).catch(err => { opening = null; throw err; });
  return (await opening)(sql, args);
}
export const one = async (sql, ...args) => (await q(sql, ...args))[0] ?? null;
export const isDuplicate = err => err?.code === '23505' || /UNIQUE/.test(err?.message ?? '');

// Counts attempts across every server instance. Returns the count in the current window.
export async function bump(id, windowMs) {
  const now = Date.now();
  if (Math.random() < 0.02) await q('DELETE FROM rate WHERE until < ?', now);
  const r = await one(`INSERT INTO rate (id, n, until) VALUES (?, 1, ?) ON CONFLICT (id) DO UPDATE SET
    n = CASE WHEN rate.until < ? THEN 1 ELSE rate.n + 1 END, until = CASE WHEN rate.until < ? THEN excluded.until ELSE rate.until END RETURNING n`, id, now + windowMs, now, now);
  return r.n;
}
export const attempts = async id => (await one('SELECT n FROM rate WHERE id = ? AND until >= ?', id, Date.now()))?.n ?? 0;

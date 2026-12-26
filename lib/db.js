import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
// Keeps orders created before the site was renamed.
for (const end of ['', '-wal', '-shm']) {
  const old = path.join(config.dataDir, 'breu.db' + end), now = path.join(config.dataDir, 'pumdex.db' + end);
  if (fs.existsSync(old) && !fs.existsSync(now)) fs.renameSync(old, now);
}
export const db = new DatabaseSync(path.join(config.dataDir, 'pumdex.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');

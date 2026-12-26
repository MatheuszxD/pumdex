// Runs the site on a computer or on a regular server.
import http from 'node:http';
import { config, NETWORKS } from './lib/config.js';
import { handler } from './lib/app.js';
import * as orders from './lib/orders.js';
import * as launches from './lib/launches.js';

export const server = http.createServer(handler);
const tidy = () => orders.cleanup().catch(err => console.error(err));
tidy();
launches.start();
setInterval(tidy, 864e5).unref();
server.listen(config.port, config.host, () => {
  console.log(`${config.siteName} running at http://localhost:${server.address().port}`);
  if (!Object.values(NETWORKS).some(n => n.wallet)) console.log('Warning: no wallet in .env. Profile sales are disabled.');
  if (config.adminPassword.length < 12) console.log('Warning: /admin is disabled. Set ADMIN_PASSWORD (12+ characters) in .env.');
});

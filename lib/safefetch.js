// Token creators choose these URLs, so treat them as hostile: https only, public IPs only, small, short.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) blocked.addSubnet(a, n, 'ipv4');
const publicIp = ip => net.isIPv4(ip) && !blocked.check(ip, 'ipv4');

// Runs at connect time, so a DNS answer can't change between check and use. IPv4 only.
function lookup(host, opts, cb) {
  dns.lookup(host, { family: 4, all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || !list.every(a => publicIp(a.address))) return cb(new Error('blocked address'));
    opts.all ? cb(null, list) : cb(null, list[0].address, 4);
  });
}

export function fetchPublicJson(url, { maxBytes = 65536, timeout = 8000, redirects = 2 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' || (u.port && u.port !== '443') || u.username || net.isIP(u.hostname.replace(/[[\]]/g, ''))) return reject(new Error('blocked url'));
    const req = https.get(u, { lookup, headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeout) }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        let next; try { next = new URL(res.headers.location, u).href; } catch (e) { return reject(e); }
        return resolve(fetchPublicJson(next, { maxBytes, timeout, redirects: redirects - 1 }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
      const chunks = []; let size = 0;
      res.on('data', c => { size += c.length; if (size > maxBytes) req.destroy(new Error('too large')); else chunks.push(c); });
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks))); } catch (e) { reject(e); } });
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

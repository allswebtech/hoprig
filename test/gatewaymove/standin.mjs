// A made-up gateway program for the move's tests: it reads its data folder like the real one would matter to a move.
//   storage.sqlite       JSON: { keyId, accounts: [{ id, authType }], combos: n, keys: n }
//   storage.sqlite-wal   JSON lines, more accounts that were not yet in the main file
//   server.env           KEY_ID=<what opens the accounts>
// An account is listed with a masked key only when server.env holds the key id of the database (else it is listed with no
// key, as a gateway lists an account it could not open). It writes cli-token (mode 600) and answers only with it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const dir = arg('--data-dir');
const port = Number(arg('--port'));
const read = (n) => {
  try {
    return fs.readFileSync(path.join(dir, n), 'utf8');
  } catch {
    return '';
  }
};
const db = JSON.parse(read('storage.sqlite') || '{}');
if (!read('server.env')) {
  console.error('[bootstrap] Error: no server.env in the data folder');
  process.exit(3);
}
const keyId = (/^KEY_ID=(.*)$/m.exec(read('server.env')) || [])[1];
const extra = read('storage.sqlite-wal').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const token = crypto.randomBytes(32).toString('hex');
fs.writeFileSync(path.join(dir, 'cli-token'), token, { mode: 0o600 });
fs.appendFileSync(path.join(dir, 'standin-started.txt'), `${process.env.HOST || 'nohost'}\n`);
http.createServer((q, s) => {
  if (q.headers['x-trouteai-cli-token'] !== token) {
    s.statusCode = 401;
    return s.end('{}');
  }
  const url = q.url.split('?')[0];
  s.setHeader('content-type', 'application/json');
  if (url === '/api/providers') {
    const open = keyId === db.keyId;
    const list = [...(db.accounts || []), ...extra].map((a) => ({ id: a.id, authType: a.authType, ...(a.authType === 'apikey' && open ? { apiKey: 'xx...yy' } : {}) }));
    return s.end(JSON.stringify({ connections: list, total: list.length }));
  }
  if (url === '/api/combos') return s.end(JSON.stringify({ combos: Array.from({ length: db.combos || 0 }, (_, i) => ({ id: `c${i}` })) }));
  if (url === '/api/keys') return s.end(JSON.stringify({ keys: Array.from({ length: db.keys || 0 }, (_, i) => ({ id: `k${i}` })) }));
  s.statusCode = 404;
  return s.end('{}');
}).listen(port, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));

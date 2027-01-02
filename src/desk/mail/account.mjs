// One email account's settings and app password: a file of its own in the account's key folder (mode 600), never in the
// store, in a backup only inside the seal, never answered back. Desk's process and the tests only.
import fs from 'node:fs';
import path from 'node:path';
import { accountDir } from '../paths.mjs';

export const accountFile = (id) => path.join(accountDir(id), 'mail.json');

export function writeAccount(id, cfg) {
  fs.mkdirSync(accountDir(id), { recursive: true, mode: 0o700 });
  fs.writeFileSync(accountFile(id), `${JSON.stringify(cfg)}\n`, { mode: 0o600 });
}
export function readAccount(id) {
  try {
    return JSON.parse(fs.readFileSync(accountFile(id), 'utf8'));
  } catch {
    return null;
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
/** An account's servers: a name or an address, a port, TLS or STARTTLS; without either only on this computer itself. */
export const serverOk = (host, port, security) => /^[A-Za-z0-9.:-]{1,253}$/.test(host) && port >= 1 && port <= 65535 && (security !== 'none' || LOOPBACK.has(host));

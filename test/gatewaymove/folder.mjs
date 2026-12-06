// Shared by the move's gateway tests: a made-up data folder, a made-up add-on, the stand-in program.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STANDIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'standin.mjs');
export const PROGRAM = [process.execPath, STANDIN];

/** A made-up data folder of a stopped gateway: two accounts (one more in its -wal), one combo, one key. */
export function makeFolder(dir, { keyId = 'key-one', wal = true, env = true, dotenv = true } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const w = (n, text) => fs.writeFileSync(path.join(dir, n), text, { mode: 0o600 });
  w('storage.sqlite', JSON.stringify({ keyId, accounts: [{ id: 'a1', authType: 'apikey' }, { id: 'a2', authType: 'oauth' }], combos: 1, keys: 1 }));
  if (wal) {
    w('storage.sqlite-wal', `${JSON.stringify({ id: 'a3', authType: 'apikey' })}\n`);
    w('storage.sqlite-shm', 'shm');
  }
  if (env) w('server.env', `KEY_ID=${keyId}\nHOST=0.0.0.0\nAPI_KEY_SECRET=made-up-secret-one\n`);
  w('initial-admin-password.txt', 'made-up-first-password\n');
  if (dotenv) w('.env', 'HOST=0.0.0.0\nNEXT_PUBLIC_BASE_URL=http://old.example.com\nLOG_LEVEL=info\n');
  w('cli-token', 'a'.repeat(64));
  fs.mkdirSync(path.join(dir, 'db_backups'), { mode: 0o700 });
  w('db_backups/old.sqlite', 'old');
  return dir;
}

/** A made-up add-on: runs or not as the test says, stop() ends it, start() makes it run. */
export function fakeAddon({ up = false, id = 'trouteai', port = 20123 } = {}) {
  const a = {
    id,
    title: 'TRouteAI',
    gateway: { port },
    up,
    calls: [],
    answering: async () => ({ up: a.up, mine: a.up }),
    stop: async () => {
      a.calls.push('stop');
      a.up = false;
      return { ok: true };
    },
    start: async () => {
      a.calls.push('start');
      if (a.startFails) return { ok: false, error: a.startFails };
      a.up = true;
      return { ok: true };
    },
    command: () => ['/usr/bin/trouteai', '--port', String(port)],
    listen: () => ({ args: [], env: { HOST: '127.0.0.1' } }),
    title2: 'x',
  };
  return a;
}

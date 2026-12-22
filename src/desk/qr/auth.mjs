// The WhatsApp keys of one QR link: Baileys' own useSqliteAuthState in the link's folder of Desk's key folder
// (paths.mjs linkAuthFile: `<config>/desk/links/<number>/auth.sqlite`), on Node's built-in node:sqlite. Never
// better-sqlite3: it is a native addon, and Desk's process allows none (deps.mjs deskNodeFlags).
//
// "Treat the session database like a private key" (Baileys' docs/production.mdx): the folder is mode 700, the files
// 600, the key wall holds the folder in every mode, and a backup or a move never carries it.
import fs from 'node:fs';
import path from 'node:path';
import { linkAuthFile } from '../paths.mjs';

const FILES = (f) => [f, `${f}-wal`, `${f}-shm`, `${f}-journal`];

const tighten = (file) => {
  if (process.platform === 'win32') return;
  for (const f of FILES(file)) {
    try {
      fs.chmodSync(f, 0o600);
    } catch {
      /* the -wal and -shm files come and go */
    }
  }
};

/**
 * Open the keys of number `id` with Baileys (`baileys`: the imported library). → { state, saveCreds, close, linked() }:
 * `state` goes to the socket as `auth` (its key store wrapped in Baileys' cache where the library has it); linked() is
 * true once WhatsApp gave this link its account (`creds.me`).
 */
export async function openAuth(baileys, id, { logger } = {}) {
  const dbPath = linkAuthFile(id);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(path.dirname(dbPath), 0o700);
  const a = await baileys.useSqliteAuthState({ dbPath, driver: 'node:sqlite' });
  tighten(dbPath);
  const keys = typeof baileys.makeCacheableSignalKeyStore === 'function' ? baileys.makeCacheableSignalKeyStore(a.state.keys, logger) : a.state.keys;
  let open = true;
  return {
    state: { creds: a.state.creds, keys },
    async saveCreds() {
      if (!open) return;
      await a.saveCreds();
      tighten(dbPath);
    },
    close() {
      if (!open) return;
      open = false;
      a.close();
    },
    linked: () => !!a.state.creds?.me,
  };
}

/** Forget the keys of number `id` (logged out on the phone: they are dead, and a new link needs fresh ones). */
export function forgetAuth(id) {
  for (const f of FILES(linkAuthFile(id))) fs.rmSync(f, { force: true });
}

// Desk in a backup (docs/BACKUP.md, group `desk`; docs/DESK.md). What is carried, all inside the seal: the store
// (desk.sqlite, as a copy SQLite makes while Desk runs, never a plain copy of a file in use), its media (posts' files
// too), and the key file of each API number and of each other account. Never carried: a QR number's WhatsApp link (<config>/desk/links: a second computer on one number
// would fight the first and break its keys), the local key, and the sign-ins of the people's devices.
//
//   deskSeam()         for gatherBackup: the store's copy, asked of the running Desk over its local socket
//                      (POST /local/backup); when Desk does not run, made here with SQLite's own backup
//   deskRestoreSeam()  for restoreBackup: a running Desk is paused (it has ended) before its files are swapped and started again after;
//                      every QR number then asks to be linked again (POST /local/restored, at Desk's next start)
import fs from 'node:fs';
import path from 'node:path';
import { backupCopyDir, storeFile } from '../desk/paths.mjs';
import { callDesk, readLocalKey } from '../desk/localapi.mjs';
// The store (node:sqlite) is loaded only when a copy is made here: a backup without Desk never loads it.
const openStore = async (file) => (await import('../desk/store.mjs')).openStore(file);

const ownerDir = (d) => {
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(d, 0o700);
  } catch {
    /* Windows: no mode bits */
  }
};
const inside = (file, dir) => {
  const f = path.resolve(file);
  return f.startsWith(path.resolve(dir) + path.sep);
};

/**
 * → async () → { none: true } (no store) | { included: true, data } | { included: false, why }. `call`, `key`, `open`,
 * `file`: stand-ins for tests. The copy is deleted at once, whatever happens.
 */
export function deskSeam({ call = callDesk, key = readLocalKey, open = openStore, file = storeFile, timeoutMs = 120_000 } = {}) {
  return async () => {
    if (!fs.existsSync(file())) return { none: true };
    let copy = null;
    try {
      const k = key();
      if (k) {
        try {
          const r = await call('POST /local/backup', {}, { key: k, timeoutMs });
          copy = r && typeof r.file === 'string' && inside(r.file, backupCopyDir()) ? r.file : null;
        } catch {
          copy = null; // Desk does not run (or does not answer): the copy is made here
        }
      }
      if (!copy) {
        ownerDir(backupCopyDir());
        copy = path.join(backupCopyDir(), `desk-${process.pid}-${Date.now()}.sqlite`);
        const s = await open(file());
        try {
          await s.backup(copy);
        } finally {
          s.close();
        }
      }
      return { included: true, data: fs.readFileSync(copy) };
    } catch (e) {
      return { included: false, why: `Inbox's store could not be copied: ${String((e && e.message) || e).slice(0, 160)}` };
    } finally {
      if (copy) fs.rmSync(copy, { force: true });
    }
  };
}

/**
 * → { before(), after({ restored }) }. `addon`: Desk's add-on (look, pause, start); `mark()`: Desk's next start asks every
 * QR number to be linked again (config.json desk.restored). Never throws: a Desk that does not come back says so in the
 * restore's answer (`said`).
 */
export function deskRestoreSeam({ addon = null, mark = null } = {}) {
  let was = false;
  const deps = async () => {
    const a = addon || (await import('../addons/desk.mjs')).desk;
    const m = mark || (async () => (await import('../addons/desk.mjs')).markRestored());
    return { a, m };
  };
  return {
    async before() {
      const { a } = await deps();
      was = !!(await a.look().catch(() => null));
      if (!was) return;
      // Paused, never turned off: his setting stays, so a start that fails after the restore is tried again at the
      // dashboard's next start. A Desk that did not end stops the restore before any file is replaced.
      const r = await a.pause();
      if (!r || r.ok === false) throw new Error((r && r.error) || 'Inbox did not stop');
    },
    async after({ restored = false } = {}) {
      const { a, m } = await deps();
      if (restored) await m();
      if (!was) return { said: restored ? 'Inbox\'s chats are back: when you turn Inbox on, link each WhatsApp number again.' : null };
      const r = await a.start().catch((e) => ({ ok: false, error: e.message }));
      return { said: r && r.ok ? (restored ? 'Inbox runs again with its chats back: link each WhatsApp number again (Inbox, Settings, Numbers).' : null) : `Inbox did not start again: ${(r && r.error) || 'no reason given'}` };
    },
  };
}

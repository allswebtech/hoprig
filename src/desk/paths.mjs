// Where Desk keeps things. Desk is Hoprig's WhatsApp inbox add-on (docs/DESK.md); it runs as its own process under
// Node's permission model, which may read only Hoprig's install folder, Desk's libraries and the two Desk folders
// below, and write only in the two Desk folders (src/desk/deps.mjs deskNodeFlags). So every file Desk itself opens is
// named here, inside one of them.
//
// Both Desk folders are key folders (src/paths.mjs keyDirs, src/keywall.mjs): no session's tools read them, in any mode.
//   <config>/desk   what signs in: each QR link's WhatsApp keys, each API number's token and app secret, the local key
//                   between the dashboard and Desk, the sign-ins of the people's devices
//   <state>/desk    the customers' data: the store (desk.sqlite), media, the local socket, a backup copy while one is made
// Only node: imports and Hoprig's own path functions, so Desk's process can load it under its permissions.
import crypto from 'node:crypto';
import path from 'node:path';
import { configDir, stateDir, toolsDir } from '../paths.mjs';

/** Desk's own port: after the dashboard (7433), the router (7434) and the preview proxy (7435), below the previews (7440-7499). */
export const DESK_PORT = 7436;

/** <config>/desk: the keys (see the header). Mode 700, files 600. */
export const deskKeyDir = () => path.join(configDir(), 'desk');
/** <state>/desk: the customers' data (see the header). Mode 700, files 600. */
export const deskDataDir = () => path.join(stateDir(), 'desk');
/** Where Desk's outside libraries are installed from its exact lock (src/desk/deps.mjs): no key, no customer data. */
export const deskToolsDir = () => path.join(toolsDir(), 'desk');

/** The store: one SQLite file (src/desk/store.mjs openStore), with its -wal and -shm beside it. */
export const storeFile = () => path.join(deskDataDir(), 'desk.sqlite');
/** Media of messages, one file per message part, named by Desk (never by a customer). */
export const mediaDir = () => path.join(deskDataDir(), 'media');
/** A composer's files until they are sent (routes.mjs upload); a sent one goes once the outbox copied it. */
export const uploadsDir = () => path.join(mediaDir(), 'uploads');
/** Written by the dashboard after a restore: Desk's next start marks what waited before anything can go (server.mjs). */
export const restoredFile = () => path.join(deskDataDir(), 'restored');
/** Where Desk writes the copy of its store that a backup asks for (localapi `POST /local/backup`); the dashboard takes it away. */
export const backupCopyDir = () => path.join(deskDataDir(), 'backup');

/** The sign-ins: one-use links, the owner's tickets, the people's devices (src/desk/store.mjs openSignins). Never in a backup. */
export const signinFile = () => path.join(deskKeyDir(), 'signin.sqlite');
/** The key the dashboard and Desk prove themselves with to each other (src/desk/localapi.mjs). Never in a backup. */
export const localKeyFile = () => path.join(deskKeyDir(), 'local.key');
/** The QR links: one folder per number with Baileys' useSqliteAuthState file and the one-socket lock. Never in a backup or a move. */
export const linksDir = () => path.join(deskKeyDir(), 'links');
/** The API numbers: one `<number>.env` file each (WHATSAPP_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN). In a backup only inside the seal. */
export const apiKeysDir = () => path.join(deskKeyDir(), 'api');

/** The keys of every other channel's accounts (channels/), one folder per account. In a backup only inside the seal; never in a move. */
export const accountsDir = () => path.join(deskKeyDir(), 'accounts');
/** Desk's id of a number in the store: `n_` and letters, digits, `_` or `-` (also a file name, so nothing else). */
export const NUMBER_ID = /^n_[A-Za-z0-9_-]{4,40}$/;
const numberId = (id) => {
  if (typeof id !== 'string' || !NUMBER_ID.test(id)) throw new Error('not an Inbox number id');
  return id;
};
/** The folder of one QR link (`useSqliteAuthState` keeps its file `auth.sqlite` there; `lock` is the one-socket lock). */
export const linkDir = (id) => path.join(linksDir(), numberId(id));
export const accountDir = (id) => path.join(accountsDir(), numberId(id));
export const linkAuthFile = (id) => path.join(linkDir(id), 'auth.sqlite');
export const linkLockFile = (id) => path.join(linkDir(id), 'lock');
/** The key file of one API number. */
export const apiKeyFile = (id) => path.join(apiKeysDir(), `${numberId(id)}.env`);
/**
 * Meta's payloads of an API number that Desk answered 200 to and has not stored yet (customers' data: in the data
 * folder): one file each until the store took it, so a failure after the answer loses nothing (Meta does not send again).
 */
export const hookQueuesDir = () => path.join(deskDataDir(), 'hook-queue');
export const hookQueueDir = (id) => path.join(hookQueuesDir(), numberId(id));
/** The file `hoprig desk export` asks for (route POST /local/export): made here, copied out and deleted by the command. */
export const exportsDir = () => path.join(deskDataDir(), 'export');

/**
 * The local socket the dashboard calls Desk on (localapi.mjs, direction "to Desk"): `<state>/desk/desk.sock`, on
 * Windows a named pipe whose name comes from the state folder (two Hoprig homes on one computer get two pipes). The
 * public link never points at it.
 */
export function deskSocket(platform = process.platform) {
  if (platform === 'win32') {
    const tag = crypto.createHash('sha256').update(path.resolve(deskDataDir()).toLowerCase()).digest('hex').slice(0, 16);
    return `\\\\.\\pipe\\hoprig-desk-${tag}`;
  }
  return path.join(deskDataDir(), 'desk.sock');
}
/** A Unix socket's path has room for about 104 bytes (macOS; 108 on Linux): longer ones cannot be listened on. */
export const SOCKET_MAX = 103;
export const socketTooLong = (p, platform = process.platform) => platform !== 'win32' && Buffer.byteLength(p) > SOCKET_MAX;

// The push address of server.notify, kept apart from config.json: its `url` (a push URL is a capability: whoever has
// it can send to the owner's phone) and its `headers` (a token for his own receiver) live in a key file of their own,
// <config>/notify-push.json (mode 600), because a session may read config.json (keywall.mjs keeps it readable) and
// holds a read of this file. config.mjs gives them back in server.notify when it loads (every reader sees the same
// server.notify as before), splits them off when it saves, and moves them out of a config.json an older Hoprig wrote,
// once. Like the rest of `server`, the file stays with this computer: a move and a backup do not carry it.
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from './paths.mjs';
import { replaceFile } from './replacefile.mjs';

const PUSH_KEYS = ['url', 'headers'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const pushFile = () => path.join(configDir(), 'notify-push.json');

/** The push part of a notify setting: { url?, headers? }, or null when it has neither. */
function pushOf(n) {
  if (!isObj(n)) return null;
  const out = {};
  if (typeof n.url === 'string' && n.url) out.url = n.url;
  if (isObj(n.headers) && Object.keys(n.headers).length) out.headers = n.headers;
  return Object.keys(out).length ? out : null;
}

/** Whether a notify setting carries a push part (an older config.json, or a save about to be split). */
export const hasPush = (n) => isObj(n) && PUSH_KEYS.some((k) => Object.hasOwn(n, k));

/** The notify setting without its push part (null stays null). */
export function withoutPush(n) {
  if (!isObj(n)) return n;
  const { url: _u, headers: _h, ...rest } = n;
  return rest;
}

/** The key file's push part, or null (none, or not readable). */
export function readPush() {
  try {
    return pushOf(JSON.parse(fs.readFileSync(pushFile(), 'utf8')));
  } catch {
    return null;
  }
}

/** Keep the push part of `n` in the key file; none: the file goes. */
export function writePush(n) {
  const p = pushOf(n);
  if (!p) {
    fs.rmSync(pushFile(), { force: true });
    return;
  }
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const tmp = `${pushFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`, { mode: 0o600 });
  replaceFile(tmp, pushFile());
}

/** server.notify as every reader gets it: config.json's part with the key file's push part. */
export function joinPush(n) {
  const p = readPush();
  if (!p) return n;
  return { ...(isObj(n) ? n : {}), ...p };
}

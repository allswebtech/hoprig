// The gateway's part of a backup (docs/BACKUP.md): ONE ask of the running gateway for its own settings backup
// (POST /api/settings/backup/export: accounts, combos, keys, settings; no history), over loopback with its command
// token. The accounts and keys come sealed by the gateway under a random passphrase that Hoprig makes for this one
// backup; the passphrase is kept only inside Hoprig's own sealed backup file, next to the gateway's file. A restore
// hands both back to the running gateway (POST /api/settings/backup/import). A backup never stops the gateway and never
// copies its database: a gateway that is not set up is no part of the backup, and one that does not answer, or whose
// version has no such route yet (older than 1.3.0), is listed as "not included" with the reason, and the backup goes on.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { findAddon } from '../addons/index.mjs';
import { commandToken, dataFolder } from '../gateway/trouteaibase.mjs';

export const EXPORT_PATH = '/api/settings/backup/export';
export const IMPORT_PATH = '/api/settings/backup/import';
const TOKEN_HEADER = 'x-trouteai-cli-token';
const MAX_BYTES = 256 * 1024 * 1024;
/** The gateway seals its secrets only under a passphrase of 12 characters or more. */
export const PASSPHRASE_MIN = 12;

export const WHY = Object.freeze({
  notRunning: 'the gateway is not running: start it, and the next backup takes its settings',
  noExport: 'this version of the gateway cannot give its settings while it runs: update it, and the next backup takes them',
  noToken: 'the gateway\'s command token could not be read here',
  tooBig: 'the gateway\'s settings are larger than a backup takes (256 MB)',
});

export const WHY_IMPORT = Object.freeze({
  none: 'there is no gateway on this computer',
  notRunning: 'the gateway is not running',
  noImport: 'this version of the gateway cannot take a settings backup while it runs (it needs 1.3.0 or later)',
  noToken: 'the gateway\'s command token could not be read here',
  notJson: 'the gateway\'s file in the backup is not one the gateway can read',
});

/** A new passphrase for one backup: 32 random bytes, 43 characters. */
export const makePassphrase = () => crypto.randomBytes(32).toString('base64url');

/** The running gateway's port and command token, or the reason there is none: { port, token } | { none } | { why }. */
function reach({ addon, folder }, why) {
  const f = folder();
  let x = null;
  try {
    x = addon();
  } catch {
    x = null;
  }
  if (!x || !f || !fs.existsSync(f)) return { none: true };
  const token = commandToken(f);
  if (!token) return { why: why.noToken };
  let port;
  try {
    port = Number(x.gateway.port());
  } catch {
    return { why: why.notRunning };
  }
  if (!Number.isInteger(port) || port <= 0) return { why: why.notRunning };
  return { port, token };
}

const post = (fetchImpl, at, path, body, timeoutMs) =>
  fetchImpl(`http://127.0.0.1:${at.port}${path}`, {
    method: 'POST',
    headers: { [TOKEN_HEADER]: at.token, 'content-type': 'application/json' },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });

/** The gateway's own words of a refusal ({ error: { message } } or { error: "..." }), short, or null. */
async function errorText(r) {
  try {
    const j = JSON.parse(await r.text());
    const m = j && j.error && (typeof j.error === 'string' ? j.error : j.error.message);
    return typeof m === 'string' && m ? m.replace(/\s+/g, ' ').slice(0, 160) : null;
  } catch {
    return null;
  }
}

/**
 * The seam of a backup: → an async function () → { none: true } | { included: true, data, passphrase } |
 * { included: false, why }. `data` is the gateway's file as it answered; `passphrase` seals its secrets.
 * `addon()`, `folder()`, `fetchImpl`, `passphrase()`: tests hand in a stand-in gateway.
 */
export function gatewaySeam({ addon = () => findAddon('trouteai'), folder = () => dataFolder(), fetchImpl = fetch, timeoutMs = 20_000, passphrase = makePassphrase } = {}) {
  return async () => {
    const at = reach({ addon, folder }, WHY);
    if (at.none) return { none: true };
    if (at.why) return { included: false, why: at.why };
    const pass = passphrase();
    let r;
    try {
      r = await post(fetchImpl, at, EXPORT_PATH, JSON.stringify({ includeSecrets: true, passphrase: pass }), timeoutMs);
    } catch {
      return { included: false, why: WHY.notRunning };
    }
    if (r.status === 404 || r.status === 405) return { included: false, why: WHY.noExport };
    if (r.status !== 200) {
      const said = await errorText(r);
      return { included: false, why: `the gateway answered ${r.status} when it was asked for its settings${said ? `: ${said}` : ''}` };
    }
    const len = Number(r.headers.get('content-length'));
    if (len > MAX_BYTES) return { included: false, why: WHY.tooBig };
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length > MAX_BYTES) return { included: false, why: WHY.tooBig };
    return { included: true, data, passphrase: pass };
  };
}

/**
 * The seam of a restore: → an async function (data, passphrase) → { imported: true, secrets, providers, apiKeys } |
 * { imported: false, why }. Never throws. `secrets`: what the gateway said ("restored", "skipped", "none").
 */
export function gatewayImportSeam({ addon = () => findAddon('trouteai'), folder = () => dataFolder(), fetchImpl = fetch, timeoutMs = 120_000 } = {}) {
  return async (data, passphrase) => {
    let backup;
    try {
      backup = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : String(data));
    } catch {
      return { imported: false, why: WHY_IMPORT.notJson };
    }
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) return { imported: false, why: WHY_IMPORT.notJson };
    const at = reach({ addon, folder }, WHY_IMPORT);
    if (at.none) return { imported: false, why: WHY_IMPORT.none };
    if (at.why) return { imported: false, why: at.why };
    const body = { backup };
    if (typeof passphrase === 'string' && passphrase) body.passphrase = passphrase;
    let r;
    try {
      r = await post(fetchImpl, at, IMPORT_PATH, JSON.stringify(body), timeoutMs);
    } catch {
      return { imported: false, why: WHY_IMPORT.notRunning };
    }
    if (r.status === 404 || r.status === 405) return { imported: false, why: WHY_IMPORT.noImport };
    if (r.status !== 200) {
      const said = await errorText(r);
      return { imported: false, why: `the gateway answered ${r.status} to the import${said ? `: ${said}` : ''}` };
    }
    let j = null;
    try {
      j = JSON.parse(await r.text());
    } catch {
      j = null;
    }
    if (!j || j.success !== true) return { imported: false, why: 'the gateway did not say the import was done' };
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
    return { imported: true, secrets: ['restored', 'skipped', 'none'].includes(j.secrets) ? j.secrets : 'none', providers: n(j.providers), apiKeys: n(j.apiKeys) };
  };
}

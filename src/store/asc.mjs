// Apple's side of `hoprig store`: the program `asc` (github.com/rorkai/App-Store-Connect-CLI, MIT), pinned by version and
// sha256 per platform in asc.json beside this file, the way Set up's browser kit pins Chrome's shell
// (src/pcsetup/headless-shell.json). It is downloaded on first use into Hoprig's tools folder from the project's own
// GitHub release (github.com, then GitHub's release-file host) and checked against the pin before it is put in place;
// a file there that is not the pinned one is never started.
//
// It is driven with the App Store Connect API key the owner gives once (keys.mjs): the key file's path, its key id and
// issuer id go to asc in its environment only, with a config path of Hoprig's own that holds nothing (so asc reads no
// stored profile, keychain or config of anyone's) and its telemetry off. Only the commands in COMMANDS are run: never
// `asc web` (an Apple ID sign-in), `asc auth`, `asc api` or anything else. Every call asks for JSON; a failure keeps
// asc's own words as `detail`, outside text.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download } from '../pcsetup/fetchkit.mjs';
import { stateDir, toolsDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';

export const PIN_FILE = fileURLToPath(new URL('./asc.json', import.meta.url));

/** Where asc comes from. ONLY this data names an address. */
export const ASC = Object.freeze({
  host: 'github.com',
  prefix: '/rorkai/App-Store-Connect-CLI/releases/download/',
  redirectHosts: Object.freeze(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']),
  ceiling: 150_000_000, // the most one program may be (7.21.2 for macOS on Intel: 61,229,568 bytes)
});
export const ASC_PLATFORMS = Object.freeze(['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'win32-x64']);
const ASSET = { 'linux-x64': 'linux_amd64', 'linux-arm64': 'linux_arm64', 'darwin-x64': 'macOS_amd64', 'darwin-arm64': 'macOS_arm64', 'win32-x64': 'windows_amd64.exe' };

/** The release address of asc `version` for `p`. */
export const ascUrl = (version, p) => `https://${ASC.host}${ASC.prefix}${version}/asc_${version}_${ASSET[p]}`;
/** The pin's platform for this computer, or null where asc publishes no program (Windows on ARM, 32-bit). */
export const ascPlatform = (platform = process.platform, arch = process.arch) => (ASC_PLATFORMS.includes(`${platform}-${arch}`) ? `${platform}-${arch}` : null);
/** The place of asc `version` in the tools folder `tools`. */
export const ascPlace = (tools, version, p) => path.join(tools, `asc-${version}`, p.startsWith('win32') ? 'asc.exe' : 'asc');

/** What is wrong with a pin: [] when nothing. */
export function checkPin(pin) {
  if (!pin || typeof pin !== 'object' || Array.isArray(pin)) return ['the pin is not an object'];
  const errors = [];
  if (typeof pin.version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(pin.version)) errors.push('its version is not three numbers');
  const ps = pin.platforms && typeof pin.platforms === 'object' ? Object.keys(pin.platforms) : [];
  if (ps.length !== ASC_PLATFORMS.length || !ASC_PLATFORMS.every((p) => ps.includes(p))) errors.push(`its platforms must be exactly ${ASC_PLATFORMS.join(', ')}`);
  for (const p of ASC_PLATFORMS) {
    const e = pin.platforms && pin.platforms[p];
    if (!e || typeof e !== 'object') continue;
    if (e.url !== ascUrl(pin.version, p)) errors.push(`${p}: its address is not the project's own release file for this version`);
    if (typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) errors.push(`${p}: its sha256 is not 64 hex digits`);
    if (!Number.isSafeInteger(e.size) || e.size < 1 || e.size > ASC.ceiling) errors.push(`${p}: its size is not a number of bytes up to ${ASC.ceiling}`);
  }
  return errors;
}

/** The pin this Hoprig ships, checked; null when it is not right (then nothing is downloaded or started). */
export function loadPin(file = PIN_FILE) {
  try {
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    return checkPin(p).length ? null : p;
  } catch {
    return null;
  }
}

const sha256Of = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
});
const checked = new Map(); // place → "size:mtime" of the file whose sha256 was found right in this process

/** Whether the file at `place` is the pinned program (its size, then its sha256 once per process). */
export async function isPinned(place, entry) {
  let st;
  try {
    st = fs.statSync(place);
  } catch {
    return false;
  }
  if (!st.isFile() || st.size !== entry.size) return false;
  const mark = `${st.size}:${st.mtimeMs}`;
  if (checked.get(place) === mark) return true;
  if ((await sha256Of(place)) !== entry.sha256) return false;
  checked.set(place, mark);
  return true;
}

/**
 * The path of the pinned asc for this computer, downloaded and checked first when it is not there yet.
 * o: { tools (the tools folder), platform, arch, pin, get (tests: a getter of their own), onProgress }.
 */
export async function ensureAsc(o) {
  const pin = o.pin || loadPin();
  if (!pin) throw Object.assign(new Error('the pin of asc that came with Hoprig cannot be read'), { code: 'asc-pin' });
  const p = ascPlatform(o.platform, o.arch);
  if (!p) throw Object.assign(new Error(`asc has no program for ${o.platform || process.platform} on ${o.arch || process.arch}`), { code: 'asc-platform' });
  const entry = pin.platforms[p];
  const place = ascPlace(o.tools, pin.version, p);
  if (await isPinned(place, entry)) return place;
  fs.mkdirSync(path.dirname(place), { recursive: true });
  const tmp = `${place}.${process.pid}.part`;
  fs.rmSync(tmp, { force: true });
  try {
    await download(entry.url, { host: ASC.host, prefix: ASC.prefix, redirectHosts: ASC.redirectHosts, ceiling: ASC.ceiling, size: entry.size, checksum: { type: 'sha256', hex: entry.sha256 }, file: tmp, ...(o.get ? { get: o.get } : {}), ...(o.onProgress ? { onProgress: o.onProgress } : {}) });
    if (!p.startsWith('win32')) fs.chmodSync(tmp, 0o755);
    replaceFile(tmp, place);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return place;
}

/** The commands of asc that Hoprig runs, by their first words. Nothing else is ever started. */
export const COMMANDS = Object.freeze([
  ['publish', 'testflight'], ['builds', 'add-groups'], ['release', 'stage'],
  ['review', 'submissions-create'], ['review', 'items-add'], ['review', 'submissions-submit'], ['status'],
]);

/** The environment asc gets: the few names a program needs from ours, the key by its path, nothing stored read. */
export function ascEnv(key, { base = process.env, configPath }) {
  const keep = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'TMPDIR', 'TMP', 'TEMP', 'SystemRoot', 'SYSTEMROOT', 'LANG', 'LC_ALL', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE'];
  const env = {};
  for (const k of keep) if (typeof base[k] === 'string') env[k] = base[k];
  return {
    ...env,
    ASC_KEY_TYPE: 'team', ASC_KEY_ID: key.keyId, ASC_ISSUER_ID: key.issuerId, ASC_PRIVATE_KEY_PATH: key.file,
    ASC_CONFIG_PATH: configPath, ASC_BYPASS_KEYCHAIN: '1', ASC_STRICT_AUTH: 'true',
    ASC_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', ASC_DEFAULT_OUTPUT: 'json', NO_COLOR: '1',
  };
}

export class AscError extends Error {
  constructor(message, { exit = null, detail = null, json = null } = {}) {
    super(message);
    this.exit = exit; // asc's exit code (3: the key was refused; 7: still pending at a wait's end)
    this.detail = detail; // asc's own words, outside text
    this.json = json; // what it printed as JSON, when it did
  }
}

/**
 * Run asc: `cmd` is the program as an array (the path of the pinned asc; a test's fake as [node, file, recording]),
 * `args` the command and its flags. → the JSON it printed. o: { env, timeoutMs, cwd }.
 */
export function runAsc(cmd, args, o = {}) {
  if (!COMMANDS.some((c) => c.every((w, i) => args[i] === w))) return Promise.reject(new AscError(`asc ${String(args[0] || '').slice(0, 30)} is not a command Hoprig runs`));
  if (args.some((a) => typeof a !== 'string' || a.length > 4096 || /[\0\r\n]/.test(a))) return Promise.reject(new AscError('an argument of asc is not one line of text'));
  const all = [...args, '--output', 'json'];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd[0], [...cmd.slice(1), ...all], { env: o.env, cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    const err = [];
    let size = 0;
    child.stdout.on('data', (c) => {
      size += c.length;
      if (size <= 8_000_000) out.push(c);
    });
    child.stderr.on('data', (c) => err.length < 64 && err.push(c));
    const timer = setTimeout(() => child.kill(), o.timeoutMs || 60 * 60_000);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new AscError(`asc did not start (${e.code || e.message})`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const text = Buffer.concat(out).toString('utf8').trim();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      const detail = Buffer.concat(err).toString('utf8').trim().slice(-1500) || null;
      if (code === 0 && json !== null) return resolve(json);
      if (code === 0) return reject(new AscError(`asc ${args.slice(0, 2).join(' ')} printed no JSON`, { exit: 0, detail }));
      reject(new AscError(signal ? `asc ${args.slice(0, 2).join(' ')} was stopped (${signal})` : `asc ${args.slice(0, 2).join(' ')} failed (exit ${code})`, { exit: code, detail, json }));
    });
  });
}

const KEPT = 'the signed build is kept here.';
/**
 * The upload of a signed .ipa for `hoprig ios publish` (src/ios/upload.mjs): the same asc command as `hoprig store
 * upload`, the key by its path only. → { ok, line, detail? }; it never throws.
 * o (tests): { cmd (the program as an array; else the pinned asc, fetched once), tools, configPath }.
 */
export async function uploadIpa({ ipa, keyFile, keyId, issuerId, appId }, o = {}) {
  if (!appId) return { ok: false, line: `The upload needs the app id of App Store Connect in store/store.json (ios.appId); ${KEPT}` };
  try {
    const cmd = o.cmd || [await ensureAsc({ tools: o.tools || toolsDir() })];
    const env = ascEnv({ file: keyFile, keyId, issuerId }, { configPath: o.configPath || path.join(stateDir(), 'store', 'asc-none', 'config.json') });
    const j = await runAsc(cmd, ['publish', 'testflight', '--app', appId, '--ipa', ipa, '--upload-only', '--wait'], { env });
    if (!j || typeof j.buildId !== 'string' || !j.buildId) return { ok: false, line: `The upload to App Store Connect named no build; ${KEPT}` };
    return { ok: true, line: j.buildNumber ? `Uploaded build ${j.buildNumber} to App Store Connect.` : 'Uploaded to App Store Connect.' };
  } catch (e) {
    const line = e.exit === 3 ? `App Store Connect refused the API key; ${KEPT}` : `The upload to App Store Connect did not go through; ${KEPT}`;
    return { ok: false, line, detail: String(e.detail || e.message).slice(0, 200) };
  }
}

// The Temporary kind of the public link: Cloudflare's free quick tunnel. `cloudflared tunnel --url
// http://127.0.0.1:<port>` connects OUT to Cloudflare and gets a temporary https://<words>.trycloudflare.com address
// that leads here. No account, no router change. The one switch that runs it (or the Custom kind, never both) is
// linkswitch.mjs; this file holds what is particular to it: reading its address, installing cloudflared, the push
// with a new address, and a second temporary address for one more local service.
//
// What Cloudflare's documentation says (https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/, "Last
// updated Sep 30, 2026", read 14 Nov 2026), and so what the page promises:
//   - "You do not need a Cloudflare account or domain."
//   - "The hostname changes each time you create a Quick Tunnel."  "The URL stops working when you stop the
//     cloudflared process."  So the address is new at every start, and it is shown and sent each time.
//   - "Quick Tunnels are for testing and development. For production, create a Cloudflare Tunnel."  That is the
//     Custom kind; the page says which to pick for computers that should stay linked.
//   - "Anyone with the URL can access your local service."  Here that means the sign-in page: the password must be
//     strong (strength.mjs), and the switch checks it.
//   - "up to 200 in-flight requests", "no uptime guarantee", "do not support Server-Sent Events" (the dashboard uses
//     WebSockets and plain requests, no SSE).
// WebSockets are not named on that page; they were tested end to end (login, a terminal typed into and read back
// through a trycloudflare address) with cloudflared 2026.10.1 on 14 Nov 2026. With 2026.11.2 (23 Dec 2026) the same
// command line and parsers found the address and the connection, and a page and a WebSocket came through it.
//
// Install: the official release files at https://github.com/cloudflare/cloudflared/releases (listed on
// https://developers.cloudflare.com/tunnel/downloads/), saved into hoprig's own folder: no administrator rights,
// nothing system-wide. On macOS with Homebrew: `brew install cloudflared` (the same page). A cloudflared already on
// PATH is used as it is. A downloaded file is checked against its SHA-256 in CLOUDFLARED_SHA256 before it is used.
//
// Because the address is new at each start, it is sent through the owner's notifications (Settings → Notifications,
// the event "link"), so his phone gets the new link. One more local service (such as a gateway's own dashboard) can
// get a temporary address of its own the same way.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { filedProcess, system } from '../procid.mjs';
import { stateDir } from '../paths.mjs';
import { phonePushes } from '../server/devices.mjs';
import { sendNotification } from '../server/notify.mjs';
import { showCommand, stream, which } from '../setup/system.mjs';
import { addonsDir, alive, binDir, dashboardPort, findBin, patchFor, readJsonFile, restoreFor, writeAtomic } from './cloudflared.mjs';
import { tunnelFact } from './linkmigrate.mjs';
import { checkPort, exposureQuestion, serviceLogin } from './localservice.mjs';
import { forInstalls, withoutSecrets } from '../secretenv.mjs';
import { replaceFile } from '../replacefile.mjs';

export { findBin, patchFor, restoreFor };

/** The release we install: a few weeks old, so it is not a fresh, unproven one. */
export const CLOUDFLARED_VERSION = '2026.11.2';
const RELEASES = 'https://github.com/cloudflare/cloudflared/releases/download';

/**
 * The SHA-256 of every release file installPlan can download (releaseAsset), for exactly this version. A download
 * is checked against it before it is moved into place, so a changed file on the way or at the source is never run.
 * Raising CLOUDFLARED_VERSION means new hashes here: a test fails while the two disagree, and installPlan refuses a
 * version it has no hashes for. Where they come from: the release's notes ("SHA256 Checksums") and GitHub's own
 * digest of each file agree for the Linux and Windows files. For the two macOS archives the notes give the hash of
 * the program inside, so the hash here is the archive's own (GitHub's digest; downloaded and measured as well).
 */
export const CLOUDFLARED_SHA256 = Object.freeze({
  version: '2026.11.2',
  files: Object.freeze({
    'cloudflared-linux-amd64': '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf',
    'cloudflared-linux-arm64': '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281',
    'cloudflared-linux-arm': 'd219494581180764c6d2454409691bb06879d01b43cdeae12476070a7e4e4762',
    'cloudflared-linux-386': '6bfb8ee3731194223d9a07f4a70f52c203525db5cccccbd55647a0d3c01641b1',
    'cloudflared-darwin-amd64.tgz': '6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311',
    'cloudflared-darwin-arm64.tgz': 'f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55',
    'cloudflared-windows-amd64.exe': '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113',
    'cloudflared-windows-386.exe': '272154d4b8a83a2a9bd55502ab27e721838c42772396751eb5a5fc4739c9f23a',
  }),
});

const dir = addonsDir;
// The second temporary address, for one more local service: { pid, proc, url, port, openedBy } (proc: its cloudflared's
// identity, procid.mjs; none in a file of an older version).
const serviceFile = () => path.join(dir(), 'public-link-service.json');
const serviceLog = () => path.join(dir(), 'public-link-service.log');

/** The address in a cloudflared output line, or null. "api.trycloudflare.com" (the service it asks) is not one. */
export function parseTunnelUrl(text) {
  for (const m of String(text).matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com\b/g)) {
    if (m[1] !== 'api') return `https://${m[1]}.trycloudflare.com`;
  }
  return null;
}

/**
 * What cloudflared's output says so far: { url, registered, errors }. The address is printed BEFORE the tunnel is
 * connected; only "Registered tunnel connection" means visitors can arrive. `errors`: its connectivity check's
 * "ERROR:" lines (for example outbound port 7844 blocked), each once.
 */
export function tunnelState(text) {
  const t = String(text);
  const errors = [...new Set([...t.matchAll(/\|\s*ERROR:\s*(.+?)\s*\|/g)].map((m) => m[1]))];
  return { url: parseTunnelUrl(t), registered: /Registered tunnel connection/.test(t), errors };
}

/** The release file for this OS and processor (names as on the releases page), or null when there is none. */
export function releaseAsset(platform = process.platform, arch = process.arch) {
  const a = { x64: 'amd64', arm64: 'arm64', arm: 'arm', ia32: '386' }[arch];
  if (platform === 'linux' && a) return `cloudflared-linux-${a}`;
  if (platform === 'darwin' && (a === 'amd64' || a === 'arm64')) return `cloudflared-darwin-${a}.tgz`;
  // Windows on ARM runs the x64 build.
  if (platform === 'win32') return `cloudflared-windows-${a === '386' ? '386' : 'amd64'}.exe`;
  return null;
}

/**
 * How to install it here: { kind: 'brew', argv } | { kind: 'download', url, file, tgz, sha256 } | { kind: 'none', reason }.
 * `hasBrew`: Homebrew is installed (macOS).
 */
export function installPlan({ platform = process.platform, arch = process.arch, hasBrew = false, into = binDir(), version = CLOUDFLARED_VERSION } = {}) {
  if (platform === 'darwin' && hasBrew) return { kind: 'brew', argv: ['brew', 'install', 'cloudflared'] };
  const asset = releaseAsset(platform, arch);
  if (!asset) return { kind: 'none', reason: `Cloudflare publishes no cloudflared for ${platform}/${arch}` };
  const sha256 = version === CLOUDFLARED_SHA256.version ? CLOUDFLARED_SHA256.files[asset] : null;
  if (!sha256) return { kind: 'none', reason: `Hoprig has no known SHA-256 of ${asset} ${version}, so it does not install it` };
  const exe = platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  return { kind: 'download', url: `${RELEASES}/${version}/${asset}`, file: path.join(into, exe), tgz: asset.endsWith('.tgz'), sha256 };
}

/** The command line that starts the quick tunnel to the dashboard on `port`. */
export const tunnelArgv = (bin, port) => [bin, 'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];

const readJson = readJsonFile;
const port = dashboardPort;

/** The push for a new temporary address: the address itself, so tapping it opens the page there. */
export function newAddressEvent(url, what = 'this dashboard') {
  return { status: 'link', force: true, session: '', title: `New public link for ${what}`, message: url, url };
}

/** The phones that gave the app's push address (src/server/devices.mjs), read from the dashboard's file. */
const filePhones = (c) => phonePushes(path.join(stateDir(), 'devices.json'), c);

/** Send it through the owner's notifications when he chose them (and the event "link"), and to each phone with push. Never throws. */
export function notifyNewAddress(url, what, { send = sendNotification, config = loadConfig, phones = filePhones } = {}) {
  try {
    const c = config();
    const n = c.server.notify;
    const ph = phones(c);
    if ((!n || !n.url) && !ph.length) return Promise.resolve({ sent: false });
    return Promise.resolve(send(n || null, newAddressEvent(url, what), { phones: ph })).catch(() => ({ sent: false }));
  } catch {
    return Promise.resolve({ sent: false });
  }
}

/** A temporary name beside `file`: the rename into place stays on one disk, so it is all or nothing. */
const beside = (file) => `${file}.part-${crypto.randomBytes(4).toString('hex')}`;

/** Move `tmp` into place as `file`, a program that can run. */
function putInPlace(tmp, file) {
  fs.chmodSync(tmp, 0o755);
  replaceFile(tmp, file);
}

/**
 * Download `url` into a temporary file beside `file` and compare its SHA-256 with `sha256`; only a match is moved to
 * `file`. A mismatch removes the temporary file, leaves what was at `file` as it was, and throws a plain message.
 */
async function download(url, file, sha256, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`could not download ${url}: HTTP ${res.status}`);
  if (res.url && !res.url.startsWith('https://')) throw new Error(`${url} redirected to a non-https address`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = beside(file);
  try {
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()), { mode: 0o600 });
    const got = crypto.createHash('sha256').update(fs.readFileSync(tmp)).digest('hex');
    if (got !== sha256) throw new Error(`The download of ${url.split('/').pop()} did not match its known SHA-256, so it was not installed. Try again later.`);
    putInPlace(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Install cloudflared into Hoprig's own folder (or with Homebrew on macOS). → { ok, error? }
 * `plan` and `fetchImpl` are for tests.
 */
export async function install({ onLine = () => {}, plan = installPlan({ hasBrew: process.platform === 'darwin' && !!which('brew') }), fetchImpl } = {}) {
  if (plan.kind === 'none') {
    onLine(plan.reason);
    return { ok: false, error: plan.reason };
  }
  if (plan.kind === 'brew') {
    onLine(`command: ${showCommand(plan.argv)}`);
    const r = await stream(plan.argv, { env: forInstalls(process.env), onLine });
    return { ok: r.ok && !!findBin() };
  }
  onLine(`downloading ${plan.url}`);
  try {
    if (plan.tgz) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-cloudflared-'));
      try {
        await download(plan.url, path.join(tmp, 'c.tgz'), plan.sha256, fetchImpl); // the archive is what is checked
        const r = await stream(['tar', '-xzf', path.join(tmp, 'c.tgz'), '-C', tmp], { env: forInstalls(process.env), onLine });
        if (!r.ok) throw new Error('could not unpack it');
        fs.mkdirSync(path.dirname(plan.file), { recursive: true, mode: 0o700 });
        const part = beside(plan.file);
        try {
          fs.copyFileSync(path.join(tmp, 'cloudflared'), part);
          putInPlace(part, plan.file);
        } finally {
          fs.rmSync(part, { force: true });
        }
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    } else await download(plan.url, plan.file, plan.sha256, fetchImpl);
  } catch (e) {
    onLine(e.message);
    return { ok: false, error: e.message };
  }
  onLine(`installed: ${plan.file}`);
  return { ok: !!findBin() };
}

export async function update({ onLine = () => {} } = {}) {
  onLine(findBin() === which('cloudflared') && process.platform === 'darwin' ? 'Update it with: brew upgrade cloudflared' : `Hoprig installs cloudflared ${CLOUDFLARED_VERSION}.`);
  return install({ onLine });
}

/**
 * Start `cloudflared tunnel --url http://127.0.0.1:<port>` in the background, its output in `log`, and wait until it
 * is connected. { ok, pid, proc, url } (proc: its identity, read at once) or { ok: false, error }.
 */
async function quickTunnel(bin, toPort, log, waitMs) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(log, 'w', 0o600);
  const argv = tunnelArgv(bin, toPort);
  const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: ['ignore', fd, fd], env: withoutSecrets(process.env), windowsHide: true });
  child.unref();
  fs.closeSync(fd);
  const after = await system.refresh([child.pid]);
  const proc = system.of([child.pid], { after }).get(child.pid) || null;
  let seen = { url: null, registered: false, errors: [] };
  for (let waited = 0; waited < waitMs && !seen.registered; waited += 500) {
    await new Promise((r) => setTimeout(r, 500));
    seen = tunnelState(fs.readFileSync(log, 'utf8'));
    if (!alive(child.pid)) break;
  }
  if (seen.url && seen.registered) return { ok: true, pid: child.pid, proc, url: seen.url };
  try { process.kill(child.pid, 'SIGTERM'); } catch { /* gone */ }
  const text = fs.readFileSync(log, 'utf8');
  let why = seen.errors.length ? seen.errors.join(' ') : text.trim().split('\n').slice(-1).join('');
  if (/x509: certificate signed by unknown authority/.test(text)) why = 'this system has no root certificates: install its "ca-certificates" package, then start again';
  return { ok: false, error: `${seen.url ? 'cloudflared got an address but could not connect to Cloudflare' : 'cloudflared gave no address'}${why ? `: ${why}` : ''} (its log: ${log})` };
}

/**
 * A temporary address for one more local service. Without a sign-in of its own it starts only after a confirm.
 * `fetchImpl`: for tests (the look at the service).
 */
async function startService({ port: p, confirmed } = {}, { waitMs = 60_000, notify = notifyNewAddress, fetchImpl, by = null } = {}) {
  const want = checkPort(p, port());
  if (want.error) return { ok: false, error: want.error };
  const sv = readJson(serviceFile());
  if (sv && sv.url && seen(sv) !== false) return { ok: false, error: `Port ${sv.port} has a temporary address already: stop it first.` };
  const bin = findBin();
  if (!bin) return { ok: false, error: 'cloudflared is not installed yet: turn the public link on once, and Hoprig installs it.' };
  const look = await serviceLogin(want.port, { fetchImpl });
  if (!look.answers) return { ok: false, error: `Nothing answers on port ${want.port} on this computer. Start that service first.` };
  const question = exposureQuestion(want.port, look);
  if (question && confirmed !== true) return { ok: false, confirm: question };
  const t = await quickTunnel(bin, want.port, serviceLog(), waitMs);
  if (!t.ok) return t;
  writeAtomic(serviceFile(), JSON.stringify({ pid: t.pid, proc: t.proc, url: t.url, port: want.port, openedBy: by || null }));
  await notify(t.url, `port ${want.port}`);
  return { ok: true, url: t.url };
}

/**
 * Whether the file's cloudflared is ours (procid.mjs filedProcess; its pid may belong to another program after a
 * restart of the computer): true, null (cannot be told: it may be said to run, never signalled) or false. The fact for
 * a file without an identity: a quick tunnel to its port. `wait` false for a status, which never waits for ps.
 */
const mine = (sv, { after = 0, wait = true } = {}) => filedProcess(serviceFile(), sv, { fact: (p) => tunnelFact(p, { port: sv.port, wait }), after });
const seen = (sv) => mine(sv, { wait: false });
/** mine() with what the system says now: for the moment before a signal. */
const mineNow = async (sv) => mine(sv, { after: (await system.refresh([sv.pid])) || 0 });

/**
 * Stop the file's cloudflared when it is shown to be ours; the file goes once nothing of ours runs. When it cannot be
 * told (Windows, a file of an older version), it gets no signal and the file stays: it may still be our tunnel, open to
 * everyone. → { ok, stopped, error }
 */
async function stopIt(sv) {
  const now = sv ? await mineNow(sv) : false;
  if (now === null) return { ok: false, stopped: false, error: `Hoprig cannot tell whether process ${sv.pid} is the cloudflared of port ${sv.port}'s temporary address: end that cloudflared by hand.` };
  if (now !== true) {
    fs.rmSync(serviceFile(), { force: true });
    return { ok: true, stopped: false };
  }
  try { process.kill(sv.pid, 'SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 20 && alive(sv.pid); i++) await new Promise((r) => setTimeout(r, 250));
  if (alive(sv.pid) && (await mineNow(sv)) === true) try { process.kill(sv.pid, 'SIGKILL'); } catch { /* gone */ }
  // A killed process is gone a moment later (the system frees it, its parent collects it): looked at for two seconds.
  for (let i = 0; i < 20 && alive(sv.pid); i++) await new Promise((r) => setTimeout(r, 100));
  const ok = mine(sv) !== true;
  if (ok) fs.rmSync(serviceFile(), { force: true });
  return { ok, stopped: ok };
}

export async function stopService() {
  const { ok, error } = await stopIt(readJson(serviceFile()));
  return error ? { ok, error } : { ok };
}

/** The second temporary address while it runs: { port, url }, else null. */
export function serviceStatus() {
  const sv = readJson(serviceFile());
  return sv && sv.url && seen(sv) !== false ? { port: sv.port, url: sv.url } : null;
}

/** A machine token was revoked (`gone(id)`): stop the second temporary address when that token started it. */
export async function closeServiceOpenedBy(gone) {
  const sv = readJson(serviceFile());
  if (!(sv && seen(sv) !== false && gone(sv.openedBy))) return [];
  const r = await stopIt(sv);
  if (r.error) return [{ by: sv.openedBy, say: (who) => `The temporary address of port ${sv.port} that ${who} started could not be stopped after its token was revoked. ${r.error}` }];
  if (!r.stopped) return [];
  return [{ by: sv.openedBy, say: (who) => `The temporary address of port ${sv.port} that ${who} started was stopped: its token was revoked` }];
}

/** The Temporary kind's extra steps (POST /api/public-link/temporary/<name>). */
export const temporarySteps = {
  'add-service': (b, o) => startService(b, o),
  'remove-service': () => stopService(),
};

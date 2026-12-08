// The address of a preview, as a server feature (src/preview/address.mjs holds the rules): { name, addresses, start, close }.
// It joins the parts that exist: the runner (when a preview ends, its address ends), the private proxy (an entry per
// address), his own domain's steps (addons/fixedlink.mjs) and a quick tunnel per random address (the same cloudflared
// the public link installs). Nothing here is a route: the Preview routes (src/check/feature.mjs) call `addresses`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cloudflaredEnv, findBin, readFixed } from '../addons/cloudflared.mjs';
import { hostName } from '../paths.mjs';
import { customSteps, fixedPreviewHost, previewsWanted } from '../addons/fixedlink.mjs';
import { restartCustom } from '../addons/linkswitch.mjs';
import { install, tunnelArgv, tunnelState } from '../addons/publiclink.mjs';
import { system as identity, sameProcess } from '../procid.mjs';
import { makeAddresses } from './address.mjs';
import { hubOpen } from './hubopen.mjs';
import { markDir } from './store.mjs';

// A quick tunnel of a preview gets a home of its own (a default ~/.cloudflared/config.yml of his, which names a tunnel
// of his, is never read) and an empty folder as its PATH: cloudflaredEnv, as the public link's quick tunnel has.
export const tunnelHome = () => path.join(markDir(), 'cf-home');
export const tunnelEmpty = () => path.join(markDir(), 'cf-empty');
const tunnelEnv = () => {
  for (const d of [tunnelHome(), tunnelEmpty()]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return cloudflaredEnv(tunnelHome(), tunnelEmpty());
};

/** One quick tunnel to the proxy's port, started on his press; { ok, url, stop() } or { ok: false, error }. */
export async function startQuickTunnel(toPort, { bin = findBin(), waitMs = 60_000, spawnFn = spawn } = {}) {
  if (!bin) return { ok: false, error: 'cloudflared is not installed yet.' };
  const argv = tunnelArgv(bin, toPort);
  const child = spawnFn(argv[0], argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], env: tunnelEnv(), windowsHide: true });
  let text = '';
  const take = (d) => { text = (text + d).slice(-20_000); };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  let gone = false;
  child.on('exit', () => { gone = true; });
  child.on('error', () => { gone = true; });
  const stop = async () => {
    if (gone) return;
    try { child.kill('SIGTERM'); } catch { /* gone */ }
    for (let i = 0; i < 20 && !gone; i++) await new Promise((r) => setTimeout(r, 100));
    if (!gone) try { child.kill('SIGKILL'); } catch { /* gone */ }
  };
  let seen = tunnelState(text);
  for (let waited = 0; waited < waitMs && !gone; waited += 100) {
    seen = tunnelState(text);
    if (seen.url && seen.registered) return { ok: true, url: seen.url, stop };
    await new Promise((r) => setTimeout(r, 100));
  }
  seen = tunnelState(text);
  if (seen.url && seen.registered) return { ok: true, url: seen.url, stop };
  await stop();
  const why = seen.errors.length ? seen.errors.join(' ') : text.trim().split('\n').slice(-1).join('');
  return { ok: false, error: `${seen.url ? 'cloudflared got an address but could not connect to Cloudflare' : 'cloudflared gave no address'}${why ? `: ${why}` : ''}` };
}

/**
 * A preview unit's quick tunnel (unit.mjs): detached, so that it outlives a restart of the dashboard where its terminal
 * does; its output goes to `log` (the unit reads its address and its last lines there). → { ok, url, pid, proc, log }
 * or { ok: false, error, lines }. stopTunnel ends it, only when the pid is still that process (its identity).
 */
export async function startTunnel(toPort, { log, bin = findBin(), waitMs = 60_000, spawnFn = spawn, ident = identity } = {}) {
  if (!bin) return { ok: false, error: 'cloudflared is not installed yet.', lines: [] };
  fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  fs.rmSync(log, { force: true });
  const fd = fs.openSync(log, 'a', 0o600);
  const argv = tunnelArgv(bin, toPort);
  let child;
  try {
    child = spawnFn(argv[0], argv.slice(1), { stdio: ['ignore', fd, fd], env: tunnelEnv(), detached: true, windowsHide: true });
  } finally {
    fs.closeSync(fd);
  }
  let gone = false;
  child.on('exit', () => { gone = true; });
  child.on('error', () => { gone = true; });
  child.unref();
  const pid = child.pid;
  const proc = Number.isInteger(pid) ? ident.of([pid]).get(pid) ?? null : null;
  const read = () => {
    try {
      return fs.readFileSync(log, 'utf8');
    } catch {
      return '';
    }
  };
  for (let waited = 0; waited < waitMs && !gone; waited += 100) {
    const seen = tunnelState(read());
    if (seen.url && seen.registered) return { ok: true, url: seen.url, pid, proc, log };
    await new Promise((r) => setTimeout(r, 100));
  }
  const seen = tunnelState(read());
  if (seen.url && seen.registered && !gone) return { ok: true, url: seen.url, pid, proc, log };
  await stopTunnel({ pid, proc }, { ident });
  const why = seen.errors.length ? seen.errors.join(' ') : '';
  // Cloudflare refuses a quick tunnel now and then ("status 429"): the address service is busy, a later try may work.
  const busy = /status 429|too many requests/i.test(read());
  return { ok: false, busy, error: `${seen.url ? 'cloudflared got an address but could not connect to Cloudflare' : 'cloudflared gave no address'}${why ? `: ${why}` : ''}`, lines: lastLines(log) };
}
/** Whether the tunnel { pid, proc } still runs as that process. */
export function tunnelAlive(t, { ident = identity } = {}) {
  if (!t || !Number.isInteger(t.pid) || t.pid <= 1) return false;
  try {
    process.kill(t.pid, 0);
  } catch (e) {
    if (e.code !== 'EPERM') return false;
  }
  return t.proc ? sameProcess(t.proc, ident.of([t.pid]).get(t.pid) ?? null) === true : false;
}
/** End the tunnel { pid, proc } (TERM, up to 2 s, then KILL), never another process that has its pid now. */
export async function stopTunnel(t, { ident = identity } = {}) {
  if (!tunnelAlive(t, { ident })) return true;
  try { process.kill(t.pid, 'SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 20; i++) {
    try {
      process.kill(t.pid, 0);
    } catch {
      return true;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  try { process.kill(t.pid, 'SIGKILL'); } catch { /* gone */ }
  return true;
}
/** The last lines of a tunnel's log, without its address (it is said elsewhere, once it answers). */
export function lastLines(log, n = 20) {
  try {
    return fs.readFileSync(log, 'utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-n);
  } catch {
    return [];
  }
}

const tunnels = {
  available: () => !!findBin(),
  install: () => install(),
  start: (port) => startQuickTunnel(port),
};

/** The steps of his own domain, as address.mjs reads them. */
export const fixedSide = {
  hostname: () => { const st = readFixed(); return st && st.mode ? st.hostname || null : null; },
  mode: () => (readFixed() || {}).mode || null,
  on: () => previewsWanted(),
  hostFor: fixedPreviewHost,
  name: (who) => customSteps['preview-name'](who),
  setup: () => customSteps['previews-on']({}),
  check: () => customSteps['previews-check']({}),
  restart: () => { restartCustom().catch(() => {}); },
};

/** o: { fixed, tunnels, computer (for tests) }; proxy: the proxy feature; runner: a function that gives the runner (when it exists). */
export function previewAddressFeature(ctx, o = {}, { proxy, runner }) {
  const computer = o.computer || hostName().split('.')[0];
  const addresses = makeAddresses({ proxy, fixed: o.fixed || fixedSide, tunnels: o.tunnels || tunnels, computer });
  // A preview of another computer, opened from this dashboard's page: shown through this dashboard's proxy (hubopen.mjs).
  const hub = hubOpen({ proxy, fixed: o.fixed || fixedSide, tunnels: o.tunnels || tunnels });
  let off = () => {};
  return {
    name: 'preview-address',
    addresses,
    hub,
    start() {
      const r = runner();
      if (r && r.onEnd) off = r.onEnd((v) => void addresses.end(v.id).catch(() => {})); // Stop, archive, a program that ended: its address ends too
    },
    async close() {
      off();
      await addresses.close();
      await hub.close();
    },
  };
}

// The gateway (TRouteAI) inside a move of Hoprig to another computer. The move's bundle (src/move/bundle.mjs) calls this
// file through ONE seam, makeGatewayMove(addon): look, stopForMove, collect, writeStaged, check, swapIn, restoreKept,
// usersByAddress. Nothing here talks to the network except loopback (the gateway on this computer, or the check copy), and
// nothing here prints, logs or returns a key, a token or the content of a file: names, counts and sizes only.
//
//   A (old):  look() for the dry run (counts while it still runs) -> stopForMove() (stop through the add-on or its service,
//             autostart off) -> collect() (refuses while it runs) -> the bundle seals the entries.
//   N (new):  writeStaged() puts the opened entries in a temporary folder -> check() starts the gateway on a COPY of it at a
//             free loopback port and counts what it can read -> swapIn() sets N's own folder aside and puts the copy in.
//
// Why a copy of the whole data folder, stopped: storage.sqlite alone loses what is still in its -wal, and without server.env
// the accounts in it cannot be opened (the key that opens them lives there); both were measured. The gateway's own address
// (HOST, base and public address, its port, its data folder) is never carried: the old address must not answer for N.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { capture } from '../setup/system.mjs';
import { noteStopped } from '../addons/stopmark.mjs';
import { removeService, servicePlan, serviceNow, serviceState } from '../addons/gatewayservice.mjs';
import { commandToken, sameUserListener } from './trouteaibase.mjs';
import { listKeys } from './keys.mjs';
import { plain } from './trouteaimanage.mjs';
import { programWords } from './trouteai.mjs';
import { startPlan } from '../addons/localgateway.mjs';

export class MoveError extends Error {
  constructor(message, code = 'refused') {
    super(message);
    this.name = 'MoveError';
    this.code = code;
  }
}

/** The files of the data folder that move, in this order. The first two are needed; the rest only when they are there. */
export const NEEDED = ['storage.sqlite', 'server.env'];
export const OPTIONAL = ['storage.sqlite-wal', 'storage.sqlite-shm', 'initial-admin-password.txt', '.env'];
/** Left behind by default (the dry run says so), and the folder kinds that go only with their switch. */
export const LEFT = ['cli-token', 'db_backups', 'call_logs', 'logs'];
const FOLDERS_BY_SWITCH = ['call_logs', 'logs', 'db_backups'];
/** Names a bundle may hold: anything else is refused on N, so a folder name cannot come out of the data folder. */
const ENTRY_RE = /^(?:storage\.sqlite(?:-wal|-shm)?|server\.env|initial-admin-password\.txt|\.env|manifest\.json|(?:call_logs|logs|db_backups)\/[A-Za-z0-9._-]{1,200})$/;
// The address of the old gateway: never carried, whatever file it was written in.
const ADDRESS_VARS = /^(?:HOST|PORT|NEXT_PUBLIC_BASE_URL|BASE_URL|PUBLIC_URL|PUBLIC_ADDRESS|DATA_DIR)$/;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const fileSha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const isFile = (f) => {
  try {
    return fs.lstatSync(f).isFile();
  } catch {
    return false;
  }
};
const sizeOf = (f) => {
  try {
    return fs.statSync(f).size;
  } catch {
    return 0;
  }
};
function treeSize(dir) {
  let n = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      n += e.isDirectory() ? treeSize(p) : e.isFile() ? sizeOf(p) : 0;
    }
  } catch {
    /* not there */
  }
  return n;
}

/** An env file without the lines that name this computer's gateway address (comments and the rest stay as they were). */
export function withoutAddress(text) {
  return String(text)
    .split('\n')
    .filter((line) => {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
      return !(m && ADDRESS_VARS.test(m[1]));
    })
    .join('\n');
}

/**
 * The one reason line out of a gateway's output: a line that says what is wrong (never a stack frame), with anything that
 * looks like a key cut out. Else one plain sentence.
 */
export function reasonOf(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^at\s/.test(l) && !/^\s*\^+\s*$/.test(l) && !/node_modules|\(node:/.test(l));
  const said = lines.filter((l) => /error|fatal|cannot|can't|unable|invalid|mismatch|refus|not found|failed|in use/i.test(l));
  const line = said.at(-1) || lines.at(-1);
  return line ? plain(line.replace(/^\[[^\]]*\]\s*/, ''), 200) : 'It said nothing.';
}

// ---------- asking the gateway (loopback only, its own command token) ----------

async function ask(port, folder, route, deps = {}) {
  const who = await (deps.sameUser || sameUserListener)(port);
  if (who !== 'own') return null;
  const token = (deps.token || commandToken)(folder);
  if (!token) return null;
  try {
    const res = await (deps.fetch || fetch)(`http://127.0.0.1:${port}${route}`, { headers: { accept: 'application/json', 'x-trouteai-cli-token': token }, redirect: 'manual', signal: AbortSignal.timeout(deps.timeoutMs || 15_000) });
    if (res.status !== 200) return null;
    return JSON.parse((await res.text()).slice(0, 8_000_000));
  } catch {
    return null;
  }
}

/**
 * What a running gateway holds, as numbers: { accounts, readable, combos, keys } or null when it cannot be asked. An account
 * is readable (hasKey) when its key came out of storage readable: the gateway lists a key it could open (masked) and drops
 * one it could not (the key that opens them was lost or changed), and an account of another kind counts unless the gateway
 * flags its credential as unreadable. Counts only: no value leaves this function.
 */
export async function countsOf(port, folder, deps = {}) {
  const [p, c, k] = [await ask(port, folder, '/api/providers?limit=9999', deps), await ask(port, folder, '/api/combos', deps), await ask(port, folder, '/api/keys', deps)];
  if (!p || !Array.isArray(p.connections)) return null;
  const readable = p.connections.filter((a) => {
    if (a?.credentialDecryptFailed === true) return false;
    if (a?.authType === 'apikey') return typeof a.apiKey === 'string' && a.apiKey !== '';
    return true;
  }).length;
  return { accounts: p.connections.length, readable, combos: Array.isArray(c?.combos) ? c.combos.length : 0, keys: Array.isArray(k?.keys) ? k.keys.length : 0 };
}

/** The users of this gateway's shared keys that are NOT linked computers: they use it by its address and must change it. */
export function usersByAddress(gatewayId = 'trouteai') {
  return listKeys(gatewayId).filter((k) => !k.linked).map((k) => ({ name: String(k.name || 'a key').slice(0, 80) }));
}

// ---------- A: the dry run, the stop, the collection ----------

/**
 * For the dry run: what would move and what would not, as names, counts and sizes. `counts` comes from the running gateway
 * (null when it is not running or too old to be asked); the bundle keeps it and hands it back to collect() as `expect`.
 */
export async function look({ addon, folder, deps = {} }) {
  const present = isFile(path.join(folder, 'storage.sqlite'));
  const up = addon ? (await (deps.answering || (() => addon.answering()))()).up : false;
  const counts = present && up ? await countsOf(addon.gateway.port, folder, deps) : null;
  const files = [...NEEDED, ...OPTIONAL].filter((n) => isFile(path.join(folder, n))).map((n) => ({ name: n, size: sizeOf(path.join(folder, n)) }));
  const missing = NEEDED.filter((n) => !isFile(path.join(folder, n)));
  return {
    present,
    running: up,
    counts,
    files,
    size: files.reduce((s, f) => s + f.size, 0),
    missing,
    extras: Object.fromEntries(FOLDERS_BY_SWITCH.map((n) => [n, treeSize(path.join(folder, n))])),
    stays: [
      { what: 'its address (host, port, public address)', why: 'N makes its own: the old address must not answer for it' },
      { what: 'its command token', why: 'it is made again on the first start' },
      { what: 'its logs and backups', why: 'left by default (a switch in the dry run)' },
    ],
    addressUsers: usersByAddress(addon?.id || 'trouteai'),
  };
}

/**
 * Stop the gateway through its add-on (through its service when its service runs it) and turn its autostart off: the
 * service is taken away (disable and remove its file, so it does not come back after a restart) and the owner-stop mark is
 * written, so the Operator never starts it again. The old computer keeps the data until the move's sealed backup is made.
 * → { ok, stopped, autostartOff, serviceFile } or { ok: false, error }. `serviceFile`: what undo makes again (makeService).
 */
export async function stopForMove({ addon, deps = {} }) {
  const run = deps.run || capture;
  const plan = servicePlan(addon, deps.plan || {});
  const made = (plan.kind === 'systemd' || plan.kind === 'launchd') && fs.existsSync(plan.file);
  const state = made ? await serviceState(plan, { run }) : { made: false, active: false };
  const r = made && state.active ? await serviceNow(plan, 'stop', { run }) : await addon.stop();
  if (!r.ok) return { ok: false, error: r.error || 'It could not be stopped.' };
  let autostartOff = true;
  let serviceFile = null;
  if (made) {
    serviceFile = plan.file;
    const gone = await removeService(plan, { run });
    autostartOff = gone.ok && !fs.existsSync(plan.file);
  }
  noteStopped(addon.id);
  return { ok: autostartOff, stopped: true, autostartOff, serviceFile, ...(autostartOff ? {} : { error: 'Its autostart could not be turned off.' }) };
}

/**
 * Wait until the database files of `folder` stop changing. A gateway closes its port first and then finishes its database
 * (the -wal is written back into storage.sqlite as it ends): a copy taken at the moment the port closes is not the one
 * that stays. Quiet = the same sizes and times for `quietMs` in a row. → true, or false when it never got quiet.
 */
export async function settle(folder, { quietMs = 1500, maxMs = 30_000, stepMs = 250 } = {}) {
  const look = () => ['storage.sqlite', 'storage.sqlite-wal', 'storage.sqlite-shm'].map((n) => {
    try {
      const st = fs.statSync(path.join(folder, n));
      return `${n}:${st.size}:${st.mtimeMs}`;
    } catch {
      return `${n}:-`;
    }
  }).join('|');
  let last = look();
  let since = Date.now();
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, stepMs));
    const now = look();
    if (now !== last) {
      last = now;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) return true;
  }
  return false;
}

/**
 * The entries of the bundle, from the data folder of a STOPPED gateway: [{ rel, abs | data, size }] and a manifest
 * ({ files: [{ rel, size, sha256 }], expect }). Refuses while the gateway answers (a copy of a running database is
 * not one), and when a file it must have is missing. `expect`: the counts the dry run showed. `extras`: folder names that
 * go too (the dry run's fold).
 */
export async function collect({ addon, folder, expect = null, extras = [], deps = {} }) {
  if (addon && (await (deps.answering || (() => addon.answering()))()).up) throw new MoveError('The gateway is still running: stop it first, a copy of a running database is not whole.', 'running');
  if (!(await settle(folder, deps.settle || {}))) throw new MoveError('The gateway\'s database is still changing: it is not finished stopping. Try again in a moment.', 'busy');
  for (const n of NEEDED) if (!isFile(path.join(folder, n))) throw new MoveError(`The gateway's data folder has no ${n}: without it the accounts cannot be opened on the other computer, so nothing was collected.`, 'incomplete');
  const entries = [];
  for (const n of [...NEEDED, ...OPTIONAL]) {
    const abs = path.join(folder, n);
    if (!isFile(abs)) continue;
    if (n === 'server.env' || n === '.env') {
      const data = Buffer.from(withoutAddress(fs.readFileSync(abs, 'utf8')));
      entries.push({ rel: n, data, size: data.length });
    } else entries.push({ rel: n, abs, size: sizeOf(abs) });
  }
  for (const dir of extras.filter((d) => FOLDERS_BY_SWITCH.includes(d))) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(folder, dir), { withFileTypes: true }).filter((e) => e.isFile() && /^[A-Za-z0-9._-]{1,200}$/.test(e.name)).map((e) => e.name);
    } catch {
      /* none */
    }
    for (const name of names) entries.push({ rel: `${dir}/${name}`, abs: path.join(folder, dir, name), size: sizeOf(path.join(folder, dir, name)) });
  }
  const manifest = { v: 1, files: entries.map((e) => ({ rel: e.rel, size: e.size, sha256: e.data ? sha256(e.data) : fileSha256(e.abs) })), expect: expect || null };
  return { entries, manifest };
}

// ---------- N: staging, the check, the swap ----------

/**
 * Put opened entries ([{ rel, data }]) and the manifest in a new folder `dir` (mode 700, files 600). Refuses a name the
 * bundle may not hold. Nothing is written outside `dir`.
 */
export function writeStaged(dir, entries, manifest) {
  for (const e of entries) if (!ENTRY_RE.test(e.rel) || e.rel === 'manifest.json') throw new MoveError(`The bundle holds a gateway file that is not allowed (${plain(e.rel, 60)}); nothing was written.`, 'refused');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  for (const e of entries) {
    const file = path.join(dir, e.rel);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, e.data, { mode: 0o600 });
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 });
  return { ok: true };
}

/** Is the staged folder whole: a manifest, every file it lists there with its size and hash, and the two that are needed. */
export function verifyStaged(dir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  } catch {
    throw new MoveError('The gateway copy has no list of its files, so it is not used.', 'incomplete');
  }
  const listed = Array.isArray(manifest?.files) ? manifest.files : [];
  for (const n of NEEDED) if (!listed.some((f) => f.rel === n) || !isFile(path.join(dir, n))) throw new MoveError(`The gateway copy has no ${n}: its accounts cannot be opened without it, so it is not used.`, 'incomplete');
  for (const f of listed) {
    const abs = path.join(dir, String(f.rel));
    if (!ENTRY_RE.test(String(f.rel)) || !isFile(abs)) throw new MoveError(`The gateway copy lacks ${plain(String(f.rel), 60)} that its list names (a database without its -wal loses what was not yet written): it is not used.`, 'incomplete');
    if (sizeOf(abs) !== f.size || fileSha256(abs) !== f.sha256) throw new MoveError(`${plain(String(f.rel), 60)} in the gateway copy is not what was sent: it is not used.`, 'incomplete');
  }
  return manifest;
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});

/** The gateway's program started on `folder` at `port`, on loopback only: { stop(), output() }. */
function startOn(argv, folder, port, deps) {
  const env = { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || folder, DATA_DIR: folder, HOST: '127.0.0.1', PORT: String(port), ...(deps.env || {}) };
  // On Windows a global copy is trouteai.cmd: it starts through cmd.exe with the plan's options (src/winspawn.mjs).
  const plan = startPlan(argv[0], [...argv.slice(1), '--port', String(port), '--host', '127.0.0.1', '--data-dir', folder], deps.platform || process.platform, env);
  const child = (deps.spawn || spawn)(plan.command, plan.args, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', ...plan.options });
  let out = '';
  const take = (c) => {
    out = (out + c.toString('utf8')).slice(-20_000);
  };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  let exited = null;
  child.on('exit', (code) => {
    exited = code ?? -1;
  });
  child.on('error', (e) => {
    exited = -1;
    out += `\nError: ${e.message}`;
  });
  return {
    exited: () => exited,
    output: () => out,
    async stop() {
      for (const sig of ['SIGTERM', 'SIGKILL']) {
        if (exited !== null) break;
        try {
          if (process.platform !== 'win32') process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          /* gone */
        }
        for (let i = 0; i < 20 && exited === null; i++) await new Promise((r) => setTimeout(r, 100));
      }
    },
  };
}

/**
 * The check, before anything of N's own is touched: the staged folder is whole (verifyStaged), then the gateway is started
 * on a COPY of it at a free loopback port and must read as many accounts (hasKey), combos and keys as the dry run said. No
 * request is made to a provider, so no token is spent. The copy is removed. → { ok: true, counts } or { ok: false, reason }
 * (one plain line: the gateway's own reason, never a stack tail).
 */
export async function check({ addon, staged, expect = null, deps = {} }) {
  let manifest;
  try {
    manifest = verifyStaged(staged);
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  const want = expect || manifest.expect;
  const argv = deps.program || programWords(addon);
  if (!argv?.length) return { ok: false, reason: 'TRouteAI is not installed on this computer: install it first (Providers, TRouteAI), then try again.' };
  const copy = `${staged}.check`;
  fs.rmSync(copy, { recursive: true, force: true });
  fs.cpSync(staged, copy, { recursive: true });
  for (const n of ['manifest.json']) fs.rmSync(path.join(copy, n), { force: true });
  let gw = null;
  try {
    const port = await (deps.freePort || freePort)();
    gw = startOn(argv, copy, port, deps);
    const until = Date.now() + (deps.waitMs || 60_000);
    let counts = null;
    while (Date.now() < until && gw.exited() === null) {
      await new Promise((r) => setTimeout(r, deps.pollMs || 400));
      counts = await countsOf(port, copy, deps);
      if (counts) break;
    }
    if (!counts) return { ok: false, reason: `The gateway did not start on the copy. ${reasonOf(gw.output())}` };
    if (want && (counts.readable < want.readable || counts.accounts < want.accounts || counts.combos < want.combos || counts.keys < want.keys)) {
      return { ok: false, counts, reason: `The gateway on the copy reads ${counts.readable} of ${want.readable} accounts, ${counts.combos} of ${want.combos} combos and ${counts.keys} of ${want.keys} keys. Nothing was changed on this computer.` };
    }
    return { ok: true, counts };
  } finally {
    if (gw) await gw.stop();
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

const stamp = (now = new Date()) => now.toISOString().slice(0, 10).replaceAll('-', '');

/**
 * Put the checked copy in as this computer's gateway folder: N's own folder is set aside (renamed `<folder>.kept-YYYYMMDD`,
 * never deleted), the copy takes its place (700, files 600), and the gateway is started through its add-on. Any failure puts
 * N's own folder back at once. The gateway must be stopped before (stopForMove, or never started on N).
 * → { ok, kept } or { ok: false, error }.
 */
export async function swapIn({ addon, staged, target, start = true, now = new Date(), deps = {} }) {
  try {
    verifyStaged(staged);
  } catch (e) {
    return { ok: false, error: e.message };
  }
  if (addon && (await (deps.answering || (() => addon.answering()))()).up) return { ok: false, error: 'This computer\'s gateway is running: it is stopped first, then the copy goes in.' };
  let kept = null;
  if (fs.existsSync(target)) {
    kept = `${target}.kept-${stamp(now)}`;
    for (let i = 2; fs.existsSync(kept); i++) kept = `${target}.kept-${stamp(now)}-${i}`;
    fs.renameSync(target, kept);
  }
  const back = () => {
    fs.rmSync(target, { recursive: true, force: true });
    if (kept) fs.renameSync(kept, target);
  };
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.mkdirSync(target, { mode: 0o700 });
    fs.chmodSync(target, 0o700);
    for (const f of verifyStaged(staged).files) {
      const to = path.join(target, f.rel);
      fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      fs.copyFileSync(path.join(staged, f.rel), to);
      fs.chmodSync(to, 0o600);
    }
    if (start && addon) {
      const r = await addon.start();
      if (!r.ok) throw new MoveError(r.error || 'It did not start.', 'start');
    }
    return { ok: true, kept };
  } catch (e) {
    if (start && addon) await addon.stop().catch(() => {});
    back();
    return { ok: false, error: e instanceof MoveError ? `The gateway did not start on the copy: ${reasonOf(e.message)} Your own gateway folder is back as it was.` : `The copy could not be put in: ${plain(e.message, 160)} Your own gateway folder is back as it was.` };
  }
}

/** Discard: N's own gateway folder (set aside by swapIn as `kept`) comes back byte for byte; the copy goes. */
export async function restoreKept({ addon, target, kept }) {
  if (addon) await addon.stop().catch(() => {});
  if (!kept || !fs.existsSync(kept)) return { ok: false, error: 'There is no set-aside gateway folder to put back.' };
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(kept, target);
  return { ok: true };
}

/** The seam: everything the move calls, for one gateway add-on. `trouteaimove.fake()` has the same shape for tests of the bundle. */
export function makeGatewayMove(addon, { folder, deps = {} } = {}) {
  return {
    look: () => look({ addon, folder, deps }),
    stopForMove: () => stopForMove({ addon, deps }),
    collect: (o = {}) => collect({ addon, folder, deps, ...o }),
    writeStaged,
    verifyStaged,
    check: (o) => check({ addon, deps, ...o }),
    swapIn: (o) => swapIn({ addon, target: folder, deps, ...o }),
    restoreKept: (o) => restoreKept({ addon, target: folder, ...o }),
  };
}

/** Same shape, nothing real: counts and entries of one made-up gateway, for the bundle's own tests. */
export function fake({ counts = { accounts: 2, readable: 2, combos: 1, keys: 1 }, fail = null } = {}) {
  const entries = [{ rel: 'storage.sqlite', data: Buffer.from('db'), size: 2 }, { rel: 'server.env', data: Buffer.from('K=v\n'), size: 4 }];
  const manifest = { v: 1, files: entries.map((e) => ({ rel: e.rel, size: e.size, sha256: sha256(e.data) })), expect: counts };
  return {
    look: async () => ({ present: true, running: false, counts, files: entries.map((e) => ({ name: e.rel, size: e.size })), size: 6, missing: [], extras: {}, stays: [], addressUsers: [] }),
    stopForMove: async () => ({ ok: true, stopped: true, autostartOff: true, serviceFile: null }),
    collect: async () => ({ entries, manifest }),
    writeStaged: () => ({ ok: true }),
    verifyStaged: () => manifest,
    check: async () => (fail === 'check' ? { ok: false, reason: 'The gateway on the copy reads 0 of 2 accounts.' } : { ok: true, counts }),
    swapIn: async () => (fail === 'swap' ? { ok: false, error: 'The copy could not be put in.' } : { ok: true, kept: null }),
    restoreKept: async () => ({ ok: true }),
  };
}

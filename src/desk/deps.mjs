// Desk's outside library (Baileys, for the QR way; the API way is Desk's own small Graph client, api/graph.mjs) and the
// Node flags Desk's own process runs with.
//
// The libraries are not Hoprig's dependencies: a user who never turns Desk on gets none of them. When he turns it on,
// Hoprig copies src/desk/deps/package.json and its exact lock into <tools>/desk (paths.mjs deskToolsDir) and runs
// `npm ci --ignore-scripts` there (installPlan; the add-on runs it the way src/codetools/npmtool.mjs runs npm: no secret in
// its environment, a throwaway HOME). Every package has its version and integrity in the lock, no install script runs,
// and installed() says whether what is there is exactly the lock. Desk imports them by importDep, from that folder only.
//
// Desk's process runs under Node's permission model: reads only in Hoprig's install folder, <tools>/desk and
// the two Desk folders, writes only in the two Desk folders, no child process, no worker, no native addon, no WASI, no
// inspector. On a Node that also guards the network (26 has --allow-net, 24 does not), Desk gets the network: it talks
// to WhatsApp and Meta and listens for its pages. Measured on Node 24 and 26.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deskDataDir, deskKeyDir, deskToolsDir } from './paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
/** The folder that ships the package.json and the lock. */
export const depsSource = () => path.join(here, 'deps');
/** Hoprig's install folder (the parent of src/): Desk's own code is read from it. */
export const installDir = () => path.resolve(here, '..', '..');

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
/** The libraries and their exact versions, as the shipped package.json names them. */
export const DESK_DEPS = Object.freeze(readJson(path.join(depsSource(), 'package.json')).dependencies);

const FILES = ['package.json', 'package-lock.json'];
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
/** The hash of the shipped lock: an install is current when its copy of the lock has the same. */
export const lockHash = () => sha256(path.join(depsSource(), 'package-lock.json'));

/**
 * The install, as a plan: copy the two files into `dir`, then run `npm` with `args` there. The add-on runs it (with
 * npmArgv for the npm of this computer, and an environment without secrets); shown to the owner before the press.
 */
export function installPlan(dir = deskToolsDir()) {
  return {
    dir,
    copy: FILES.map((f) => ({ from: path.join(depsSource(), f), to: path.join(dir, f) })),
    args: ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--omit=dev', '--loglevel=error'],
  };
}

/** Copy the package.json and the lock into `dir` (made mode 700). */
export function stageInstall(plan = installPlan()) {
  fs.mkdirSync(plan.dir, { recursive: true, mode: 0o700 });
  for (const c of plan.copy) fs.copyFileSync(c.from, c.to);
  return plan;
}

/**
 * Is `dir` exactly the lock? → { ok, why }: its lock is the shipped one, and each library is there at its version.
 * Read from the files (no program started).
 */
export function installed(dir = deskToolsDir()) {
  try {
    if (sha256(path.join(dir, 'package-lock.json')) !== lockHash()) return { ok: false, why: 'an older lock' };
  } catch {
    return { ok: false, why: 'not installed' };
  }
  const lock = readJson(path.join(dir, 'package-lock.json'));
  for (const [rel, want] of Object.entries(lock.packages || {})) {
    if (!rel.startsWith('node_modules/') || want.optional || want.peer) continue;
    let have;
    try {
      have = readJson(path.join(dir, rel, 'package.json')).version;
    } catch {
      return { ok: false, why: `${rel.slice('node_modules/'.length)} is missing` };
    }
    if (have !== want.version) return { ok: false, why: `${rel.slice('node_modules/'.length)} is ${have}, the lock says ${want.version}` };
  }
  return { ok: true, why: '' };
}

/** The file a package's import of "." loads, from its package.json (exports, then main). */
export function entryOf(pkg) {
  const pick = (e) => {
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object' && !Array.isArray(e)) {
      for (const k of ['node', 'import', 'default']) {
        const v = pick(e[k]);
        if (v) return v;
      }
    }
    return null;
  };
  const ex = pkg.exports;
  const dot = ex && typeof ex === 'object' && !Array.isArray(ex) && Object.keys(ex).some((k) => k.startsWith('.')) ? ex['.'] : ex;
  return pick(dot) || pkg.main || 'index.js';
}

/** Import one of Desk's libraries from `dir` (never from Hoprig's own node_modules, never from the global ones). */
export async function importDep(name, dir = deskToolsDir()) {
  if (!Object.hasOwn(DESK_DEPS, name)) throw new Error(`not one of Inbox's libraries: ${name}`);
  const root = path.join(dir, 'node_modules', ...name.split('/'));
  const entry = path.resolve(root, entryOf(readJson(path.join(root, 'package.json'))));
  if (!entry.startsWith(root + path.sep)) throw new Error(`the entry of ${name} lies outside it`);
  return import(pathToFileURL(entry).href);
}

/**
 * The Node flags of Desk's process (before its script). `has(flag)`: does this Node know the flag
 * (process.allowedNodeEnvironmentFlags by default). Every folder is resolved to its real place: the permission model
 * compares real paths.
 */
export function deskNodeFlags({ install = installDir(), tools = deskToolsDir(), keys = deskKeyDir(), data = deskDataDir(), has = (f) => process.allowedNodeEnvironmentFlags.has(f) } = {}) {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const reads = [install, tools, keys, data].map(real);
  const writes = [keys, data].map(real);
  return [
    '--permission',
    ...reads.map((p) => `--allow-fs-read=${p}`),
    ...writes.map((p) => `--allow-fs-write=${p}`),
    ...(has('--allow-net') ? ['--allow-net'] : []),
    '--disable-warning=ExperimentalWarning',
  ];
}

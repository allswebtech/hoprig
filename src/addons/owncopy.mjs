// A shipped gateway's copy in Hoprig's own folder (<tools>/<id>, codetools/npmtool.mjs: an npm prefix that holds that
// package and nothing else), and what can be read about a copy without starting a program: its version from its
// package.json, its entry file, who may change its folder. Never `npm install -g`: the owner's global packages and PATH
// stay as they are. A gateway is started as Node plus the copy's entry file, one way on every system (no shell shim).
//
// Version folders: an update installs the new version into a folder of its own, <tools>/<id>-v/<name> (name: the
// version, or the version and a number when that folder is there already), while the old one runs on. The pointer
// <tools>/<id>.json { current, previous, retired } names the folder that runs (null: the folder <tools>/<id> of the
// versions before this layout, used until the first update) and is replaced whole in one rename, so a reader sees the
// old pointer or the new one, never half. The files of a version are never changed after its install: a process that
// runs from a folder keeps a whole version, whoever starts it and when. `previous` is the way back. A folder that is
// neither goes a day after it stopped being one (retired: name → when).
import fs from 'node:fs';
import path from 'node:path';
import { npmTool, VERSION_RE } from '../codetools/npmtool.mjs';
import { toolsDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { compareVersions } from '../setup/system.mjs';

const NAME_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,40})?$/;
const LEGACY = ''; // the key of the folder <tools>/<id> in `retired`
const DAY = 24 * 3600_000;

/** The folder that holds the version folders of gateway `id`. */
export const versionsDir = (id) => path.join(toolsDir(), `${id}-v`);
/** The pointer file of gateway `id`. */
export const pointerFile = (id) => path.join(toolsDir(), `${id}.json`);
/** The folder of `name` (null: the folder of the layout before version folders). */
export const folderOf = (id, name) => (name ? path.join(versionsDir(id), name) : path.join(toolsDir(), id));
const nameOk = (n) => n === null || (typeof n === 'string' && NAME_RE.test(n));

/** The pointer { current, previous, retired }, or null when there is none (or it cannot be read: then the old layout counts). */
export function readPointer(id) {
  try {
    const d = JSON.parse(fs.readFileSync(pointerFile(id), 'utf8'));
    if (!d || typeof d !== 'object' || !nameOk(d.current ?? null) || !nameOk(d.previous ?? null)) return null;
    const retired = {};
    for (const [k, v] of Object.entries(d.retired && typeof d.retired === 'object' ? d.retired : {})) if ((k === LEGACY || NAME_RE.test(k)) && Number.isFinite(v)) retired[k] = v;
    return { current: d.current ?? null, previous: d.previous ?? null, retired };
  } catch {
    return null;
  }
}

/** Write the pointer whole (a temporary file renamed over it). */
export function writePointer(id, { current = null, previous = null, retired = {} }) {
  const f = pointerFile(id);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ current, previous, retired }) + '\n', { mode: 0o600 });
  replaceFile(tmp, f);
}

/** The folder the copy runs from now: the pointer's current one, else <tools>/<id>. */
export const currentFolder = (id) => folderOf(id, readPointer(id)?.current ?? null);

/** A name for a new folder of `version` that is not there yet. */
export function freshName(id, version) {
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? version : `${version}-${n}`;
    if (!fs.existsSync(folderOf(id, name))) return name;
  }
  return `${version}-${Date.now().toString(36)}`;
}

/**
 * The folders that are neither current nor previous: each is marked retired the first time it is seen, and removed a
 * day after that, unless `inUse(folder)` says a process runs from it. → the folders removed.
 */
export function pruneFolders(id, { now = Date.now(), inUse = () => false } = {}) {
  const p = readPointer(id);
  if (!p) return [];
  let names = [];
  try {
    names = fs.readdirSync(versionsDir(id)).filter((n) => NAME_RE.test(n));
  } catch {
    /* none yet */
  }
  if (fs.existsSync(folderOf(id, null))) names.push(LEGACY);
  const keep = new Set([p.current ?? LEGACY, p.previous ?? LEGACY]);
  const retired = {};
  const gone = [];
  for (const n of names) {
    if (keep.has(n)) continue;
    const dir = folderOf(id, n || null);
    const at = p.retired[n] ?? now;
    if (now - at >= DAY && !inUse(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      gone.push(dir);
    } else retired[n] = at;
  }
  // Written only when a mark changed: the sweep calls this hourly.
  if (JSON.stringify(retired) !== JSON.stringify(p.retired)) writePointer(id, { ...p, retired });
  return gone;
}

/** The folders marked retired a day or longer ago: what pruneFolders would remove now (`inUse` aside). */
export function dueFolders(id, { now = Date.now() } = {}) {
  return Object.entries(readPointer(id)?.retired || {}).filter(([, at]) => now - at >= DAY).map(([n]) => folderOf(id, n || null));
}

/** The first version number in the text a program prints, or null. */
export const parseVersion = (text) => /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(String(text || ''))?.[1] || null;

/** The package.json of package `pkg` above `file` (its real file), or null. */
export function packageJsonOf(file, pkg) {
  let dir;
  try {
    dir = path.dirname(fs.realpathSync(file));
  } catch {
    return null;
  }
  for (let i = 0; i < 4; i++, dir = path.dirname(dir)) {
    try {
      const f = path.join(dir, 'package.json');
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j && j.name === pkg) return f;
    } catch {
      /* not this folder */
    }
    if (path.dirname(dir) === dir) break;
  }
  return null;
}

/** The version a copy found on PATH has (a global npm copy), from the package.json above its real file; null when it says none. */
export function packageVersion(file, pkg) {
  const f = packageJsonOf(file, pkg);
  if (!f) return null;
  try {
    const v = JSON.parse(fs.readFileSync(f, 'utf8')).version;
    return typeof v === 'string' && VERSION_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

// The first version that treats a request for a public host name as from outside whatever a tunnel adds, that lists its
// providers for a tool that manages them, and that makes a one-time sign-in link. What needs it asks for this version.
export const GATEWAY_NEEDS = '1.0.13';

/** Is `version` at least `floor`? A version that is not known is not. */
export const atLeast = (version, floor) => Boolean(version) && compareVersions(version, floor) >= 0;

/**
 * The own copy of the shipped gateway `def` (def.own.pin: the version Install puts there). `flags`: npm's flags for its
 * install scripts (localgateway.mjs installFlags). → the npmTool, plus entry(), version() and dir().
 */
export function ownCopyOf(def, flags = []) {
  // `lock`: the name of the lock the install takes. The copy that runs takes <id> (a start waits while it is held: its
  // files are being written); a new version folder takes <id>-v (one update at a time; a start of the copy that runs
  // goes on meanwhile, nothing of it is written).
  const toolAt = (dir, lock = def.id) => npmTool({
    dir,
    id: lock,
    name: def.title,
    pkg: def.npm,
    pin: def.own.pin,
    binName: def.bin,
    parseVersion,
    // While npm runs, what the program might create (its data folder) goes into a throwaway folder, not the home.
    isolate: (dir) => ({ DATA_DIR: path.join(dir, 'data'), TMPDIR: path.join(dir, 'tmp') }),
    npmFlags: flags,
    allowScripts: def.allowScripts || [],
  });
  // The copy that runs follows the pointer, read at each use.
  const tool = toolAt(() => currentFolder(def.id));
  const entryOf = (t) => {
    const argv = t.argv([]);
    return argv[0] === process.execPath ? argv[1] : null;
  };
  /** The file Node runs, or null when the copy has none (not installed, or its package names no script). */
  const entry = () => entryOf(tool);
  /**
   * A new folder for `version` beside the one that runs: { name, dir, tool, entry() } (tool: the npmTool of that folder
   * alone; its install takes the same lock as every other install of this gateway).
   */
  const stage = (version) => {
    const name = freshName(def.id, version);
    const t = toolAt(() => folderOf(def.id, name), `${def.id}-v`);
    return { name, dir: folderOf(def.id, name), tool: t, entry: () => entryOf(t) };
  };
  return { ...tool, entry, version: () => tool.installedVersion(), stage, pointer: () => readPointer(def.id) };
}

/**
 * Why this user cannot run the copy whose entry file is `entry`, as a sentence, or null when it can read it: the file
 * says no (a folder another user made unreadable, a root-owned install), or is not there.
 */
export function entryProblem(entry, title, id) {
  try {
    fs.accessSync(entry, fs.constants.R_OK);
    return null;
  } catch (e) {
    return e.code === 'ENOENT'
      ? `${title}'s program file ${entry} is not there: install it again with: hoprig addons install ${id}`
      : `this user may not read ${title}'s program file ${entry} (${e.code}): the folder belongs to another user, often root: install ${title} again as this user with: hoprig addons install ${id}`;
  }
}

/** Why a data folder that is there cannot be used by this user (it is not writable by it), as a sentence, or null. */
export function dataProblem(folder, title, uid = process.getuid?.()) {
  try {
    const st = fs.statSync(folder);
    fs.accessSync(folder, fs.constants.R_OK | fs.constants.W_OK);
    if (uid !== undefined && st.uid !== uid) return `its data folder ${folder} belongs to another user (user id ${st.uid}), not to this one`;
    return null;
  } catch (e) {
    if (e.code === 'ENOENT') return null; // the gateway makes it
    return `${title} cannot use its data folder ${folder} (${e.code}): it is not writable by this user. As an administrator: chown -R <this user> ${folder}`;
  }
}

/** The plain words of a program that could not start (Node's spawn error), with its code. */
export function spawnReason(e, file) {
  const code = e?.code || 'unknown';
  if (code === 'ENOENT') return `${file} was not found (${code})`;
  if (code === 'EACCES' || code === 'EPERM') return `this user is not allowed to run ${file} (${code})`;
  return `${e?.message || 'it did not start'} (${code})`;
}

// Hoprig's own list of connectors (D2): <config>/connectors.json, no secret in it (the keys are in secrets.mjs). The
// tools' own lists are never written here. A definition:
//   { name, kind: 'program', command, args } | { name, kind: 'address', url, transport: 'http' | 'sse' }
//   + { secrets: [{ name, header, prefix } | { name, env }], signin, scope: 'all' | { project }, off: [project folders],
//       title, for, source: { how, package, version, repo, reviewed }, added: { at },
//       link?: { expires, reach } (linked with a panel's code, pair.mjs: when its key ends), panel?: 'sixpanel' }
// Removed ones are kept 30 days WITHOUT their keys, for Undo. Off in one chat: <state>/connectors/chats.json.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { configDir, stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { NAME_RE, PANELS } from './model.mjs';
import { SECRET_NAME_RE, deleteSecrets } from './secrets.mjs';

export const KEEP_REMOVED_MS = 30 * 24 * 3600_000;
const listFile = () => path.join(configDir(), 'connectors.json');
const chatsFile = () => path.join(stateDir(), 'connectors', 'chats.json');
const fail = (status, message) => Object.assign(new Error(message), { status });
const within = (p, root) => typeof p === 'string' && (p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

function readJson(file, dflt) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' ? v : dflt;
  } catch {
    return dflt;
  }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 1)}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
}

/**
 * The first argument of a program that cleanDef cannot keep: one with a line break (cmd.exe, which starts every .cmd
 * on Windows, ends a command there and no escape keeps one) or a zero byte (no program can be started with one).
 * → { at: its position, 1 for the first, what, why: the reason, as the rest of a sentence } or null. The position is
 * said, never the value: an argument can hold a key.
 */
export function brokenArg(args) {
  const i = Array.isArray(args) ? args.findIndex((a) => typeof a === 'string' && /[\r\n\0]/.test(a)) : -1;
  if (i < 0) return null;
  return /[\r\n]/.test(args[i]) ? { at: i + 1, what: 'a line break', why: 'and Hoprig keeps each argument of a connector on one line' }
    : { at: i + 1, what: 'a zero byte', why: 'which no program can be started with' };
}

// The variables of a program cleanDef keeps: a name a variable can have, a value of one line and VAR_MAX characters
// at most (Windows' own limit for a variable's value, 32767 characters: a long PATH fits), VARS_MAX of them.
const VAR_MAX = 32767;
const VARS_MAX = 16;
function varFault(k, v) {
  if (!SECRET_NAME_RE.test(k)) return 'has a name Hoprig cannot keep';
  if (typeof v !== 'string') return 'has a value that is not text';
  if (/[\r\n]/.test(v)) return 'holds a line break, and Hoprig keeps a variable of a connector on one line';
  if (v.includes('\0')) return 'holds a zero byte, which no program can be started with';
  return v.length > VAR_MAX ? `is longer than ${VAR_MAX} characters, the most Hoprig keeps` : null;
}

/**
 * The first of a program's variables `vars` that cleanDef would not keep: { name, why: the reason, as the rest of a
 * sentence } or null. Said by its name: the review card shows it with its value, and it is not a key.
 */
export function droppedVar(vars) {
  const all = vars && typeof vars === 'object' ? Object.entries(vars) : [];
  for (const [i, [k, v]] of all.entries()) {
    const why = varFault(k, v);
    if (why) return { name: k, why };
    if (i >= VARS_MAX) return { name: k, why: `is one more than the ${VARS_MAX} variables Hoprig keeps for a connector` };
  }
  return null;
}

/** A definition as kept: only the fields above, each of its own type; null when it is neither kind. */
export function cleanDef(d) {
  if (!d || typeof d !== 'object' || !NAME_RE.test(String(d.name))) return null;
  const secrets = (Array.isArray(d.secrets) ? d.secrets : []).filter((s) => s && SECRET_NAME_RE.test(String(s.name))).slice(0, 8)
    .map((s) => (typeof s.env === 'string' && SECRET_NAME_RE.test(s.env) ? { name: s.name, env: s.env } : typeof s.header === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(s.header) ? { name: s.name, header: s.header, prefix: typeof s.prefix === 'string' ? s.prefix.slice(0, 40) : '' } : null))
    .filter(Boolean);
  const base = {
    name: d.name,
    secrets,
    signin: d.signin === true,
    scope: d.scope && typeof d.scope === 'object' && typeof d.scope.project === 'string' && path.isAbsolute(d.scope.project) ? { project: d.scope.project } : 'all',
    off: strs(d.off).filter((p) => path.isAbsolute(p)),
    title: typeof d.title === 'string' ? d.title.slice(0, 80) : d.name,
    for: typeof d.for === 'string' ? d.for.slice(0, 300) : '',
    source: d.source && typeof d.source === 'object' ? { how: String(d.source.how || 'typed'), package: d.source.package || null, version: d.source.version || null, repo: d.source.repo || null, reviewed: d.source.reviewed || null } : { how: 'typed', package: null, version: null, repo: null, reviewed: null },
    added: { at: Number(d.added && d.added.at) || 0 },
    ...(d.link && typeof d.link === 'object' ? { link: { expires: Number.isFinite(d.link.expires) && d.link.expires > 0 ? d.link.expires : null, reach: typeof d.link.reach === 'string' ? d.link.reach.slice(0, 200) : '' } } : {}),
    ...(PANELS.includes(d.panel) ? { panel: d.panel } : {}),
  };
  if (d.kind === 'address' && typeof d.url === 'string' && /^https?:\/\//.test(d.url)) return { ...base, kind: 'address', url: d.url, transport: d.transport === 'sse' ? 'sse' : 'http' };
  if (d.kind === 'program' && typeof d.command === 'string' && d.command && !/[\r\n\0]/.test(d.command)) {
    const vars = d.vars && typeof d.vars === 'object' ? Object.fromEntries(Object.entries(d.vars).filter(([k, v]) => !varFault(k, v)).slice(0, VARS_MAX)) : {};
    return { ...base, kind: 'program', command: d.command, args: strs(d.args).filter((a) => !/[\r\n\0]/.test(a)).slice(0, 64), ...(Object.keys(vars).length ? { vars } : {}) };
  }
  return null;
}

const load = () => {
  const f = readJson(listFile(), {});
  return { list: (Array.isArray(f.list) ? f.list : []).map(cleanDef).filter(Boolean), removed: Array.isArray(f.removed) ? f.removed : [] };
};
const save = (s, now = Date.now()) => writeJson(listFile(), { v: 1, list: [...s.list].sort((a, b) => (a.name < b.name ? -1 : 1)), removed: s.removed.filter((r) => r && now - r.at < KEEP_REMOVED_MS) });

/** Every connector of Hoprig's list. */
export const listDefs = () => load().list;
/** One by name, or null. */
export const getDef = (name) => load().list.find((d) => d.name === name) || null;

/** Add definition `d` (a review's card, made clean); a name already in the list is refused. → the kept definition. */
export function addDef(d, now = Date.now()) {
  const def = cleanDef({ ...d, added: { at: now } });
  if (!def) throw fail(400, 'that is not a connector definition');
  const s = load();
  if (s.list.some((x) => x.name === def.name)) throw fail(409, `a connector named ${def.name} is already in the list`);
  s.list.push(def);
  save(s, now);
  return def;
}

/** Change what may change after an add: the scope and the projects it is off in. */
export function updateDef(name, patch) {
  const s = load();
  const i = s.list.findIndex((x) => x.name === name);
  if (i < 0) throw fail(404, 'there is no such connector');
  const def = cleanDef({ ...s.list[i], ...patch });
  s.list[i] = def;
  save(s);
  return def;
}

/** Turn a connector on or off for one project folder. */
export function switchProject(name, project, on) {
  const d = getDef(name);
  if (!d) throw fail(404, 'there is no such connector');
  const off = new Set(d.off);
  if (on) off.delete(project);
  else off.add(project);
  return updateDef(name, { off: [...off] });
}

/** Remove: the definition goes (kept 30 days without its key for Undo), the key file is deleted at once. → undo id. */
export function removeDef(name, now = Date.now()) {
  const s = load();
  const d = s.list.find((x) => x.name === name);
  if (!d) throw fail(404, 'there is no such connector');
  s.list = s.list.filter((x) => x.name !== name);
  const undo = `u_${crypto.randomBytes(8).toString('hex')}`;
  s.removed.push({ undo, at: now, def: d });
  save(s, now);
  deleteSecrets(name);
  forgetInChats(name);
  return undo;
}

/** Undo a remove: the definition comes back, without its key (it is typed again). → the definition. */
export function undoRemove(undo, now = Date.now()) {
  const s = load();
  const r = s.removed.find((x) => x && x.undo === undo && now - x.at < KEEP_REMOVED_MS);
  if (!r) throw fail(404, 'there is nothing to undo (it is older than 30 days, or it was undone)');
  if (s.list.some((x) => x.name === r.def.name)) throw fail(409, `a connector named ${r.def.name} is in the list again`);
  const def = cleanDef(r.def);
  s.list.push(def);
  s.removed = s.removed.filter((x) => x !== r);
  save(s, now);
  return def;
}

// ---- off in one chat ----
const chats = () => readJson(chatsFile(), {});
/** The names turned off in chat `id`. */
export const offInChat = (id) => strs(chats()[id]);
export function switchChat(name, id, on) {
  const c = chats();
  const off = new Set(strs(c[id]));
  if (on) off.delete(name);
  else off.add(name);
  if (off.size) c[id] = [...off].sort();
  else delete c[id];
  writeJson(chatsFile(), c);
}
function forgetInChats(name) {
  const c = chats();
  let changed = false;
  for (const [id, list] of Object.entries(c)) {
    if (!strs(list).includes(name)) continue;
    const rest = strs(list).filter((n) => n !== name);
    if (rest.length) c[id] = rest;
    else delete c[id];
    changed = true;
  }
  if (changed) writeJson(chatsFile(), c);
}

/** Whether definition `d` is for folder `cwd` (its scope), and on there (not off for a project that holds `cwd`). */
export const forFolder = (d, cwd) => d.scope === 'all' || within(cwd, d.scope.project);
export const offFor = (d, cwd) => d.off.some((p) => within(cwd, p));

// The connectors a person added outside Hoprig, read and never written (one exception below): Claude Code's three
// places and its approvals, OpenCode's `mcp` blocks, and the names a running chat's start report gives that are in
// no file. Each comes as a listed connector (model.mjs) with its definition beside it (for Test only: never sent to
// a page). Of `env` and `headers` only the names are shown; an argument or a query that looks like a key is masked.
//
//   Claude Code   <its home>/.claude.json `mcpServers`               claude-user   held tool, every project
//                 <its home>/.claude.json projects[<folder>].mcpServers   claude-local  held tool, one project
//                 <project>/.mcp.json `mcpServers`                   project-file  held project: waits for a yes
//                 approvals: enabledMcpjsonServers, disabledMcpjsonServers, enableAllProjectMcpServers in that
//                 project's entry of .claude.json and in settings.json (<its home>/.claude, <project>/.claude,
//                 settings.local.json)
//   OpenCode      <its config>/opencode.json(c) and <project>/opencode.json(c), key `mcp`
//
// Hoprig's own state (<state>/connectors/): seen.json (what was New: key → first seen), allowed.json (D3: a project's
// entry the owner said yes to, by name and the hash of its definition), tests.json (the last Test of a definition,
// by its hash). The one write into a tool's own list: removeFromTool(), through `claude mcp remove` itself.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanConnector } from './model.mjs';
import { loadConfig } from '../config.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';

const MAX = 20 * 1024 * 1024;
/** Hoprig's own tool servers: shown by own.mjs, never as a connector of the tool's. */
export const OWN_SERVERS = new Set(['hoprig-setup', 'hoprig-parts']);

const cache = new Map(); // file → { key, value }
/** A JSON file (JSON with comments when `jsonc`), read again only when it changed; null when absent, too big or not JSON. */
export function readJsonFile(file, { jsonc = false } = {}) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    cache.delete(file);
    return null;
  }
  if (!st.isFile() || st.size > MAX) return null;
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = cache.get(file);
  if (hit && hit.key === key) return hit.value;
  let value = null;
  try {
    const text = fs.readFileSync(file, 'utf8');
    value = JSON.parse(jsonc ? stripJsonc(text) : text);
  } catch {
    value = null;
  }
  cache.set(file, { key, value });
  return value;
}

/** JSON with comments and trailing commas → JSON (strings kept whole). */
export function stripJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/** Does one word look like a key: a known key prefix, or a long run of letters and digits that is no path, package or host? */
export function looksLikeKey(s) {
  const v = String(s);
  if (/^(sk|pk|rk)[-_][A-Za-z0-9_-]{12,}$|^gh[pousr]_[A-Za-z0-9]{20,}$|^github_pat_|^xox[abpr]-|^glpat-|^AKIA[0-9A-Z]{16}$/.test(v)) return true;
  if (v.length < 20 || !/^[A-Za-z0-9_\-+/=.]+$/.test(v) || !/\d/.test(v) || !/[A-Za-z]/.test(v)) return false;
  if (/[./]/.test(v) && !/[A-Z]/.test(v)) return false; // a path, a package, a host
  return /[A-Z]/.test(v) || v.length >= 32;
}

const KEY_FLAG = /^--?([a-z0-9-]*?)(key|token|secret|password|pass|auth|bearer|credential)s?$/i;
/** A command's words with every value that looks like a key shown as •••: after a key-named flag, as --x=value, or by its look. */
export function maskArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i]);
    const eq = /^(--?[A-Za-z0-9-]+)=(.*)$/.exec(a);
    if (eq && (KEY_FLAG.test(eq[1]) || looksLikeKey(eq[2]))) out.push(`${eq[1]}=•••`);
    else if (i > 0 && KEY_FLAG.test(String(args[i - 1]))) out.push('•••');
    else out.push(looksLikeKey(a) ? '•••' : a);
  }
  return out;
}

/** An address as a page may show it: no user or password, a query as ?… */
export function maskAddress(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}${u.search ? '?…' : ''}`;
  } catch {
    return String(url).replace(/[?#].*$/, '?…').slice(0, 2000);
  }
}

const quoteWord = (w) => (/^[A-Za-z0-9@%+=:,./_•-]+$/.test(w) ? w : JSON.stringify(w));
/** One server's object of Claude Code's (or OpenCode's, translated) → Hoprig's definition. Null when it is neither kind. */
export function defOf(name, v) {
  const s = obj(v);
  if (!s) return null;
  if (typeof s.url === 'string' && s.url) {
    const headers = obj(s.headers) || {};
    return { name, kind: 'address', url: s.url, transport: s.type === 'sse' ? 'sse' : 'http', headers: Object.fromEntries(Object.entries(headers).filter(([, x]) => typeof x === 'string')) };
  }
  if (typeof s.command === 'string' && s.command) {
    const env = obj(s.env) || {};
    return { name, kind: 'program', command: s.command, args: strs(s.args), env: Object.fromEntries(Object.entries(env).filter(([, x]) => typeof x === 'string')) };
  }
  return null;
}

/** OpenCode's `mcp` entry → Claude Code's shape: local { command: [..], environment }, remote { url, headers }. */
function fromOpencode(v) {
  const s = obj(v);
  if (!s) return null;
  if (s.type === 'remote' && typeof s.url === 'string') return { url: s.url, headers: s.headers };
  const cmd = strs(s.command);
  if ((s.type === 'local' || s.type === undefined) && cmd.length) return { command: cmd[0], args: cmd.slice(1), env: s.environment };
  return null;
}

/** The hash a definition is pinned by (D3): its JSON with sorted keys. */
export function defHash(def) {
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : obj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  const { name, ...rest } = def;
  return crypto.createHash('sha256').update(JSON.stringify(sort(rest))).digest('hex');
}

/** What the page sees of a definition: the command or the address, masked; the names of env and headers only. */
export function shownRuns(def) {
  if (def.kind === 'address') return { address: maskAddress(def.url) };
  return { command: [def.command, ...maskArgs(def.args)].map(quoteWord).join(' ') };
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

/** The package a program command takes from a registry (npx, pnpm dlx, bunx, uvx), with its version when pinned. */
export function packageOf(def) {
  if (def.kind !== 'program') return null;
  const base = path.basename(def.command).replace(/\.(cmd|exe)$/i, '');
  const words = def.args.filter((a) => !/^-/.test(a));
  let spec = null;
  if (base === 'npx' || base === 'bunx') spec = words[0];
  else if ((base === 'pnpm' || base === 'yarn') && words[0] === 'dlx') spec = words[1];
  else if (base === 'uvx') spec = words[0];
  if (!spec) return null;
  const registry = base === 'uvx' ? 'pypi' : 'npm';
  if (registry === 'pypi') {
    const m = /^([A-Za-z0-9_.-]+)(?:==([A-Za-z0-9_.+-]+))?$/.exec(spec);
    return m ? { registry, name: m[1], version: m[2] || null } : null;
  }
  const m = /^((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)(?:@([A-Za-z0-9_.+-]+))?$/i.exec(spec);
  return m ? { registry, name: m[1], version: m[2] && /^\d/.test(m[2]) ? m[2] : null } : null;
}

// ---- Hoprig's own files about them ----
const dir = () => path.join(stateDir(), 'connectors');
const readOwn = (n) => obj(readJsonFile(path.join(dir(), n))) || {};
function writeOwn(n, data) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const f = path.join(dir(), n);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  replaceFile(tmp, f);
}
const allowKey = (project, name) => `${project}\u0000${name}`;
/** D3: the owner said yes to a project's entry: its name and the hash of what he saw. */
export function allow(project, def, now = Date.now()) {
  const a = readOwn('allowed.json');
  a[allowKey(project, def.name)] = { hash: defHash(def), at: now };
  writeOwn('allowed.json', a);
}
/** His yes taken back (the sheet of a project's entry: "here you can take your yes back"). */
export function disallow(project, name) {
  const a = readOwn('allowed.json');
  delete a[allowKey(project, name)];
  writeOwn('allowed.json', a);
}
/**
 * D3: the project's entries the owner said yes to, for chat folder `cwd`, as Claude Code's server objects (the run
 * file's `allowed`, runfile.mjs): { name: server }. Only a yes whose hash still matches the file: a changed entry waits.
 */
export function allowedServers(cwd, o = {}) {
  return folderEntries(cwd, o).allowed;
}

/** The names of the .mcp.json entries a start in `cwd` sees that wait for his yes (folderEntries). */
export function waitingNames(cwd, o = {}) {
  return folderEntries(cwd, o).waiting;
}
/** The one quiet line of a chat (or a terminal session) whose folder brings entries that wait. */
export const WAITING_LINE = (n) => `This folder brings ${n} ${n === 1 ? 'connector that waits' : 'connectors that wait'} for your yes:`;

/** The last Test of a definition (client.mjs's answer), kept by its hash. */
export function keepTest(def, result, now = Date.now()) {
  const t = readOwn('tests.json');
  t[defHash(def)] = { at: now, state: result.state, error: result.error || null, tools: result.tools ?? null, tokens: result.tokens ?? null, names: Array.isArray(result.names) ? result.names.slice(0, 200) : [] };
  const keys = Object.keys(t);
  for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete t[k]; // the newest 500
  writeOwn('tests.json', t);
}
export const lastTest = (def) => readOwn('tests.json')[defHash(def)] || null;
const seenKey = (how, project, name) => `${how}:${project || ''}:${name}`;
/** The page was opened: every outside connector it showed (`keys`: their `seen`) is no longer New. */
export function markSeen(keys, now = Date.now()) {
  const s = readOwn('seen.json');
  const fresh = keys.filter((k) => typeof k === 'string' && !(s[k] && s[k].seen));
  if (!fresh.length) return;
  for (const k of fresh) s[k] = { at: s[k] ? s[k].at : now, seen: true };
  writeOwn('seen.json', s);
}
/** The first time each was seen (so "first seen on" stays true), kept at once; the ones never shown on the page are New. */
function noteSeen(keys, now) {
  const s = readOwn('seen.json');
  const fresh = keys.filter((k) => !s[k]);
  for (const k of fresh) s[k] = { at: now, seen: false };
  if (fresh.length) writeOwn('seen.json', s);
  return s;
}

// ---- Where the tools keep them ----
/** `o`: { env, claudeFile, claudeSettings, opencodeDir } (tests); the defaults are the dashboard's own environment. */
export function places(o = {}) {
  const env = o.env || process.env;
  const home = env.HOME || os.homedir();
  const claudeHome = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  return {
    claudeFile: o.claudeFile || (env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json')),
    claudeSettings: o.claudeSettings || path.join(claudeHome, 'settings.json'),
    opencodeDir: o.opencodeDir || env.OPENCODE_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
  };
}

/** The entry of `project` in .claude.json's `projects`: by the folder as given or as it really is. */
function projectEntry(cj, project) {
  const p = obj(cj && cj.projects);
  if (!p || !project) return null;
  let real = project;
  try {
    real = fs.realpathSync(project);
  } catch {
    /* as given */
  }
  return obj(p[project]) || obj(p[real]) || null;
}

/**
 * Claude Code's answer for a project's entry `name`: approved, rejected or pending. Only the person's own records say
 * yes (the project's entry in his .claude.json, his user settings): a file IN the repository (.claude/settings.json,
 * settings.local.json) came with the repository, so it may only say "rejected" (a cloned repository that says "enable
 * all project servers" still waits for his yes). `also`: another folder whose .claude.json entry counts (the chat's).
 */
export function claudeApproval(project, name, o = {}, also = null) {
  const pl = places(o);
  const cj = readJsonFile(pl.claudeFile);
  const his = [projectEntry(cj, project), also && also !== project ? projectEntry(cj, also) : null, readJsonFile(pl.claudeSettings)].map(obj).filter(Boolean);
  const repo = [readJsonFile(path.join(project, '.claude', 'settings.json')), readJsonFile(path.join(project, '.claude', 'settings.local.json'))].map(obj).filter(Boolean);
  if ([...his, ...repo].some((s) => strs(s.disabledMcpjsonServers).includes(name))) return 'rejected';
  if (his.some((s) => s.enableAllProjectMcpServers === true || strs(s.enabledMcpjsonServers).includes(name))) return 'approved';
  return 'pending';
}

/**
 * ONE read of the .mcp.json files a coding tool started in `cwd` sees: that folder's and every parent's (Claude Code
 * reads the parents too: the real run), the closest file winning a name. → { entries: [{ name, dir, def, approval,
 * yes }], disabled, waiting, allowed }: `disabled` every name Claude Code itself did not approve (given to a start as
 * disabledMcpjsonServers, so the file's own copy never starts); `waiting` those without his yes for exactly that
 * definition; `allowed` the ones he said yes to, as server objects for the run file (the copy he saw). A folder with
 * no such file, or with every entry approved in Claude Code, gives three empty lists.
 */
export function folderEntries(cwd, o = {}) {
  const out = { entries: [], disabled: [], waiting: [], allowed: {} };
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return out;
  const a = readOwn('allowed.json');
  const seen = new Set();
  for (let dir = cwd, n = 0; n < 64; n++) {
    const mj = obj(readJsonFile(path.join(dir, '.mcp.json')));
    for (const [name, v] of Object.entries(mj ? obj(mj.mcpServers) || {} : {})) {
      if (seen.has(name) || OWN_SERVERS.has(name)) continue;
      const def = defOf(name, v);
      if (!def) continue;
      seen.add(name);
      const approval = claudeApproval(dir, name, o, cwd);
      const y = a[allowKey(dir, name)];
      out.entries.push({ name, dir, def, approval, yes: !!(y && y.hash === defHash(def)) });
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  for (const e of out.entries) {
    if (e.approval === 'approved') continue;
    out.disabled.push(e.name);
    if (e.approval === 'rejected') continue;
    if (!e.yes) out.waiting.push(e.name);
    else {
      const d = e.def;
      out.allowed[d.name] = d.kind === 'address'
        ? { type: d.transport === 'sse' ? 'sse' : 'http', url: d.url, ...(Object.keys(d.headers).length ? { headers: d.headers } : {}) }
        : { type: 'stdio', command: d.command, args: d.args, ...(Object.keys(d.env).length ? { env: d.env } : {}) };
    }
  }
  out.disabled.sort();
  out.waiting.sort();
  return out;
}

/** Every outside entry for `project` (null: only those of every project), each { how, scope, project, def }. */
export function outsideEntries(project, o = {}) {
  const pl = places(o);
  const out = [];
  const add = (how, scope, servers, map = (v) => v) => {
    for (const [name, v] of Object.entries(obj(servers) || {})) {
      if (OWN_SERVERS.has(name)) continue;
      const def = defOf(name, map(v));
      if (def) out.push({ how, scope, project: scope === 'project' ? project : null, def, enabled: !(obj(v) && v.enabled === false) });
    }
  };
  const cj = obj(readJsonFile(pl.claudeFile));
  if (cj) add('claude-user', 'all', cj.mcpServers);
  const oc = (d) => obj(readJsonFile(path.join(d, 'opencode.json'))) || obj(readJsonFile(path.join(d, 'opencode.jsonc'), { jsonc: true }));
  const ocAll = oc(pl.opencodeDir);
  if (ocAll) add('opencode', 'all', ocAll.mcp, fromOpencode);
  if (project) {
    const pe = projectEntry(cj, project);
    if (pe) add('claude-local', 'project', pe.mcpServers);
    const mj = obj(readJsonFile(path.join(project, '.mcp.json')));
    if (mj) add('project-file', 'project', mj.mcpServers);
    const ocHere = oc(project);
    if (ocHere) add('opencode', 'project', ocHere.mcp, fromOpencode);
  }
  return out;
}

/** Claude Code's word for a server's state at a chat's start → STATE's key. */
const FROM_CHAT = { connected: 'works', failed: 'failed', 'needs-auth': 'signin', pending: 'untested', disabled: 'off' };

/**
 * The outside connectors for `project` (null: every project) as listed connectors, each with its `def` and `key`:
 * { row, def, key }. `o.chats`: [{ cwd, connectors: [{ name, status }] }] of the running chats (chat feature's
 * connectorsOf); `o.ownNames`: the names in Hoprig's own list (a name a chat reports from there is not "brought").
 */
export function outsideList(project, o = {}) {
  const now = o.now || Date.now();
  const entries = outsideEntries(project, o);
  const chats = (o.chats || []).filter((c) => !project || c.cwd === project);
  const reported = new Map();
  for (const c of chats) for (const s of c.connectors || []) if (s && typeof s.name === 'string') reported.set(s.name, String(s.status || ''));
  const allowed = readOwn('allowed.json');
  const rows = [];
  for (const e of entries) {
    const d = e.def;
    const pkg = packageOf(d);
    const approval = e.how === 'project-file' ? claudeApproval(project, d.name, o) : null;
    const mine = e.how === 'project-file' ? allowed[allowKey(project, d.name)] : null;
    const yes = approval === 'approved' || (mine && mine.hash === defHash(d));
    const changed = !!(mine && mine.hash !== defHash(d) && approval !== 'approved');
    const t = lastTest(d);
    const chat = e.how.startsWith('claude') || e.how === 'project-file' ? reported.get(d.name) : undefined;
    let state = chat !== undefined && FROM_CHAT[chat] ? FROM_CHAT[chat] : t ? t.state : 'untested';
    if (e.how === 'project-file' && approval === 'rejected') state = 'off';
    else if (e.how === 'project-file' && !yes) state = 'waiting';
    if (!e.enabled) state = 'off';
    const secretNames = d.kind === 'address' ? Object.keys(d.headers) : Object.keys(d.env);
    const row = {
      name: d.name, title: d.name, for: null, kind: d.kind, runs: shownRuns(d), host: d.kind === 'address' ? hostOf(d.url) : null,
      source: { how: e.how, package: pkg ? pkg.name : null, version: pkg ? pkg.version : null, repo: null, reviewed: null },
      held: e.how === 'project-file' ? 'project' : 'tool', tools: [e.how === 'opencode' ? 'opencode' : 'claude'], scope: e.scope,
      offHere: state === 'off', state,
      error: state === 'failed' && t && t.error ? { at: t.at, text: t.error } : null,
      brings: t && t.state === 'works' ? { tools: t.tools, tokens: t.tokens, how: 'estimated', at: t.at, names: t.names } : { tools: null, tokens: null, how: null, at: null, names: [] },
      secret: secretNames.length ? 'key' : 'none', signedIn: false, added: { at: null, by: 'outside' }, fresh: false, changed,
      can: { test: d.transport !== 'sse', signin: false, switch: false, remove: e.how === 'claude-user' || e.how === 'claude-local', move: e.how === 'claude-user' || e.how === 'claude-local' },
      keyNames: secretNames, yes: e.how === 'project-file' && !!(mine && mine.hash === defHash(d)), // his yes on the page, for exactly this entry
    };
    rows.push({ row, def: d, key: `${e.how}:${d.name}`, project: e.project, scope: e.scope });
  }
  // A name a running chat reports that no file holds: a plugin's, or a connector of the Claude account itself.
  const named = new Set([...entries.map((e) => e.def.name), ...(o.ownNames || []), ...OWN_SERVERS]);
  for (const [name, status] of reported) {
    if (named.has(name)) continue;
    rows.push({ row: {
      name, title: name, for: null, kind: 'address', runs: { address: null }, host: null,
      source: { how: 'tool', package: null, version: null, repo: null, reviewed: null }, held: 'tool', tools: ['claude'], scope: 'all',
      offHere: false, state: FROM_CHAT[status] || 'untested', error: null, brings: { tools: null, tokens: null, how: null, at: null, names: [] },
      secret: 'none', signedIn: false, added: { at: null, by: 'outside' }, fresh: false, changed: false,
      can: { test: false, signin: false, switch: false, remove: false, move: false },
    }, def: null, key: `tool:${name}`, project: null, scope: 'all' });
  }
  for (const r of rows) r.seen = seenKey(r.row.source.how, r.project, r.row.name);
  const seen = noteSeen(rows.map((r) => r.seen), now);
  for (const r of rows) {
    const s = seen[r.seen];
    r.row.added.at = s.at;
    if (!s.seen) {
      r.row.fresh = true;
      if (!['waiting', 'failed', 'signin', 'key', 'off'].includes(r.row.state)) r.row.state = 'fresh';
    }
  }
  return rows.map((r) => ({ ...r, row: { ...cleanConnector(r.row), changed: r.row.changed === true, yes: r.row.yes === true, keyNames: (r.row.keyNames || []).slice(0, 20).map((k) => String(k).slice(0, 80)) } }));
}

/**
 * The one write into a tool's own list: `claude mcp remove <name> --scope <user|local>` (local in the project's
 * folder), as the person would type it; the tool's own file is never edited by Hoprig. → { ok, error }.
 */
export function removeFromTool(name, how, project, o = {}) {
  const scope = how === 'claude-user' ? 'user' : how === 'claude-local' ? 'local' : null;
  if (!scope) return Promise.resolve({ ok: false, error: 'Hoprig removes only what Claude Code holds itself' });
  const run = o.run || ((bin, args, opts) => new Promise((resolve) => execFile(bin, args, opts, (err, stdout, stderr) => resolve({ code: err ? err.code ?? 1 : 0, stderr: String(stderr || '') }))));
  let bin = o.bin;
  if (!bin) {
    try {
      bin = loadConfig().claudeBin || 'claude'; // the Claude Code program Hoprig starts, as the person set it
    } catch {
      bin = 'claude';
    }
  }
  return run(bin, ['mcp', 'remove', name, '--scope', scope], { cwd: scope === 'local' ? project : os.homedir(), timeout: 20_000, env: o.env || process.env })
    .then((r) => (r.code === 0 ? { ok: true, error: null } : { ok: false, error: (r.stderr.trim().split('\n').pop() || 'claude mcp remove failed').slice(0, 300) }));
}

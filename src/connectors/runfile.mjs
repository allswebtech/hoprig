// A chat's run file (D2, D4): <state>/connectors/run/<chat>.json, mode 600, the --mcp-config Claude Code is started
// with. It holds the connectors of Hoprig's list that are on in the chat's folder and in the chat, and a project's
// entries the owner said yes to (D3, given by `allowed`), sorted by name so the bytes repeat. A key is written into it
// as the literal header or variable, never into the process's environment. It goes when the process ends; leftovers
// are swept at the dashboard's start.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { resolveWindowsBin } from '../winspawn.mjs';
import { readSecrets } from './secrets.mjs';
import { forFolder, listDefs, offFor, offInChat } from './store.mjs';

export const runDir = () => path.join(stateDir(), 'connectors', 'run');
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
export const runFileOf = (id) => {
  if (!ID_RE.test(String(id))) throw new Error('not a chat id');
  return path.join(runDir(), `${id}.json`);
};

/** The launcher a .cmd or .bat connector starts through on Windows (cmdlaunch.mjs), by the path of this copy of Hoprig. */
export const LAUNCHER = fileURLToPath(new URL('./cmdlaunch.mjs', import.meta.url));

/**
 * One definition as Claude Code's server object, with its keys in it. Null when a key it needs is missing. `cwd`: the
 * folder Claude Code starts it in (the chat's). The Node and the launcher are this computer's, found at every write:
 * a definition holds neither, so one moved to another computer starts with that computer's own.
 */
export function serverOf(d, { platform = process.platform, env = process.env, cwd = null, exists = fs.existsSync, node = process.execPath, launcher = LAUNCHER } = {}) {
  const keys = readSecrets(d.name);
  if (d.secrets.some((s) => typeof keys[s.name] !== 'string' || !keys[s.name])) return null;
  if (d.kind === 'address') {
    const headers = Object.fromEntries(d.secrets.filter((s) => s.header).map((s) => [s.header, `${s.prefix || ''}${keys[s.name]}`]));
    return { type: d.transport === 'sse' ? 'sse' : 'http', url: d.url, ...(Object.keys(headers).length ? { headers } : {}) };
  }
  const vars = { ...(d.vars || {}), ...Object.fromEntries(d.secrets.filter((s) => s.env).map((s) => [s.env, keys[s.name]])) }; // the shown variables, then its keys
  const withVars = Object.keys(vars).length ? { env: vars } : {};
  if (platform !== 'win32') return { type: 'stdio', command: d.command, args: d.args, ...withVars };
  const found = windowsFile(d.command, vars, { env, cwd, exists });
  if (!isCmd(found)) return { type: 'stdio', command: found || d.command, args: d.args, ...withVars };
  return throughLauncher(d.command, d.args, withVars, { node, launcher });
}

// On Windows the file a program's command stands for (npx -> npx.cmd), found as Claude Code finds it: in the chat's
// folder, then on the PATH the program gets (its own PATH variable when it has one). Null when none is found.
function windowsFile(command, vars, { env, cwd, exists }) {
  const own = Object.keys(vars).find((k) => k.toUpperCase() === 'PATH');
  return resolveWindowsBin(command, own ? { PATHEXT: env.PATHEXT, Path: vars[own] } : env, exists, cwd);
}
const isCmd = (file) => !!file && /\.(cmd|bat)$/i.test(file);

// A .cmd only runs through cmd.exe. Claude Code would wrap it itself, with the escaping of its cross-spawn, which
// changed between cross-spawn 7.0 and 7.1 (and Claude Code updates itself unseen): it gets an .exe instead, this
// Node with Hoprig's launcher and the words as they are, which it hands on exactly; the launcher starts the .cmd with
// Hoprig's own escaping. A line break cannot be carried through cmd.exe, which ends its command there and has no
// escape that keeps one: such a connector is left out, null (Hoprig's list refuses that argument at Add already).
function throughLauncher(command, args, withVars, { node, launcher }) {
  if (args.some((a) => /[\r\n]/.test(a))) return null;
  return { type: 'stdio', command: node, args: [launcher, command, ...args], ...withVars };
}

/**
 * A project's entry he said yes to (D3), a server object of its .mcp.json, as the run file holds it: as it is, except
 * on Windows a program whose command is a .cmd or .bat file (found as for Hoprig's list, in the chat's folder `cwd`
 * first), which goes through the launcher as one of Hoprig's list does, and is left out (null) when an argument holds
 * a line break. An .exe, and a command not found, stay as the file has them.
 */
export function projectServer(s, { platform = process.platform, env = process.env, cwd = null, exists = fs.existsSync, node = process.execPath, launcher = LAUNCHER } = {}) {
  if (platform !== 'win32' || !s || typeof s.command !== 'string' || !s.command) return s;
  const vars = s.env && typeof s.env === 'object' ? s.env : {};
  if (!isCmd(windowsFile(s.command, vars, { env, cwd, exists }))) return s;
  return throughLauncher(s.command, Array.isArray(s.args) ? s.args.map(String) : [], Object.keys(vars).length ? { env: vars } : {}, { node, launcher });
}

/** The connectors chat `c` gets: { name: server object }, sorted by name. `allowed(cwd)`: D3's yes, { name: server }. */
export function serversFor(c, { allowed = null, ...o } = {}) {
  const off = new Set(offInChat(c.id));
  const out = {};
  for (const [name, s] of Object.entries(allowed ? allowed(c.cwd) || {} : {})) {
    if (off.has(name)) continue;
    const t = projectServer(s, { ...o, cwd: c.cwd });
    if (t) out[name] = t;
  }
  for (const d of listDefs()) {
    if (off.has(d.name) || !forFolder(d, c.cwd) || offFor(d, c.cwd)) continue;
    const s = serverOf(d, { ...o, cwd: c.cwd });
    if (s) out[d.name] = s; // Hoprig's list wins a name a project's file holds too (K1 (3))
  }
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

/** Write chat `c`'s run file → its path, or null (and no file) when it gets no connector. */
export function forChat(c, o = {}) {
  const file = runFileOf(c.id);
  const servers = serversFor(c, o);
  if (!Object.keys(servers).length) {
    fs.rmSync(file, { force: true });
    return null;
  }
  fs.mkdirSync(runDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ mcpServers: servers })}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
  return file;
}

/** The process of chat `id` ended: its run file goes. */
export const dropRunFile = (id) => {
  try {
    fs.rmSync(runFileOf(id), { force: true });
  } catch {
    /* not a chat id */
  }
};

/** At the dashboard's start: every run file left by a dashboard that ended without its own stop. */
export function sweepRunFiles() {
  let n = 0;
  try {
    for (const f of fs.readdirSync(runDir())) {
      fs.rmSync(path.join(runDir(), f), { force: true });
      n++;
    }
  } catch {
    /* none */
  }
  return n;
}

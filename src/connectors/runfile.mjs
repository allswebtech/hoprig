// A chat's run file (D2, D4): <state>/connectors/run/<chat>.json, mode 600, the --mcp-config Claude Code is started
// with. It holds the connectors of Hoprig's list that are on in the chat's folder and in the chat, and a project's
// entries the owner said yes to (D3, given by `allowed`), sorted by name so the bytes repeat. A key is written into it
// as the literal header or variable, never into the process's environment. It goes when the process ends; leftovers
// are swept at the dashboard's start.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { cmdShimArgs, resolveWindowsBin } from '../winspawn.mjs';
import { readSecrets } from './secrets.mjs';
import { forFolder, listDefs, offFor, offInChat } from './store.mjs';

export const runDir = () => path.join(stateDir(), 'connectors', 'run');
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
export const runFileOf = (id) => {
  if (!ID_RE.test(String(id))) throw new Error('not a chat id');
  return path.join(runDir(), `${id}.json`);
};

/** One definition as Claude Code's server object, with its keys in it. Null when a key it needs is missing. */
export function serverOf(d, { platform = process.platform, env = process.env } = {}) {
  const keys = readSecrets(d.name);
  if (d.secrets.some((s) => typeof keys[s.name] !== 'string' || !keys[s.name])) return null;
  if (d.kind === 'address') {
    const headers = Object.fromEntries(d.secrets.filter((s) => s.header).map((s) => [s.header, `${s.prefix || ''}${keys[s.name]}`]));
    return { type: d.transport === 'sse' ? 'sse' : 'http', url: d.url, ...(Object.keys(headers).length ? { headers } : {}) };
  }
  const vars = { ...(d.vars || {}), ...Object.fromEntries(d.secrets.filter((s) => s.env).map((s) => [s.env, keys[s.name]])) }; // the shown variables, then its keys
  // On Windows the file a name stands for (npx -> npx.cmd): Claude Code wraps a .cmd in cmd.exe and escapes each
  // argument itself, so a cmd.exe line built here would be quoted once more and never start (measured on a real
  // Windows run, 7 Dec 2026, Claude Code 2.1.337). The .cmd reads its arguments a second time (cmdShimArgs): they
  // get the carets that reading takes off, so a double quote, "&" or "%" arrives exactly and runs nothing. One with
  // a line break cannot be carried through cmd.exe: such a connector is left out.
  const command = platform === 'win32' ? resolveWindowsBin(d.command, env) || d.command : d.command;
  const args = platform === 'win32' && /\.(cmd|bat)$/i.test(command) ? cmdShimArgs(command, d.args) : d.args;
  if (!args) return null;
  return { type: 'stdio', command, args, ...(Object.keys(vars).length ? { env: vars } : {}) };
}

/** The connectors chat `c` gets: { name: server object }, sorted by name. `allowed(cwd)`: D3's yes, { name: server }. */
export function serversFor(c, { allowed = null, ...o } = {}) {
  const off = new Set(offInChat(c.id));
  const out = {};
  for (const [name, s] of Object.entries(allowed ? allowed(c.cwd) || {} : {})) if (!off.has(name)) out[name] = s;
  for (const d of listDefs()) {
    if (off.has(d.name) || !forFolder(d, c.cwd) || offFor(d, c.cwd)) continue;
    const s = serverOf(d, o);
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

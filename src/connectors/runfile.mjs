// A chat's run file (D2, D4): <state>/connectors/run/<chat>.json, mode 600, the --mcp-config Claude Code is started
// with. It holds the connectors of Hoprig's list that are on in the chat's folder and in the chat, and a project's
// entries the owner said yes to (D3, given by `allowed`), sorted by name so the bytes repeat. A key is written into it
// as the literal header or variable, never into the process's environment. It goes when the process ends; leftovers
// are swept at the dashboard's start.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chrome from '../check/browser.mjs';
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

// The Playwright connector (catalogue entry `playwright`, or any program that runs @playwright/mcp), unless the
// owner chose its browser, its window or its first page himself: by an argument, or by Playwright's own variable in
// the connector's variables or in the environment the dashboard runs in (the connector gets that one too).
const PLAYWRIGHT = /^@playwright\/mcp(@[^\s/]+)?$/;
const OWN_BROWSER_ARG = /^--(browser|executable-path|cdp-endpoint|extension|config|headless|viewport-size|device|mobile|init-page)(=|$)/;
const OWN_BROWSER_VAR = /^PLAYWRIGHT_MCP_(BROWSER|EXECUTABLE_PATH|CDP_ENDPOINT|EXTENSION|CONFIG|HEADLESS|VIEWPORT_SIZE|DEVICE|MOBILE|INIT_PAGE)$/;
const playwrightOnItsOwn = (d, env) => d.args.some((a) => PLAYWRIGHT.test(a)) && !d.args.some((a) => OWN_BROWSER_ARG.test(a)) && !Object.entries(env).some(([k, v]) => OWN_BROWSER_VAR.test(k) && v);
// Playwright MCP's own rule when it is given no --headless: headless on Linux without DISPLAY, a Chrome window
// everywhere else (macOS, Windows, a Linux desktop), which stays.
const headlessAnyway = (platform, env) => platform === 'linux' && !env.DISPLAY;

/**
 * Playwright MCP's config file with full Chrome's first window under Playwright MCP 0.0.86 run headless by its own
 * rule (measured): viewport 780x493, screen 800x600. `--viewport-size` alone would make the screen 780x493 too.
 */
export const FIRST_WINDOW = fileURLToPath(new URL('./first-window.json', import.meta.url));
/** The init page that lets an empty tab draw its first frame, so the shell draws nothing hovered (first-frame.cjs). */
export const FIRST_FRAME = fileURLToPath(new URL('./first-frame.cjs', import.meta.url));

/**
 * The Google Chrome Playwright MCP starts by itself (its default browser, Playwright's `chrome` channel), at
 * Playwright's own place for it on Linux, the one system where the connector runs headless by its own rule.
 */
export const PLAYWRIGHT_CHROME = '/opt/google/chrome/chrome';

/**
 * Whether the Playwright connector (with no browser of the owner's) starts a headless shell where one is kept: it runs
 * headless anyway (serverOf) and Playwright MCP finds no Google Chrome of its own (lightBrowser). Set up's browser kit
 * asks the same (pcsetup/browserkit.mjs). `exists`: a stand-in in tests.
 */
export const connectorTakesShell = ({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) => headlessAnyway(platform, env) && !exists(PLAYWRIGHT_CHROME);

/**
 * What the Playwright connector gets to start Chrome's headless shell, where it runs headless anyway and Playwright MCP
 * finds no Google Chrome of its own: { args, env }, or null where that Chrome is installed (the connector starts it as
 * before: measured, the shell downloads a PDF that full Chrome opens, gives a popup opened with a size another window,
 * and logs no console error of the first page), where the browser finder (check/browser.mjs) picks no shell, where the
 * shell's sandbox could not be on, or where the finder knows no shell; then the connector starts as it is. No
 * --headless (it would change the first viewport): the shell gets full Chrome's first window and one frame of each
 * empty tab. `finder`, `exists`: stand-ins in tests.
 */
export function lightBrowser({ finder = chrome, exists = fs.existsSync } = {}) {
  if (exists(PLAYWRIGHT_CHROME)) return null;
  if (typeof finder.isShell !== 'function' || typeof finder.sandboxEnv !== 'function') return null;
  const bin = finder.findChrome({ shell: true }); // the finder gives the shell only when asked for it (check/browser.mjs)
  if (!bin || !finder.isShell(bin)) return null; // full Chrome, or the browser CHROME names: as before
  const env = finder.sandboxEnv(bin);
  if (!env) return null;
  return { args: ['--executable-path', bin, '--config', FIRST_WINDOW, '--init-page', FIRST_FRAME], env };
}

/**
 * One definition as Claude Code's server object, with its keys in it. Null when a key it needs is missing. `cwd`: the
 * folder Claude Code starts it in (the chat's). The Node and the launcher are this computer's, found at every write:
 * a definition holds neither, so one moved to another computer starts with that computer's own. So is the browser of
 * the Playwright connector where it runs headless anyway (`browser`: lightBrowser, a stand-in in tests).
 */
export function serverOf(d, { platform = process.platform, env = process.env, cwd = null, exists = fs.existsSync, node = process.execPath, launcher = LAUNCHER, browser = lightBrowser } = {}) {
  const keys = readSecrets(d.name);
  if (d.secrets.some((s) => typeof keys[s.name] !== 'string' || !keys[s.name])) return null;
  if (d.kind === 'address') {
    const headers = Object.fromEntries(d.secrets.filter((s) => s.header).map((s) => [s.header, `${s.prefix || ''}${keys[s.name]}`]));
    return { type: d.transport === 'sse' ? 'sse' : 'http', url: d.url, ...(Object.keys(headers).length ? { headers } : {}) };
  }
  const own = { ...env, ...(d.vars || {}) }; // what the connector runs with
  const light = playwrightOnItsOwn(d, own) && headlessAnyway(platform, own) ? browser() : null;
  const args = light ? [...d.args, ...light.args] : d.args;
  const vars = { ...(light ? light.env : {}), ...(d.vars || {}), ...Object.fromEntries(d.secrets.filter((s) => s.env).map((s) => [s.env, keys[s.name]])) }; // the shell's sandbox, the shown variables, then its keys
  const withVars = Object.keys(vars).length ? { env: vars } : {};
  if (platform !== 'win32') return { type: 'stdio', command: d.command, args, ...withVars };
  const found = windowsFile(d.command, vars, { env, cwd, exists });
  if (!isCmd(found)) return { type: 'stdio', command: found || d.command, args, ...withVars };
  return throughLauncher(d.command, args, withVars, { node, launcher });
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

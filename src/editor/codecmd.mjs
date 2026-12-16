// `code` in a terminal Hoprig started: opens files and folders in Hoprig's own editor, on the page that shows the
// terminal, as VS Code's code command does in its remote terminals. Only those terminals have it, first on PATH
// (./codebin.mjs); everywhere else `code` is what it was.
//
//   code <file>[:<line>[:<column>]] ...   files (several at once), at a line; relative to the shell's folder
//   code <folder>, code .                 a folder in the editor
//   -g/--goto, -r/--reuse-window, -n/--new-window are taken (and change nothing); any other option goes to a real
//   `code` further on PATH (VS Code's own, for --wait, --diff, --install-extension), else it is refused.
//
// It asks the dashboard that started the terminal, by the key of that dashboard's file (dashboard.json, mode 600:
// only this user reads it), on this computer only; no token is on a command line or in a log. The dashboard checks
// every path against the folders its editor may open and tells the page that shows this terminal to open them.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { stateDirOf } from '../paths.mjs';

export const MAX_ITEMS = 20;
const DELIM = path.delimiter; // between the folders of PATH
const TAKEN = new Set(['-g', '--goto', '-r', '--reuse-window', '-n', '--new-window']);
const HELP = ['Usage: code <file>[:line[:column]] ... | code <folder>',
  'Opens files and folders in Hoprig\'s editor, on the page that shows this terminal.',
  'A path is relative to the folder the shell is in. Other options go to VS Code\'s own code command when it is installed.'].join('\n');

/** "a.js:12:3" → { file: "a.js", line: 12, col: 3 }; a name that is on the disk as typed keeps its colons. */
export function lineOf(arg, cwd, exists = fs.existsSync) {
  const m = /^(.*?):(\d+)(?::(\d+))?$/.exec(arg);
  if (!m || !m[1] || exists(path.resolve(cwd, arg))) return { file: arg, line: 0, col: 0 };
  return { file: m[1], line: Number(m[2]) || 0, col: Number(m[3]) || 0 };
}

/**
 * What the arguments ask for: { help } | { pass } (an option this command does not know: for a real code) |
 * { error } | { items: [{ path (absolute), said (as typed), line, col }] }. No argument at all: the shell's folder.
 */
export function parseArgs(argv, cwd, { exists = fs.existsSync } = {}) {
  const items = [];
  let ended = false;
  for (const a of argv) {
    if (!ended && a === '--') {
      ended = true;
      continue;
    }
    if (!ended && (a === '-h' || a === '--help')) return { help: true };
    if (!ended && TAKEN.has(a)) continue;
    if (!ended && a.startsWith('-')) return { pass: a };
    if (a.includes('\0')) return { error: 'a path cannot hold a NUL character' };
    const { file, line, col } = lineOf(a, cwd, exists);
    items.push({ path: path.resolve(cwd, file), said: a, line, col });
  }
  if (!items.length) items.push({ path: path.resolve(cwd), said: '.', line: 0, col: 0 });
  if (items.length > MAX_ITEMS) return { error: `at most ${MAX_ITEMS} files at once` };
  return { items };
}

/** Another `code` on PATH than this one (VS Code's own), or null. `own`: the folder of Hoprig's. */
export function realCode(env, own, { platform = process.platform } = {}) {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  const mine = own ? real(own) : null;
  const names = platform === 'win32' ? ['code.cmd', 'code.exe'] : ['code'];
  for (const dir of String(env.PATH || '').split(DELIM)) {
    if (!dir || !path.isAbsolute(dir) || (mine && real(dir) === mine)) continue;
    for (const n of names) {
      const f = path.join(dir, n);
      try {
        fs.accessSync(f, fs.constants.X_OK);
        if (fs.statSync(f).isFile()) return f;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/** The address and key of the dashboard of state folder `state`, or null when none runs. */
export function dashboardOf(state) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(state, 'dashboard.json'), 'utf8'));
    if (!Number.isInteger(d.port) || typeof d.key !== 'string' || !d.key) return null;
    const h = !d.host || d.host === '0.0.0.0' ? '127.0.0.1' : d.host === '::' ? '::1' : d.host;
    return { url: `http://${h.includes(':') ? `[${h}]` : h}:${d.port}`, key: d.key };
  } catch {
    return null;
  }
}

/**
 * The command. o: { env, cwd, out(line), err(line), fetchImpl, run(file, args, env) → exit code }. → its exit code:
 * 0 every path went to the page, 1 something did not, 2 the arguments are not usable.
 */
export async function main(argv, o = {}) {
  const env = o.env || process.env;
  const err = o.err || ((l) => process.stderr.write(`${l}\n`));
  const out = o.out || ((l) => process.stdout.write(`${l}\n`));
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  const state = env.HOPRIG_CODE_STATE || stateDirOf(env);
  const own = env.HOPRIG_CODE_STATE ? path.join(env.HOPRIG_CODE_STATE, 'term-bin') : null;
  // A real code further on PATH takes what this one does not do: an option of VS Code's, a shell outside Hoprig.
  const handOn = () => {
    const real = realCode(env, own);
    if (!real) return null;
    const rest = { ...env };
    delete rest.HOPRIG_CODE_STATE;
    const run = o.run || ((f, args, e) => {
      const r = spawnSync(f, args, { stdio: 'inherit', env: e });
      return r.status ?? 1;
    });
    return run(real, argv, rest);
  };
  let cwd;
  try {
    cwd = o.cwd || process.cwd();
  } catch {
    err('code: the folder this shell is in is gone; cd into a folder first');
    return 2;
  }
  const a = parseArgs(argv, cwd);
  if (a.help) {
    out(HELP);
    return 0;
  }
  if (a.pass) {
    const code = handOn();
    if (code !== null) return code;
    err(`code: Hoprig's code opens files and folders in its editor; it does not know ${a.pass}`);
    return 2;
  }
  if (a.error) {
    err(`code: ${a.error}`);
    return 2;
  }
  const term = env.HOPRIG_TERM_ID || env.TMUX_PANE || '';
  if (!term) {
    const code = handOn();
    if (code !== null) return code;
    err('code: this is no terminal of Hoprig, so there is no page to open the editor on');
    return 1;
  }
  const d = dashboardOf(state);
  if (!d) {
    err('code: Hoprig\'s dashboard is not running, so nothing was opened');
    return 1;
  }
  let r;
  try {
    const res = await fetchImpl(`${d.url}/api/local/code-open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hoprig-local-key': d.key },
      body: JSON.stringify({ term, cwd, items: a.items.map((x) => ({ path: x.path, line: x.line, col: x.col })) }),
      signal: AbortSignal.timeout(10_000),
    });
    r = await res.json().catch(() => ({}));
    if (res.status === 404) {
      err('code: this dashboard cannot open files from its terminals yet (update Hoprig), so nothing was opened');
      return 1;
    }
    if (!res.ok) {
      err(`code: the dashboard refused: ${String(r.error || res.status).slice(0, 200)}`);
      return 1;
    }
  } catch {
    err('code: Hoprig\'s dashboard did not answer, so nothing was opened');
    return 1;
  }
  const refused = Array.isArray(r.refused) ? r.refused : [];
  for (const x of refused) {
    const said = a.items[x.i] ? a.items[x.i].said : '?';
    err(`code: ${said}: ${String(x.why || 'not opened').slice(0, 300)}`);
  }
  if (r.term === false) {
    // A pane of the person's own (a window made by a key in a tmux session of his) has Hoprig's code first on PATH.
    const code = handOn();
    if (code !== null) return code;
    err('code: this terminal is not one of the running dashboard\'s, so nothing was opened');
    return 1;
  }
  if (r.page === false && refused.length < a.items.length) {
    err('code: no page shows this terminal now. Open it in Hoprig\'s dashboard, then run code again');
    return 1;
  }
  return refused.length ? 1 : 0;
}

const started = (() => {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (started) {
  main(process.argv.slice(2)).then((c) => (process.exitCode = c), () => (process.exitCode = 1));
}

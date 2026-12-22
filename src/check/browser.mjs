// Drive the local Chrome, Chromium or Edge headless over the DevTools protocol, with nothing to install. The Check
// (look.mjs) uses it, with Chrome's headless shell (`shell`) only where no full Chrome is installed: its result is the
// problems full Chrome finds. So do the screenshot tools, which reach it through tools/chrome.mjs and stay on full
// Chrome: their result is the picture.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { stateDir } from '../paths.mjs';

/** Where a browser is looked for, in order (CHROME first, when it is set). */
export const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  '/usr/bin/microsoft-edge',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

/** Chrome's headless shell: the same Blink without the full browser around it (measured on Linux: less memory and CPU; on some pages other problems than full Chrome, since it asks for no declared icon or manifest, has no WebGL and its page counts as focused). */
const SHELL = /^chrome-headless-shell(\.exe)?$/i;
export const isShell = (bin) => SHELL.test(String(bin || '').split(/[\\/]/).pop());
/** Linux: 1 where unprivileged user namespaces are restricted (Ubuntu 23.10 and later), so the shell's own sandbox needs a setuid helper. */
export const USERNS_RESTRICT = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
/** The setuid sandbox helper Google Chrome's package installs; the only one used until another is measured. */
export const CHROME_SANDBOX = '/opt/google/chrome/chrome-sandbox';
/** Shells that did not start in this process: the finder passes over them from then on, and full Chrome is used. */
const refusedShells = new Set();

/** The real disk, system and environment; a test hands stand-ins for any of them. `shell`: the headless shell may be picked. */
const real = (how) => ({
  shell: false, env: process.env, platform: process.platform, home: os.homedir(), stateDir: stateDir(), chromePaths: CHROME_PATHS,
  exists: fs.existsSync, readdir: fs.readdirSync, readFile: fs.readFileSync, stat: fs.statSync, ...how,
});

/** Where headless shells are kept, in order: Set up's own folder, then Playwright's browsers (its own rule for the place). */
function shellPlaces(h) {
  const p = h.platform === 'win32' ? path.win32 : path.posix;
  const pw = h.env.PLAYWRIGHT_BROWSERS_PATH && h.env.PLAYWRIGHT_BROWSERS_PATH !== '0' ? h.env.PLAYWRIGHT_BROWSERS_PATH
    : h.platform === 'win32' ? p.join(h.env.LOCALAPPDATA || p.join(h.home, 'AppData', 'Local'), 'ms-playwright')
      : h.platform === 'darwin' ? p.join(h.home, 'Library', 'Caches', 'ms-playwright')
        : p.join(h.env.XDG_CACHE_HOME || p.join(h.home, '.cache'), 'ms-playwright');
  return [{ dir: p.join(h.stateDir, 'browsers'), prefix: 'chrome-headless-shell-', kit: true }, { dir: pw, prefix: 'chromium_headless_shell-' }].map((x) => ({ ...x, p }));
}

/** The file Set up's browser kit (pcsetup/browserkit.mjs) writes into its folder last: the version, the program and its size. */
export const SHELL_MARK = 'hoprig-shell.json';
/** The file Playwright writes into a browser's folder once its install is whole. */
export const PLAYWRIGHT_MARK = 'INSTALLATION_COMPLETE';
const MARK_BIN = /^chrome-headless-shell-[a-z0-9-]{1,20}\/chrome-headless-shell(\.exe)?$/;

/**
 * The program in the kit's folder `at` of `version`, when the folder is whole: its mark file names this version and a
 * program in one folder of it that is a file of the size the mark gives. Else null: a folder half there, changed, or
 * not the kit's is passed over.
 */
export function shellIn(at, version, how = {}) {
  const h = real(how);
  const p = h.platform === 'win32' ? path.win32 : path.posix;
  const name = h.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
  let m;
  try { m = JSON.parse(String(h.readFile(p.join(at, SHELL_MARK), 'utf8'))); } catch { return null; } // no mark, or one cut off
  if (!m || m.version !== version || typeof m.bin !== 'string' || !MARK_BIN.test(m.bin) || m.bin.split('/')[1] !== name || !Number.isSafeInteger(m.size)) return null;
  const bin = p.join(at, ...m.bin.split('/'));
  try {
    const st = h.stat(bin);
    return st.isFile() && st.size === m.size ? bin : null;
  } catch {
    return null;
  }
}

/** Newer first: by the numbers in the name (1255 before 1208, 159.0.8154.59 before 159.0.8154.6). */
const byVersion = (prefix) => (a, b) => {
  const [x, y] = [a, b].map((n) => n.slice(prefix.length).split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((y[i] || 0) !== (x[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return 0;
};

/**
 * The newest headless shell kept on this computer: <place>/<prefix><version>/<one folder>/chrome-headless-shell[.exe],
 * or null. Only a whole one: in the kit's folder its mark file (shellIn), in Playwright's its INSTALLATION_COMPLETE.
 */
export function findShell(how = {}) {
  const h = real(how);
  const name = h.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
  for (const { dir, prefix, p, kit } of shellPlaces(h)) {
    let kept;
    try { kept = h.readdir(dir).filter((n) => n.startsWith(prefix) && /^\d+(\.\d+)*$/.test(n.slice(prefix.length))); } catch { continue; } // no such folder
    for (const rev of kept.sort(byVersion(prefix))) {
      if (kit) {
        const bin = shellIn(p.join(dir, rev), rev.slice(prefix.length), h);
        if (bin) return bin;
        continue;
      }
      if (!h.exists(p.join(dir, rev, PLAYWRIGHT_MARK))) continue; // Playwright's install of it is not whole
      let inner;
      try { inner = h.readdir(p.join(dir, rev)); } catch { continue; }
      for (const sub of inner) {
        const bin = p.join(dir, rev, sub, name);
        if (h.exists(bin)) return bin;
      }
    }
  }
  return null;
}

/**
 * The environment the shell needs for its sandbox: {} where it needs nothing (macOS, Windows, a Linux that lets it
 * make its own user namespace, or a browser that is not the shell); { CHROME_DEVEL_SANDBOX } on a Linux that restricts
 * user namespaces and has Chrome's setuid helper, owned by root, set-user-id and writable by root only; null there
 * without such a helper, where the shell has no sandbox (it is then not used: never --no-sandbox).
 */
export function sandboxEnv(bin, how = {}) {
  const h = real(how);
  if (h.platform !== 'linux' || !isShell(bin)) return {};
  let restricted = false;
  try { restricted = String(h.readFile(USERNS_RESTRICT, 'utf8')).trim() === '1'; } catch { /* an older kernel: not restricted */ }
  if (!restricted) return {};
  try {
    const st = h.stat(CHROME_SANDBOX);
    const dir = h.stat(path.posix.dirname(CHROME_SANDBOX));
    if (st.isFile() && st.uid === 0 && st.mode & 0o4000 && !(st.mode & 0o022) && dir.uid === 0 && !(dir.mode & 0o022)) return { CHROME_DEVEL_SANDBOX: CHROME_SANDBOX };
  } catch { /* no helper */ }
  return null;
}

/**
 * The browser to start: CHROME when it is there; else, with `shell` (the Playwright connector, and the Check's look
 * where no full Chrome is), the newest headless shell where its sandbox can be on; else the first of CHROME_PATHS that
 * is there; else null. A path, so a caller can also use it as a yes or no. Without `shell` it is full Chrome as before:
 * a page that focuses an element on load shows a focus ring in the shell (its page counts as focused), and a picture
 * must stay the picture full Chrome takes.
 */
export function findChrome(how = {}) {
  const h = real(how);
  if (h.env.CHROME && h.exists(h.env.CHROME)) return h.env.CHROME;
  const shell = h.shell && findShell(h);
  if (shell && !refusedShells.has(shell) && sandboxEnv(shell, h)) return shell;
  return h.chromePaths.find((p) => h.exists(p)) || null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** How long a start may take while the browser lives. */
const START_MS = 30_000;

/**
 * Start the browser findChrome() picks, headless, on a debugging port the system picks (`shell`: as findChrome's; `how`: its stand-ins); returns { port, send, evaluate(), goto(), close(), … },
 * with `port` the debugging port Chrome picked (a caller that asks Chrome's own HTTP list uses it). Its home folder is one of
 * its own, in its temporary profile folder (removed by close()), so a browser a test starts never writes into the
 * person's real home. `realHome` hands it the person's real home folder instead; a caller that asks for it says why on
 * that line.
 *
 * It drives only the browser it started: Chrome writes its port and its own browser id into the profile
 * (DevToolsActivePort), which must be the id that answers on 127.0.0.1. (A Chrome that finds 127.0.0.1:port taken
 * binds [::1] alone, and a run once drove another run's browser on that port for 45 s.) Chrome writes that file only
 * for a port it picks itself (--remote-debugging-port=0), so a port named by the caller is refused: with one, every
 * start waited 12 s for the file and failed.
 */
export async function launchChrome({ port, realHome = false, shell = false } = {}, how = {}) {
  if (port !== undefined) throw new Error('launchChrome picks its own debugging port; leave out the port option');
  const h = real({ ...how, shell });
  const bin = findChrome(h);
  if (!bin) throw new Error('no Chrome found; set CHROME=/path/to/chrome');
  // A shell the finder picked that does not start (a helper of another sandbox version, a library it lacks): full
  // Chrome is started once instead, and the shell is passed over for the rest of this process. CHROME is as it was.
  if (!isShell(bin) || bin === h.env.CHROME) return start(bin, sandboxEnv(bin, h) || {}, realHome);
  try {
    return await start(bin, sandboxEnv(bin, h) || {}, realHome);
  } catch (e) {
    refusedShells.add(bin);
    const full = findChrome(h);
    if (!full) throw new Error(`the headless shell ${bin} did not start, and no full Chrome is here to start instead: ${e.message}`);
    try {
      return await start(full, sandboxEnv(full, h) || {}, realHome);
    } catch (e2) {
      throw new Error(`neither browser started: the headless shell ${bin}: ${e.message}; then ${full}: ${e2.message}`);
    }
  }
}

async function start(bin, sandbox, realHome) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-chrome-'));
  const home = path.join(profile, 'home');
  fs.mkdirSync(home);
  const env = { ...process.env, ...sandbox, HOME: realHome ? os.userInfo().homedir : home };
  const proc = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', ...(process.platform === 'darwin' ? ['--use-mock-keychain', '--password-store=basic'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env, windowsHide: true });
  // Its last error lines and how it ended, for the error when it does not start (a busy runner, or a browser that exits).
  let tail = '';
  proc.stderr.on('data', (d) => { tail = (tail + d).slice(-4000); });
  proc.stderr.on('error', () => {});
  // `gone`: it failed (a code other than 0, a signal, no start at all), so waiting longer cannot help. A launcher that
  // hands the browser on and exits with 0 is waited for as before.
  let ended = null;
  let gone = false;
  proc.once('exit', (code, signal) => { ended = signal ? `it ended by signal ${signal}` : `it exited with code ${code}`; gone = code !== 0; });
  proc.once('error', (e) => { ended = `it could not be started (${e.code || e.message})`; gone = true; });
  const why = (waited) => {
    const lines = tail.split('\n').map((l) => l.trim()).filter(Boolean).slice(-5).join(' | ');
    return [ended || waited, lines && `its last error lines: ${lines}`].filter(Boolean).join('; ');
  };
  const fail = async (message, waited = null) => {
    proc.kill();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still closing */ }
    const detail = waited === null ? '' : why(waited);
    return new Error(detail ? `${message}: ${detail}` : message);
  };
  // Chrome writes its port into DevToolsActivePort once it is up: waited for while it lives, up to START_MS (a busy
  // runner took more than 12 s).
  let active = null;
  for (const until = Date.now() + START_MS; !active && !gone && Date.now() < until;) {
    await sleep(150);
    try {
      const [p, id] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
      if (Number(p) && id?.startsWith('/devtools/browser/')) active = { port: Number(p), id: id.trim() };
    } catch {
      /* not written yet */
    }
  }
  if (!active) throw await fail('Chrome did not start', `no DevToolsActivePort within ${START_MS / 1000} s`);
  let target = null;
  for (const until = Date.now() + START_MS; !target && !gone && Date.now() < until;) {
    let version = null;
    try {
      version = await (await fetch(`http://127.0.0.1:${active.port}/json/version`)).json();
    } catch {
      await sleep(150); // not up yet
      continue;
    }
    if (!String(version.webSocketDebuggerUrl || '').endsWith(active.id)) throw await fail(`port ${active.port}: another browser answers there, not the one this run started`);
    try {
      target = (await (await fetch(`http://127.0.0.1:${active.port}/json/list`)).json()).find((t) => t.type === 'page');
    } catch {
      /* not up yet */
    }
    if (!target) await sleep(150);
  }
  if (!target) throw await fail('Chrome did not start', `no page on its port ${active.port} within ${START_MS / 1000} s`);
  const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 << 20 });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  let id = 0;
  const pending = new Map();
  const errors = []; // the page's uncaught errors and console.error lines, for a run to report
  const listeners = []; // on(fn): every event Chrome sends (a check that answers a dialog, watches the network)
  ws.on('message', (m) => {
    const j = JSON.parse(m);
    if (j.method) for (const f of listeners) f(j);
    if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text);
    if (j.method === 'Runtime.consoleAPICalled' && j.params.type === 'error') errors.push(j.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (j.id && pending.has(j.id)) {
      pending.get(j.id)(j);
      pending.delete(j.id);
    }
  });
  // Every call has a deadline, so a stuck page fails the run instead of hanging it.
  const send = (method, params = {}, timeoutMs = 90_000) => new Promise((resolve, reject) => {
    const i = ++id;
    const t = setTimeout(() => {
      pending.delete(i);
      reject(new Error(`${method}${params.url ? ` ${params.url}` : ''}: no answer from Chrome within ${timeoutMs / 1000} s`));
    }, timeoutMs);
    pending.set(i, (j) => {
      clearTimeout(t);
      if (j.error) reject(new Error(`${method}: ${j.error.message}`));
      else resolve(j.result);
    });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  const api = {
    port: active.port,
    send,
    errors,
    on: (fn) => listeners.push(fn),
    async evaluate(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`evaluate: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    },
    async goto(url, wait = 1200) {
      // A navigation that gets no answer (seen now and then under heavy load) is tried again once.
      try {
        await send('Page.navigate', { url }, 30_000);
      } catch {
        await send('Page.navigate', { url }, 60_000);
      }
      await sleep(wait);
    },
    async viewport(width, height, { mobile = false, scale = mobile ? 2 : 1, theme = 'light', touch = false } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: !!touch, maxTouchPoints: 5 });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    },
    /** PNG or JPEG bytes of the viewport (or a clip { x, y, width, height }). */
    async shot({ format = 'png', quality = 85, clip = null } = {}) {
      const r = await send('Page.captureScreenshot', { format, ...(format === 'png' ? {} : { quality }), ...(clip ? { clip: { ...clip, scale: 1 } } : {}), captureBeyondViewport: !!clip });
      return Buffer.from(r.data, 'base64');
    },
    sleep,
    async close() {
      try { ws.close(); } catch { /* gone */ }
      proc.kill();
      await sleep(600);
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still closing */ }
    },
  };
  return api;
}

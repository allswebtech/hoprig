// Set up's browser kit: Chrome's headless shell (Chrome for Testing, Stable, pinned in headless-shell.json) in
// Hoprig's own state folder, for a computer without full Chrome where Playwright has not put one. Asked for a shell,
// the finder (check/browser.mjs findShell) looks in this folder first, then in Playwright's. The Check's look asks for
// one only where no full Chrome is (check/look.mjs), the Playwright connector only where Playwright MCP finds no
// Google Chrome of its own (connectors/runfile.mjs lightBrowser): on some pages the shell gives other results.
//
// The place is <state>/browsers/chrome-headless-shell-<pinned version>, built from the pin and the state folder only.
//   1. The zip comes from Google's own address in the pin through fetchkit's download: https, Google's storage host,
//      under its folder, the size and the pin's sha256 held. Nothing is unpacked before the sum is right.
//   2. It is unpacked (unpack.mjs) into a temporary folder beside the place (`.hoprig-tmp-<pid>-<random>`, a name the
//      finder never takes): one top folder, no entry outside it and no link at all.
//   3. The shell is started once there, with its sandbox (never --no-sandbox). A shell that does not start is not kept.
//   4. The mark file (check/browser.mjs SHELL_MARK) is written, and the folder becomes the place in one rename. Only
//      then the folders of other versions go.
// A wrong sum, a short file, a failed unpack or start, or a stop removes the temporary folder and leaves the place as
// it was: nothing a finder could take for a shell. A run that was killed leaves its temporary folder, and the next
// install removes it once its process is gone.
//
// On a Linux that restricts user namespaces (Ubuntu 23.10 and later) the shell's sandbox needs Google Chrome's setuid
// helper; without it the kit says so in one line and installs nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SHELL_MARK, findChrome, findShell, sandboxEnv, shellIn } from '../check/browser.mjs';
import { lookTakesShell } from '../check/look.mjs';
import { connectorTakesShell } from '../connectors/runfile.mjs';
import { stateDir } from '../paths.mjs';
import { withoutSecrets } from '../secretenv.mjs';
import { DEV_TMP_PREFIX, tmpPidOf } from '../workspace/layout.mjs';
import { KIND_WORDS, placeKind, tildeOf } from './devplaces.mjs';
import { FetchError, download, httpsGet } from './fetchkit.mjs';
import { SHELL, browsersDir, loadPin, shellBin, shellName, shellPlace, shellPlatform, shellTop } from './shellpin.mjs';
import { missingTools, runTool, unpackChecked } from './unpack.mjs';

/** The one line where the shell's sandbox cannot be on. */
export const NO_SANDBOX = 'Chrome\'s headless shell needs an administrator step on this Linux: it restricts user namespaces, and Google Chrome\'s sandbox helper (/opt/google/chrome/chrome-sandbox) is not here, so the kit installs nothing (Hoprig never runs the shell with its sandbox off).';

const START_MS = 60_000;
const VERSION_DIR = /^chrome-headless-shell-(\d+(?:\.\d+)*)$/;

const stopped = () => new FetchError('stopped', 'the install was stopped', 'Start it again when you want it.');

/** The finder's view of this computer: the system's own unless a test hands stand-ins (`how`). */
const view = (sys, state, how = {}) => ({ env: sys.env || process.env, platform: sys.platform, home: sys.home, stateDir: state, ...how });

/** The kit's shell of `version` when it is whole (its mark file and its program as the mark names them), else null. */
export const keptShell = (state, version, how = {}) => shellIn(shellPlace(state, version), version, { platform: process.platform, ...how });

/**
 * The browser kit's one item, as detection says it: ok where a shell is found (the kit's of this pin, or Playwright's,
 * used where it is), missing otherwise; held (not planned, said with its reason) where Chrome for Testing has no
 * shell for this computer, where the pin cannot be read, or where the sandbox cannot be on. An older kit's shell is
 * missing (the kit brings the pinned one) but `quiet`: a shell is in use, so it is not suggested. Missing and `quiet`
 * too where nothing would use a shell today: the Check's look and the Playwright connector are asked as they ask
 * themselves (lookTakesShell, connectorTakesShell; the connector as the dashboard's service runs it, without a
 * display), so a computer with full Chrome (and Windows with its Edge) is not told to download 132 MB that neither
 * would start.
 */
export async function detectShell(sys, { pin = loadPin(), how = {} } = {}) {
  const state = sys.stateDir || stateDir();
  const h = view(sys, state, how);
  if (!pin) return { state: 'missing', hold: 'Hoprig\'s pin of the headless shell cannot be read, so the kit installs nothing: tell the Hoprig project.' };
  const p = shellPlatform(sys.platform, sys.arch);
  if (!p) return { state: 'missing', hold: `Chrome for Testing builds no headless shell for this computer (${sys.platform}, ${sys.arch}), so the kit installs nothing.` };
  if (sandboxEnv(shellName(p), h) === null) return { state: 'missing', hold: NO_SANDBOX };
  if (keptShell(state, pin.version, h)) return { state: 'ok', version: pin.version, detail: `in Hoprig's own folder, ${tildeOf(shellPlace(state, pin.version), sys.home)}` };
  const found = findShell(h);
  const inKit = found && path.relative(browsersDir(state), found).split(/[\\/]/)[0];
  const older = inKit && VERSION_DIR.exec(inKit);
  if (found && !older) return { state: 'ok', version: null, found: tildeOf(found, sys.home), detail: `Playwright's, at ${tildeOf(found, sys.home)}: used where it is` };
  if (older) return { state: 'missing', version: older[1], quiet: true, detail: `Hoprig's folder holds ${older[1]}: the kit brings ${pin.version}, then removes the other one` };
  // The connector runs where the dashboard's service runs it, without the desktop's DISPLAY (the service carries none:
  // server/service/env.mjs CARRIED_ENV), so it is asked so, also from `pc setup` typed in a desktop terminal.
  const used = lookTakesShell((o) => findChrome({ ...h, ...o })) || connectorTakesShell({ platform: h.platform, env: { ...h.env, DISPLAY: '' }, exists: h.exists || fs.existsSync });
  return used ? { state: 'missing' } : { state: 'missing', quiet: true };
}

/** Make `dir` when it is not there (recorded in `made`); one that is a link or not a folder stops the install. */
function ownFolder(dir, made, home) {
  const k = placeKind(dir).kind;
  if (k === 'none') {
    fs.mkdirSync(dir, { mode: 0o700 });
    made.push(dir);
  } else if (k !== 'folder') throw new FetchError('place', `${tildeOf(dir, home)} is ${KIND_WORDS[k]}, not a folder: Hoprig never puts a browser through it`, 'Move it aside, then run this again.');
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** The temporary folders of a run that was killed (its process gone), in the kit's own folder: removed. → how many */
export function sweepShellLeftovers(dir) {
  let removed = 0;
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  for (const n of names) {
    const pid = tmpPidOf(n);
    if (pid === null || pid === process.pid || alive(pid)) continue;
    if (placeKind(path.join(dir, n)).kind !== 'folder') continue;
    fs.rmSync(path.join(dir, n), { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

/** The kit's folders of other versions (real folders by the kit's name; never a link): removed once the new one is in place. → their versions */
function removeOthers(dir, version) {
  const gone = [];
  for (const n of fs.readdirSync(dir)) {
    const m = VERSION_DIR.exec(n);
    if (!m || m[1] === version || placeKind(path.join(dir, n)).kind !== 'folder') continue;
    fs.rmSync(path.join(dir, n), { recursive: true, force: true });
    gone.push(m[1]);
  }
  return gone;
}

/** Start the shell once, with its sandbox, to show it runs here. A shell that does not is refused. */
async function startOnce(bin, tmp, { run, signal, how }) {
  const sandbox = sandboxEnv(bin, how);
  if (sandbox === null) throw new FetchError('sandbox', NO_SANDBOX, 'Install Google Chrome (it brings the helper), then run this again.');
  const profile = path.join(tmp, 'profile');
  fs.mkdirSync(path.join(profile, 'home'), { recursive: true });
  const r = await run([bin, '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--dump-dom', 'about:blank'], { env: { ...withoutSecrets(process.env), ...sandbox, HOME: path.join(profile, 'home') }, timeout: START_MS, signal });
  if (signal && signal.aborted) throw stopped();
  if (!r.ok || !/<body/i.test(r.stdout)) {
    const last = String(r.stderr || '').trim().split('\n').filter(Boolean).pop() || `exit ${r.code}`;
    throw new FetchError('start', `the headless shell did not start here (${last.slice(0, 300)}), so it is not kept`, 'It may need system libraries this computer lacks; full Chrome is used as before.');
  }
}

/**
 * The kit's install (a step with do: 'browser', devinstall.mjs runInside). → { ok, said }; throws a FetchError.
 * `run` starts the shell once (unpack.mjs runTool); `how`: the finder's stand-ins, `pin`: a pin of their own (tests).
 */
export async function installShell(step, { get = httpsGet, signal, onProgress = () => {}, run = runTool, how = {}, pin = loadPin() } = {}) {
  if (!pin || pin.version !== step.version) throw new FetchError('pin', 'this step is not for the headless shell this Hoprig pins: nothing was downloaded', 'Run hoprig pc setup --kits browser again.');
  const p = shellPlatform(step.platform, step.arch);
  const e = p && pin.platforms[p];
  if (!e) throw new FetchError('cpu', `Chrome for Testing builds no headless shell for this computer (${step.platform}, ${step.arch})`);
  const state = step.state || stateDir();
  const dir = browsersDir(state);
  const place = shellPlace(state, pin.version);
  const home = step.home || os.homedir();
  const h = { platform: step.platform, ...how };
  if (sandboxEnv(shellName(p), h) === null) throw new FetchError('sandbox', NO_SANDBOX, 'Install Google Chrome (it brings the helper), then run this again.');
  const lack = missingTools('zip', step.tools || { platform: step.platform, has: () => true });
  if (lack.length) throw new FetchError('tools', `${lack.join(' and ')} is not installed, and the zip of the headless shell needs it: nothing was downloaded`, `Install ${lack.join(' and ')}, then run this again.`);
  const made = [];
  let tmp = null;
  try {
    ownFolder(state, made, home);
    ownFolder(dir, made, home);
    const swept = sweepShellLeftovers(dir);
    tmp = fs.mkdtempSync(path.join(dir, `${DEV_TMP_PREFIX}${process.pid}-`));
    const file = path.join(tmp, 'shell.zip');
    await download(e.url, { host: SHELL.host, prefix: SHELL.prefix, ceiling: e.size, size: e.size, checksum: { type: 'sha256', hex: e.sha256 }, file, get, signal, onProgress });
    if (signal && signal.aborted) throw stopped();
    const into = path.join(tmp, 'into');
    fs.mkdirSync(into);
    await unpackChecked(file, 'zip', into, shellTop(p), { signal, most: e.unpacked, links: false });
    fs.rmSync(file);
    const bin = path.join(into, ...shellBin(p).split('/'));
    const st = placeKind(bin).kind === 'file' ? fs.statSync(bin) : null;
    if (!st) throw new FetchError('unpack', `the zip holds no ${shellBin(p)}: refused`);
    if (step.platform !== 'win32' && !(st.mode & 0o100)) fs.chmodSync(bin, (st.mode & 0o777) | 0o700);
    await startOnce(bin, tmp, { run, signal, how: h });
    fs.rmSync(path.join(tmp, 'profile'), { recursive: true, force: true });
    fs.writeFileSync(path.join(into, SHELL_MARK), `${JSON.stringify({ version: pin.version, platform: p, sha256: e.sha256, bin: shellBin(p), size: st.size })}\n`, { mode: 0o600, flag: 'wx' });
    // A folder of this name that the finder passes over (half there, changed) goes with the temporary folder; a link
    // or a file there is not Hoprig's to move.
    const k = placeKind(place).kind;
    if (k === 'folder') fs.renameSync(place, path.join(tmp, 'old'));
    else if (k !== 'none') throw new FetchError('taken', `${tildeOf(place, home)} is ${KIND_WORDS[k]}: Hoprig never writes over it`, 'Move it aside, then run this again.');
    if (signal && signal.aborted) throw stopped();
    fs.renameSync(into, place);
    const older = removeOthers(dir, pin.version);
    fs.rmSync(tmp, { recursive: true, force: true });
    tmp = null;
    const also = [older.length && `the shell ${older.join(' and ')} that was here removed`, swept && 'the half download of an earlier run that was stopped removed'].filter(Boolean);
    return { ok: true, said: `Chrome's headless shell ${pin.version} is in ${tildeOf(place, home)}${also.length ? ` (${also.join('; ')})` : ''}` };
  } catch (err) {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    for (const d of [...made].reverse()) {
      try {
        fs.rmdirSync(d);
      } catch {
        /* not empty: something else is in it now, and it stays */
      }
    }
    throw err;
  }
}

/**
 * `hoprig pc setup --remove-browser`: every folder of the kit in its own folder `browsers` goes (each version's, by the
 * kit's own name, a real folder only), the half downloads of runs that were killed with them, and `browsers` itself
 * when nothing else is in it. Nothing outside that one folder is named; a link or a file by the kit's name, or in
 * place of `browsers`, is left as it is. → { ok, said: [lines] }
 */
export function removeShell({ state = stateDir(), home = os.homedir() } = {}) {
  const dir = browsersDir(state);
  const kd = placeKind(dir).kind;
  if (kd === 'none') return { ok: true, said: [`no headless shell of Hoprig's is here (${tildeOf(dir, home)} is not there): nothing to remove`] };
  if (kd !== 'folder') return { ok: false, said: [`${tildeOf(dir, home)} is ${KIND_WORDS[kd]}, not Hoprig's folder: left as it is`] };
  const said = [];
  let ok = true;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => VERSION_DIR.test(n)).sort();
  } catch {
    /* gone while looked at: nothing to remove */
  }
  for (const n of names) {
    const place = path.join(dir, n);
    const k = placeKind(place).kind;
    if (k === 'none') continue; // gone since it was listed (another remove at the same time): nothing left of it
    if (k !== 'folder') {
      said.push(`${tildeOf(place, home)} is ${KIND_WORDS[k]}, not Hoprig's folder: left as it is`);
      ok = false;
      continue;
    }
    fs.rmSync(place, { recursive: true, force: true });
    said.push(`removed Chrome's headless shell ${VERSION_DIR.exec(n)[1]} (${tildeOf(place, home)})`);
  }
  if (sweepShellLeftovers(dir)) said.push('removed the half download of an earlier run that was stopped');
  if (!said.length) said.push('no headless shell of Hoprig\'s is here: nothing to remove');
  try {
    if (!fs.readdirSync(dir).length) {
      fs.rmdirSync(dir);
      said.push(`and its empty folder ${tildeOf(dir, home)}`);
    }
  } catch {
    /* changed while looked at: left */
  }
  return { ok, said };
}

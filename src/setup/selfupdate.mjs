// `hoprig update [item] [--now] [--check] [--last] [--dry-run]`: bring everything this computer uses up to date, in
// the plan's order (src/automation/updater.mjs ORDER), or only `item` (the gateway's id, hoprig, claude, opencode,
// codex, cloudflared). When a dashboard runs, the plan is handed to its updater and this command follows its log, so the
// restart of Hoprig in the middle never ends the update; with none, the same updater runs here.
//   --now      do not wait for quiet moments; asks once first when that cuts working turns (only in a terminal)
//   --check    only say what is new (./updatecheck.mjs)      --last   the log of the last update run
//   --dry-run  say what would be updated; nothing changes
//
// How Hoprig itself is updated, by the way it was installed:
//   git checkout   git pull --ff-only, then npm install in that folder (new or changed dependencies). Only when asked
//                  for by name or by its card: never by itself and never in "all"
//   npm (global)   staged: `npm install -g --prefix <beside it>` (stagePaths in src/keeper/keep.mjs) while the old one
//                  runs, with npm 12 and newer also `npm rebuild node-pty` there (that npm does not run the terminal
//                  module's install script in a global install); then the switch by two renames while no dashboard runs
//                  (the restart helper, src/server/selfrestart.mjs, or this command when no dashboard runs), and the
//                  start check that renames the old folder back when the new one does not start
//   anything else  (installed from a tarball or a copied folder) we say how to reinstall instead of guessing
import fs from 'node:fs';
import path from 'node:path';
import { APP, appRoot, appVersion } from './checks.mjs';
import { hoprigSource, stateDir } from '../paths.mjs';
import { forInstalls } from '../secretenv.mjs';
import { GATEWAY_ID } from '../automation/updates.mjs';
import { portBase } from '../server/takeover.mjs';
import { beginStaged, dashboardAnswers, dropStaged, markVerified, rollBack, stagePaths, switchStaged } from '../keeper/keep.mjs';
import { capture, compareVersions, nodeNpm, npmArgv, npmMajor, npmSourceFlags, showCommand, stream } from './system.mjs';

/** 'git' | 'npm' | 'other', from the folder hoprig runs from. */
export function installKind(root = appRoot()) {
  if (fs.existsSync(path.join(root, '.git'))) return 'git';
  let real = root;
  try {
    real = fs.realpathSync(root);
  } catch {
    /* keep */
  }
  return /[\\/]node_modules[\\/]hoprig$/.test(real) ? 'npm' : 'other';
}

/**
 * Take out of an npm install at `root` what this computer never runs: the editor's unbuilt copies (only
 * monaco-editor/min is served) and, off Windows, the terminal module's Windows builds. npm brings them back at every
 * install, so this follows each one. A checkout or a copied folder is left as it is.
 */
export function trimInstall(root = appRoot(), platform = process.platform) {
  if (installKind(root) !== 'npm') return;
  const mods = path.join(root, 'node_modules');
  const editor = path.join(mods, 'monaco-editor');
  const unused = fs.existsSync(path.join(editor, 'min')) ? [path.join(editor, 'dev'), path.join(editor, 'esm')] : [];
  if (platform !== 'win32') unused.push(...['win32-arm64', 'win32-x64'].map((a) => path.join(mods, 'node-pty', 'prebuilds', a)));
  for (const dir of unused) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* another user's install: it only takes room */
    }
  }
}

/**
 * npm's global folder that holds `root` (…/lib/node_modules/hoprig; on Windows …\\node_modules\\hoprig), or null
 * when `root` is not laid out like one. The installer puts hoprig into ~/.local when npm's own global folder
 * belongs to the system; an update has to go to the same place, not to npm's default one.
 */
export function globalPrefix(root, platform = process.platform) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const modules = p.dirname(root);
  if (p.basename(modules) !== 'node_modules') return null;
  const up = p.dirname(modules);
  if (platform === 'win32') return up;
  return p.basename(up) === 'lib' ? p.dirname(up) : null;
}

/**
 * The commands for each kind: [{ argv, cwd, ifFails? }]. `npm` is npm's major version (system.mjs: npmMajor). A
 * step with `ifFails` does not stop the update: its text is shown instead.
 */
export function updatePlan(kind, root = appRoot(), platform = process.platform, npm = null, own = platform === process.platform ? nodeNpm(platform) : null) {
  // The npm beside the Node Hoprig runs on (nodeNpm), whatever npm comes first on PATH: npm builds the terminal module
  // for the Node it runs on, and one built by another Node's npm (another major version) cannot be loaded by this one,
  // the Node the service starts. Its own major version decides its flags (the one asked of PATH may be another npm's).
  const run = own ? (args) => [...own, ...args] : (args) => npmArgv(args, platform);
  if (own) npm = ownNpmMajor(own) ?? npm;
  if (kind === 'git') {
    return [
      { argv: ['git', '-C', root, 'pull', '--ff-only'], cwd: root },
      { argv: run(['install', '--omit=dev', '--no-audit', '--no-fund']), cwd: root },
    ];
  }
  if (kind === 'npm') {
    // Beside the running one, never over it: npm installs into the staging folder, whose own lib/node_modules/hoprig
    // (node_modules\\hoprig on Windows) the switch renames into place. The bin links of the global folder name the
    // same path, so they stay right.
    const sp = stagePaths(root, platform);
    const from = hoprigSource().package;
    const steps = [{ argv: run(['install', '-g', '--prefix', sp.prefix, ...npmSourceFlags(from, npm), from]), cwd: undefined }];
    if (npm >= 12) steps.push({ argv: run(['rebuild', 'node-pty']), cwd: sp.staged, ifFails: `The terminal module was not built. See why and the command that fixes it: ${APP} doctor` });
    return steps;
  }
  return [];
}

/**
 * The major version of the npm nodeNpm starts, read from the package file of its own file (nodeNpm's form
 * [node, '-e', <start>, <npm's file>]; nothing is started), or null (another form: a stand-in named by HOPRIG_NODE_NPM).
 */
function ownNpmMajor(own) {
  const cli = own.length === 4 && own[1] === '-e' ? own[3] : null;
  if (!cli) return null;
  try {
    const m = /^(\d+)\./.exec(String(JSON.parse(fs.readFileSync(path.join(cli, '..', '..', 'package.json'), 'utf8')).version));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/**
 * The versions a Hoprig package.json says it sets up (its `hoprig.pins`: { <the gateway's id>, cloudflared }), only those that are
 * plain versions; {} for a Hoprig from before the field.
 */
export function pinsOf(pkg) {
  const p = pkg && pkg.hoprig && pkg.hoprig.pins;
  const out = {};
  if (p && typeof p === 'object') for (const k of [GATEWAY_ID, 'cloudflared']) if (typeof p[k] === 'string' && VERSION_RE.test(p[k])) out[k] = p[k];
  return out;
}

/**
 * The newest Hoprig where the install and the update come from (hoprigSource() in paths.mjs): the version in the
 * package.json an update would install. → { version, note }. When it cannot be read (offline, the server, an answer
 * that is not a package file) the version is null and the note says why in plain words: never a wrong number. A
 * plain GET with a short time limit: nothing of this computer is sent.
 */
export async function newestVersion({ fetchImpl = globalThis.fetch, source = hoprigSource(), timeout = 10_000 } = {}) {
  const where = new URL(source.versionFile).host;
  const unknown = (why) => ({ version: null, note: `The newest version could not be read from ${where} (${why}).` });
  let text;
  try {
    const res = await fetchImpl(source.versionFile, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) return unknown(`it answered ${res.status}`);
    text = await res.text();
  } catch (e) {
    return unknown(e && e.name === 'TimeoutError' ? 'no answer in time' : 'it could not be reached');
  }
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return unknown('the answer is not a package file');
  }
  const version = pkg && pkg.version;
  // The versions that Hoprig sets up (package.json hoprig.pins): the gateway goes to these before Hoprig itself.
  return typeof version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? { version, note: null, pins: pinsOf(pkg) } : unknown('the package file names no version');
}

/** Whether `hoprig update <args>` changes nothing (a dry run, or --last): the one reading of its flags (the field report asks it too). */
export const isUpdateDryRun = (args = []) => args.includes('--dry-run') || args.includes('-n') || args.includes('--last');

const ITEMS = [GATEWAY_ID, 'hoprig', 'claude', 'opencode', 'codex', 'cloudflared'];
const USAGE = `usage: ${APP} update [${ITEMS.join(' | ')}] [--now] [--check] [--last] [--dry-run]\n`;

/** The words of `hoprig update`: { item, now, last, dryRun } or null for a word it does not take. */
export function updateWords(args = []) {
  const o = { item: null, now: false, last: false, dryRun: false };
  for (const a of args) {
    if (a === '--now') o.now = true;
    else if (a === '--last') o.last = true;
    else if (a === '--dry-run' || a === '-n') o.dryRun = true;
    else if (!a.startsWith('-') && !o.item && (ITEMS.includes(a) || a === 'all')) o.item = a;
    else return null;
  }
  return o;
}

/** Where the updater keeps the job that runs or ran last (src/automation/index.mjs gives the dashboard's updater the same). */
export const jobFile = (state = stateDir()) => path.join(state, 'automation', 'update-job.json');

/**
 * Install Hoprig `kind === 'npm'` beside the running one (stagePaths) and write the keeper's record of the switch.
 * → { ok, to, same?, output? }: `same` when the staged version is not newer (nothing to switch to).
 */
export async function stageUpdate({ root = appRoot(), platform = process.platform, run = stream, onLine = () => {}, state = stateDir(), current = appVersion() } = {}) {
  const sp = stagePaths(root, platform);
  fs.rmSync(sp.prefix, { recursive: true, force: true });
  const plan = updatePlan('npm', root, platform, await npmMajor({ env: forInstalls(process.env) }));
  for (const step of plan) {
    onLine(`$ ${showCommand(step.argv)}`);
    // npm runs install scripts: no secret reaches them (../secretenv.mjs).
    const r = await run(step.argv, { cwd: step.cwd, env: forInstalls(process.env), onLine });
    if (!r.ok && step.ifFails) onLine(step.ifFails);
    else if (!r.ok) {
      fs.rmSync(sp.prefix, { recursive: true, force: true });
      return { ok: false, output: `exit code ${r.code}. Nothing was changed: the running version was not touched.` };
    }
  }
  let to = null;
  try {
    to = JSON.parse(fs.readFileSync(path.join(sp.staged, 'package.json'), 'utf8')).version || null;
  } catch {
    /* said below */
  }
  if (!to) {
    fs.rmSync(sp.prefix, { recursive: true, force: true });
    return { ok: false, output: 'npm did not leave the new version where Hoprig looks for it. Nothing was changed.' };
  }
  if (compareVersions(to, current) <= 0) {
    fs.rmSync(sp.prefix, { recursive: true, force: true });
    return { ok: true, to: current, same: true };
  }
  trimInstall(sp.staged, platform);
  const b = beginStaged({ root, staged: sp.staged, version: current, to, state, platform });
  if (!b.ok) {
    fs.rmSync(sp.prefix, { recursive: true, force: true });
    return { ok: false, output: `the switch could not be recorded (${b.error}). Nothing was changed.` };
  }
  onLine(`Hoprig ${to}: ready beside the old one`);
  return { ok: true, to };
}

/**
 * The switch when no dashboard runs (this command updates by itself): the renames, then the proof that the new folder
 * runs as `to` (`hoprig version` from it); else the old folder is renamed back. → { ok, version, rolledBack?, output? }
 */
export async function switchHere({ state = stateDir(), root = appRoot(), to, run = capture, onLine = () => {}, answers = () => dashboardAnswers({ state }), service = null, restart = null } = {}) {
  // A dashboard of this user runs (an older one, without the routes `hoprig update` hands its plan to): as a background
  // service, the switch is made while that service is stopped (the restart helper's own steps, with its start check);
  // as a plain `serve`, nothing is switched under it.
  if (await answers()) {
    const svc = service || (await import('../server/service/index.mjs'));
    if (!svc.serviceInstalled()) {
      dropStaged({ state }); // nothing was switched: only the record and the staging folder go
      const why = `A dashboard runs here that is not a background service, so its folder is not switched under it. Stop it, then run ${APP} update again.`;
      onLine(why);
      return { ok: false, version: appVersion(), output: why };
    }
    const go = restart || (async (o) => (await import('../server/selfrestart.mjs')).restartAfterExit(0, o));
    onLine(`Hoprig ${to}: the dashboard restarts now to switch to it`);
    const code = await go({ state, runService: (sub) => svc.service(sub) });
    const { readUpdate } = await import('../keeper/keep.mjs');
    const u = readUpdate(state) || {};
    const ok = code === 0 && u.switched && !u.rolledBack;
    // dropped: nothing was switched (the service did not stop, or the renames failed), so nothing was put back either.
    const said = ok ? `Hoprig ${to}: switched · the dashboard runs it ✓` : u.dropped ? `Hoprig ${to} was not switched: ${u.notSwitched || 'it was given up before its switch'}; ${u.from} goes on.` : u.rolledBack ? `Hoprig ${to} did not start; ${u.from} is back.` : `Hoprig ${to}: the dashboard could not be started again (exit ${code}).`;
    onLine(said);
    return ok ? { ok: true, version: to } : { ok: false, version: appVersion(), rolledBack: !!u.rolledBack && !u.dropped, output: said };
  }
  const sw = switchStaged({ state });
  if (!sw.ok) {
    dropStaged({ state });
    onLine(`The switch did not happen: ${sw.error}. ${appVersion()} stays.`);
    return { ok: false, version: appVersion(), output: sw.error };
  }
  const r = await run([process.execPath, path.join(root, 'bin', 'hoprig.mjs'), 'version'], { timeout: 30_000, env: forInstalls(process.env) });
  const runs = (r.stdout || '').trim().split('\n').pop();
  if (r.ok && runs === to) {
    markVerified({ state });
    onLine(`Hoprig ${to}: switched · runs ${runs} ✓`);
    // Its own skill, by the new version (this process still holds the old one's modules): its one line, or nothing.
    try {
      const own = await run([process.execPath, path.join(root, 'bin', 'hoprig.mjs'), '__own-skill'], { timeout: 60_000, env: forInstalls(process.env) });
      const said = String(own?.stdout || '').trim().split('\n').pop();
      if (own?.ok && said.startsWith("Hoprig's skill: ")) onLine(said);
    } catch {
      /* the doctor says it later */
    }
    // The service's unit names the Node and the install it starts: one that names another starts that one again.
    if (await serviceDiffers()) onLine(`The background service's files differ from what this version writes: it may start another Node.js or another install of ${APP}. To run this version there: ${APP} service install`);
    return { ok: true, version: to };
  }
  const rb = rollBack({ state });
  const said = rb.ok ? `Hoprig ${to} did not start (${runs || `exit code ${r.code}`}); ${rb.to} is back.` : `Hoprig ${to} did not start, and the old version could not be put back (${rb.error}).`;
  onLine(said);
  return { ok: false, version: rb.ok ? rb.to : null, rolledBack: rb.ok, output: said };
}

/** The running dashboard of this user, to hand the update to: { call(method, path, body) } or null when none answers. */
export async function localDashboard({ state = stateDir(), fetchImpl = globalThis.fetch } = {}) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(state, 'dashboard.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  const call = async (method, p, body) => {
    // Read again each time: after the restart the new dashboard has a new key (and may listen elsewhere). Its own
    // address: one that listens on one address alone answers there only (takeover.mjs portBase).
    const rec = read();
    if (!rec || !Number.isInteger(rec.port) || typeof rec.key !== 'string') throw Object.assign(new Error('no dashboard runs'), { code: 'NONE' });
    const r = await fetchImpl(`${portBase(rec)}${p}`, {
      method, headers: { 'x-hoprig-local-key': rec.key, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `the dashboard answered ${r.status}`), { status: r.status });
    return j;
  };
  try {
    await call('GET', '/api/local/updates/log?from=0');
    return { call };
  } catch {
    return null; // none, or an older one without the route: the update runs here
  }
}

const exitOf = (results, ids) => (ids.every((id) => results[id] && results[id].ok) ? 0 : 1);

function summaryLine(items) {
  return items.map((i) => `${i.title} ${i.from} → ${i.to || 'the newest (its version could not be looked up)'}`).join(' · ');
}

/** The session cards this command can see without a dashboard: the run records of terminal sessions. */
async function runCards() {
  const { listRuns } = await import('../runs.mjs');
  return listRuns({ usage: false }).map((r) => ({ name: r.runId, kind: 'claude', tool: r.tool || 'claude', status: r.status, profile: r.profile ? { name: r.profile } : null, cwd: r.cwd, runId: r.runId }));
}

/** The answer to the one --now question (a terminal only). */
async function askYes(question) {
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} Go on? [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

/**
 * `hoprig update …`. o: { write, local (the dashboard: { call } | null; looked up when left out), updater (stand-in for
 * the one made here), tty, ask(question) → yes, sleep, state, run, lookup, root } → exit code.
 */
export async function selfUpdate(args = [], o = {}) {
  const write = o.write || ((s) => process.stdout.write(s));
  const w = updateWords(args);
  if (!w) {
    write(USAGE);
    return 2;
  }
  const state = o.state || stateDir();
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  if (w.last) {
    const { lastJob } = await import('../automation/updater.mjs');
    const j = lastJob(o.jobFile || jobFile(state));
    if (!j) {
      write('No update has run on this computer yet.\n');
      return 1;
    }
    write(`The last update (${new Date(j.at).toISOString().slice(0, 16).replace('T', ' ')} UTC${j.running ? ', still running' : ''}):\n${j.lines.map((l) => `  ${l}`).join('\n')}\n`);
    return exitOf(j.results || {}, j.ids || []);
  }
  const which = w.item || 'all';
  const local = w.dryRun ? null : o.local !== undefined ? o.local : await localDashboard({ state });
  const tty = o.tty ?? !!(process.stdin.isTTY && process.stdout.isTTY);
  const ask = o.ask || askYes;

  // The same calls, to the dashboard's updater or to one made here.
  let api;
  if (local) {
    api = {
      preview: (now) => local.call('POST', '/api/local/updates/preview', { id: which, now }),
      start: (now) => local.call('POST', '/api/local/updates/run', { id: which, now }),
      log: (from) => local.call('GET', `/api/local/updates/log?from=${from}`),
      cancel: () => local.call('POST', '/api/local/updates/cancel', {}).catch(() => {}),
    };
  } else {
    const u = o.updater || (await hereUpdater({ state, o }));
    api = { preview: (now) => u.preview(which, { now, fresh: true }), start: (now) => u.start(which, { wait: true, now }), log: async (from) => u.log(from), cancel: async () => u.cancel() };
  }

  let pv;
  try {
    pv = await api.preview(w.now);
  } catch (e) {
    write(`${e.message}\n`);
    return 1;
  }
  for (const sk of pv.skipped || []) write(`  left out: ${sk.title || sk.id}: ${sk.why}\n`);
  for (const un of pv.unknown || []) write(`  ${un.title}: ${un.why}\n`);
  if (!pv.ids.length) {
    if ((pv.unknown || []).length) {
      write('Nothing changed: what could not be looked up is said above.\n');
      return 1;
    }
    write('Everything this computer uses is up to date.\n');
    return 0;
  }
  write(`${summaryLine(pv.items)}\n`);
  if (w.dryRun) {
    write('Dry run: nothing was changed.\n');
    return 0;
  }
  if (w.now && pv.cuts) {
    if (!tty) {
      write(`${pv.cuts} Nothing was changed: run it in a terminal to answer, or leave out --now to wait for a quiet moment.\n`);
      return 1;
    }
    if (!(await ask(pv.cuts))) {
      write('Nothing was changed.\n');
      return 1;
    }
  }
  let started;
  try {
    started = await api.start(w.now);
  } catch (e) {
    write(`${e.message}\n`);
    return 1;
  }
  if (!started.started) {
    write('Everything this computer uses is up to date.\n');
    return 0;
  }
  // An update of the same items that waited for a quiet moment goes now (updater.mjs start): its log is followed.
  if (started.joined) write('The update that waited for a quiet moment goes now.\n');
  let stop = false;
  const onInt = () => {
    stop = true;
    api.cancel();
    write('\nStopped: the step that runs now finishes, nothing more starts. See it later with: hoprig update --last\n');
  };
  process.once('SIGINT', onInt);
  try {
    return await follow({ api, write, sleep, ids: started.ids, stopped: () => stop, local: !!local });
  } finally {
    process.removeListener('SIGINT', onInt);
  }
}

/** Follow the updater's log until the run ends; through a restart of the dashboard, for up to 3 minutes. */
async function follow({ api, write, sleep, ids, stopped, local }) {
  let from = 0;
  let runId = null;
  let downSince = 0;
  for (;;) {
    if (stopped()) return 130;
    let l;
    try {
      l = await api.log(from);
      downSince = 0;
    } catch {
      // The dashboard restarts (Hoprig's step): its successor reads the job again and goes on.
      if (!downSince) {
        downSince = Date.now();
        write('  (the dashboard does not answer for now, as when it restarts; this waits for it)\n');
      }
      if (Date.now() - downSince > 180_000) {
        write('The dashboard did not come back within 3 minutes. See what happened with: hoprig update --last\n');
        return 1;
      }
      await sleep(1000);
      continue;
    }
    if (runId && l.runId && l.runId !== runId) {
      write('Another update started meanwhile. See it with: hoprig update --last\n');
      return 1;
    }
    runId = runId || l.runId;
    for (const line of l.lines) write(`${line}\n`);
    from = l.next;
    if (!l.running) {
      const code = exitOf(l.results || {}, ids);
      write(code === 0 ? 'Everything is up to date.\n' : 'The update stopped. See above, or later: hoprig update --last\n');
      return code;
    }
    await sleep(local ? 1000 : 200);
  }
}

/** The updater of this command when no dashboard runs: the same items and rules, the job kept where the dashboard keeps it. */
async function hereUpdater({ state, o }) {
  const [{ createUpdater }, { realItems }, { loadConfig, saveConfig }, { createActivityLog }] = await Promise.all([
    import('../automation/updater.mjs'), import('../automation/updateitems.mjs'), import('../config.mjs'), import('../automation/store.mjs'),
  ]);
  const activity = createActivityLog(path.join(state, 'automation.log'));
  return createUpdater({
    items: o.items || realItems({ ...(o.run ? { stream: o.run } : {}), ...(o.lookup ? { lookup: o.lookup } : {}), ...(o.root ? { root: o.root } : {}), state }),
    cards: runCards,
    config: () => loadConfig() || {},
    saveConfig,
    record: (e) => activity.add(e),
    restarter: { kind: 'here', installed: () => false, run: () => {} },
    jobFile: o.jobFile || jobFile(state),
    version: () => appVersion(),
  });
}


/**
 * Whether the background service is installed and its files differ from what this command would write (doctor's check
 * of the service files, src/setup/doctor.mjs). Read before an update changes the files, with the modules of the version
 * that runs. Never a failure: a file that cannot be read counts as different, an error as not installed.
 */
export async function serviceDiffers() {
  try {
    const { serviceFiles, serviceInstalled } = await import('../server/service/index.mjs');
    if (!serviceInstalled(process.platform)) return false;
    return serviceFiles(process.platform).some((f) => {
      try {
        return fs.readFileSync(f.file, 'utf8') !== f.text;
      } catch {
        return true;
      }
    });
  } catch {
    return false;
  }
}

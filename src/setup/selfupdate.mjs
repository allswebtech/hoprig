// `hoprig update`: update hoprig itself, the way it was installed.
//   git checkout   git pull --ff-only, then npm install in that folder (new or changed dependencies)
//   npm (global)   npm install -g <where Hoprig comes from: hoprigSource() in paths.mjs>; with npm 12 and newer
//                  also `npm rebuild node-pty` in the installed folder, because that npm does not run the terminal
//                  module's install script in a global install (the new package.json allows exactly that module)
//   anything else  (installed from a tarball or a copied folder) we say how to reinstall instead of guessing
import fs from 'node:fs';
import path from 'node:path';
import { APP, appRoot, appVersion } from './checks.mjs';
import { hoprigSource } from '../paths.mjs';
import { forInstalls } from '../secretenv.mjs';
import { beginUpdate, undoUpdate } from '../keeper/keep.mjs';
import { compareVersions, nodeNpm, npmArgv, npmMajor, npmSourceFlags, showCommand, stream } from './system.mjs';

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
    const prefix = globalPrefix(root, platform);
    const from = hoprigSource().package;
    const steps = [{ argv: run(['install', '-g', ...(prefix ? ['--prefix', prefix] : []), ...npmSourceFlags(from, npm), from]), cwd: undefined }];
    if (npm >= 12) steps.push({ argv: run(['rebuild', 'node-pty']), cwd: root, ifFails: `The terminal module was not built. See why and the command that fixes it: ${APP} doctor` });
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
  let version;
  try {
    version = JSON.parse(text).version;
  } catch {
    return unknown('the answer is not a package file');
  }
  return typeof version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? { version, note: null } : unknown('the package file names no version');
}

/** Whether `hoprig update <args>` is a dry run: the one reading of its flags (the field report asks it too). */
export const isUpdateDryRun = (args = []) => args.includes('--dry-run') || args.includes('-n');

export async function selfUpdate(args = [], { write = (s) => process.stdout.write(s), run = stream, root = appRoot(), lookup = newestVersion, state } = {}) {
  const dryRun = isUpdateDryRun(args);
  if (args.some((a) => !['--dry-run', '-n'].includes(a))) {
    write(`usage: ${APP} update [--dry-run | --check]\n`);
    return 2;
  }
  const kind = installKind(root);
  const current = appVersion();
  write(`${APP} ${current} runs from ${root} (${{ git: 'a git checkout', npm: 'an npm install', other: 'a copied folder or tarball' }[kind]}).\n`);
  if (kind === 'other') {
    write(`It cannot update itself from here. Install again the way you did first (see docs/INSTALL.md), for example:\n  curl -fsSL <install.sh address> | sh\n`);
    return 1;
  }
  let latest = null;
  if (kind === 'npm') {
    let note;
    ({ version: latest, note } = await lookup());
    if (!latest) {
      write(`${note} Nothing changed.\n`);
      return 1;
    }
    if (compareVersions(latest, current) <= 0) {
      write(`The newest version is ${latest}, and this is ${current}. Nothing to do.\n`);
      return 0;
    }
    write(`Version ${latest} is available.\n`);
  }
  const plan = updatePlan(kind, root, process.platform, kind === 'npm' ? await npmMajor({ env: forInstalls(process.env) }) : null);
  const serviceOther = !dryRun && (await serviceDiffers());
  // The running version is kept aside first (src/keeper/keep.mjs): when a step fails, or the new one does not start, it
  // is put back.
  let kept = false;
  if (!dryRun) {
    const begun = beginUpdate({ kind, root, version: current, to: latest, ...(state ? { state } : {}) });
    if (begun.error) {
      write(`The running version could not be kept aside (${begun.error}), so nothing was changed.\n`);
      return 1;
    }
    kept = begun.kept;
  }
  for (const step of plan) {
    write(`${dryRun ? 'would run' : 'running'}: ${showCommand(step.argv)}\n`);
    if (dryRun) continue;
    // npm runs install scripts and git may run the checkout's hooks: no secret reaches them (../secretenv.mjs).
    const r = await run(step.argv, { cwd: step.cwd, env: forInstalls(process.env), onLine: (l) => write(`  ${l}\n`) });
    if (!r.ok && step.ifFails) {
      write(`${step.ifFails}\n`);
      continue;
    }
    if (!r.ok) {
      write(`That did not succeed (exit code ${r.code}). Nothing else was run.\n`);
      if (kept) write(`${undoUpdate(state ? { state } : {})}\n`);
      return 1;
    }
  }
  if (dryRun) {
    write('Dry run: nothing was changed.\n');
    return 0;
  }
  // The service's unit names the Node and the install it starts (written by `service install`). When it names another
  // one, `service restart` starts that old version again: say the command that points it at this one, as doctor does.
  if (serviceOther) write(`Updated. The background service's files differ from what this version writes: it may start another Node.js or another install of ${APP}, and a restart would start that one again. To run this version there: ${APP} service install\n`);
  else write(`Updated. If the dashboard runs in the background, restart it: ${APP} service restart\n`);
  return 0;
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

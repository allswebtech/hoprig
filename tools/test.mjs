#!/usr/bin/env node
// Runs the tests: every `*.test.mjs` under the given folders (default: `test`), and nothing else.
//
// Why not `node --test test/`: on Node 20 a folder argument means "run every .mjs in it", so the fixtures
// (stand-in servers that never exit) were started as tests and the run hung for ever. So a folder goes to
// `node --test` as a pattern of test-named files (`test/**/*.test.mjs`), which Node expands itself on every
// supported version and system, and the runner lists the same files itself to count their results
// (tools/test-plan.mjs; one path per file made a line too long for Windows).
//
//   node tools/test.mjs                 all tests
//   node tools/test.mjs test/server     one area
//   node tools/test.mjs --test-only     arguments starting with "-" go to `node --test` unchanged
//   node tools/test.mjs --again         a file with a failing test runs once more by itself (failedAgain below)

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants as osConstants, tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { changes, guardOn, realPlaces, snapshot, writtenDuring } from './home-guard.mjs';
import { createRequire } from 'node:module';
import { extraTraps, makeTraps, reached, UNKNOWN_FILE } from './test-traps.mjs';
import { MIN_NODE_TEXT, belowFloor } from '../src/nodefloor.mjs';
import { diskTemp, longTemp, namesFolder, partOfPlan, psCachePlan, psWarmCall, testArgs, unlisted } from './test-plan.mjs';
import { endAll, endUntilNone, fileTree, hold, processTable, sameProcess } from './test-overtime.mjs';
import { scopeWrap, scopedStart } from './test-scope.mjs';

// Below the lowest Node.js Hoprig supports the suite proves nothing that counts (and its proof that every result
// arrived needs each file's own summary, which Node sends from 22.10): one plain line, and no test is started.
if (belowFloor(process.versions.node)) {
  console.error(`The tests need Node.js ${MIN_NODE_TEXT} or newer, the lowest Hoprig supports; this is Node.js ${process.versions.node}. Run them with a newer Node.js.`);
  process.exit(1);
}

const { writeStandIns } = createRequire(import.meta.url)('./seal-standins.cjs');

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
// `--part=2/3`: the second of three parts of the files (every third file of the sorted list), for a run split into
// jobs side by side. The runner takes the part itself, so its own count of results knows which files it started
// (Node's --test-shard would start fewer files than the count expects).
const partArg = args.find((a) => /^--part=\d+\/\d+$/.test(a));
const [partNo, partOf] = partArg ? partArg.slice(7).split('/').map(Number) : [1, 1];
if (partArg && !(partOf >= 1 && partNo >= 1 && partNo <= partOf)) {
  console.error(`--part=${partNo}/${partOf} is no part: write --part=<n>/<of>, with n from 1 to <of>.`);
  process.exit(1);
}
// `--again` (or HOPRIG_TEST_AGAIN=1), off by default: after the run, each file with a failing test is run once more by
// itself, and one that then passes whole does not fail the run, said loudly (failedAgain below). The workflows of every
// push turn it on; a release runs without it.
const againOn = args.includes('--again') || process.env.HOPRIG_TEST_AGAIN === '1';
const flags = args.filter((a) => a.startsWith('-') && a !== partArg && a !== '--again');
const places = args.filter((a) => !a.startsWith('-'));

// A folder goes to `node --test` as one glob pattern, not as its files one by one: about 1,100 paths are longer than
// the command line Windows allows, and both Windows jobs ended at the start with `spawn ENAMETOOLONG`
// (tools/test-plan.mjs says how, and how the files it means to run are still known one by one). A part names its own
// files (a pattern would run them all).
const whole = testArgs(places, { root });
const plan = partOfPlan(whole, partNo, partOf, { root });
const { files } = plan;
if (partArg) console.error(`part ${partNo} of ${partOf}: ${files.length} of ${whole.files.length} test files`);
if (!files.length) {
  console.error('No test files found.');
  process.exit(1);
}
if (plan.tooLong) {
  console.error(plan.tooLong);
  process.exit(1);
}

// A test that hangs must fail, not hold the run for ever (a hung file once kept a CI job alive for 25 minutes).
// The slowest end-to-end test takes well under a minute on Linux. Node 22 holds a whole FILE to the limit, and the
// slowest file (nineteen end-to-end tests that clone repositories) takes about 40 s on GitHub's Linux runner and about
// 150 s on its macOS runner, where it was cut off at 180 s. So three minutes on Linux and ten elsewhere: a hung test
// still ends long before a CI job does.
const LIMIT_MS = process.platform === 'linux' ? 180_000 : 600_000;
const limit = flags.some((f) => f.startsWith('--test-timeout')) ? [] : [`--test-timeout=${LIMIT_MS}`];
// That limit ends a test, not its file: from Node 26 a file whose tests are over but which still holds something open
// (a timer, a terminal, a child's pipe; a test that ran out of time leaves its own behind) never ends, its results are
// never printed, and every file after it waits (a CI job stood still until its 15-minute limit, with no name). Each
// file ends once its tests are done; a test that hangs fails by name at the limit above. Ending a file's process at once
// lost its last results where the runner read them slowly (a busy computer, any pipe on macOS): tools/test-flush.mjs
// makes those writes block, so they are all in the pipe before the process ends, and tools/test-guard.mjs counts them.
if (!flags.includes('--test-force-exit')) limit.push('--test-force-exit');
// Neither ends a FILE: Node waits for a file's process to exit and for its output pipe to close, without a limit. A
// file whose process never ends (its one thread stuck, so no test's timer fires) or whose child keeps that pipe open
// once the file's process ended held a whole macOS job until GitHub cancelled it at 60 minutes, with no name and no
// result (tools/test-overtime.mjs). So a file not reported FILE_LIMIT_MS after it started is ended with every process
// it started, named, and the run fails for it; the files after it go on. Twice the limit of a test: a test that hangs
// is still named by Node first, and a file of many slow tests has room. HOPRIG_TEST_FILE_LIMIT_MS sets it
// (test/runner.test.mjs).
const FILE_LIMIT_MS = Number(process.env.HOPRIG_TEST_FILE_LIMIT_MS) || 2 * LIMIT_MS;
// The limit of the whole run: the limit of a file ends a file whose processes the runner can find, but not `node --test`
// itself when it waits for something no record names (a pipe held by a process without the file's mark, or Node stuck
// after its files). A run still going this long after it started is ended, with the files not yet reported named, and
// it fails; never a silent cancel by the CI job (60 minutes, of which setup takes a few; the slowest part takes about 45
// minutes, on Windows). HOPRIG_TEST_RUN_LIMIT_MS sets it (test/runner.test.mjs).
const RUN_LIMIT_MS = Number(process.env.HOPRIG_TEST_RUN_LIMIT_MS) || 52 * 60_000;

// Every test runs in a home of its own: HOME, the settings, state and Claude folders and the workspace point into a
// fresh temporary folder, and git has a test identity. A test that forgets to set up its own folders then still never
// reads or changes the real ones (one rewrote the real workspace map once, 15 Nov 2026). What a session of Claude Code
// or Hoprig puts in the environment (a provider's address and key, the run file) is left out for the same reason.
// Windows: the temporary folder by its long name first (tools/test-plan.mjs longTemp), so the sandbox, every test and
// every child name it as git and the system's real path do.
Object.assign(process.env, longTemp(process.env, { realpath: realpathSync.native }) || {});
// A temporary folder in memory (a tmpfs /tmp): the run, every test and its children use a folder on disk instead
// (tools/test-plan.mjs diskTemp); a run's folder left there by a run that was killed goes after two days.
const onDisk = diskTemp(process.env, { tmp: tmpdir() });
if (onDisk) {
  mkdirSync(onDisk, { recursive: true, mode: 0o700 });
  for (const n of readdirSync(onDisk)) {
    const p = join(onDisk, n);
    try {
      if (n.startsWith('hoprig-tests-') && Date.now() - statSync(p).mtimeMs > 2 * 86_400_000) rmSync(p, { recursive: true, force: true });
    } catch { /* gone already */ }
  }
  Object.assign(process.env, { TMPDIR: onDisk, TMP: onDisk, TEMP: onDisk });
}
const sandbox = mkdtempSync(join(tmpdir(), 'hoprig-tests-'));
const home = join(sandbox, 'home');
mkdirSync(home);
const gitconfig = join(sandbox, 'gitconfig');
writeFileSync(gitconfig, '[user]\n\tname = Test Dev\n\temail = dev@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
// The tests' environment is built from a LIST OF NAMES LET IN, not by taking names out. The runner's own
// environment holds the owner's tokens, agent sockets, desktop and keyring that do not live under HOME; taking a few
// names out left all of those in, and a test that reached a program could use them. So only these groups pass, each
// with why it is let in; everything else (and anything that looks like a secret, even inside a group) stays out. A
// test that needs an inherited variable sets it itself, by name.
const SECRET = /token|secret|passw|credential|api[_-]?key|_key$|auth|bearer/i;
// npm_config_userconfig and npm_config_globalconfig are absolute paths `npm test` sets to the real ~/.npmrc and the
// global npmrc, which hold the owner's registry token. They are let in by /^npm_/ above but point OUTSIDE the test's
// home even when HOME is a temporary one, so an npm child of a test would read the owner's token. Dropped here; npm
// then uses the test home's own .npmrc (or none).
const POINTS_AT_REAL = /^npm_config_(userconfig|globalconfig)$/i;
const LET_IN = [
  /^PATH$/i, // where programs are found; the runner puts its traps first (below)
  /^(TMPDIR|TEMP|TMP)$/, // the temporary folder every test makes its home under (os.tmpdir reads these)
  /^(LANG|LANGUAGE|LC_[A-Z]+|TZ)$/, // the language, locale and time zone a program sorts and formats by
  /^(TERM|SHELL|USER|LOGNAME|USERNAME)$/, // a terminal and the user's name a program may read
  // What Windows needs to start any program at all.
  /^(SystemRoot|windir|ComSpec|PATHEXT|SystemDrive|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|ProgramData|CommonProgramFiles(\(x86\)|W6432)?|PROCESSOR_[A-Z0-9]+|OS|USERDOMAIN)$/i,
  // What Node, npm and a CI job need (never a token — SECRET above drops those).
  /^npm_/, /^(NODE_OPTIONS|NODE_EXTRA_CA_CERTS)$/, /^(CI|GITHUB_ACTIONS|RUNNER_(OS|ARCH|NAME|TEMP))$/,
  // The seal self-test's own control variables: its fixtures pass these to a nested runner (test/seal.test.mjs).
  // HOPRIG_TEST_FILE and HOPRIG_TEST_TRAPS are deliberately NOT here: the runner and tools/test-flush.mjs set those
  // per file, so an inherited one would misname a nested run; HOPRIG_TEST_SLOW_READER is carried by name below.
  /^SEAL_/,
  // The suite's own opt-in switches, each documented in the test that reads it: a maintainer hands one in on the
  // command line to widen a check or keep its evidence (SECRET above still drops anything that looks like a secret).
  /^SITE_PRIVATE_WORDS$/, // test/site/site.test.mjs: private words no public file may hold
  /^(AUTOMATION_EVIDENCE|OPERATOR_BYITSELF|OPERATOR_ONERULE|BYITSELF_CHANGES|KITS_BYITSELF_CHANGES)$/, // the "by itself" tests: where to write what they saw
  /^(DROP_PROP_TREES|DROP_PROP_SEED|DROP_QUIET_PORT|HOPRIG_PROP_SEED|HOPRIG_PROP_TREES|HOPRIG_PROP_WORLDS|HOPRIG_FULL_PROPERTY)$/, // the property tests: replay a seed, run more cases
  /^(DEBUG_P2|HARNESS_DEBUG)$/, // test/server/phase2.test.mjs and test/maydelete.test.mjs: say more
  /^CHROME$/, // tools/chrome.mjs: which browser the page tests drive
  /^HOPRIG_TEST_FISH$/, // test/server/launchline.test.mjs: a fish shell to check as well
  /^GUARD_FIXTURE_HOME$/, // test/homeguard.test.mjs: where its fixture writes, so the sub-runner passes it on to prove the home guard fires
  /^TIA_CORE$/, // test/assistant/acts-core.test.mjs: the shared core's checkout whose check-acts reads the acts file
];
const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (LET_IN.some((re) => re.test(k)) && !SECRET.test(k) && !POINTS_AT_REAL.test(k)) env[k] = v;
}
// tmux keeps a server's socket in $TMUX_TMPDIR/tmux-<uid>/<name> (else in /tmp), and a tmux command run inside tmux
// ($TMUX, removed above) reaches the server around it. The tests' tmux servers live in this run's own folder: two
// runs side by side never share one, and a command that names no server of its own reaches an empty default server
// of this run, never the person's. A socket's path has at most 104 bytes (macOS): a long temporary folder gets a short
// one in /tmp instead.
const tmuxDir = process.platform === 'win32' ? null : sandbox.length <= 48 ? join(sandbox, 'tmux') : mkdtempSync('/tmp/hoprig-tmux-');
if (tmuxDir) {
  mkdirSync(tmuxDir, { recursive: true });
  env.TMUX_TMPDIR = tmuxDir;
}
// Where each test file's process writes its record and where the count reporter lists the files that reported
// (tools/test-flush.mjs, tools/test-guard.mjs): the limit of a whole file reads both (watchFiles below).
const watchDir = join(sandbox, 'files');
mkdirSync(watchDir);
const doneList = join(sandbox, 'done.txt');
Object.assign(env, {
  HOPRIG_TEST_WATCH: watchDir,
  HOPRIG_TEST_DONE: doneList,
  HOME: home,
  USERPROFILE: home,
  HOPRIG_CONFIG_DIR: join(sandbox, 'config'),
  HOPRIG_STATE_DIR: join(sandbox, 'state'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  GIT_CONFIG_GLOBAL: gitconfig,
  GIT_CONFIG_NOSYSTEM: '1',
});
// The run's own mark, in the environment of every process of it (the seal hands HOPRIG_TEST_RUN on to every child, also
// one a test gives an environment of its own): what is still running when the run ends, however it ends, is found by
// it and ended (endLeftovers below), also a process that left its parent, such as a server a test started in the
// background. Before, such processes of the test computers' runs lived on for hours (a stand-in gateway, a router, a
// server that wrote 1 MiB every 100 ms for 14 h). A runner started inside a test adds its own part after the outer
// run's ("<outer>/<own>"): it ends only what its own run started, and the outer run ends that too.
const runMark = `${process.env.HOPRIG_TEST_RUN ? `${process.env.HOPRIG_TEST_RUN}/` : ''}${process.pid}.${randomBytes(8).toString('hex')}`;
env.HOPRIG_TEST_RUN = runMark;
if (process.platform === 'win32') Object.assign(env, { APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') });
// Windows: one PowerShell module cache for the whole run, outside every test's home (tools/test-plan.mjs says why).
// Its folder is made here, once: PowerShell writes the file but may not make the folder. Then one call writes the
// cache before the first test (psWarmCall), so no call of a test analyses the modules again (17 s each); the line it
// prints says whether the file was written. A runner started inside a test uses the outer run's cache as it is.
const psCache = psCachePlan(sandbox, { nested: !!process.env.HOPRIG_TEST_TRAPS, inherited: process.env.PSModuleAnalysisCachePath, exists: existsSync });
if (psCache) {
  mkdirSync(dirname(psCache.vars.PSModuleAnalysisCachePath), { recursive: true });
  Object.assign(env, psCache.vars);
  if (psCache.warm) {
    const warm = psWarmCall();
    const t0 = Date.now();
    const r = spawnSync(warm.command, warm.args, { env, timeout: warm.timeout, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const file = psCache.vars.PSModuleAnalysisCachePath;
    const size = existsSync(file) ? statSync(file).size : 0;
    const took = `${Math.round((Date.now() - t0) / 100) / 10} s`;
    console.error(size
      ? `ℹ PowerShell module cache for this run: written in ${took} (${size} bytes)`
      : `ℹ PowerShell module cache for this run: not written in ${took} (${r.error ? r.error.code || r.error.message : `exit ${r.status}, ${String(r.stdout || '').trim() || 'no answer'}`}); each PowerShell call of a test may take 17 s`);
  }
}

// No test reaches the real system of the computer that runs it (tools/test-traps.mjs): sudo, systemctl, loginctl,
// the package managers and a global npm are traps first on the PATH, and a test that reaches one fails the run by
// name. A test once ran `brew install cloudflared` on a Mac; another, with a half-made change, installed a package
// globally with the real npm and ran the real sudo. A test that needs one of them puts its own stand-in before the
// traps (test/seal.mjs keeps them on a PATH a test makes for a child).
const guard = join(sandbox, 'guard');
const forbidden = join(sandbox, 'forbidden.log');
makeTraps({ dir: guard, log: forbidden, roots: [tmpdir(), sandbox], home, extra: extraTraps(process.env.HOPRIG_SEAL_EXTRA_TRAPS) });
// df, ps and ss stand in the trap folder too (tools/seal-standins.cjs): a made-up disk with room, the test file's own
// listeners and processes only. Wherever the traps go on a PATH, these go with them.
if (process.platform !== 'win32') writeStandIns(guard);
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
// A nested runner (test/seal.test.mjs starts a runner from inside a test, now with the child_process wrap) inherits
// the outer run's trap folder on PATH. Strip it before our own goes first, so a test's child finds this run's traps,
// not the outer run's (which would write the outer run's log and leave this run's empty). Set only in that case.
const priorTraps = process.env.HOPRIG_TEST_TRAPS;
if (priorTraps) env[pathKey] = (env[pathKey] || '').split(delimiter).filter((d) => d && resolve(d) !== resolve(priorTraps)).join(delimiter);
env[pathKey] = `${guard}${delimiter}${env[pathKey] || ''}`;
env.HOPRIG_TEST_TRAPS = guard;
// Made-up names trapped as well (tools/test-traps.mjs extraTraps): the test process knows them too, so the wrap sends a
// full path to one of them to its trap as it does for the real names.
const extraNames = extraTraps(process.env.HOPRIG_SEAL_EXTRA_TRAPS);
if (extraNames.length) env.HOPRIG_SEAL_EXTRA_TRAPS = extraNames.join(',');
// Ports refused as well as the product's defaults (tools/seal-net.mjs extraPorts; only adds): the seal's own proof.
if (process.env.HOPRIG_SEAL_EXTRA_PORTS) env.HOPRIG_SEAL_EXTRA_PORTS = process.env.HOPRIG_SEAL_EXTRA_PORTS;
// The product's one way to an npm that is not on PATH (nodeNpm in src/setup/system.mjs) goes to the trap as well.
env.HOPRIG_NODE_NPM = join(guard, process.platform === 'win32' ? 'npm.cmd' : 'npm');

// The report reaches the log whole. With --test-force-exit the test runner ends its process as soon as the last result
// is handed to its output, and where that output is a pipe that does not block (macOS, and a CI runner's log is a
// pipe), what was not yet written is lost: on macOS a run's whole end, the details of every failure and the totals,
// never reached the log. Unless the output is a terminal, the runner writes into a file (a file is written at once)
// and this process copies the file to its own output as it grows, then reads the rest and ends by itself, which
// waits until everything is written. Each test file's own process gets tools/test-flush.mjs for the same reason.
const live = process.stdout.isTTY ? null : { path: join(sandbox, 'report.txt'), at: 0 };
let out = 'inherit';
if (live) {
  const fd = openSync(live.path, 'a');
  out = ['inherit', fd, fd];
  live.fd = fd;
}
// Every result is counted (tools/test-guard.mjs, a second reporter beside the one that prints): after the run each file
// it started must have sent its own summary, and its results must add up to it. Where the flags name reporters of
// their own, the count is left out and said so.
const countFile = join(sandbox, 'count.json');
const ownReporters = flags.some((f) => f.startsWith('--test-reporter'));
const reporters = ownReporters ? [] : ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${pathToFileURL(join(root, 'tools', 'test-guard.mjs')).href}`, `--test-reporter-destination=${countFile}`];
if (process.env.HOPRIG_TEST_SLOW_READER) env.HOPRIG_TEST_SLOW_READER = process.env.HOPRIG_TEST_SLOW_READER; // test/runner.test.mjs
// test-seal.cjs wraps node:child_process in each test file's process, so a child is sealed even when a test forgets
// test/seal.mjs: the traps first on any environment it hands a child, a full path to a trapped name refused. It is a
// preload (--require), the way it is also carried into every Node child (tools/test-seal.mjs says why).
const imports = ['--import', pathToFileURL(join(root, 'tools', 'test-flush.mjs')).href, '--require', join(root, 'tools', 'test-seal.cjs')];
// The real profile's Hoprig and coding-tool folders, before the run (tools/home-guard.mjs): read from this process's
// own environment, which is the person's, before any test changes anything.
const homeGuard = guardOn() ? { places: realPlaces(process.env) } : null;
if (homeGuard) homeGuard.before = snapshot(homeGuard.places);
// On every system: nothing a test runs may create an entry in the repository root. A test that built a Windows-style
// path (path.win32.join) on POSIX once made folders named "\\tmp\\..." here; the entries present before the run are
// known, and any new one fails the run by name.
const rootBefore = new Set(readdirSync(root));
// npm's debug logs of the person's own home (~/.npm/_logs), before the run: the npm trap gives every npm call of a test
// a cache and a log folder of the test's own (tools/test-traps.mjs npmEnv), so a log that appears there during the run
// and names this run's folders came from an npm that got past it. On every system; a log of another program of the
// person's (it names none of this run's folders) is left alone. Only the outermost runner watches: a runner a test
// starts has the outer test's home as its own, where the outer run's npm writes by design (SEAL_WATCH_NPM_LOGS=1 asks
// for it there, for the seal's own proof).
const watchNpmLogs = !priorTraps || process.env.SEAL_WATCH_NPM_LOGS === '1';
const realNpmLogs = join(process.env.USERPROFILE || process.env.HOME || home, '.npm', '_logs');
const npmLogsBefore = new Set(watchNpmLogs ? listNames(realNpmLogs) : []);
// A run started inside Hoprig's dashboard or a chat's scope runs in a scope of its own (tools/test-scope.mjs says why).
// systemd-run becomes the test process (the same pid), so everything below sees it as before.
const testArgv = [...imports, '--test', ...limit, ...reporters, ...flags, ...plan.args];
const wrap = scopeWrap({ nested: !!priorTraps, maxMs: RUN_LIMIT_MS + 10 * 60_000 });
if (wrap) console.error("  This run was started inside Hoprig's dashboard or a chat: the tests run in a scope of their own.");
const start = wrap ? scopedStart(wrap, [process.execPath, ...testArgv], env) : { command: process.execPath, args: testArgv, env };
const child = spawn(start.command, start.args, { cwd: root, stdio: out, env: start.env });
if (live) {
  closeSync(live.fd);
  live.reader = openSync(live.path, 'r');
  live.timer = setInterval(copyReport, 250);
}
const watcher = setInterval(watchFiles, 5_000);
const runStart = Date.now();
let runOver = null; // what the limit of the whole run ended: { s, waiting, last, pids }
const runTimer = setTimeout(endRun, RUN_LIMIT_MS);
const running = () => child.exitCode === null && child.signalCode === null;

/** The test file a process of the run came from (Linux: HOPRIG_TEST_FILE in its environment), or null. */
function fileOfPid(pid) {
  if (process.platform !== 'linux') return null;
  try {
    const e = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((x) => x.startsWith('HOPRIG_TEST_FILE='));
    return e ? e.slice('HOPRIG_TEST_FILE='.length) : null;
  } catch {
    return null;
  }
}

/**
 * Ends every process that carries this run's mark (runMark): `node --test`, its files and what they started, also a
 * process that left its parent. Read again and ended again until none is left (endUntilNone). Windows has no table
 * here: the tree of `node --test` while it runs (taskkill), nothing after it. Never this process itself.
 * → { pids: the pids ended, files: the test files they came from, where the system tells it }
 */
function endLeftovers() {
  if (process.platform === 'win32') {
    if (running()) endAll([], { root: child.pid });
    return { pids: [], files: [] };
  }
  const files = new Set();
  const find = () => {
    const t = processTable();
    const list = t ? t.inRun(runMark).filter((p) => p !== process.pid) : [];
    for (const p of list) {
      const f = fileOfPid(p);
      if (f) files.add(f);
    }
    return list;
  };
  return { pids: endUntilNone(find), files: [...files] };
}

// A run stopped from outside (SIGTERM from a limiter or a job's end, SIGINT from Ctrl-C, SIGHUP when its terminal or
// connection goes): before, the runner ended at once and left `node --test`, its files and all they started running.
// Now `node --test` is held, every process of the run is ended, the report says what came by then, and the run fails
// with the signal's code (128 + its number). A second signal ends the runner at once, after the same end. A signal
// that comes while a file runs a second time by itself (--again, a lost file) is taken once that run ends (300 s at
// most): Node runs no handler while it waits for it.
let stoppedBy = null;
let swept = false;
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    if (stoppedBy) {
      endLeftovers();
      swept = true;
      process.exit(128 + (osConstants.signals[sig] || 0));
    }
    stoppedBy = sig;
    console.error(`\n✖ RUN STOPPED BY ${sig}: every process of the run is ended; a file not reported by then has no results.`);
    if (running()) hold(child.pid);
    endLeftovers();
  });
}
// The runner's own end by any other way (an error of its own): what the run started is ended as well.
process.on('exit', () => {
  if (!swept) endLeftovers();
});

/**
 * The limit of the whole run (RUN_LIMIT_MS): says the files not yet reported (their records) and the last file that
 * was, then ends `node --test` with every process under it and every process of those files.
 */
function endRun() {
  const reported = (existsSync(doneList) ? readFileSync(doneList, 'utf8') : '').split('\n').filter(Boolean);
  const done = new Set(reported.map((f) => resolve(root, f)));
  const records = [];
  for (const n of listNames(watchDir).filter((x) => x.endsWith('.json'))) {
    try {
      const r = JSON.parse(readFileSync(join(watchDir, n), 'utf8'));
      if (!done.has(resolve(root, String(r.file)))) records.push(r);
    } catch {
      /* gone, or written at this moment */
    }
  }
  const nameOf = (file) => (file.startsWith(root + sep) ? relative(root, file) : file);
  // Read again and ended again until nothing of the run is left (endUntilNone): a process started while the rest were
  // being ended lived on with a file's output pipe otherwise.
  const runTree = () => {
    const table = processTable();
    if (!table) return [];
    const found = new Set();
    const kids = new Map();
    for (const [p, pp] of table.parent) (kids.get(pp) || kids.set(pp, []).get(pp)).push(p);
    for (const todo = [child.pid]; todo.length;) {
      const p = todo.pop();
      if (found.has(p) || p === process.pid) continue;
      found.add(p);
      todo.push(...(kids.get(p) || []));
    }
    for (const r of records) for (const p of fileTree(table, r, child.pid, [process.pid])) found.add(p);
    return [...found];
  };
  // node --test is held first (hold: SIGSTOP; nothing on Windows, where taskkill ends the tree in one call) and ended
  // last: held, it starts no waiting file while the rounds end the rest, and while it lives the tree under it is found
  // by its parent links too. Not held, it started the next file each time one ended, and the files started in the last
  // round lived on.
  hold(child.pid);
  const pids = new Set(endUntilNone(() => runTree().filter((p) => p !== child.pid), { root: child.pid }));
  pids.add(child.pid);
  const s = Math.round((Date.now() - runStart) / 1000);
  const waiting = records.sort((a, b) => a.at - b.at).map((r) => `${nameOf(resolve(root, String(r.file)))} (started ${Math.round((Date.now() - r.at) / 1000)} s ago${r.exit ? `, its process began to exit with code ${r.exit.code}` : ''})`);
  const last = reported.length ? nameOf(resolve(root, reported[reported.length - 1])) : null;
  runOver = { s, waiting, last, pids: [...pids] };
  console.error(`\n✖ RUN PAST ITS LIMIT: the run still went on ${s} s after it started (the limit of the whole run is ${Math.round(RUN_LIMIT_MS / 1000)} s). Not reported yet: ${waiting.length ? waiting.join('; ') : 'no file has a record left'}. The last file reported: ${last || 'none'}. Ended with ${pids.size || 'the tree of'} process(es).`);
  endAll([child.pid], { root: child.pid });
}

// The files the runner ended at the limit of a file: { file, name, s, pids }.
const overtime = [];
// The files whose process hung in Node's own exit and was ended (EXIT_STUCK_MS below): file -> { name, code, s }.
const exitHung = new Map();
// A test file's process that began to exit (its record says so, tools/test-flush.mjs) and still runs this long after
// is stuck in Node's own exit: Node 26 joins V8's worker threads there while one of them may wait for a garbage
// collection that only the main thread, now waiting for it, can run (nodejs/node#67596; seen on GitHub's macOS runner
// as a whole job that stood still until it was cancelled). Its process is ended; its tests were over by then.
const EXIT_STUCK_MS = 10_000;
/**
 * Two looks at the records of the test files' processes, every 5 s. A process stuck in Node's own exit (EXIT_STUCK_MS)
 * is ended at once, and said. A file still not reported FILE_LIMIT_MS after its process started is ended with every
 * process it started (tools/test-overtime.mjs), and said by name; one such file per look: a file reported after it
 * (Node reports the files in order) is judged again at the next look, once the one before it no longer holds the
 * report. A record of a file that reported, or of which no process is left, goes.
 */
function watchFiles() {
  let names;
  try {
    names = readdirSync(watchDir).filter((n) => n.endsWith('.json'));
  } catch {
    return;
  }
  if (!names.length) return;
  const now = Date.now();
  const reported = new Set((existsSync(doneList) ? readFileSync(doneList, 'utf8') : '').split('\n').filter(Boolean).map((f) => resolve(root, f)));
  const due = [];
  const exiting = [];
  for (const n of names) {
    try {
      const r = { ...JSON.parse(readFileSync(join(watchDir, n), 'utf8')), path: join(watchDir, n) };
      if (reported.has(resolve(root, String(r.file)))) {
        rmSync(r.path, { force: true });
        continue;
      }
      if (r.exit && now - r.exit.at >= EXIT_STUCK_MS && process.platform !== 'win32' && alive(r.pid)) exiting.push(r);
      if (now - r.at >= FILE_LIMIT_MS) due.push(r);
    } catch {
      /* gone, or written at this moment: the next look reads it */
    }
  }
  if (!due.length && !exiting.length) return;
  // Windows has no table here to tell whether a pid is still the file's: a process whose record says it began to exit
  // may be another that got its pid since, so there only a file whose process never began to exit is ended.
  const table = processTable();
  const nameOf = (file) => (file.startsWith(root + sep) ? relative(root, file) : file);
  for (const r of exiting) {
    const file = resolve(root, String(r.file));
    // Still the process that wrote the record: a child of `node --test` that started before it began to exit. A pid the
    // system gave to a new test file is never ended for the old one (sameProcess): that once ended fresh files on macOS
    // within 50 ms of their start, each then a "LOST FILE" with no output.
    if (!sameProcess(table, r, child.pid)) continue;
    endAll([r.pid], { root: r.pid });
    r.ended = true; // its record stays: a child it left with the pipe open is still ended at the limit of a file
    const s = Math.round((now - r.exit.at) / 1000);
    exitHung.set(file, { name: nameOf(file), code: r.exit.code, s });
    console.error(`\n⚠ A TEST FILE HUNG IN NODE'S OWN EXIT: ${nameOf(file)}: its process began to exit with code ${r.exit.code} after its tests and still ran ${s} s later (nodejs/node#67596); it was ended.`);
  }
  let ended = false;
  const queue = due.filter((x) => !x.ended).sort((a, b) => a.at - b.at);
  for (const r of queue) {
    const file = resolve(root, String(r.file));
    const pids = table ? fileTree(table, r, child.pid, [process.pid, child.pid]) : !r.exit && alive(r.pid) ? [r.pid] : [];
    if (!pids.length) {
      // Its process is gone and nothing of it is left to end, yet Node has not reported it: Node waits for its output
      // pipe, held by a process the runner cannot tell as the file's (one without its mark). Said by name, and the run
      // fails for it; the limit of the whole run ends the wait.
      rmSync(r.path, { force: true });
      // Only the oldest file not reported can hold the report (Node reports the files in order; the files after it wait
      // behind it, their processes long gone), and only while no file was ended at its limit: once.
      if (r === queue[0] && !overtime.length) {
        const name = nameOf(file);
        const s = Math.round((now - r.at) / 1000);
        overtime.push({ file, name, s, pids: [] });
        console.error(`\n✖ FILE PAST ITS LIMIT: ${name}: not reported ${s} s after its process started (the limit of a file is ${Math.round(FILE_LIMIT_MS / 1000)} s); its process ended${r.exit ? ` with code ${r.exit.code}` : ''}, and no process of it is left to end: something without its mark holds its output open.`);
      }
      continue;
    }
    if (ended) continue;
    ended = true;
    const all = endUntilNone(() => { const t = processTable(); return t ? fileTree(t, r, child.pid, [process.pid, child.pid]) : pids; }, { root: r.pid });
    for (const p of all) if (!pids.includes(p)) pids.push(p);
    rmSync(r.path, { force: true });
    const name = nameOf(file);
    const s = Math.round((now - r.at) / 1000);
    overtime.push({ file, name, s, pids });
    console.error(`\n✖ FILE PAST ITS LIMIT: ${name}: not reported ${s} s after its process started (the limit of a file is ${Math.round(FILE_LIMIT_MS / 1000)} s); ended with the ${pids.length} process(es) it started (${pids.slice(0, 12).join(', ')}${pids.length > 12 ? ', ...' : ''}). The files after it go on.`);
  }
}

/** The count of tools/test-guard.mjs by absolute file ({} when it is not there), read once the run is over. */
function counts() {
  if (counts.seen) return counts.seen;
  try {
    counts.seen = Object.fromEntries(Object.entries(JSON.parse(readFileSync(countFile, 'utf8'))).map(([f, c]) => [resolve(root, f), c]));
  } catch {
    counts.seen = {};
  }
  return counts.seen;
}

/**
 * Whether a file hung only in Node's own exit: the runner ended its process there (exitHung), it had begun to exit with
 * code 0, its own summary came with every result it counts, and not one of them failed or was cancelled. Node then
 * counts the end of its process as the file's one failure; nothing else of it failed.
 */
function endedInExit(file) {
  const h = exitHung.get(file);
  const c = counts()[file];
  const sum = c?.summary;
  return !!(h && h.code === 0 && sum && c.failed === 0 && c.results === sum.tests && !sum.failed && !sum.cancelled);
}

/** Whether a process of that pid is there (Windows, which has no table here). */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Copies what the runner has written since the last call to this process's own output. */
function copyReport() {
  const buf = Buffer.alloc(1 << 16);
  for (let n; (n = readSync(live.reader, buf, 0, buf.length, live.at)) > 0; ) {
    live.at += n;
    process.stdout.write(Buffer.from(buf.subarray(0, n)));
  }
}

child.on('exit', (code, signal) => {
  clearInterval(watcher);
  clearTimeout(runTimer);
  if (live) {
    clearInterval(live.timer);
    copyReport();
    closeSync(live.reader);
  }
  // The count first, and the second run of each file whose own summary never came (lostAgain), before the traps' log,
  // the real home and the repository root are read: what that second run does is checked as the first run is.
  const counted = ownReporters ? [] : incomplete();
  // A run ended at its own limit, or stopped from outside, runs no file again: there is no time left for it.
  const second = summaryNeverCame.length && !runOver && !stoppedBy ? lostAgain(summaryNeverCame) : { text: '', rescued: [] };
  // --again: each file with a failing test runs once more by itself (failedAgain), before the seal's marks are read too.
  const again = againOn && !ownReporters && !runOver && !stoppedBy ? failedAgain() : null;
  // A file whose own summary never came and whose second run by itself passed whole is not a lost result: its counts
  // are that run's, said in one line of its own (lostAgain). Every other line stays lost and fails the run.
  const rescuedLines = new Set(second.rescued.map((x) => lostLine.get(x.file)));
  const lost = counted.filter((l) => !rescuedLines.has(l));
  const { asked, npmLogs, touched, strayRoot } = sealMarks();
  const special = new Set(['knock', 'fullpath', 'registry']); // log lines that are not a trapped program name
  for (const r of asked.filter((x) => !special.has(x.program))) console.error(`\n✖ A TEST REACHED THE REAL ${r.program}: ${r.file} (it asked: ${r.program}${r.args ? ` ${r.args}` : ''}; stopped by the runner's trap)`);
  if (asked.some((x) => !special.has(x.program))) console.error('  The traps stopped it: the real program did not run. Give the test a stand-in of its own, in its temporary folder (os.tmpdir()) or under test/, first on PATH, or build the PATH with sealedPath() from test/seal.mjs. To play a computer WITHOUT the program, give the product facts that say so, or a PATH of the test\'s own empty folder: the trap is a program of that name, and the product would take it for an installed one (AGENTS.md, "The suite cannot touch the computer").');
  for (const r of asked.filter((x) => x.program === 'fullpath')) console.error(`\n✖ A TEST STARTED A COMPUTER PROGRAM BY ITS FULL PATH: ${r.file} (it ran: ${r.args}; refused as a missing file so the real one did not run)`);
  if (asked.some((x) => x.program === 'fullpath')) console.error('  No test may start one of this computer\'s own programs by a full path. Give the test facts that say it is not there (the facts `sysFacts` is given, or `--offline`), or a stand-in of its own in its temporary folder (os.tmpdir()) or under test/.');
  for (const r of asked.filter((x) => x.program === 'knock')) {
    const [port, host, ...what] = r.args.split(' ');
    console.error(`\n✖ A TEST KNOCKED ON THE DEFAULT PORT ${port} (${what.join(' ')}): ${r.file} (it asked ${host}:${port}; refused before it left, as a closed port)`);
  }
  if (asked.some((x) => x.program === 'knock')) console.error('  Give the test\'s settings ports of its own (server.port, router.port, the gateway\'s addons.<id>.port, closedGateways() from test/seal.mjs, or PORT), also when the test listens on a port of its own: a part of the product that reads the address from the settings knocks on the default when they name none. Then it never asks where a contributor\'s own dashboard, router or gateway listens.');
  for (const r of asked.filter((x) => x.program === 'registry')) console.error(`\n✖ A TEST ASKED A PUBLIC REGISTRY: ${r.file} (it ran: npm ${r.args}; refused on this computer, nothing left it)`);
  if (asked.some((x) => x.program === 'registry')) console.error('  No test asks a registry that is not on this computer. Hand the product the answer it needs (a run of its own, as `toolRun` or `run`), or give the test a registry of its own on 127.0.0.1 (npm_config_registry).');
  const ranAt = runsOf();
  for (const p of npmLogs) {
    const who = writtenDuring(p, ranAt);
    console.error(`\n✖ NPM WROTE INTO THE REAL HOME: ${who.length ? who.join(', ') : UNKNOWN_FILE} (it made ${p})`);
  }
  if (npmLogs.length) console.error('  An npm of a test got past the npm trap, which gives every call a cache and log folder of the test\'s own: start npm by its name (the trap is first on PATH), not by a full path, and keep the environment the test was given.');
  if (touched.length) {
    const by = (t) => {
      const who = writtenDuring(t.replace(/^\w+: /, ''), ranAt);
      return who.length ? `  (written while ${who.join(', ')} ran)` : '';
    };
    console.error(`\n✖ REAL HOME CHANGED: a test wrote outside its temporary home (a child's environment without USERPROFILE?):\n${touched.map((t) => `  ${t}${by(t)}`).join('\n')}`);
  }
  if (strayRoot.length) console.error(`\n✖ WORKTREE ROOT CHANGED: a test made ${strayRoot.length} new entr${strayRoot.length === 1 ? 'y' : 'ies'} in the repository root (a Windows-style path built on POSIX, or a missing temporary home?):\n${strayRoot.map((e) => `  ${e}`).join('\n')}`);
  const said = again ? againSaid(again, asked.length || touched.length || strayRoot.length || npmLogs.length) : null;
  // One chain: the closing line never says more than was checked, nor the opposite of the lines above it.
  if (ownReporters) {
    console.error('(Reporters of your own: the count of every file\'s results is left out.)');
    if (againOn) console.error('ℹ --again ran no file again: it needs the count of every file\'s results, which reporters of your own leave out.');
  } else {
    for (const [f, h] of exitHung) {
      const c = counts()[f];
      const sum = c?.summary;
      if (endedInExit(f)) console.error(`\n⚠ ENDED IN NODE'S OWN EXIT, ITS RESULTS WHOLE: ${h.name}: every result of it came (tests ${sum.tests}, fail 0) and its process began to exit with code 0; it then hung in Node's own exit (nodejs/node#67596) and was ended after ${h.s} s. Node counts that end as a failure of the file; the run does not fail for it.`);
      else console.error(`\n✖ ENDED IN NODE'S OWN EXIT: ${h.name}: its process began to exit with code ${h.code} and hung there (nodejs/node#67596); ended after ${h.s} s. Its results ${sum ? `came (tests ${sum.tests}, fail ${sum.failed ?? '?'})` : 'did not all come'}: it fails the run as its results say.`);
    }
    if (said) for (const b of said.blocks) console.error(`\n${b}`);
    for (const x of second.rescued) console.error(`\n${x.line}`);
    if (runOver) console.error(`\n✖ RUN PAST ITS LIMIT: ended after ${runOver.s} s; not reported then: ${runOver.waiting.length ? runOver.waiting.join('; ') : 'no file had a record left'}; the last file reported: ${runOver.last || 'none'}. The run fails for it.`);
    if (overtime.length) console.error(`\n✖ FILES PAST THEIR LIMIT: ${overtime.length} test file(s) were not reported ${Math.round(FILE_LIMIT_MS / 1000)} s after they started and were ended with every process they started; the run fails for them:\n${overtime.map((o) => `  ${o.name}: ended after ${o.s} s with ${o.pids.length} process(es)`).join('\n')}`);
    if (lost.length) {
      console.error(`\n✖ RESULTS LOST: ${lost.length} test file(s) did not report all they ran, so the totals above miss tests (failing ones may be among them):\n${lost.map((l) => `  ${l}`).join('\n')}`);
      if (second.text) console.error(second.text);
    } else console.error(`ℹ every result arrived: ${files.length} file(s), each with its own summary${second.rescued.length ? ` (${second.rescued.length} of them from a second run by itself, said above)` : ''}`);
    if (said) console.error(said.closing);
  }
  // The same list on the run's page of GitHub, where its step summary is.
  if (said?.markdown && process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, said.markdown);
    } catch (e) {
      console.error(`ℹ the step summary could not be written: ${e.message}`);
    }
  }
  // What still runs of the run once its files ended is ended now, and said with the files it came from: a test ends what
  // it starts (in after(), also when an assert failed), and this is the net under it.
  const left = endLeftovers();
  swept = true;
  if (left.pids.length) console.error(`\n⚠ LEFT RUNNING BY THE TESTS: ${left.pids.length} process(es) of this run still ran after its test files ended, and were ended now${left.files.length ? `; they came from ${left.files.join(', ')}` : ''}. A test ends what it starts, in after() also when an assert failed.`);
  if (stoppedBy) console.error(`\n✖ RUN STOPPED BY ${stoppedBy}: the run fails for it.`);
  rmSync(sandbox, { recursive: true, force: true });
  if (tmuxDir) rmSync(tmuxDir, { recursive: true, force: true });
  // No process.exit: it would cut off what is still being written to a pipe, the very thing above prevents.
  // With --again, a run whose only failing results were in files that then passed whole by themselves passes: Node's
  // exit code 1 was theirs alone. Anything else keeps the exit code as without it.
  // A file that hung only in Node's own exit, its results whole and none failing (endedInExit), fails no run either:
  // Node's exit code 1 was then its signal alone.
  const red = files.filter((f) => counts()[f]?.red > 0);
  const explained = red.length > 0 && red.every((f) => endedInExit(f) || said?.rescued.has(f));
  process.exitCode = stoppedBy ? 128 + (osConstants.signals[stoppedBy] || 0) : signal || runOver || overtime.length || asked.length || lost.length || touched.length || strayRoot.length || npmLogs.length ? 1 : explained && code === 1 ? 0 : (code ?? 1);
});

/**
 * The seal's marks so far: what the traps wrote down, npm logs that appeared in the real home and name this run, the
 * real home's changes, and new entries in the repository root. Read once the run is over (and, with --again, also
 * before a file is run once more: a run the seal marked has no second runs).
 */
function sealMarks() {
  const asked = reached(forbidden);
  const npmLogs = (watchNpmLogs ? listNames(realNpmLogs) : []).filter((n) => !npmLogsBefore.has(n)).map((n) => join(realNpmLogs, n)).filter(namesThisRun);
  const touched = homeGuard ? changes(homeGuard.before, snapshot(homeGuard.places)) : [];
  let strayRoot = [];
  try {
    strayRoot = readdirSync(root).filter((e) => !rootBefore.has(e));
  } catch {
    /* the root could not be read again */
  }
  return { asked, npmLogs, touched, strayRoot };
}

/** When each test file ran ({ file: { from, to } }, from tools/test-guard.mjs), or {} when the count is not there. */
function runsOf() {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(readFileSync(countFile, 'utf8'))).map(([f, c]) => [relative(root, resolve(root, f)), c]));
  } catch {
    return {};
  }
}

/** The names in `dir`, or none when it is not there. */
function listNames(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Whether an npm debug log names a folder of this run (its temporary folder, its sandbox or this repository). */
function namesThisRun(file) {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  return [tmpdir(), sandbox, root].some((d) => namesFolder(text, d));
}

// The files whose own summary never came (incomplete fills it): run once more by lostAgain. With each, its line of the
// lost results and what its first run sent (the count of tools/test-guard.mjs).
const summaryNeverCame = [];
const lostLine = new Map();
const firstRun = new Map();

/**
 * How a file whose own summary never came ends when it runs alone. All files run inside one `node --test`, which never
 * says how a file's own process ended: so each such file (three at most) is run once more by itself, as a process of
 * its own (node with the same preloads and the same sealed environment, before the run's own folder goes), and its exit
 * code (decimal and hex: a Windows crash such as 0xC0000005), its signal and the last lines of its error output and
 * output are said in one block that starts with "LOST FILE:". The second run prints TAP (its own summary is its last
 * lines). One that ended by itself with exit code 0, its summary there and no failing or cancelled test, for a file
 * whose first run sent no failing result, is rescued: → { text: the blocks of the others, rescued: [{ file, line }] }.
 */
function lostAgain(list) {
  const blocks = [];
  const rescued = [];
  for (const file of list.slice(0, 3)) {
    const name = file.startsWith(root + sep) ? relative(root, file) : file;
    const x = runAlone(file);
    const { r, ms, code, how, sum } = x;
    const err = tail(r.stderr);
    const out = tail(r.stdout);
    const first = firstRun.get(file);
    if (passedWhole(x) && !(first && first.failed > 0)) {
      const after = first && typeof first.asFileMs === 'number' ? `after ${Math.round(first.asFileMs)} ms` : 'at a time not told';
      // Node counted the end of its first process as a failure of the file (it ended by a signal or with a code): a file
      // that passes only on its second run is a defect, and the run fails for it, as the exit code then says.
      const red = !!(first && first.red > 0);
      const how = red ? `its first process ended without its own summary ${after}, and Node counted that end as a failure of the file (${first.results} result(s) came)` : `its first process ended without its own summary ${after} (${first ? first.results : 0} result(s) came, none failing)`;
      const verdict = red ? 'Its results are counted from that run, and the run fails for it: a file that passes only on its second run is a defect to look at, not a pass.' : 'Its results are counted from that run, and the run does not fail for it.';
      rescued.push({ file, line: `${red ? '✖ LOST FILE PASSED ONLY ON ITS SECOND RUN' : '⚠ LOST FILE PASSED ON ITS SECOND RUN'}: ${name}: ${how}; run again by itself it passed whole in ${ms} ms: tests ${sum.tests}, pass ${sum.pass}, fail 0, skipped ${sum.skipped}, todo ${sum.todo}. ${verdict}` });
      continue;
    }
    blocks.push([
      `LOST FILE: ${name}: run again by itself, as a process of its own, it ended with ${code}, signal ${r.signal || 'none'}, after ${ms} ms${how}`,
      `  its error output, ${err.n ? `the last ${err.shown.length} of ${err.n} line(s)` : 'empty'}${err.n ? ':' : ''}`,
      ...(err.n ? err.shown : []),
      `  its output, ${out.n ? `the last ${out.shown.length} of ${out.n} line(s)` : 'empty'}${out.n ? ':' : ''}`,
      ...(out.n ? out.shown : []),
    ].join('\n'));
  }
  if (list.length > 3) blocks.push(`LOST FILE: ${list.length - 3} more file(s) whose own summary never came were not run again (three at most)`);
  return { text: blocks.length ? `\n${blocks.join('\n')}` : '', rescued };
}

/**
 * Runs one test file once more by itself, as a process of its own: node with the same preloads and the same sealed
 * environment as the run (before the run's own folder goes), TAP on its output (its own summary is its last lines),
 * then `args` and `own` variables of the caller's. Stopped after 300 s. → { r, ms, code, how, sum }: `code` its exit
 * code in decimal and hex (a Windows crash such as 0xC0000005), `how` why it was stopped or did not start, `sum` the
 * counts of its own summary (or null).
 */
function runAlone(file, { args = [], own = {} } = {}) {
  const t0 = Date.now();
  // Its output and error output go into files, not pipes: a wait for a pipe ends only when every process that holds it
  // has ended, so a child of the file that kept it open held the run past the stop of 300 s (spawnSync waits for its
  // pipes). After the stop, every process that carries this run's own mark (the seal hands it to each child) is ended.
  const n = (runAlone.n = (runAlone.n || 0) + 1);
  const outFile = join(sandbox, `alone-${n}.out`);
  const errFile = join(sandbox, `alone-${n}.err`);
  const [fo, fe] = [openSync(outFile, 'w'), openSync(errFile, 'w')];
  const mark = `alone.${process.pid}.${n}.${Date.now()}`;
  let r;
  try {
    // In the run's scope when it has one (the same wrap: a new scope, exec'd, so the pid and its end are the same).
    const argv = [process.execPath, ...imports, '--test-reporter=tap', '--test-reporter-destination=stdout', ...args, file];
    const one = wrap ? scopedStart(wrap, argv, { ...env, HOPRIG_TEST_MARK: mark, ...own }) : { command: argv[0], args: argv.slice(1), env: { ...env, HOPRIG_TEST_MARK: mark, ...own } };
    r = spawnSync(one.command, one.args, { cwd: root, env: one.env, stdio: ['ignore', fo, fe], timeout: 300_000, killSignal: 'SIGKILL', windowsHide: true });
  } finally {
    closeSync(fo);
    closeSync(fe);
  }
  const table = processTable();
  if (table) endAll(fileTree(table, { pid: 0, mark }, process.pid, [process.pid]));
  r = { ...r, stdout: readFileSync(outFile, 'utf8'), stderr: readFileSync(errFile, 'utf8') };
  const ms = Date.now() - t0;
  const code = Number.isInteger(r.status) ? `exit code ${r.status} (0x${(r.status >>> 0).toString(16).toUpperCase()})` : 'no exit code';
  const how = r.error && r.error.code === 'ETIMEDOUT' ? ', stopped by this runner after 300 s' : r.error ? `, ${r.error.message}` : '';
  return { r, ms, code, how, sum: tapSummary(r.stdout) };
}

/** Whether a run of runAlone passed whole: it ended by itself with exit code 0, its summary there, tests in it, none failing or cancelled. */
const passedWhole = ({ r, sum }) => r.status === 0 && !r.signal && !r.error && !!sum && sum.tests > 0 && sum.fail === 0 && sum.cancelled === 0;

/** The last `lines` lines of a text, indented, each cut at 300 characters; `n`: how many lines it had (0 when empty). */
function tail(text, lines = 27) {
  const all = String(text || '').replace(/\s+$/, '').split(/\r?\n/);
  const shown = all.slice(-lines).map((l) => `    ${l.length > 300 ? `${l.slice(0, 300)}…` : l}`);
  return { n: all.filter(Boolean).length ? all.length : 0, shown };
}

/**
 * --again: each file with a failing result (a test, a suite, or the runner's line for the whole file) whose own summary
 * came is run once more by itself through runAlone, as a lost file is, with what its first run had besides: the limits
 * (--test-timeout, --test-force-exit), its name for the traps (HOPRIG_TEST_FILE), writes that block (HOPRIG_TEST_ALONE,
 * tools/test-flush.mjs), and the count of tools/test-guard.mjs, which names its failing tests. A lost file is left to
 * lostAgain, which ran it once more already: no file runs a third time. None at all is run again when more than three
 * files have a failing result (that many is no flake), nor when the seal marked the run already.
 * → { red: the files with a failing result, note: the line that says why none was run again, runs: [{ file, name, first, x, second }] }
 */
function failedAgain() {
  const out = { red: [], note: '', runs: [] };
  let seen;
  try {
    seen = Object.fromEntries(Object.entries(JSON.parse(readFileSync(countFile, 'utf8'))).map(([f, c]) => [resolve(root, f), c]));
  } catch {
    return out; // no count: the run fails for that already (incomplete)
  }
  out.red = files.filter((f) => seen[f]?.red > 0 && !endedInExit(f)); // such a file passed: it is not run again
  if (!out.red.length) return out;
  if (out.red.length > 3) {
    out.note = `✖ NOT RUN AGAIN: ${out.red.length} files have failing tests, more than 3: that many at once is not a flake, so none was run a second time, and the run fails for them as without --again.`;
    return out;
  }
  const m = sealMarks();
  if (m.asked.length || m.npmLogs.length || m.touched.length || m.strayRoot.length) {
    out.note = '✖ NOT RUN AGAIN: this run has a mark of the seal, said above (a test reached a real program, the real home, a default port, a public registry or the repository root): a failure in such a run is never rescued by a second run.';
    return out;
  }
  const guardReporter = pathToFileURL(join(root, 'tools', 'test-guard.mjs')).href;
  const limits = [...limit, ...flags.filter((f) => /^--test-(timeout|force-exit)\b/.test(f))];
  for (const file of out.red.filter((f) => seen[f].summary)) {
    const name = file.startsWith(root + sep) ? relative(root, file) : file;
    const count = join(sandbox, `again-${out.runs.length + 1}.json`);
    const x = runAlone(file, { args: [...limits, `--test-reporter=${guardReporter}`, `--test-reporter-destination=${count}`], own: { HOPRIG_TEST_FILE: name.split(sep).join('/'), HOPRIG_TEST_ALONE: '1' } });
    out.runs.push({ file, name, first: seen[file], x, second: failsIn(count) });
  }
  return out;
}

/** The failing results in a count of tools/test-guard.mjs (of a file run by itself), or null when none was written. */
function failsIn(countPath) {
  try {
    return Object.values(JSON.parse(readFileSync(countPath, 'utf8'))).flatMap((c) => c.fails || []);
  } catch {
    return null;
  }
}

/** Failing results one under the other: the name, the first lines of its message below it. */
const failLines = (list) => (list || []).flatMap((f) => [`    ✖ ${f.name}`, ...f.message.map((l) => `      ${l}`)]);

/**
 * What --again says. A file whose second run passed whole is rescued, in a run the seal did not mark (`marked`): a block
 * that starts "⚠ PASSED ONLY ON ITS SECOND RUN:" with the tests that failed in the first run and the second run's
 * counts. Every other file stays red, with the failures of both runs. → { blocks, closing (the run's last line),
 * markdown (for GitHub's step summary, or ''), green: every file with a failing result was rescued }
 */
function againSaid(again, marked) {
  const blocks = again.note ? [again.note] : [];
  const rescued = [];
  const firstRunFails = (c) => ['  its first run, in the whole run, failed with:', ...failLines(c.fails)];
  for (const run of again.runs) {
    const { x, name, first, second } = run;
    const s = x.sum;
    if (passedWhole(x) && marked) blocks.push(`✖ NOT RESCUED: ${name} passed on its second run, but this run has a mark of the seal, said above: a failure in such a run is never rescued by a second run.`);
    else if (passedWhole(x)) {
      rescued.push(run);
      blocks.push([
        `⚠ PASSED ONLY ON ITS SECOND RUN: ${name}`,
        ...firstRunFails(first),
        `  run again by itself, as a process of its own, it passed whole in ${x.ms} ms: tests ${s.tests}, pass ${s.pass}, fail 0, skipped ${s.skipped}, todo ${s.todo}`,
        '  the run does not fail for it, but a test that passes only on its second run is a defect to look at, not a pass',
      ].join('\n'));
    } else {
      const counts = s ? `: tests ${s.tests}, pass ${s.pass}, fail ${s.fail}, cancelled ${s.cancelled}, skipped ${s.skipped}, todo ${s.todo}` : ', without a summary of its own';
      const err = tail(x.r.stderr, 10);
      blocks.push([
        `✖ FAILED ON ITS SECOND RUN AS WELL: ${name}`,
        ...firstRunFails(first),
        `  run again by itself, as a process of its own, it ended with ${x.code}, signal ${x.r.signal || 'none'}, after ${x.ms} ms${x.how}${counts}${second?.length ? '; it failed with:' : ''}`,
        ...(second?.length ? failLines(second) : err.n ? [`  its error output, the last ${err.shown.length} of ${err.n} line(s):`, ...err.shown] : []),
      ].join('\n'));
    }
  }
  const n = rescued.length;
  const md = (t) => String(t).replace(/`/g, "'");
  return {
    blocks,
    closing: n ? `⚠ passed only on their second run: ${n} file(s), each in its block above ("⚠ PASSED ONLY ON ITS SECOND RUN:"); the run does not fail for them` : 'ℹ passed only on their second run: 0 file(s)',
    markdown: n ? [
      '',
      `### ⚠ Passed only on their second run: ${n} file(s)`,
      '',
      'Each file below had a failing test in this run and passed whole when it ran again by itself (`--again`). The run does not fail for it, but each is a defect to look at, not a pass.',
      '',
      ...rescued.map((r) => `- \`${md(r.name.split(sep).join('/'))}\` (second run: tests ${r.x.sum.tests}, pass ${r.x.sum.pass}, fail 0): ${r.first.fails.map((f) => `\`${md(f.name)}\`: ${md(f.message[0])}`).join('; ')}`),
      '',
    ].join('\n') : '',
    green: n > 0 && again.red.every((f) => rescued.some((r) => r.file === f)),
    rescued: new Set(rescued.map((r) => r.file)),
  };
}

/** The counts of a TAP report's own summary (its last lines: "# tests 9", "# pass 9", ...), or null when there is none. */
function tapSummary(text) {
  const n = {};
  for (const m of String(text || '').matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\s*$/gm)) n[m[1]] = Number(m[2]);
  return ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].every((k) => Number.isInteger(n[k])) ? n : null;
}

/** The files whose results did not all arrive (tools/test-guard.mjs): one line each, saying what came. */
function incomplete() {
  let seen;
  try {
    seen = Object.fromEntries(Object.entries(JSON.parse(readFileSync(countFile, 'utf8'))).map(([f, c]) => [resolve(root, f), c]));
  } catch {
    // The count is written into the run's own temporary folder. Another run that empties the shared temporary folder
    // (two reviewers once shared one) takes it away under this run: then that is said, not only that results are lost.
    if (!existsSync(sandbox)) return [`this run's own temporary folder ${sandbox} was removed while its tests ran, by something other than this run (another run that emptied ${tmpdir()}?): the count of the results was in it`];
    return ['the runner ended before it wrote its count of the results'];
  }
  const out = [];
  for (const file of files) {
    const c = seen[file];
    const name = file.startsWith(root + sep) ? relative(root, file) : file;
    if (!c || !c.summary) {
      const line = `${name}: its own summary never came (${c ? `${c.results} result(s) came${c.asFile ? `, and the runner's line for the whole file says ${c.asFile}` : ''}` : 'nothing came'})`;
      // A file ended at the limit of a file is not run a second time: it would hang there as well, and it is no flake.
      if (overtime.some((o) => o.file === file)) {
        out.push(`${line}: it was ended at the limit of a file, said above`);
        continue;
      }
      summaryNeverCame.push(file);
      lostLine.set(file, line);
      if (c) firstRun.set(file, c);
      out.push(line);
    } else if (c.results !== c.summary.tests || c.suites !== c.summary.suites) out.push(`${name}: ${c.results} result(s) and ${c.suites} suite(s) came of the ${c.summary.tests} and ${c.summary.suites} it ran`);
  }
  // Node expands a folder's pattern itself: a file it ran that the runner's own list does not hold would add to the
  // totals unchecked, so it fails the run by name as well.
  for (const file of unlisted(files, Object.keys(seen))) out.push(`${file.startsWith(root + sep) ? relative(root, file) : file}: Node ran it, but it is not among the files this run meant to run`);
  return out;
}

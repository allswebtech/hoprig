// The workflow `hoprig ios` writes into the app's repository (src/ios/workflow.mjs): every action pinned by a commit,
// inputs only through env, a token that only reads, the job and runner chosen at the start, the signed job's keychain
// made for the run and removed whatever happened; written only when there is none, never over another text.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sealed } from '../seal.mjs';

const W = await import('../../src/ios/workflow.mjs');
const text = W.workflowText();
const lines = text.split('\n');

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const repo = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'iosflow-'));
  made.push(d);
  return d;
};

/** The run blocks: the lines under each `run: |`, as they are in the file. */
const runBlocks = () => {
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^ {8}run: \|$/.test(lines[i])) continue;
    const b = [];
    for (i += 1; i < lines.length && (lines[i] === '' || lines[i].startsWith('          ')); i += 1) b.push(lines[i]);
    out.push(b.join('\n'));
    i -= 1;
  }
  return out;
};

test('every action is pinned by a 40-character commit, with its release named beside it', () => {
  const uses = lines.filter((l) => /^\s*(- )?uses: /.test(l));
  assert.equal(uses.length, 3);
  for (const l of uses) assert.match(l, /uses: [a-z-]+\/[a-z-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, l);
  for (const p of Object.values(W.PINS)) assert.ok(text.includes(`${p.uses}@${p.sha} # ${p.tag}`), p.uses);
});

test('inputs and secrets reach the scripts only through env: no expression inside a script', () => {
  const blocks = runBlocks();
  assert.equal(blocks.length, 11);
  for (const b of blocks) assert.doesNotMatch(b, /\$\{\{/, b.slice(0, 80));
  for (const k of ['JOB', 'KIND', 'CONTAINER', 'SCHEME', 'TEAM']) assert.match(text, new RegExp(`^ {6}${k}: \\$\\{\\{ inputs\\.${k.toLowerCase()} \\}\\}$`, 'm'));
  // Each secret only in the env of the one step that needs it.
  assert.equal(text.match(/secrets\./g).length, 3);
  assert.match(text, /ASC_KEY: \$\{\{ secrets\.HOPRIG_ASC_KEY \}\}/);
  assert.match(text, /ASC_KEY_ID: \$\{\{ secrets\.HOPRIG_ASC_KEY_ID \}\}/);
  assert.match(text, /ASC_ISSUER_ID: \$\{\{ secrets\.HOPRIG_ASC_ISSUER_ID \}\}/);
});

test('the token only reads, the checkout keeps no credentials, the job has a time limit', () => {
  assert.match(text, /^permissions:\n {2}contents: read\n/m);
  assert.match(text, /persist-credentials: false/);
  assert.match(text, /^ {4}timeout-minutes: 60$/m);
  assert.match(text, /^on:\n {2}workflow_dispatch:\n/m, 'started only by hand or by hoprig ios: no push, no pull request');
});

test('the job and the runner are chosen at the start; a JSON list of labels works for a runner of his own', () => {
  assert.match(text, /options: \[build, test, signed\]/);
  assert.deepEqual(W.JOBS, ['build', 'test', 'signed']);
  assert.match(text, new RegExp(`runner:\\n {8}description: [^\\n]+\\n {8}default: ${W.RUNNER}\\n`));
  assert.equal(W.RUNNER, 'xcode-27');
  assert.match(text, /runs-on: \$\{\{ startsWith\(inputs\.runner, '\['\) && fromJSON\(inputs\.runner\) \|\| inputs\.runner \}\}/);
});

test('test: a booted iPhone simulator, the tests, then two pictures and a short video of the app', () => {
  const t = text;
  assert.match(t, /xcrun simctl bootstatus "\$UDID" -b/);
  assert.match(t, /flutter test integration_test -d "\$UDID"/);
  assert.match(t, /set -o pipefail/, 'a failed test is not hidden behind tee');
  assert.match(t, /xcodebuild "\$FLAG" "\$CONTAINER" -scheme "\$SCHEME" -destination "id=\$UDID" [^\n]*CODE_SIGNING_ALLOWED=NO test/);
  assert.match(t, /simctl io "\$UDID" recordVideo --codec=h264 --force "\$OUT\/video\.mp4" &/);
  assert.match(t, /simctl io "\$UDID" screenshot "\$OUT\/screen-1\.png"/);
  assert.match(t, /simctl io "\$UDID" screenshot "\$OUT\/screen-2\.png"/);
  assert.match(t, /kill -INT "\$REC"/);
});

// Measured on xcode-27 (3 cores, 7 GB), run 50668415750 of 20 Dec 2026: the first start of a simulator keeps the Mac
// busy for minutes (load 15 before, over 700 five minutes after, memory full). With the simulator started first, the
// app's build beside it failed and the earlier runs crawled to the job's limit, where GitHub kept no log at all.
test('test: the work that needs no simulator before it starts; each step has a limit; the simulator stopped before the result', () => {
  const names = [...text.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);
  const at = (n) => {
    const i = names.indexOf(n);
    assert.ok(i >= 0, n);
    return i;
  };
  const order = ['Tests', 'App for the simulator', 'Simulator', 'Tests on the simulator', 'Pictures and a video', 'Stop the simulator', 'Result'];
  for (let i = 1; i < order.length; i += 1) assert.ok(at(order[i - 1]) < at(order[i]), `${order[i - 1]} before ${order[i]}`);
  const step = (n) => text.slice(text.indexOf(`      - name: ${n}\n`)).split('\n      - ')[0];
  assert.doesNotMatch(step('Tests'), /UDID/, 'the test folder of a Flutter app needs no simulator');
  assert.doesNotMatch(step('App for the simulator'), /UDID/);
  assert.match(step('Tests on the simulator'), /flutter test integration_test -d "\$UDID"/);
  assert.match(step('Pictures and a video'), /xcrun simctl install "\$UDID" "\$APP"/);
  assert.match(step('Stop the simulator'), /if: always\(\) && inputs\.job == 'test'\n/);
  assert.match(step('Stop the simulator'), /xcrun simctl shutdown "\$UDID"/);
  // A step at its limit ends as a failed step, and the steps after it still save the log and the files; the limits of
  // the steps one run goes through stay under the job's, with room for its set-up.
  const limit = (n) => Number((/\n {8}timeout-minutes: (\d+)\n/.exec(step(n)) || [])[1]);
  for (const n of order) assert.ok(limit(n) > 0, `${n} has its own limit`);
  const job = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(text)[1]);
  const tail = limit('Stop the simulator') + limit('Result');
  const unit = limit('Tests') + limit('App for the simulator') + limit('Simulator') + limit('Pictures and a video');
  const onSim = limit('App for the simulator') + limit('Simulator') + limit('Tests on the simulator') + limit('Pictures and a video');
  assert.ok(Math.max(unit, onSim) + tail <= job - 3, `${unit}, ${onSim} and ${tail} minutes within ${job}`);
});

// Run 50706139367 of 21 Dec 2026, a plain Xcode project as Xcode makes it (its scheme's tests parallelizable): xcodebuild
// ran the unit test on 'Clone 1 of iPhone 17' and the UI test on 'Clone 2', two more first boots on the 3-core Mac
// (536 s for two tests), and the next step's `simctl install` on the booted phone then failed with `CoreSimulatorService:
// Connection interrupted`, so no pictures and no video came.
test('test: a plain Xcode scheme runs its tests on the booted simulator itself, never on clones of it', () => {
  const step = text.slice(text.indexOf('      - name: Tests on the simulator\n')).split('\n      - ')[0];
  const line = step.split('\n').find((l) => /xcodebuild [^\n]* test /.test(l));
  assert.ok(line, 'the xcodebuild test line');
  assert.match(line, /-destination "id=\$UDID"/);
  assert.match(line, / -parallel-testing-enabled NO /);
});

// Run 50673274281, each started with nothing else running: the iPhone 17 of iOS 27.0, the first runtime simctl lists,
// was still crawling 29 minutes after its start; the one of iOS 27.2 (Xcode 27.1's own) was calm again after 10.
const hasJq = spawnSync('jq', ['--version']).status === 0;
test('test: the iPhone of the newest plain iOS runtime, iPhone 17 when it has one', { skip: !hasJq && 'jq is not on this computer' }, () => {
  const filter = /UDID=\$\(xcrun simctl list devices available -j \| jq -r '([^']+)'\)/.exec(text)[1];
  const pick = (devices) => spawnSync('jq', ['-r', filter], { input: JSON.stringify({ devices }), encoding: 'utf8' }).stdout.trim();
  const rt = (v) => `com.apple.CoreSimulator.SimRuntime.${v}`;
  const all = {
    [rt('iOS-27-0')]: [{ name: 'iPhone 17 Pro', udid: 'A0P' }, { name: 'iPhone 17', udid: 'A0' }, { name: 'iPad Air', udid: 'A0I' }],
    [rt('iOS-27-2-iPhone19-4')]: [{ name: 'iPhone Duo', udid: 'DUO' }],
    [rt('iOS-27-2')]: [{ name: 'iPhone 17 Pro', udid: 'A2P' }, { name: 'iPhone 17', udid: 'A2' }],
    [rt('iOS-27-1')]: [{ name: 'iPhone 17', udid: 'A1' }],
    [rt('watchOS-27-2')]: [{ name: 'Apple Watch', udid: 'W' }],
  };
  assert.equal(pick(all), 'A2');
  assert.equal(pick({ ...all, [rt('iOS-27-2')]: [{ name: 'iPhone 17 Pro', udid: 'A2P' }] }), 'A2P', 'the newest runtime first, iPhone 17 or not');
  assert.equal(pick({ [rt('iOS-27-2-iPhone19-4')]: all[rt('iOS-27-2-iPhone19-4')] }), '', 'a one-device runtime is not picked');
  assert.equal(pick({}), '');
});

// Runs 50678955026, 50687754616 and 50691629251: after its build flutter waited for the app's debug connection until
// it was ended, and only then wrote "Error waiting for a debug connection: The log reader failed unexpectedly". Run
// 50694365163 showed why: the app had written its VM service line (the simulator's log has it) and flutter's own log
// stream never passed it on, the Mac's load about 640; a try at about 260 got it. Run 50691629251 lost it on its second
// try too. The step's own script runs here under bash with a flutter that does the same (its 120 s made 3 s).
const LOST = 'Error waiting for a debug connection: The log reader failed unexpectedly';
const stepScript = (name) => {
  const s = text.slice(text.indexOf(`      - name: ${name}\n`)).split('\n      - ')[0];
  return s.slice(s.indexOf('        run: |\n') + 15).split('\n').map((l) => l.slice(10)).join('\n');
};
const QUIET = '-gt 120';
/** The script of Tests on the simulator for an app with integration_test; `tries` says what each flutter does. */
function onSimulator(tries) {
  const d = repo();
  const bin = path.join(d, 'bin');
  const app = path.join(d, 'app');
  const out = path.join(d, 'out');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(app, 'integration_test'), { recursive: true });
  const built = "echo 'Running Xcode build...'; echo 'Xcode build done.    42.1s'; echo '00:00 +0: loading integration_test/app_test.dart'";
  const say = {
    lost: `${built}; echo '${LOST}'; echo '0 tests passed, 1 failed.'; sleep 600 & wait`,
    lostEnds: `${built}; echo '${LOST}'; echo '0 tests passed, 1 failed.'; exit 1`,
    // Ended, it ends with 0 (its children are ended first): the step must not count that as a pass.
    lostZero: `${built}; echo '${LOST}'; echo '0 tests passed, 1 failed.'; trap 'exit 0' TERM; sleep 600 & wait; exit 0`,
    silent: `${built}; sleep 600 & wait`,
    fail: `${built}; echo '00:40 +0: a test'; echo '00:41 +0 -1: Some tests failed.'; exit 1`,
    pass: `${built}; echo '00:40 +0: a test'; sleep 4; echo '00:45 +1: All tests passed!'; exit 0`,
    // A test that started, then over 200 KB of what the app prints, and no new test line for 8 s (the 120 s made 3).
    big: `${built}; echo '00:40 +0: a test'; yes 'flutter: a line that the app prints' | head -n 6000; sleep 8; echo '00:49 +1: All tests passed!'; exit 0`,
  };
  const cases = tries.map((t, i) => `  ${i + 1}) ${say[t]} ;;`).join('\n');
  fs.writeFileSync(path.join(bin, 'flutter'), `#!/bin/bash\nn=$(( $(cat "$COUNT" 2>/dev/null || echo 0) + 1 )); echo $n > "$COUNT"; echo "flutter $n" >> "$CALLS"\ncase $n in\n${cases}\nesac\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'xcrun'), '#!/bin/bash\necho "xcrun $*" >> "$CALLS"\n', { mode: 0o755 });
  const file = path.join(d, 'step.sh');
  assert.ok(stepScript('Tests on the simulator').includes(QUIET));
  fs.writeFileSync(file, stepScript('Tests on the simulator').replace(QUIET, '-gt 3'));
  const env = sealed({ PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: d, KIND: 'flutter', OUT: out, GITHUB_ENV: path.join(d, 'github-env'), UDID: 'UDID-1', APP: path.join(d, 'Runner.app'), COUNT: path.join(d, 'count'), CALLS: path.join(d, 'calls') });
  const t0 = Date.now();
  const r = spawnSync('bash', ['-e', file], { cwd: app, env, encoding: 'utf8', timeout: 60_000 });
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return { r, ms: Date.now() - t0, env: read(env.GITHUB_ENV), log: read(path.join(out, 'test.log')), runs: Number(read(env.COUNT) || 0), calls: read(env.CALLS).trim() };
}
const posix = process.platform !== 'win32' && spawnSync('sh', ['-c', 'command -v bash && command -v pkill']).status === 0;

test('Tests on the simulator: a flutter that loses the app log and does not end is ended, and tried again', { skip: !posix && 'needs bash and pkill' }, () => {
  const s = onSimulator(['lost', 'pass']);
  assert.equal(s.r.signal, null, 'the step ended by itself');
  assert.equal(s.r.status, 0);
  assert.ok(s.ms < 30_000, `${s.ms} ms`);
  assert.equal(s.runs, 2);
  assert.match(s.r.stdout, /try 1 of 3[^\n]*trying again/);
  // Run 50683109527 (its log reader ended on purpose): the second try waited 13 minutes for an app that the first try
  // had started and that still ran, so the app is ended before the second try.
  assert.match(s.calls, /^flutter 1\nxcrun simctl terminate UDID-1 [^\n]*\nflutter 2$/);
  assert.match(s.log, /The log reader failed unexpectedly[^]*All tests passed!/, 'test.log keeps both tries');
  assert.match(s.env, /^TESTS=0$/m);
});

test('Tests on the simulator: a try with no test 2 minutes after its build is ended and tried again; a slow test is not', { skip: !posix && 'needs bash and pkill' }, () => {
  const s = onSimulator(['silent', 'pass']);
  assert.equal(s.r.signal, null);
  assert.equal(s.runs, 2);
  assert.match(s.calls, /^flutter 1\nxcrun simctl terminate UDID-1 [^\n]*\nflutter 2$/);
  assert.match(s.env, /^TESTS=0$/m);
  const ends = onSimulator(['lostEnds', 'pass']);
  assert.equal(ends.runs, 2, 'that line is tried again also when flutter ended by itself');
  assert.match(ends.env, /^TESTS=0$/m);
  const slow = onSimulator(['pass', 'pass']);
  assert.equal(slow.runs, 1, 'a test that started is waited for, 4 s past the 3');
  assert.match(slow.env, /^TESTS=0$/m);
  assert.match(text, /flutter test integration_test -d "\$UDID" -r expanded /, 'a test line as each test starts');
});

// Last review of 0.5.0, should-fix 1: with pipefail, `grep -q` at the end of the pipe ended its writer by SIGPIPE once
// the log passed about 9 KB, so a test that had started read as none (50 of 50 at 150 KB on Linux), and the try was
// ended 2 minutes later.
test('Tests on the simulator: a test that started is seen in a log of over 200 KB, and the try is not ended', { skip: !posix && 'needs bash and pkill' }, () => {
  const s = onSimulator(['big', 'pass']);
  assert.equal(s.r.signal, null);
  assert.ok(s.log.length > 200_000, `${s.log.length} bytes`);
  assert.equal(s.runs, 1, 'one try: the test had started');
  assert.doesNotMatch(s.r.stdout, /no debug connection/);
  assert.match(s.env, /^TESTS=0$/m);
});

test('Tests on the simulator: a failed test is not tried again; three tries at most', { skip: !posix && 'needs bash and pkill' }, () => {
  const f = onSimulator(['fail', 'pass']);
  assert.equal(f.runs, 1);
  assert.match(f.env, /^TESTS=1$/m);
  const twice = onSimulator(['lost', 'silent', 'pass']);
  assert.equal(twice.runs, 3);
  assert.match(twice.calls, /^flutter 1\nxcrun simctl terminate [^\n]*\nflutter 2\nxcrun simctl terminate [^\n]*\nflutter 3$/);
  assert.match(twice.env, /^TESTS=0$/m);
  const l = onSimulator(['lost', 'lost', 'lostZero', 'pass']);
  assert.equal(l.r.signal, null);
  assert.equal(l.runs, 3, 'three tries, not more');
  assert.match(l.env, /^TESTS=[1-9][0-9]*$/m, 'a last try that was ended is a failure, also when flutter ended with 0');
});

test('build: unsigned, for Flutter and a plain Xcode project', () => {
  assert.match(text, /flutter build ios --release --no-codesign/);
  assert.match(text, /-sdk iphoneos -configuration Release [^\n]*CODE_SIGNING_ALLOWED=NO build/);
  assert.match(text, /ditto -c -k --keepParent "\$APP" "\$OUT\/app-unsigned\.zip"/);
});

test('signed: a keychain of the run, the API key passed to xcodebuild archive and -exportArchive, both removed always', () => {
  const kc = ['security create-keychain -p "$PW" "$KC"', 'security set-keychain-settings -lut 21600 "$KC"', 'security unlock-keychain -p "$PW" "$KC"', 'security default-keychain -s "$KC"'];
  let at = -1;
  for (const k of kc) {
    const i = text.indexOf(k);
    assert.ok(i > at, k);
    at = i;
  }
  assert.match(text, /umask 077\n {10}KEY="\$RUNNER_TEMP\/hoprig-asc\.p8"/);
  assert.match(text, /AUTH="-allowProvisioningUpdates -authenticationKeyPath \$KEY -authenticationKeyID \$ASC_KEY_ID -authenticationKeyIssuerID \$ASC_ISSUER_ID"/);
  assert.match(text, /flutter build ios --release --config-only --no-codesign/, 'flutter build ipa does not pass the key: xcodebuild does');
  assert.match(text, /-archivePath "\$RUNNER_TEMP\/app\.xcarchive" CODE_SIGN_STYLE=Automatic \$TEAMSET \$AUTH archive/);
  assert.match(text, /xcodebuild -exportArchive -archivePath "\$RUNNER_TEMP\/app\.xcarchive" -exportPath "\$OUT" -exportOptionsPlist "\$P" \$AUTH/);
  assert.match(text, /Add :method string app-store-connect/);
  assert.match(text, /- name: Remove the keychain and the key\n {8}if: always\(\) && inputs\.job == 'signed'\n {8}run: \|\n {10}if \[ -n "\$\{KC:-\}" \]; then security delete-keychain "\$KC" \|\| true; fi\n {10}rm -f "\$RUNNER_TEMP\/hoprig-asc\.p8"/);
  assert.doesNotMatch(text, /login\.keychain/);
});

test('the result and the files go back as one artifact; a signed build is kept on GitHub for one day', () => {
  assert.match(text, /> "\$OUT\/result\.json"/);
  assert.match(text, /name: hoprig-ios-\$\{\{ inputs\.job \}\}\n {10}path: hoprig-out\n {10}retention-days: \$\{\{ inputs\.job == 'signed' && 1 \|\| 7 \}\}/);
  assert.equal(W.artifactName('test'), 'hoprig-ios-test');
});

test('no tab, no line end blank, the scripts\' shell words for bash 3.2 (no mapfile, no declare -A)', () => {
  assert.doesNotMatch(text, /\t/);
  assert.ok(lines.every((l) => l === l.trimEnd()), 'no blank at a line end');
  assert.doesNotMatch(text, /mapfile|declare -A|readarray/);
});

test('written only where there is none; Hoprig\'s own text again is no change; another text is never written over', () => {
  const d = repo();
  assert.equal(W.workflowState(d), 'none');
  assert.deepEqual(W.writeWorkflow(d), { rel: '.github/workflows/hoprig-ios.yml', wrote: true });
  const f = path.join(d, '.github', 'workflows', 'hoprig-ios.yml');
  assert.equal(fs.readFileSync(f, 'utf8'), text);
  assert.equal(W.workflowState(d), 'ours');
  assert.deepEqual(W.writeWorkflow(d), { rel: '.github/workflows/hoprig-ios.yml', wrote: false });
  fs.writeFileSync(f, text.replace(W.RUNNER, 'macos-26'));
  assert.equal(W.workflowState(d), 'changed');
  assert.match(W.writeWorkflow(d).error, /another text; Hoprig leaves it/);
  assert.equal(fs.readFileSync(f, 'utf8'), text.replace(W.RUNNER, 'macos-26'));
  // A copy with Windows line ends is still Hoprig's own.
  fs.writeFileSync(f, text.replace(/\n/g, '\r\n'));
  assert.equal(W.workflowState(d), 'ours');
});

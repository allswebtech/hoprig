// The app on the Android emulator (src/preview/emuapp.mjs): Open starts the emulator, and only once it is ready runs
// `flutter run -d <serial>` in a terminal tab of its own; running at the tool's own "key commands" line; Reload and
// Restart type r and R and say the tool's own line; Stop ends the tab and the emulator. A terminal backend and an
// emulator made up here (the emulator's own tests are in emulator.test.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { makeEmuApp } from '../../src/preview/emuapp.mjs';

const box = sandbox('preview-emuapp');
// The made-up SDK's programs are Node scripts started by their own first line, and the emulator is not opened on
// Windows in this version.
const SKIP = process.platform === 'win32' && 'not on Windows in this version';
const wait = async (fn, ms = 5000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
};
const fakes = () => {
  const em = { state: 'off', serial: null, starts: [], stops: [], error: null };
  const emulator = {
    status: () => ({ state: em.state, serial: em.serial, width: 1080, height: 2400, since: 0, error: em.error, note: null }),
    start: async (id, o) => { em.starts.push([id, o.avd]); em.state = 'starting'; em.serial = 'emulator-5554'; return emulator.status(); },
    stop: async (id) => { em.stops.push(id); em.state = 'off'; },
  };
  const t = { made: [], sent: [], killed: [], screen: [] };
  const backend = {
    create: async (o) => { t.made.push(o); return { name: o.name, id: 'term1' }; },
    capture: async () => t.screen.join('\n'),
    sendText: async (id, text) => { t.sent.push([id, text]); if (t.onSend) t.onSend(text); },
    list: async () => t.made.filter((m) => !t.killed.includes(m.name)).map((m) => ({ session: m.name })),
    kill: async (name) => { t.killed.push(name); },
  };
  return { em, emulator, t, backend };
};
const dir = path.join(box.root, 'app');
fs.mkdirSync(dir, { recursive: true });

test('Open: the emulator first; flutter run -d <serial> only once it is ready; running at the tool\'s own line', { skip: SKIP }, async (t) => {
  const f = fakes();
  const shells = [];
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, madeShell: (chat, name) => shells.push([chat, name]) });
  t.after(() => a.close());
  const v = await a.open(dir, { chat: 'c1' });
  assert.equal(v.state, 'starting');
  assert.deepEqual(f.em.starts.map((s) => s[1]), ['hoprig-phone']);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(f.t.made.length, 0, 'nothing runs before the emulator is ready');
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1));
  const argv = f.t.made[0].argv;
  assert.deepEqual(argv.slice(-4), ['flutter', 'run', '-d', 'emulator-5554']);
  assert.ok(argv.includes('--pgid'), 'in a process group of its own');
  assert.ok(argv.some((w) => /^TMPDIR=/.test(w)), 'its own temp folder');
  assert.equal(f.t.made[0].dir, dir);
  assert.match(f.t.made[0].name, /^android-[0-9a-f]{6}$/);
  assert.deepEqual(shells, [['c1', f.t.made[0].name]]);
  assert.equal(a.view(dir).state, 'building');
  f.t.screen = ['Launching lib/main.dart on sdk gphone64 x86 64 in debug mode...', "Running Gradle task 'assembleDebug'..."];
  assert.ok(await wait(() => a.view(dir).line === "Running Gradle task 'assembleDebug'..."));
  f.t.screen.push('Syncing files to device sdk gphone64 x86 64...', 'Flutter run key commands.', 'r Hot reload. 🔥🔥🔥');
  assert.ok(await wait(() => a.view(dir).state === 'running'));
  assert.equal(a.view(dir).command, 'flutter run -d emulator-5554');
  assert.equal((await a.open(dir, { chat: 'c1' })).state, 'running', 'a second Open shows the one that runs');
  assert.equal(f.t.made.length, 1);
});

test('Reload and Restart: r and R typed, and the words are the tool\'s own line', { skip: SKIP }, async (t) => {
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10 });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  f.t.screen = ['Flutter run key commands.'];
  assert.ok(await wait(() => a.view(dir).state === 'running'));
  f.t.onSend = (k) => setTimeout(() => f.t.screen.push(k === 'r' ? 'Performing hot reload...' : 'Performing hot restart...', k === 'r' ? 'Reloaded 1 of 812 libraries in 431ms (compile: 30 ms, reload: 200 ms).' : 'Restarted application in 1,204ms.'), 30);
  const r = await a.reload(dir, 'reload');
  assert.equal(r.reloaded, 'done');
  assert.deepEqual([r.reload.how, r.reload.line], ['reload', 'Reloaded 1 of 812 libraries in 431ms']);
  const R = await a.reload(dir, 'restart');
  assert.deepEqual([R.reloaded, R.reload.line], ['done', 'Restarted application in 1,204ms.']);
  assert.deepEqual(f.t.sent.map((s) => s[1]), ['r', 'R']);
  // the tool refuses: its line, and it is not called done
  f.t.onSend = () => setTimeout(() => f.t.screen.push('Hot reload was rejected:', 'Try performing a hot restart instead.'), 30);
  const no = await a.reload(dir, 'reload');
  assert.equal(no.reloaded, 'failed');
  assert.equal(no.reload.line, 'Try performing a hot restart instead.');
  await assert.rejects(a.reload(dir, 'nonsense'), (e) => e.status === 400);
});

test('no answer in time is a failed reload, never a done one', { skip: SKIP }, async (t) => {
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, reloadWaitMs: 200 });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  f.t.screen = ['Flutter run key commands.'];
  assert.ok(await wait(() => a.view(dir).state === 'running'));
  const r = await a.reload(dir, 'restart');
  assert.deepEqual([r.reloaded, r.reload.state, r.reload.line], ['failed', 'failed', null]);
});

test('the emulator fails while it starts: the app says the emulator\'s own line', { skip: SKIP }, async (t) => {
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10 });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'failed';
  f.em.error = 'This computer cannot run it (no hardware virtualisation).';
  assert.ok(await wait(() => a.view(dir).state === 'failed'));
  assert.equal(a.view(dir).why, 'This computer cannot run it (no hardware virtualisation).');
  assert.equal(f.t.made.length, 0);
});

test('the tool ends while it builds: failed with its exit code and its last lines', { skip: SKIP }, async (t) => {
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10 });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1));
  f.t.screen = ['FAILURE: Build failed with an exception.', '[preview ended: exit 1]'];
  fs.rmSync(f.t.made[0].mark, { force: true });
  assert.ok(await wait(() => a.view(dir).state === 'failed'));
  assert.equal(a.view(dir).why, 'The app did not start on the emulator: exit code 1.');
  assert.deepEqual(a.view(dir).tail, ['FAILURE: Build failed with an exception.']);
});

test('Stop ends the app\'s tab and the emulator', { skip: SKIP }, async (t) => {
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10 });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1));
  const v = await a.stop(dir);
  assert.equal(v.state, 'none');
  assert.deepEqual(f.t.killed, [f.t.made[0].name]);
  assert.equal(f.em.stops.length, 1);
  assert.equal(v.emulator.state, 'off');
});

test('item 3: Stop ends the tab and asks the emulator to end side by side: the sheet is free while the tab still ends', { skip: SKIP }, async (t) => {
  const f = fakes();
  let tabEnded = null;
  f.backend.kill = (name) => new Promise((r) => { f.t.killed.push(name); setTimeout(() => { tabEnded = Date.now(); r(); }, 600); });
  let asked = null;
  f.emulator.stop = async (id) => { asked = Date.now(); f.em.stops.push(id); f.em.state = 'stopping'; };
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10 });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1));
  const v = await a.stop(dir);
  assert.ok(asked < tabEnded, 'the emulator was asked before the tab had ended');
  assert.deepEqual([v.state, v.emulator.state], ['none', 'stopping']);
});

test('Stop while the app\'s terminal is being made: no tab is left behind', { skip: SKIP }, async (t) => {
  // The run is made after a few waits (the Java, a free name, the terminal itself): a Stop in one of them found no tab
  // to end, and the tab made after it ran flutter run on an emulator asked to end, with no view left to stop it from.
  for (const at of ['java', 'terminal']) {
    const f = fakes();
    let reached = false;
    let go;
    const gate = new Promise((r) => { go = r; });
    const held = async () => { reached = true; await gate; };
    const create = f.backend.create;
    if (at === 'terminal') f.backend.create = async (o) => { await held(); return create(o); };
    const java = at === 'java' ? async () => { await held(); return null; } : async () => null;
    const a = makeEmuApp({ java, backend: f.backend, emulator: f.emulator, every: 10 });
    t.after(() => a.close());
    await a.open(dir);
    f.em.state = 'ready';
    assert.ok(await wait(() => reached), at);
    assert.equal((await a.stop(dir)).state, 'none', at);
    go();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(f.t.made.filter((m) => !f.t.killed.includes(m.name)).map((m) => m.name), [], `${at}: no tab is left running`);
    assert.equal(a.view(dir).state, 'none', at);
  }
});

test('item 4: Open while the last run still saves answers at once; it starts after; a refused start says its line', { skip: SKIP }, async (t) => {
  const f = fakes();
  let release;
  f.em.state = 'stopping';
  f.emulator.stopping = () => f.em.state === 'stopping';
  f.emulator.start = (id, o) => new Promise((resolve, reject) => {
    f.em.starts.push([id, o.avd]);
    release = (bad) => (bad ? reject(Object.assign(new Error('No free port for the emulator (5554 to 5584 are all taken).'), { status: 409 })) : (f.em.state = 'starting', f.em.serial = 'emulator-5554', resolve(f.emulator.status())));
  });
  let clock = 1_000_000;
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, now: () => clock });
  t.after(() => a.close());
  const t0 = Date.now();
  const v = await a.open(dir);
  assert.ok(Date.now() - t0 < 500, 'the answer does not wait for the old emulator');
  assert.deepEqual([v.state, v.emulator.state], ['starting', 'stopping']);
  clock += 10_000; // the save took 10 s
  f.em.state = 'off'; // gone; the new one not yet there
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(a.view(dir).seconds, 0, 'F8: the start seconds count from the end of the save, not from the press');
  assert.equal(a.view(dir).state, 'starting', 'not failed while the start still runs');
  release(false);
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1), 'the app runs once the new emulator is ready');
  await a.stop(dir);
  f.em.state = 'stopping';
  await a.open(dir);
  release(true);
  assert.ok(await wait(() => a.view(dir).state === 'failed'));
  assert.equal(a.view(dir).why, 'No free port for the emulator (5554 to 5584 are all taken).');
});

// The first real run's failure, as the terminal tab showed it (user, host and folders cleaned): Flutter's telemetry
// notice and the shell's prompt came last, and the cause was above the 12 lines the sheet showed.
const NO_JAVA_RUN = [
  'Launching lib/main.dart on sdk gphone64 x86 64 in debug mode...',
  '',
  "ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.",
  '',
  'Please set the JAVA_HOME variable in your environment to match the',
  'location of your Java installation.',
  '',
  "Running Gradle task 'assembleDebug'...                              56ms",
  'Error: Gradle task assembleDebug failed with exit code 1',
  'The Flutter CLI developer tool uses Google Analytics to report usage and',
  'diagnostic',
  'data along with package dependencies, and crash reporting to send basic crash',
  'reports. This data is used to help improve the Dart platform, Flutter framework,',
  'and related tools.',
  '',
  'Telemetry is not sent on the very first run. To disable reporting of telemetry,',
  'run this terminal command:',
  '',
  '    flutter --disable-analytics',
  '',
  'If you opt out of telemetry, an opt-out event will be sent, and then no further',
  'information will be sent. This data is collected in accordance with the Google',
  'Privacy Policy (https://policies.google.com/privacy).',
  '',
  'someone@somewhere:~/projects/counter$',
];

test('E5: the failed app says why: the cause first, no telemetry notice, no shell prompt, at most 12 lines', { skip: SKIP }, async (t) => {
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, java: async () => null });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1));
  f.t.screen = [...NO_JAVA_RUN, '[preview ended: exit 1]'];
  fs.rmSync(f.t.made[0].mark, { force: true });
  assert.ok(await wait(() => a.view(dir).state === 'failed'));
  const tail = a.view(dir).tail;
  assert.ok(tail.length <= 12, tail.join('\n'));
  assert.ok(tail.includes("ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH."), tail.join('\n'));
  assert.ok(tail.includes('Error: Gradle task assembleDebug failed with exit code 1'));
  assert.ok(!tail.some((l) => /@|Google Analytics|telemetry|disable-analytics|Privacy Policy/i.test(l)), tail.join('\n'));
});

test('E5: a long build output keeps its cause before the tail: What went wrong, FAILURE, an Exception line', async () => {
  const { failLines } = await import('../../src/preview/emuapp.mjs');
  const noise = Array.from({ length: 60 }, (_, i) => `> Task :app:step${i}`);
  const lines = [
    ...noise.slice(0, 30),
    'FAILURE: Build failed with an exception.',
    '',
    '* What went wrong:',
    "Execution failed for task ':app:compileDebugKotlin'.",
    '> A failure occurred while executing a compiler step',
    '',
    '* Try:',
    '> Run with --stacktrace option to get the stack trace.',
    ...noise.slice(30),
    'java.lang.IllegalStateException: no such step',
    '',
    'BUILD FAILED in 41s',
  ];
  const out = failLines(lines);
  assert.ok(out.length <= 12, out.join('\n'));
  assert.deepEqual(out.slice(0, 5), [
    'FAILURE: Build failed with an exception.',
    '* What went wrong:',
    "Execution failed for task ':app:compileDebugKotlin'.",
    '> A failure occurred while executing a compiler step',
    'java.lang.IllegalStateException: no such step',
  ]);
  assert.equal(out.at(-1), 'BUILD FAILED in 41s', 'then the last lines');
  assert.ok(!out.includes('* Try:'));
  // short output that fits is shown in its own order
  assert.deepEqual(failLines(['a', '', 'Error: b', 'c']), ['a', 'Error: b', 'c']);
});

test('E5: the app run gets the Java PC setup finds (Android Studio\'s own) as JAVA_HOME; one JAVA_HOME names already is kept', { skip: SKIP }, async (t) => {
  for (const [env, found, want] of [
    [{}, '/opt/android-studio/jbr', 'JAVA_HOME=/opt/android-studio/jbr'],
    [{ JAVA_HOME: '/opt/jdk' }, '/opt/jdk', null],
    [{}, null, null],
  ]) {
    const f = fakes();
    const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, env: () => env, java: async () => found });
    await a.open(dir);
    f.em.state = 'ready';
    assert.ok(await wait(() => f.t.made.length === 1));
    const words = f.t.made[0].argv.filter((w) => /^JAVA_HOME=/.test(w));
    assert.deepEqual(words, want ? [want] : [], String(found));
    await a.stop(dir);
    a.close();
  }
});

test('E9: the app run keeps no Gradle daemon and no Kotlin daemon, the way the APK build does; his GRADLE_OPTS kept first', { skip: SKIP }, async (t) => {
  const { NO_DAEMON } = await import('../../src/preview/apk.mjs');
  const f = fakes();
  const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, env: () => ({ GRADLE_OPTS: '-Xmx2g' }) });
  t.after(() => a.close());
  await a.open(dir);
  f.em.state = 'ready';
  assert.ok(await wait(() => f.t.made.length === 1));
  assert.deepEqual(f.t.made[0].argv.filter((w) => /^GRADLE_OPTS=/.test(w)), [`GRADLE_OPTS=${['-Xmx2g', ...NO_DAEMON].join(' ')}`]);
});

test('the build runs at a lower priority (nice, its own word) on Linux and macOS where nice is, so the emulator stays responsive', { skip: SKIP }, async (t) => {
  for (const [platform, nice, want] of [
    ['linux', true, ['nice', '-n', '10', 'flutter', 'run', '-d', 'emulator-5554']],
    ['darwin', true, ['nice', '-n', '10', 'flutter', 'run', '-d', 'emulator-5554']],
    ['linux', false, ['flutter', 'run', '-d', 'emulator-5554']],
    ['win32', true, ['flutter', 'run', '-d', 'emulator-5554']],
  ]) {
    const f = fakes();
    const asked = [];
    const a = makeEmuApp({ java: async () => null, backend: f.backend, emulator: f.emulator, every: 10, platform, has: (c) => { asked.push(c); return nice; } });
    await a.open(dir);
    f.em.state = 'ready';
    assert.ok(await wait(() => f.t.made.length === 1));
    const argv = f.t.made[0].argv;
    assert.deepEqual(argv.slice(-want.length), want, `${platform} ${nice}`);
    if (want[0] !== 'nice') assert.ok(!argv.includes('nice'), `${platform} ${nice}`);
    assert.ok(argv.every((w) => !/^nice /.test(w)), 'never one shell string');
    if (platform === 'win32') assert.deepEqual(asked, [], 'not even looked for on Windows');
    assert.equal(a.view(dir).command, 'flutter run -d emulator-5554', 'the words shown stay the tool\'s');
    await a.stop(dir);
    a.close();
  }
});

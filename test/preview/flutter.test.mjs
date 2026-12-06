// A Flutter app on the Preview sheet (design B, section 8; ADDENDUM 2, part 4), against a REAL terminal backend (tmux,
// a socket of its own) and a made-up `flutter` program the test writes and puts first on PATH: the Web look starts with
// the design's command on the port the runner picked, Reload types R into it (the hot restart), Stop frees the port;
// "Make an APK" runs `flutter build apk --debug` as a job, shows its progress, copies the built file into Hoprig's own
// folder, says its size and time, and removes it with Stop or after its time. A real Flutter build is not run here
// (the suite has no mark for heavy tests): it is proven in the real look that follows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPorts } from './ownports.mjs';

const box = sandbox('preview-flutter');
// The made-up flutter: `run -d web-server … --web-port P` serves on P and counts the R keys it reads; `build apk
// --debug` prints Gradle-like lines and writes the APK where Flutter writes it (or ends with code 3 when told to).
const bin = path.join(box.root, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'flutter'), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const a = process.argv.slice(2);
// As the real tool: it keeps a folder of its own in the temp place (flutter_tools.*) and leaves it when ended from outside.
if (process.env.TMPDIR) {
  const t = path.join(process.env.TMPDIR, 'flutter_tools.made');
  fs.mkdirSync(t, { recursive: true });
  fs.writeFileSync(path.join(t, 'app.dill'), 'x'.repeat(1000));
}
if (a[0] === 'run') {
  const port = Number(a[a.indexOf('--web-port') + 1]);
  let restarts = 0;
  // As the real tool: it answers at once and builds for a while (BUILD_MS in the project, default 1500 ms); meanwhile
  // its main_module.bootstrap.js lists no module (a page loaded then never draws); the served line comes at the end.
  const buildMs = fs.existsSync('BUILD_MS') ? Number(fs.readFileSync('BUILD_MS', 'utf8')) : 1500;
  let built = false;
  // Pages of the app, as the real tool sees them (a real run on a server, 30 Nov 2026): a page that loaded while it built
  // got the empty module list and never starts (early); a page connects to the debug service when it runs (GET /connect
  // here), and the tool prints "Debug service listening" at the first. R with no page connected: "No client connected";
  // with an early page among the clients the tool ENDS on R (exit 1); else it restarts.
  let early = 0;
  let connected = 0;
  http.createServer((q, r) => {
    if (q.url === '/main_module.bootstrap.js') {
      if (!built) early += 1;
      r.writeHead(200, { 'content-type': 'application/javascript' });
      return r.end(built ? 'var scripts = [\\n {\\n  "src": "packages/my_app/main.dart.lib.js"\\n }\\n];\\n' : 'var scripts = [];\\n');
    }
    if (q.url === '/connect') {
      connected += 1;
      if (connected === 1) console.log('Debug service listening on ws://127.0.0.1:1/abc=/ws');
    }
    r.end(JSON.stringify({ restarts, args: a, built, pid: process.pid, tmp: [process.env.TMPDIR, process.env.TMP, process.env.TEMP] }));
  }).listen(port, '127.0.0.1', () => {
    console.log('Launching lib/main.dart on Web Server in debug mode...');
    setTimeout(() => { built = true; console.log('lib/main.dart is being served at http://127.0.0.1:' + port); }, buildMs);
  });
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on('data', (d) => {
    if (!String(d).includes('R')) return;
    console.log('Performing hot restart...');
    if (!connected) return console.log('Recompile complete. No client connected.');
    if (early) {
      console.log('Hot restart failed: Hot restart failed in some clients: Error: Hot restart requested before application started.');
      process.exit(1);
    }
    restarts += 1;
    // SLOW_R in the project: the answer comes that many ms late (a long recompile).
    const slow = fs.existsSync('SLOW_R') ? Number(fs.readFileSync('SLOW_R', 'utf8')) : 0;
    setTimeout(() => console.log('Restarted application in 12ms.'), slow);
  });
} else if (a.join(' ') === 'build apk --debug') {
  console.log("Running Gradle task 'assembleDebug'...");
  fs.writeFileSync('GRADLE_OPTS.seen', String(process.env.GRADLE_OPTS));
  fs.writeFileSync('JAVA_HOME.seen', String(process.env.JAVA_HOME));
  // CHILD: like a Gradle daemon, it leaves a process running that it never waits for (same process group).
  if (fs.existsSync('CHILD')) {
    const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    c.unref();
    fs.writeFileSync('CHILD.pid', String(c.pid));
  }
  setTimeout(() => {
    if (fs.existsSync('FAIL')) { console.log('FAILURE: Build failed with an exception.'); process.exit(3); }
    const out = path.join('build', 'app', 'outputs', 'flutter-apk');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'app-debug.apk'), Buffer.alloc(3 * 1024 * 1024, 7));
    console.log('Built build/app/outputs/flutter-apk/app-debug.apk');
  }, 1200);
} else process.exit(2);
`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const { TmuxBackend } = await import('../../src/server/backends/tmux.mjs');
const { tmuxUsable } = await import('../../src/server/backends/index.mjs');
const { makeRunner, idOf } = await import('../../src/preview/runner.mjs');
const { previewAdapter } = await import('../../src/preview/adapter.mjs');
const { answers } = await import('../../src/preview/port.mjs');
const { APK_MAX, BUILT, KEEP_HOURS, apkDir, apkName, makeApk, progressLine, sizeText } = await import('../../src/preview/apk.mjs');
const { store, tempDir, tempRoot } = await import('../../src/preview/store.mjs');

const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';
const backend = new TmuxBackend({ socket: `hoprig-flutter-${process.pid}` });
test.after(async () => {
  await backend.killServer().catch(() => {});
  box.cleanup();
});

let n = 0;
/** The smallest Flutter app as the detector knows one: a pubspec with a flutter section; android/ when it builds an APK. */
function app({ android = true } = {}) {
  const dir = path.join(box.workspace, `my app ${n++}`);
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: my_app\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n');
  fs.writeFileSync(path.join(dir, 'lib', 'main.dart'), 'void main() {}\n');
  if (android) fs.mkdirSync(path.join(dir, 'android'));
  return fs.realpathSync(dir);
}
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};
const getJson = (port, p = '/') => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(JSON.parse(b))); }).on('error', rej));

test('the Web look: the design\'s web-server command on the picked port, Reload is R to the app, Stop frees the port', { skip }, async () => {
  const dir = app();
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  const ad = previewAdapter(r);
  await assert.rejects(() => ad.reload(dir), (e) => e.status === 409, 'nothing runs: nothing to reload');
  const v = await r.start({ dir });
  assert.equal(v.kind, 'flutter');
  assert.equal(v.state, 'starting');
  assert.match(v.text, /^flutter run -d web-server --web-hostname 127\.0\.0\.1 --web-port \d+$/);
  await until(() => r.get(v.id).state === 'running');
  assert.equal((await getJson(v.port)).built, true, 'Ready only once the app is built');
  assert.equal(ad.state(dir).appKind, 'flutter', 'the sheet learns it is a Flutter app: Reload and Open at phone size');
  const seen = await getJson(v.port);
  assert.equal(seen.args[seen.args.indexOf('--web-port') + 1], String(v.port), 'the port the runner picked');
  assert.equal(seen.restarts, 0);
  // No page of the app has connected yet: nothing is typed (R would do nothing, or end the tool); the Reload is
  // remembered and sent the moment a page of the app connects. Never "done" before the tool says so.
  const early = await ad.reload(dir);
  assert.equal(early.reloaded, 'waiting');
  assert.equal(early.restart.state, 'waiting');
  assert.equal((await getJson(v.port)).restarts, 0, 'nothing typed yet');
  await getJson(v.port, '/connect'); // a page of the app runs
  await until(() => r.get(v.id).restart && r.get(v.id).restart.state === 'done', 10000);
  assert.equal((await getJson(v.port)).restarts, 1, 'the remembered Reload was sent when the app connected');
  assert.equal(r.get(v.id).connected, true);
  assert.equal((await ad.reload(dir)).reloaded, 'restart', 'answered when the tool says it restarted');
  assert.equal((await getJson(v.port)).restarts, 2);
  assert.equal((await r.reload(v.id)).reloaded, 'restart');
  assert.equal((await getJson(v.port)).restarts, 3);
  assert.ok(store.measured().web && store.measured().web.readyS >= 0, 'its start time is measured for the Device list');
  const s = await r.stop(v.id);
  assert.equal(s.freed, true);
  assert.equal(await answers(v.port), false, 'the port is free');
  await assert.rejects(() => r.reload(v.id), (e) => e.status === 409 && e.details.code === 'not-running');
});

test('every run has a temp folder of its own under Hoprig: Stop removes it; a dead preview\'s leftover goes at start-up', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'BUILD_MS'), '300');
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  const v = await r.start({ dir });
  await until(() => r.get(v.id).state === 'running', 20000);
  const seen = await getJson(v.port);
  assert.deepEqual(seen.tmp, [tempDir(v.id), tempDir(v.id), tempDir(v.id)], 'TMPDIR, TMP and TEMP: its own folder');
  const left = path.join(tempDir(v.id), 'flutter_tools.made', 'app.dill');
  assert.equal(fs.existsSync(left), true, 'the tool wrote into it');
  await r.stop(v.id);
  assert.equal(fs.existsSync(tempDir(v.id)), false, 'Stop removes it with what the tool left');
  // A crash's leftovers: a folder of a preview that is not running, and one of an APK build that is not running.
  const dead = tempDir('0123456789ab');
  const deadApk = tempDir('apk-0123456789ab');
  for (const d of [dead, deadApk]) {
    fs.mkdirSync(path.join(d, 'flutter_tools.old'), { recursive: true });
    fs.writeFileSync(path.join(d, 'flutter_tools.old', 'app.dill'), 'x');
  }
  const stranger = path.join(tempRoot(), '..', 'not-a-temp-folder');
  fs.mkdirSync(stranger, { recursive: true });
  // A running preview keeps its folder through the sweep.
  const dir2 = app();
  fs.writeFileSync(path.join(dir2, 'BUILD_MS'), '300');
  const v2 = await r.start({ dir: dir2 });
  await until(() => r.get(v2.id).state === 'running', 20000);
  const again = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  await again.restore();
  assert.equal(fs.existsSync(dead), false, 'the dead preview\'s folder is gone at start-up');
  assert.equal(fs.existsSync(tempDir(v2.id)), true, 'the running one keeps its folder');
  const a = makeApk({ backend, java: async () => null });
  a.begin();
  a.close();
  assert.equal(fs.existsSync(deadApk), false, 'a dead APK build\'s folder is gone at start-up');
  assert.equal(fs.existsSync(stranger), true, 'nothing outside its temp folders is touched');
  r.close();
  await again.stop(v2.id);
  assert.equal(fs.existsSync(tempDir(v2.id)), false);
});

test('Ready means drawn: while the app builds its port answers, yet it stays Starting; the time to the true Ready is measured', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'BUILD_MS'), '2500');
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  const ad = previewAdapter(r);
  const v = await r.start({ dir });
  await until(() => answers(v.port), 15000);
  assert.equal((await getJson(v.port)).built, false, 'the port answers while it still builds');
  await new Promise((res) => setTimeout(res, 600));
  assert.equal(r.get(v.id).state, 'starting', 'an answering port is not Ready for a Flutter app');
  const st = ad.state(dir);
  assert.equal(st.state, 'starting');
  assert.ok(Number.isInteger(st.seconds) && st.seconds >= 0, 'the sheet gets the seconds so far');
  await until(() => r.get(v.id).state === 'running', 20000);
  assert.equal((await getJson(v.port)).built, true);
  assert.ok(store.measured().web.readyS >= 2, `measured to the true Ready, not the first answer: ${store.measured().web.readyS}`);
  assert.equal(ad.state(dir).about, undefined, 'no estimate once it runs');
  await r.stop(v.id);
});

test('a page loaded while it built makes the tool end on Reload: the preview is started again once, never ended', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'BUILD_MS'), '1200');
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  const ad = previewAdapter(r);
  const endedViews = [];
  r.onEnd((x) => endedViews.push(x));
  const v = await r.start({ dir });
  await until(() => answers(v.port), 15000);
  assert.equal(await (await fetch(`http://127.0.0.1:${v.port}/main_module.bootstrap.js`)).text(), 'var scripts = [];\n', 'an early tab: the empty module list');
  await until(() => r.get(v.id).state === 'running', 20000);
  const firstPid = (await getJson(v.port)).pid;
  await getJson(v.port, '/connect');
  await until(() => r.get(v.id).connected, 10000);
  const out = await ad.reload(dir);
  assert.equal(out.reloaded, 'again', 'the tool ended on the restart');
  await until(() => r.get(v.id).state === 'starting' || (r.get(v.id).state === 'running' && r.get(v.id).again), 10000);
  assert.equal(r.get(v.id).again, true);
  assert.equal(ad.state(dir).again, true, 'the sheet says "The app was started again."');
  await until(() => r.get(v.id).state === 'running', 20000);
  assert.equal(r.get(v.id).port, v.port, 'the same port, so the same address');
  assert.notEqual((await getJson(v.port)).pid, firstPid, 'a new run of the tool');
  assert.deepEqual(endedViews, [], 'it never stopped: the proxy keeps its sign-in');
  assert.equal((await ad.reload(dir)).reloaded, 'waiting', 'the new run has no page connected yet: remembered');
  assert.equal(r.get(v.id).again, true);
  await getJson(v.port, '/connect');
  await until(() => r.get(v.id).restart && r.get(v.id).restart.state === 'done', 10000);
  assert.equal((await ad.reload(dir)).reloaded, 'restart');
  assert.equal(r.get(v.id).again, false, 'the line goes with the next Reload');
  await r.stop(v.id);
});

test('Reload pressed, then Stop before the tool answers: the press says stopped, never started again', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'BUILD_MS'), '300');
  fs.writeFileSync(path.join(dir, 'SLOW_R'), '4000');
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  const v = await r.start({ dir });
  await until(() => r.get(v.id).state === 'running', 20000);
  await getJson(v.port, '/connect');
  await until(() => r.get(v.id).connected, 10000);
  const pressed = r.reload(v.id).then((x) => ({ ok: x }), (e) => ({ e }));
  await until(() => r.get(v.id).restart && r.get(v.id).restart.state === 'restarting', 5000);
  await new Promise((res) => setTimeout(res, 800));
  const s = await r.stop(v.id);
  assert.equal(s.state, 'stopped');
  const out = await pressed;
  assert.equal(out.ok && out.ok.reloaded, undefined, `no answer of a run: ${JSON.stringify(out.ok && out.ok.reloaded)}`);
  assert.equal(out.e.status, 409);
  assert.equal(out.e.details.code, 'not-running');
  assert.equal(out.e.message, 'The preview was stopped.');
});

test('a remembered Reload that no page of the app takes up in time says so plainly, never Restarted', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'BUILD_MS'), '300');
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60, pendingMs: 900 });
  const v = await r.start({ dir });
  await until(() => r.get(v.id).state === 'running', 20000);
  const out = await r.reload(v.id);
  assert.equal(out.reloaded, 'waiting');
  const at = out.restart.at;
  const failed = await until(() => (r.get(v.id).restart.state === 'failed' ? r.get(v.id).restart : null), 10000);
  assert.equal(failed.why, 'no-app');
  assert.equal(failed.at, at, 'the same press');
  assert.equal((await getJson(v.port)).restarts, 0, 'nothing was restarted');
  assert.equal(r.get(v.id).state, 'running', 'the preview runs on');
  // An app that connects after the bound gets no late restart of an old press.
  await getJson(v.port, '/connect');
  await until(() => r.get(v.id).connected, 10000);
  await new Promise((res) => setTimeout(res, 500));
  assert.equal((await getJson(v.port)).restarts, 0);
  assert.equal(r.get(v.id).restart.state, 'failed');
  await r.stop(v.id);
});

test('Reload is refused for a website: a website reloads in the browser', { skip }, async () => {
  const dir = path.join(box.workspace, 'site');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'server.js'), "require('node:http').createServer((q, r) => r.end('ok')).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('Local: http://localhost:' + process.env.PORT + '/'));\n");
  store.setCommand(fs.realpathSync(dir), { run: [process.execPath, 'server.js'], port: 'auto' });
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  const v = await r.start({ dir: fs.realpathSync(dir) });
  await until(() => r.get(v.id).state === 'running');
  await assert.rejects(() => r.reload(v.id), (e) => e.status === 409 && e.details.code === 'not-flutter');
  assert.equal(previewAdapter(r).state(fs.realpathSync(dir)).reload, 'page', 'the sheet learns what Reload means for its kind');
  await r.stop(v.id);
});

test('what Reload means, kind by kind: the hot restart for a Flutter app, the page loaded again for every other kind', async () => {
  const { reloadRule } = await import('../../src/preview/adapter.mjs');
  assert.deepEqual(reloadRule('flutter'), { how: 'restart', busy: 'Restarting…', done: 'Restarted' });
  for (const k of ['vite', 'next', 'nuxt', 'astro', 'angular', 'gatsby', 'react-scripts', 'laravel', 'django', 'static', 'script', 'custom', null]) {
    assert.deepEqual(reloadRule(k), { how: 'page', busy: null, done: 'Reloaded' }, String(k));
  }
});

test('Make an APK: a job with live progress, then its size, time and link; the file is Hoprig\'s own copy; Stop removes it', { skip }, async () => {
  const dir = app();
  const id = idOf(dir);
  const told = [];
  const a = makeApk({ backend, java: async () => null, every: 100, madeShell: (chat, name) => told.push([chat, name]) });
  assert.deepEqual(a.view(dir), { state: 'none' });
  const v = await a.start(dir, { chat: 'c1' });
  assert.equal(v.state, 'building');
  assert.equal(v.command, 'flutter build apk --debug');
  assert.equal(told.length, 1, 'the chat is told its terminal (archiving the chat ends the build)');
  assert.match(told[0][1], /^apk-/);
  assert.equal((await a.start(dir)).state, 'building', 'a second press shows the build that runs');
  assert.equal((await backend.list()).filter((t) => t.session.startsWith('apk-')).length, 1, 'never started twice');
  await until(() => a.view(dir).line === "Running Gradle task 'assembleDebug'...", 10000);
  const ready = await until(() => (a.view(dir).state === 'ready' ? a.view(dir) : null), 20000);
  assert.equal(ready.name, apkName(dir));
  assert.match(ready.name, /^my-app-\d+-debug\.apk$/);
  assert.equal(ready.size, 3 * 1024 * 1024);
  assert.equal(ready.sizeText, '3.0 MB');
  assert.ok(ready.seconds >= 1);
  assert.equal(ready.url, `/api/preview/apk/${id}/${ready.name}`);
  const f = a.file(id);
  assert.equal(f.path, path.join(apkDir(), id, ready.name));
  assert.ok(!f.path.startsWith(dir), 'served from Hoprig\'s own folder, not the project\'s build folder');
  assert.equal(fs.statSync(f.path).size, f.size);
  assert.equal(store.measured().phone.readyS, ready.seconds, 'the build time is measured for the Device list');
  assert.equal((await backend.list()).filter((t) => t.session.startsWith('apk-')).length, 0, 'its terminal is closed when done');
  assert.equal(fs.existsSync(tempDir(`apk-${id}`)), false, 'the build\'s own temp folder goes with its end');
  assert.equal(fs.readFileSync(path.join(dir, 'GRADLE_OPTS.seen'), 'utf8'), '-Dorg.gradle.daemon=false -Dkotlin.compiler.execution.strategy=in-process', 'no Gradle or Kotlin daemon outlives the build');
  assert.equal(a.file('../etc'), null);
  assert.equal(a.file('0123456789ab'), null);
  const s = await a.stop(dir);
  assert.deepEqual(s, { state: 'none' });
  assert.equal(fs.existsSync(path.join(apkDir(), id)), false, 'Stop removes the file');
  assert.equal(a.file(id), null);
});

test('E5: the APK build gets the Java PC setup finds as JAVA_HOME, as the emulator app run does; one JAVA_HOME names is kept', { skip }, async () => {
  const noJava = () => {
    const e = { ...process.env };
    delete e.JAVA_HOME;
    return e;
  };
  for (const [env, found, want] of [
    [noJava, '/made-up/android-studio/jbr', 'JAVA_HOME=/made-up/android-studio/jbr'],
    [() => ({ ...noJava(), JAVA_HOME: '/made-up/jdk' }), '/made-up/jdk', null],
    [noJava, null, null],
  ]) {
    const dir = app();
    const made = [];
    const seen = {
      list: () => backend.list(),
      kill: (n) => backend.kill(n),
      capture: (t, l) => backend.capture(t, l),
      create: (o) => {
        made.push(o);
        return backend.create(o);
      },
    };
    const a = makeApk({ backend: seen, every: 100, env, java: async () => found });
    await a.start(dir);
    assert.deepEqual(made[0].argv.filter((w) => /^JAVA_HOME=/.test(w)), want ? [want] : [], String(found));
    if (want) {
      await until(() => a.view(dir).state === 'ready', 20000);
      assert.equal(fs.readFileSync(path.join(dir, 'JAVA_HOME.seen'), 'utf8'), found, 'the build itself gets it');
    }
    await a.stop(dir);
  }
});

test('a build that fails says its exit code and its last lines; a project that does not build for Android is refused', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'FAIL'), '');
  const a = makeApk({ backend, java: async () => null, every: 100 });
  await a.start(dir);
  const v = await until(() => (a.view(dir).state === 'failed' ? a.view(dir) : null), 20000);
  assert.equal(v.why, 'The APK did not build: exit code 3.');
  assert.ok(v.tail.some((l) => l.includes('FAILURE: Build failed')), 'its last lines');
  assert.ok(!v.tail.some((l) => l.includes('[preview ended')), 'our own end line is not shown');
  const web = app({ android: false });
  await assert.rejects(() => a.start(web), (e) => e.status === 409 && e.details.code === 'not-android');
  await a.stop(dir);
});

test('a build that does not end in time is ended, and says so', { skip }, async () => {
  const dir = app();
  const sleeper = path.join(box.root, 'sleeper.js');
  fs.writeFileSync(sleeper, 'setTimeout(() => {}, 60000);\n');
  const a = makeApk({ backend, java: async () => null, every: 100, buildMinutes: 0.01, find: () => [process.execPath, sleeper] });
  await a.start(dir);
  const v = await until(() => (a.view(dir).state === 'failed' ? a.view(dir) : null), 15000);
  assert.equal(v.why, 'The APK build did not end within 0.01 minutes.');
  assert.equal((await backend.list()).filter((t) => t.session.startsWith(`apk-${idOf(dir).slice(0, 6)}`)).length, 0, 'its terminal is ended');
});

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('nothing left running: a child the build leaves behind ends with the build, and with Stop', { skip }, async () => {
  const dir = app();
  fs.writeFileSync(path.join(dir, 'CHILD'), '');
  const a = makeApk({ backend, java: async () => null, every: 100 });
  await a.start(dir);
  await until(() => a.view(dir).state === 'ready', 20000);
  const pid = Number(fs.readFileSync(path.join(dir, 'CHILD.pid'), 'utf8'));
  await until(() => !alive(pid), 5000).catch(() => assert.fail(`the child ${pid} of the finished build is still running`));
  // Stop while it builds: the build and the child it left end together.
  const dir2 = app();
  fs.writeFileSync(path.join(dir2, 'CHILD'), '');
  fs.writeFileSync(path.join(dir2, 'FAIL'), ''); // ends with code 3 after 1.2 s: the child is there before
  const sleeper = path.join(box.root, 'leaver.js');
  fs.writeFileSync(sleeper, "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); c.unref(); require('node:fs').writeFileSync('LEFT.pid', String(c.pid)); setInterval(() => {}, 1000);\n");
  const b = makeApk({ backend, java: async () => null, every: 100, find: () => [process.execPath, sleeper] });
  await b.start(dir2);
  const left = Number(await until(() => (fs.existsSync(path.join(dir2, 'LEFT.pid')) ? fs.readFileSync(path.join(dir2, 'LEFT.pid'), 'utf8') : null), 10000));
  assert.ok(alive(left));
  await b.stop(dir2);
  await until(() => !alive(left), 5000).catch(() => assert.fail(`the child ${left} is still running after Stop`));
});

test('a built APK is removed after its time: on a look, and by the sweep at the start', () => {
  let clock = 1_000_000;
  const dir = app();
  const id = idOf(dir);
  const put = () => {
    fs.mkdirSync(path.join(apkDir(), id), { recursive: true });
    fs.writeFileSync(path.join(apkDir(), id, 'x-debug.apk'), 'apk');
    fs.writeFileSync(path.join(apkDir(), id, 'apk.json'), JSON.stringify({ dir, name: 'x-debug.apk', size: 3, seconds: 9, at: clock }));
  };
  const a = makeApk({ backend: {}, now: () => clock });
  put();
  assert.equal(a.view(dir).state, 'ready');
  assert.equal(a.view(dir).until, clock + KEEP_HOURS * 3600_000);
  clock += KEEP_HOURS * 3600_000 + 1;
  assert.deepEqual(a.view(dir), { state: 'none' });
  assert.equal(fs.existsSync(path.join(apkDir(), id)), false);
  put();
  clock += KEEP_HOURS * 3600_000 + 1;
  a.begin();
  a.close();
  assert.equal(fs.existsSync(path.join(apkDir(), id)), false, 'the sweep removed it');
});

test('the small words: size, file name, progress line; the built path is Flutter\'s own', () => {
  assert.equal(sizeText(980 * 1024), '980 KB');
  assert.equal(sizeText(150 * 1024 * 1024), '150.0 MB');
  assert.equal(sizeText(2 * 1024 ** 3), '2.0 GB');
  assert.ok(APK_MAX >= 1024 ** 3);
  assert.equal(apkName('/w/My Shop App'), 'My-Shop-App-debug.apk');
  assert.equal(apkName('/w/..'), 'app-debug.apk');
  assert.equal(apkName('/w/दुकान'), 'app-debug.apk');
  assert.equal(progressLine(['$ flutter build apk --debug', "\x1b[1mRunning Gradle task 'assembleDebug'...\x1b[0m   ⠋", '']), "Running Gradle task 'assembleDebug'...");
  assert.equal(progressLine(['', '   ']), '');
  assert.equal(BUILT, path.join('build', 'app', 'outputs', 'flutter-apk', 'app-debug.apk'));
});

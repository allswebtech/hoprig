// The iPhone look (src/ios/look.mjs): the entry file it writes, only on his press, into .dart_tool/hoprig; the start
// words it adds to a Flutter app's web version; the device row that says the file before he presses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const L = await import('../../src/ios/look.mjs');
const { detect } = await import('../../src/preview/detect.mjs');
const D = await import('../../src/preview/devices.mjs');
const { readProject } = await import('../../src/preview/deviceprobe.mjs');

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function app({ main = 'void main() => runApp(const App());\n', name = 'shop_app', ignore = '.dart_tool/\nbuild/\n', ios = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ioslook-'));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), `name: ${name}\ndescription: x\nflutter:\n  uses-material-design: true\n`);
  fs.mkdirSync(path.join(dir, 'lib'));
  if (main !== null) fs.writeFileSync(path.join(dir, 'lib', 'main.dart'), main);
  for (const p of ['web', 'android', ...(ios ? ['ios'] : [])]) fs.mkdirSync(path.join(dir, p));
  if (ignore !== null) fs.writeFileSync(path.join(dir, '.gitignore'), ignore);
  return dir;
}

test('the entry file sets the iOS target platform, then runs the app\'s own main', () => {
  const t = L.entryText('shop_app');
  assert.match(t, /^import 'package:flutter\/foundation\.dart';$/m);
  assert.match(t, /^import 'package:shop_app\/main\.dart' as app;$/m);
  assert.match(t, /debugDefaultTargetPlatformOverride = TargetPlatform\.iOS;\n {2}app\.main\(\);/);
  assert.match(t, /It is not a real iPhone/);
  assert.match(L.entryText('a', { args: true }), /app\.main\(const <String>\[\]\);/);
});

test('nothing is written until writeLook; then one file in .dart_tool/hoprig, the same text not rewritten', () => {
  const dir = app();
  const e = L.lookEntry(dir);
  assert.equal(e.rel, '.dart_tool/hoprig/iphone_look.dart');
  assert.equal(fs.existsSync(path.join(dir, '.dart_tool')), false, 'reading what would be written writes nothing');
  assert.deepEqual(L.lookArgs(dir), []);
  const w = L.writeLook(dir);
  assert.equal(w.file, path.join(dir, '.dart_tool', 'hoprig', 'iphone_look.dart'));
  assert.equal(fs.readFileSync(w.file, 'utf8'), e.text);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.dart_tool', 'hoprig')), ['iphone_look.dart'], 'no temporary file left');
  const before = fs.statSync(w.file).mtimeMs;
  L.writeLook(dir);
  assert.equal(fs.statSync(w.file).mtimeMs, before);
  assert.deepEqual(L.lookArgs(dir), ['-t', '.dart_tool/hoprig/iphone_look.dart']);
});

test('a main that takes the command line\'s words gets an empty list', () => {
  const dir = app({ main: 'Future<void> main(List<String> args) async {}\n' });
  assert.match(L.lookEntry(dir).text, /app\.main\(const <String>\[\]\);/);
});

test('no package name, no lib/main.dart, a linked .dart_tool: it says why and writes nothing', () => {
  assert.match(L.lookEntry(app({ name: 'Bad-Name' })).error, /no package name/);
  assert.match(L.lookEntry(app({ main: null })).error, /no lib\/main\.dart/);
  const dir = app();
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'ioslook-elsewhere-'));
  made.push(elsewhere);
  try {
    fs.symlinkSync(elsewhere, path.join(dir, '.dart_tool'), 'junction');
  } catch {
    return; // a Windows without the right to make a link: the rest is held on the other systems
  }
  assert.match(L.writeLook(dir).error, /is a link/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('.gitignore lines that leave .dart_tool out', () => {
  for (const t of ['.dart_tool/', '/.dart_tool/', '.dart_tool', 'build/\r\n.dart_tool/\r\n']) assert.equal(L.ignoredByGit(t), true, t);
  for (const t of ['', 'build/', '# .dart_tool/', '.dart_tool/x']) assert.equal(L.ignoredByGit(t), false, t);
});

test('the start words: the web version with -t and the entry file only for the iPhone look, and only once written', () => {
  const dir = app();
  const plain = detect(dir, 8500).argv;
  assert.deepEqual(detect(dir, 8500, { look: 'iphone' }).argv, plain, 'not written yet: the plain web version');
  L.writeLook(dir);
  assert.deepEqual(detect(dir, 8500).argv, plain, 'the Web look stays as it was');
  const d = detect(dir, 8500, { look: 'iphone' });
  assert.equal(d.kind, 'flutter');
  assert.deepEqual(d.argv, [...plain, '-t', '.dart_tool/hoprig/iphone_look.dart']);
});

const facts = (project, have = {}) => ({
  project: { kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: [], lookIgnored: true, ...project },
  computer: { os: 'linux', arch: 'x64', virt: true, kvm: 'ok', memFreeGB: 12, cpus: 8, load: 0.5, diskFreeGB: 80, hub: false },
  have: { flutter: true, node: true, sdk: true, emulator: true, image: true, adb: true, sdkmanager: true, avd: 'p', gradle: true, xcode: false, iosRuntime: false, java: true, ...have },
  phones: [], measured: {}, pick: null, opens: ['web', 'look', 'phone', 'android'],
});

test('the device row: listed for a Flutter app built for iPhone, says the file it writes, never Recommended by itself', () => {
  const d = D.chooseDevices(facts({}));
  const row = d.rows.find((r) => r.id === 'look');
  assert.equal(row.name, 'iPhone look');
  assert.equal(row.press, 'Open');
  assert.equal(row.recommended, false);
  assert.match(row.line, /the web version with iPhone widgets and scrolling, not a real iPhone/);
  assert.match(row.line, /Open writes \.dart_tool\/hoprig\/iphone_look\.dart into the app$/);
  assert.doesNotMatch(row.line, /git would see/);
  assert.match(D.chooseDevices(facts({ lookIgnored: false })).rows.find((r) => r.id === 'look').line, /does not leave \.dart_tool out, so git would see the file/);
  assert.equal(D.chooseDevices({ ...facts({}), pick: 'look' }).recommended, 'look', 'his last pick here');
});

test('no row for an app not built for iPhone, without a web version, or not Flutter; Flutter missing: set up', () => {
  const ids = (f) => [...D.chooseDevices(f).rows, ...D.chooseDevices(f).away].map((r) => r.id);
  assert.ok(!ids(facts({ platforms: { android: true, ios: false, web: true } })).includes('look'));
  assert.ok(!ids(facts({ platforms: { android: true, ios: true, web: false } })).includes('look'));
  assert.ok(!ids({ ...facts({ kind: 'expo' }), opens: [] }).includes('look'));
  const row = D.chooseDevices(facts({}, { flutter: false })).rows.find((r) => r.id === 'look');
  assert.equal(row.state, 'setup');
});

test('the probe reads whether the app\'s .gitignore leaves .dart_tool out', () => {
  assert.equal(readProject(app()).lookIgnored, true);
  assert.equal(readProject(app({ ignore: 'build/\n' })).lookIgnored, false);
  assert.equal(readProject(app({ ignore: null })).lookIgnored, false);
});

test('the runner starts the iPhone look when it is his pick for the project, and only then', async () => {
  const { makeRunner } = await import('../../src/preview/runner.mjs');
  const { store } = await import('../../src/preview/store.mjs');
  const dir = fs.realpathSync(app());
  L.writeLook(dir);
  const r = makeRunner({ backend: {} });
  assert.doesNotMatch(r.plan(dir).text, /iphone_look/);
  store.setPick(dir, 'look');
  assert.match(r.plan(dir).text, /-t \.dart_tool\/hoprig\/iphone_look\.dart$/);
  assert.equal(r.plan(dir).kind, 'flutter');
  store.setPick(dir, 'web');
  assert.doesNotMatch(r.plan(dir).text, /iphone_look/);
});

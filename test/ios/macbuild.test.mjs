// An iPhone build, test and publish on a Mac (src/ios/macbuild.mjs), on a made-up Mac (fakemac.mjs): this Mac builds in
// the folder; a linked Mac gets the last commit as a git bundle over its link; the test boots the simulator and keeps
// two pictures; the publish signs with the API key only (no Apple ID anywhere), in a keychain of the run's own that
// is gone afterwards with the person's own keychains back, then hands the .ipa to the store part's upload. git is the
// real one, on a repository of the test's own; nothing else real runs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SCREEN, UDID, fakeMac } from './fakemac.mjs';

// A config folder of its own: the run's one is shared with the other files of hoprig ios, which keep a key there too.
process.env.HOPRIG_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'iosmac-config-'));
const B = await import('../../src/ios/macbuild.mjs');
const S = await import('../../src/ios/signing.mjs');
const K = await import('../../src/store/keys.mjs');
const { listRuns, runDir } = await import('../../src/ios/runs.mjs');
const { makeSimulator } = await import('../../src/ios/simulator.mjs');

const made = [];
test.after(() => [...made, process.env.HOPRIG_CONFIG_DIR].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const git = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'ignore' });
function app({ commit = true, integration = false, appId = null } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'iosmac-')));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
  if (appId) {
    fs.mkdirSync(path.join(dir, 'store'));
    fs.writeFileSync(path.join(dir, 'store', 'store.json'), JSON.stringify({ ios: { appId } }));
  }
  for (const d of ['lib', 'ios', ...(integration ? ['integration_test'] : [])]) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'lib', 'main.dart'), 'void main() {}\n');
  if (commit) {
    git(dir, 'init', '-q');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'first');
  }
  return dir;
}
function giveKey() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ioskey-')), 'AuthKey_ABCDE12345.p8');
  made.push(path.dirname(f));
  fs.writeFileSync(f, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  assert.deepEqual(S.saveKey({ from: f, issuerId: '0123abcd-0123-4abc-8def-0123456789ab' }), { keyId: 'ABCDE12345' });
}
const io = (o = {}) => ({ wait: async () => {}, ...o });

test('build on this Mac: in the folder itself, Flutter\'s unsigned build, kept as a run', async () => {
  const dir = app();
  const m = fakeMac();
  const r = await B.macRun(dir, { job: 'build', mac: m.mac }, io());
  assert.equal(r.conclusion, 'success', r.why);
  assert.equal(r.runner, 'this Mac');
  assert.deepEqual(m.calls.map((c) => [c.argv.join(' '), c.cwd]).slice(-1), [['flutter build ios --release --no-codesign', dir]]);
  assert.equal(listRuns(dir)[0].id, r.id);
});

test('a linked Mac gets the last commit as a bundle over its link, into a folder of its own there', async () => {
  const dir = app();
  const m = fakeMac({ remote: true });
  m.state.sh = '/Users/me/.cache/hoprig-ios/abc';
  const r = await B.macRun(dir, { job: 'build', mac: m.mac }, io());
  assert.equal(r.conclusion, 'success', r.why);
  assert.equal(r.runner, 'MacBook');
  const send = m.calls.find((c) => c.argv[0] === 'sh' && /git fetch -q \.hoprig\.bundle HEAD/.test(c.argv[2]));
  assert.ok(send, m.lines().join('\n'));
  assert.match(send.argv[2], /^mkdir -p '\.cache\/hoprig-ios\/[0-9a-f]{16}' && cd /);
  assert.equal(m.state.stdin.at(-1).subarray(0, 16).toString(), '# v2 git bundle\n', 'a real git bundle went in');
  const build = m.calls.at(-1);
  assert.match(build.cwd, /^\.cache\/hoprig-ios\/[0-9a-f]{16}$/);
  // Nothing committed: refused with the reason, nothing sent.
  const bare = app({ commit: false });
  const n = fakeMac({ remote: true });
  const no = await B.macRun(bare, { job: 'build', mac: n.mac }, io());
  assert.equal(no.conclusion, 'failure');
  assert.match(no.why, /no commit yet: a linked Mac builds the last commit, so commit first/);
});

test('a linked Mac that ends before it reads the bundle: the bundle file is closed and its folder is gone', async () => {
  // Windows keeps a folder whose file is still open; every system would keep the open handle.
  let input = null;
  const mac = {
    remote: true, name: 'macbook', label: 'MacBook', target: 'me@mac.local',
    async run(argv, o = {}) {
      if (argv[0] === 'xcodebuild') return { ok: true, code: 0, out: Buffer.from('Xcode 27.2\n'), err: '', timedOut: false };
      if (argv[0] === 'sh') input = o.input; // never read: the Mac said no at once
      return { ok: false, code: 1, out: Buffer.alloc(0), err: 'mkdir: .cache/hoprig-ios: Permission denied', timedOut: false };
    },
  };
  const r = await B.macRun(app(), { job: 'build', mac }, io());
  assert.equal(r.conclusion, 'failure');
  assert.match(r.why, /^The app could not be put on MacBook: mkdir: \.cache\/hoprig-ios: Permission denied\.$/);
  assert.ok(input && typeof input.pipe === 'function', 'the bundle went as a stream');
  assert.equal(input.closed, true, 'the bundle file is closed');
  assert.equal(fs.existsSync(path.dirname(input.path)), false, 'its folder is gone');
});

test('no Xcode on the Mac: the run fails with the set-up step there', async () => {
  const m = fakeMac({ remote: true, xcode: null });
  const r = await B.macRun(app(), { job: 'build', mac: m.mac }, io());
  assert.equal(r.conclusion, 'failure');
  assert.equal(r.why, 'MacBook has no Xcode yet: Set up this computer there, its iPhone kit.');
});

test('test: the simulator boots, the app is built for it, installed, started, and two pictures are kept', async () => {
  const dir = app({ integration: true });
  const m = fakeMac();
  const r = await B.macRun(dir, { job: 'test', mac: m.mac }, io({ simulator: makeSimulator({ mac: m.mac }) }));
  assert.equal(r.conclusion, 'success', r.why);
  assert.deepEqual(r.files, ['start.png', 'later.png']);
  assert.ok(fs.readFileSync(path.join(runDir(dir, r.id), 'start.png')).equals(SCREEN));
  const l = m.lines();
  const order = ['flutter build ios --simulator --debug', `flutter test integration_test -d ${UDID}`, `xcrun simctl install ${UDID} ${dir}/build/ios/iphonesimulator/Runner.app`, `xcrun simctl launch ${UDID} com.example.shop`, `xcrun simctl shutdown ${UDID}`];
  let at = -1;
  for (const w of order) {
    const i = l.indexOf(w);
    assert.ok(i > at, `${w} in order\n${l.join('\n')}`);
    at = i;
  }
});

test('publish: the API key only, a keychain of the run\'s own, archive and export, the upload by the store part', async () => {
  giveKey();
  const dir = app({ appId: '1234567890' });
  const m = fakeMac({ remote: true });
  m.state.sh = '/Users/me/.cache/hoprig-ios/abc';
  m.state.ls = 'build/hoprig/export/Shop.ipa';
  m.state.cat = Buffer.from('PK made-up ipa');
  // The store part's own upload over the fake asc, which refuses an upload without --app as asc 7.21.2 does.
  const A = await import('../../src/store/asc.mjs');
  const rec = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iosmac-asc-')), 'release.json');
  made.push(path.dirname(rec));
  fs.copyFileSync(new URL('../store/fixtures/asc-7.21.2/release.json', import.meta.url), rec);
  const cmd = [process.execPath, fileURLToPath(new URL('../store/fakeasc.mjs', import.meta.url)), rec];
  const sent = [];
  const asc = (u) => (sent.push(u), A.uploadIpa(u, { cmd, configPath: path.join(path.dirname(rec), 'asc-none.json') }));
  const r = await B.macRun(dir, { job: 'signed', mac: m.mac, team: 'TEAM123456' }, io({ asc }));
  assert.equal(r.conclusion, 'success', `${r.why}\n${m.lines().join('\n')}`);
  assert.deepEqual(r.files, ['Shop.ipa']);
  assert.equal(fs.readFileSync(path.join(runDir(dir, r.id), 'Shop.ipa'), 'utf8'), 'PK made-up ipa', 'the .ipa fetched here');
  assert.equal(listRuns(dir)[0].upload.line, 'Uploaded build 45 to App Store Connect.');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].keyId, 'ABCDE12345');
  assert.equal(sent[0].appId, '1234567890', 'the app id of store/store.json');
  const calls = fs.readFileSync(`${rec}.log`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).args);
  assert.deepEqual(calls, [['publish', 'testflight', '--app', '1234567890', '--ipa', path.join(runDir(dir, r.id), 'Shop.ipa'), '--upload-only', '--wait', '--output', 'json']]);
  const [archive] = m.state.archives;
  const [exp] = m.state.exports;
  for (const w of [archive, exp]) {
    const s = w.join(' ');
    assert.match(s, /-allowProvisioningUpdates -authenticationKeyPath \/Users\/me\/\.cache\/hoprig-ios\/abc\/\.hoprig\/AuthKey_ABCDE12345\.p8 -authenticationKeyID ABCDE12345 -authenticationKeyIssuerID 0123abcd-0123-4abc-8def-0123456789ab/);
    assert.doesNotMatch(s, /apple-?id|username|password|-p /i, 'no Apple ID, no password on xcodebuild');
  }
  assert.ok(archive.includes('DEVELOPMENT_TEAM=TEAM123456'));
  assert.deepEqual(archive.slice(1, 5), ['-workspace', 'ios/Runner.xcworkspace', '-scheme', 'Runner']);
  // Flutter prepared it first; the export options say App Store Connect, automatic signing, the team.
  const l = m.lines();
  assert.ok(l.indexOf('flutter build ios --release --config-only') < l.findIndex((x) => x.startsWith('xcodebuild -workspace')));
  const opts = m.state.files.get('build/hoprig/ExportOptions.plist');
  assert.match(opts, /<key>method<\/key><string>app-store-connect<\/string>/);
  assert.match(opts, /<key>teamID<\/key><string>TEAM123456<\/string>/);
  // The key went in with its own input (never on a command line) and was removed after.
  assert.ok(l.some((x) => x.startsWith('sh -c umask 077 && mkdir -p .hoprig && cat > ')));
  assert.ok(!l.some((x) => x.includes('BEGIN PRIVATE')));
  assert.ok(l.includes('rm -f .hoprig/AuthKey_ABCDE12345.p8'));
  // The run's keychain: made, first and the default while it ran; then the person's own back, and it is gone.
  const kc = `hoprig-${r.id}.keychain-db`;
  assert.ok(l.some((x) => x.startsWith('security create-keychain -p ') && x.endsWith(kc)));
  assert.ok(l.includes(`security default-keychain -d user -s ${kc}`));
  assert.deepEqual(m.state.searchList, ['login.keychain-db']);
  assert.equal(m.state.defaultKc, 'login.keychain-db');
  assert.deepEqual(m.state.keychains, []);
  assert.ok(l.indexOf(`security delete-keychain ${kc}`) > l.findIndex((x) => x.startsWith('xcodebuild -exportArchive')));
});

test('publish that fails in the archive still gives the keychains back and removes the key', async () => {
  giveKey();
  const m = fakeMac({ remote: true, fail: { 'xcodebuild -workspace': { code: 65, err: 'error: No signing certificate "iOS Distribution" found' } } });
  m.state.sh = '/Users/me/x';
  const r = await B.macRun(app(), { job: 'signed', mac: m.mac }, io({ asc: async () => assert.fail('no upload') }));
  assert.equal(r.conclusion, 'failure');
  assert.match(r.why, /^The archive failed: error: No signing certificate/);
  assert.deepEqual([m.state.keychains, m.state.defaultKc], [[], 'login.keychain-db']);
  assert.ok(m.lines().some((x) => x.startsWith('rm -f .hoprig/AuthKey_')));
});

test('publish without a key: refused before anything is made', async () => {
  fs.rmSync(K.keysDir(), { recursive: true, force: true });
  const m = fakeMac();
  const r = await B.macRun(app(), { job: 'signed', mac: m.mac }, io());
  assert.equal(r.conclusion, 'failure');
  assert.match(r.why, /^No App Store Connect API key is given: hoprig ios key/);
  assert.ok(!m.lines().some((x) => x.startsWith('security')));
});

test('an Xcode project: its container and its shared scheme; the export options without a team when none is known', () => {
  const p = { kind: 'xcode', container: 'Shop.xcodeproj', schemes: ['Shop'] };
  const w = B.signedWords(p, { key: { keyId: 'ABCDE12345', issuerId: 'x' }, team: null, keyPath: '/k.p8' });
  assert.deepEqual(w.archive.slice(0, 5), ['xcodebuild', '-project', 'Shop.xcodeproj', '-scheme', 'Shop']);
  assert.ok(!w.archive.some((a) => a.startsWith('DEVELOPMENT_TEAM=')));
  assert.doesNotMatch(B.exportOptions(null), /teamID/);
  assert.deepEqual(B.buildWords(p).build.slice(-2), ['build', 'CODE_SIGNING_ALLOWED=NO']);
});

test('a run that stops on an error of no known kind ends its record with the error, never left running', async () => {
  // Before, the record stayed "running" and the iPhone block later said the dashboard had restarted while it ran.
  const dir = app();
  const mac = {
    remote: false, name: null, label: 'this Mac', target: null,
    async run(argv) {
      if (argv[0] === 'xcodebuild') return { ok: true, code: 0, out: Buffer.from('Xcode 27.2\n'), err: '', timedOut: false };
      throw new Error('the disk is full');
    },
  };
  await assert.rejects(B.macRun(dir, { job: 'build', mac }, io()), /the disk is full/);
  const rec = listRuns(dir)[0];
  assert.equal(rec.state, 'done');
  assert.equal(rec.conclusion, 'failure');
  assert.equal(rec.why, 'The run stopped: the disk is full');
});

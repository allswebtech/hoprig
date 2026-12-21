// The cloud route of `hoprig ios` against a made-up gh (fakegh.mjs): nothing is started on GitHub. A run is started
// only with his yes to the workflow file, found, watched step by step, its files fetched into Hoprig's state; a signed
// build sends the key to the secrets only with his yes and on gh's standard input, its artifact is deleted on GitHub
// once fetched, and its .ipa goes to the store part's upload through one function (a fake here).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SHELL_STANDINS } from '../seal.mjs';
import { fakeGh } from './fakegh.mjs';

const C = await import('../../src/ios/cloud.mjs');
const J = await import('../../src/ios/job.mjs');
const R = await import('../../src/ios/runs.mjs');
const S = await import('../../src/ios/signing.mjs');
const K = await import('../../src/store/keys.mjs');
const U = await import('../../src/ios/upload.mjs');
const P = await import('../../src/ios/project.mjs');
const W = await import('../../src/ios/workflow.mjs');
const { keyHeld } = await import('../../src/keywall.mjs');
const { configDir, stateDir } = await import('../../src/paths.mjs');

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tmp = (p) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  made.push(d);
  return d;
};
// A config folder of its own: the run's one is shared with cli.test.mjs, whose hoprig ios key gives another key.
process.env.HOPRIG_CONFIG_DIR = tmp('iosconfig-');
const TEAM = 'SHOPT' + 'EAM42';
function flutterApp({ workflow = true } = {}) {
  const dir = tmp('ioscloud-');
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
  for (const d of ['lib', 'web', 'ios/Runner.xcodeproj', '.git']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'lib', 'main.dart'), 'void main() {}\n');
  fs.writeFileSync(path.join(dir, 'ios', 'Runner.xcodeproj', 'project.pbxproj'), `\t\t\t\tDEVELOPMENT_TEAM = ${TEAM};\n\t\t\t\tDEVELOPMENT_TEAM = ${TEAM};\n`);
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/feature-cart\n');
  if (workflow) W.writeWorkflow(dir);
  return dir;
}
const io = (g, more = {}) => ({ gh: g.gh, sleep: async () => {}, every: 1, ...more });
const argsOf = (g, first, second) => g.calls.filter((c) => c.args[0] === first && c.args[1] === second).map((c) => c.args);
// A made-up App Store Connect key: a fresh EC key of this test, its ids written as joined strings.
const KEY_ID = 'ABCDE' + '12345';
const ISSUER = ['6b1e0c2a', '4d3f', '4a9b', '8c7d', '0e1f2a3b4c5d'].join('-');
function giveKey() {
  const p8 = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const f = path.join(tmp('ioskey-'), `AuthKey_${KEY_ID}.p8`);
  fs.writeFileSync(f, p8);
  assert.deepEqual(S.saveKey({ from: f, issuerId: ISSUER }), { keyId: KEY_ID });
  return p8;
}

test('the project: a Flutter app with ios/ and its one team id; a plain Xcode project by its container and shared schemes', () => {
  const f = P.iosProject(flutterApp());
  assert.equal(f.kind, 'flutter');
  assert.equal(f.team, TEAM);
  assert.equal(f.web, true);
  const x = tmp('iosxcode-');
  fs.mkdirSync(path.join(x, 'Shop.xcodeproj', 'xcshareddata', 'xcschemes'), { recursive: true });
  fs.writeFileSync(path.join(x, 'Shop.xcodeproj', 'xcshareddata', 'xcschemes', 'Shop.xcscheme'), '<Scheme/>');
  fs.writeFileSync(path.join(x, 'Shop.xcodeproj', 'project.pbxproj'), 'DEVELOPMENT_TEAM = "";\n');
  assert.deepEqual(P.iosProject(x), { kind: 'xcode', name: 'Shop', container: 'Shop.xcodeproj', schemes: ['Shop'], team: null, web: false });
  fs.mkdirSync(path.join(x, 'Shop.xcworkspace'));
  assert.equal(P.iosProject(x).container, 'Shop.xcworkspace', 'the workspace before the project');
  assert.deepEqual(P.iosProject(x).schemes, ['Shop'], 'a workspace\'s schemes may be in its project');
  const noIos = tmp('iosnone-');
  fs.writeFileSync(path.join(noIos, 'pubspec.yaml'), 'name: a\nflutter:\n');
  assert.match(P.iosProject(noIos).why, /not built for iPhone/);
  assert.equal(P.teamOf('DEVELOPMENT_TEAM = AAAAAAAAAA;\nDEVELOPMENT_TEAM = BBBBBBBBBB;'), null, 'two teams: none chosen');
});

test('the words of a start are checked: no value that begins with a dash or holds a line end, no unknown job', () => {
  assert.deepEqual(C.runFields({ job: 'test' }), ['-f', 'job=test', '-f', 'runner=xcode-27', '-f', 'kind=flutter']);
  assert.deepEqual(C.runFields({ job: 'build', runner: '["self-hosted","macOS"]' }).slice(2, 4), ['-f', 'runner=["self-hosted","macOS"]']);
  for (const bad of [{ job: 'deploy' }, { job: 'test', runner: '-oops' }, { job: 'test', runner: 'a\nb' }, { job: 'test', runner: '["ok", "-x"]' }, { job: 'test', kind: 'expo' }, { job: 'test', kind: 'xcode', container: 'Shop', scheme: 'Shop' }, { job: 'signed', team: 'nope' }]) {
    assert.throws(() => C.runFields(bad), (e) => e.code === 'bad-input', JSON.stringify(bad));
  }
  assert.deepEqual(C.runFields({ job: 'test', kind: 'xcode', container: 'Shop.xcworkspace', scheme: 'Shop App' }).slice(-4), ['-f', 'container=Shop.xcworkspace', '-f', 'scheme=Shop App']);
});

test('what gh says about the folder, with nothing of his account: not installed, not signed in, no repository, the workflow', async () => {
  const dir = flutterApp();
  assert.deepEqual(await C.ghFacts(dir, fakeGh({ installed: false })), { installed: false, signedIn: false, repo: null, onGitHub: false, detail: null });
  assert.equal((await C.ghFacts(dir, fakeGh({ signedIn: false }))).signedIn, false);
  assert.equal((await C.ghFacts(dir, fakeGh({ repo: null }))).detail, 'no git remotes found');
  assert.deepEqual(await C.ghFacts(dir, fakeGh()), { installed: true, signedIn: true, repo: { name: 'shop-owner/shop-app', visibility: 'public', defaultBranch: 'main' }, onGitHub: true, detail: null });
  assert.equal((await C.ghFacts(dir, fakeGh({ onGitHub: false }))).onGitHub, false);
});

test('without his yes no workflow is written; with it, the file is written and the next step is to push it', async () => {
  const dir = flutterApp({ workflow: false });
  const g = fakeGh({ onGitHub: false });
  await assert.rejects(() => J.begin(dir, { job: 'test' }, io(g)), (e) => e.code === 'ask-workflow' && /would write \.github\/workflows\/hoprig-ios\.yml/.test(e.message));
  assert.equal(W.workflowState(dir), 'none');
  await assert.rejects(() => J.begin(dir, { job: 'test', yes: { workflow: true } }, io(g)), (e) => e.code === 'push-workflow' && /commit and push it/.test(e.message));
  assert.equal(W.workflowState(dir), 'ours');
  assert.equal(argsOf(g, 'workflow', 'run').length, 0, 'nothing started');
});

test('a test run: started on his branch with the app\'s facts, watched, its pictures and video fetched into Hoprig\'s state', async () => {
  const dir = flutterApp();
  const g = fakeGh();
  const seen = [];
  const rec = await J.begin(dir, { job: 'test' }, io(g));
  assert.equal(rec.state, 'running');
  assert.equal(rec.ref, 'feature-cart', 'the branch he is on');
  assert.equal(rec.url, `https://github.com/shop-owner/shop-app/actions/runs/${rec.id}`);
  assert.deepEqual(argsOf(g, 'workflow', 'run')[0], ['workflow', 'run', 'hoprig-ios.yml', '-R', 'shop-owner/shop-app', '--ref', 'feature-cart', '-f', 'job=test', '-f', 'runner=xcode-27', '-f', 'kind=flutter', '-f', `team=${TEAM}`]);
  const end = await J.follow(dir, rec.id, io(g, { onStep: (v) => seen.push(v.step) }));
  assert.deepEqual(seen.filter(Boolean), ['Simulator', 'Tests', 'Pictures and a video']);
  assert.equal(end.state, 'done');
  assert.equal(end.conclusion, 'success');
  assert.deepEqual(end.files, ['result.json', 'screen-1.png', 'screen-2.png', 'test.log', 'video.mp4']);
  assert.deepEqual(argsOf(g, 'run', 'download')[0], ['run', 'download', String(rec.id), '-R', 'shop-owner/shop-app', '--name', 'hoprig-ios-test', '--dir', R.runDir(dir, rec.id)]);
  assert.equal(R.runDir(dir, rec.id), path.join(stateDir(), 'ios', R.keyOf(dir), String(rec.id)), 'in Hoprig\'s state folder');
  assert.equal(R.lastRun(dir).id, rec.id);
  assert.equal(argsOf(g, 'api', '-X').length, 0, 'a test run\'s artifact stays on GitHub for its days');
  // Only a file the run listed, inside its folder.
  assert.ok(R.runFile(dir, rec.id, 'screen-1.png'));
  for (const n of ['../runs.json', 'nope.png', '/etc/passwd', 'screen-1.png/..']) assert.equal(R.runFile(dir, rec.id, n), null, n);
});

test('a gh that prints no address: the one new run of the list is the run', async () => {
  const dir = flutterApp();
  const g = fakeGh({ printUrl: false });
  await J.begin(dir, { job: 'build' }, io(g));
  const second = await J.begin(dir, { job: 'build' }, io(g));
  assert.equal(second.id, g.runs[1].id);
});

test('a start GitHub refuses says so, with gh\'s own words apart; a failed run is done with its conclusion', async () => {
  const dir = flutterApp();
  await assert.rejects(() => J.begin(dir, { job: 'test' }, io(fakeGh({ startFails: 'HTTP 422: No ref found for: feature-cart' }))), (e) => e.code === 'not-started' && e.message === 'GitHub did not start the run.' && e.detail === 'HTTP 422: No ref found for: feature-cart');
  const g = fakeGh({ conclusion: 'failure' });
  const rec = await J.begin(dir, { job: 'test' }, io(g));
  assert.equal((await J.follow(dir, rec.id, io(g))).conclusion, 'failure');
});

test('the key: saved once in the store key folder, which the key guard holds; bad files and ids are refused', () => {
  const p8 = giveKey();
  const k = S.readKey();
  assert.equal(k.keyId, KEY_ID);
  assert.equal(k.issuerId, ISSUER);
  assert.equal(k.p8.trim(), p8.trim());
  assert.equal(k.file, path.join(configDir(), 'store', `AuthKey_${KEY_ID}.p8`), 'the one place of hoprig store');
  assert.equal(K.appleKey().keyId, KEY_ID, 'hoprig store reads the same key');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(k.file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(K.keysDir()).mode & 0o777, 0o700);
  }
  assert.ok(keyHeld({ tool: 'Read', input: { file_path: k.file } }), 'a session\'s Read of the key is held');
  assert.deepEqual(S.keyFacts(), { given: true, keyId: KEY_ID });
  const f = path.join(tmp('ioskeybad-'), 'notes.p8');
  fs.writeFileSync(f, 'hello\n');
  assert.match(S.saveKey({ from: f, keyId: KEY_ID, issuerId: ISSUER }).error, /not an App Store Connect key file/);
  assert.match(S.saveKey({ from: f, issuerId: ISSUER }).error, /key id is 10 capital letters/);
  assert.match(S.saveKey({ from: f, keyId: KEY_ID, issuerId: 'x' }).error, /issuer id/);
});

test('publish: the key goes to the secrets only with his yes, on gh\'s standard input, once; the artifact is deleted; the .ipa is handed to the upload', async () => {
  const p8 = giveKey();
  const dir = flutterApp();
  const g = fakeGh({ files: { 'Runner.ipa': 'made-up ipa', 'result.json': '{}' } });
  await assert.rejects(() => J.begin(dir, { job: 'signed' }, io(g)), (e) => e.code === 'ask-secrets' && /secrets of shop-owner\/shop-app on GitHub, a public repository,/.test(e.message)
    && /^Put your App Store Connect API key into the secrets of shop-owner\/shop-app on GitHub, a public repository\? \[y\/N\] $/.test(e.question));
  const own = fakeGh({ repo: { nameWithOwner: 'shop-owner/shop-app', visibility: 'PRIVATE', defaultBranchRef: { name: 'main' } } });
  await assert.rejects(() => J.begin(dir, { job: 'signed' }, io(own)), (e) => e.code === 'ask-secrets' && /, a private repository,/.test(e.message) && /a private repository\?/.test(e.question));
  const unsaid = fakeGh({ repo: { nameWithOwner: 'shop-owner/shop-app', defaultBranchRef: { name: 'main' } } });
  await assert.rejects(() => J.begin(dir, { job: 'signed' }, io(unsaid)), (e) => /a repository gh did not say is public or private/.test(e.question));
  assert.equal(argsOf(g, 'secret', 'set').length, 0);
  const rec = await J.begin(dir, { job: 'signed', yes: { secrets: true } }, io(g));
  const sets = g.calls.filter((c) => c.args[0] === 'secret');
  assert.deepEqual(sets.map((c) => c.args), [['secret', 'set', 'HOPRIG_ASC_KEY', '-R', 'shop-owner/shop-app'], ['secret', 'set', 'HOPRIG_ASC_KEY_ID', '-R', 'shop-owner/shop-app'], ['secret', 'set', 'HOPRIG_ASC_ISSUER_ID', '-R', 'shop-owner/shop-app']]);
  assert.deepEqual(sets.map((c) => c.input), [S.readKey().p8, KEY_ID, ISSUER]);
  assert.ok(g.calls.every((c) => !c.args.join(' ').includes(p8.trim().split('\n')[1])), 'the key is never on a command line');
  const uploads = [];
  const end = await J.follow(dir, rec.id, io(g, { asc: async (x) => (uploads.push(x), { ok: true, line: 'Uploaded build 7 to App Store Connect.' }) }));
  assert.deepEqual(argsOf(g, 'api', '-X'), [['api', '-X', 'DELETE', 'repos/shop-owner/shop-app/actions/artifacts/501']]);
  assert.equal(uploads.length, 1);
  assert.deepEqual(uploads[0], { ipa: path.join(R.runDir(dir, rec.id), 'Runner.ipa'), keyFile: S.readKey().file, keyId: KEY_ID, issuerId: ISSUER, appId: null });
  assert.deepEqual(end.upload, { ok: true, line: 'Uploaded build 7 to App Store Connect.' });
  // The same key to the same repository: not sent again.
  await J.begin(dir, { job: 'signed' }, io(g));
  assert.equal(g.calls.filter((c) => c.args[0] === 'secret').length, 3);
});

test('the upload through its one function: the store part when it is here, else it says so and keeps the build', async () => {
  const key = { file: '/k/key.p8', keyId: KEY_ID, issuerId: ISSUER };
  assert.deepEqual(await U.uploadIpa({ ipa: '/x/Runner.ipa', key }, { asc: async () => ({ ok: false, detail: 'x'.repeat(300) }) }), { ok: false, line: 'The upload to App Store Connect did not go through.', detail: 'x'.repeat(200) });
  const own = await U.uploadIpa({ ipa: '/x/Runner.ipa', key });
  if (!fs.existsSync(new URL('../../src/store/asc.mjs', import.meta.url))) assert.deepEqual(own, { ok: false, code: 'no-store', line: U.NO_STORE });
  // The store part is here: its own upload answers, and without the app's store/store.json it starts nothing.
  else assert.deepEqual([own.ok, own.code, /store\/store\.json \(ios\.appId\)/.test(own.line)], [false, undefined, true]);
});

test('publish reaches the store part: the app id from store/store.json, the .ipa and the key by its path go to asc publish testflight', async () => {
  const A = await import('../../src/store/asc.mjs');
  giveKey();
  const dir = flutterApp();
  fs.mkdirSync(path.join(dir, 'store'));
  fs.writeFileSync(path.join(dir, 'store', 'store.json'), JSON.stringify({ ios: { appId: '1234567890' } }));
  const rec = path.join(tmp('iosasc-'), 'release.json');
  fs.copyFileSync(new URL('../store/fixtures/asc-7.21.2/release.json', import.meta.url), rec);
  const cmd = [process.execPath, fileURLToPath(new URL('../store/fakeasc.mjs', import.meta.url)), rec];
  const g = fakeGh({ files: { 'Runner.ipa': 'made-up ipa', 'result.json': '{}' } });
  const run = await J.begin(dir, { job: 'signed', yes: { secrets: true } }, io(g));
  const end = await J.follow(dir, run.id, io(g, { asc: (x) => A.uploadIpa(x, { cmd, configPath: path.join(path.dirname(rec), 'asc-none.json') }) }));
  assert.deepEqual(end.upload, { ok: true, line: 'Uploaded build 45 to App Store Connect.' });
  const calls = fs.readFileSync(`${rec}.log`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(calls.map((c) => c.args), [['publish', 'testflight', '--app', '1234567890', '--ipa', path.join(R.runDir(dir, run.id), 'Runner.ipa'), '--upload-only', '--wait', '--output', 'json']]);
  assert.equal(calls[0].env.ASC_PRIVATE_KEY_PATH, S.readKey().file);
  assert.equal(calls[0].env.ASC_KEY_ID, KEY_ID);
});

test('the newest runs of a project stay, the folders of the older ones go', () => {
  const dir = flutterApp();
  for (let i = 1; i <= R.KEEP + 2; i += 1) {
    fs.mkdirSync(R.runDir(dir, i), { recursive: true });
    R.saveRun(dir, { id: i, job: 'test', state: 'done', files: [], secret: 'never kept' });
  }
  const runs = R.listRuns(dir);
  assert.equal(runs.length, R.KEEP);
  assert.equal(runs[0].id, R.KEEP + 2);
  assert.equal(fs.existsSync(R.runDir(dir, 1)), false);
  assert.equal(fs.existsSync(R.runDir(dir, 3)), true);
  assert.equal('secret' in runs[0], false, 'only the known fields');
});

test('the real gh is started by its name with an array of words, the secret on its standard input', { skip: SHELL_STANDINS.skip }, async () => {
  const root = tmp('iosghbin-');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(root, 'log');
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nfor a in "$@"; do printf '[%s]' "$a" >> "${log}"; done\necho >> "${log}"\ncat >> "${log}"\necho done\n`, { mode: 0o755 });
  // One PATH key: Windows names it Path, and a second key PATH beside it is not the one the seal and the start read.
  const [pathKey, was] = Object.entries(process.env).find(([k]) => k.toUpperCase() === 'PATH') || ['PATH', ''];
  const rest = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== pathKey));
  const env = { ...rest, PATH: `${bin}${path.delimiter}${was}` }; // seal: the stand-in gh comes first; the runner's PATH and its traps follow it
  const gh = C.ghRunner({ env });
  const r = await gh(['secret', 'set', 'HOPRIG_ASC_KEY', '-R', 'a/b'], { cwd: root, input: 'the; $(value)' });
  assert.equal(r.code, 0);
  assert.equal(fs.readFileSync(log, 'utf8'), '[secret][set][HOPRIG_ASC_KEY][-R][a/b]\nthe; $(value)');
  // On Windows the runner's own gh answers for a gh that is on no folder of PATH (tools/test-seal.cjs windowsTrap), so
  // a computer without gh is played there by the doctor's tests (fakegh.mjs), not here.
  if (process.platform === 'win32') return;
  const none = C.ghRunner({ env: { ...rest, PATH: root } }); // seal: a folder with no gh in it, to play a computer without gh
  assert.equal((await none(['--version'], { cwd: root })).code, 127);
});

test('the runs of a project are keyed by its real path: the folder named another way lists the same runs', () => {
  const dir = flutterApp({ workflow: false });
  const viaDots = `${dir}${path.sep}lib${path.sep}..`;
  R.saveRun(viaDots, { id: 9001, job: 'test', state: 'done' });
  assert.equal(R.projectRoot(viaDots), R.projectRoot(dir));
  assert.deepEqual(R.listRuns(dir).map((r) => r.id), [9001], 'a terminal and Preview list the same runs');
  // Windows: a drive letter typed in lower case is the same folder.
  if (process.platform === 'win32') assert.deepEqual(R.listRuns(dir[0].toLowerCase() + dir.slice(1)).map((r) => r.id), [9001]);
  const link = path.join(tmp('ioslink-'), 'shop');
  try {
    fs.symlinkSync(dir, link, 'junction');
  } catch {
    return; // a Windows without the right to make a link: the rest is held on the other systems
  }
  assert.deepEqual(R.listRuns(link).map((r) => r.id), [9001], 'a link to the folder');
});

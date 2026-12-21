// `hoprig ios` from a terminal (src/ios/cli.mjs) against a made-up gh (fakegh.mjs): the doctor's text, a test run that
// asks before it writes the workflow, the run's lines and its files, the key given once and never printed, the words
// that are refused. Nothing is started on GitHub.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fakeGh } from './fakegh.mjs';

const { main, USAGE } = await import('../../src/ios/cli.mjs');
const W = await import('../../src/ios/workflow.mjs');
const S = await import('../../src/ios/signing.mjs');

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function app() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ioscli-')));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
  for (const d of ['lib', 'web', 'ios']) fs.mkdirSync(path.join(dir, d));
  return dir;
}
async function run(args, o = {}) {
  const out = [];
  const err = [];
  // No Mac of this computer's own is ever asked: the Mac routes are the test's own (test/ios/cli-mac.test.mjs).
  const code = await main(args, { log: (s) => out.push(s), err: (s) => err.push(s), sleep: async () => {}, every: 1, macs: { facts: async () => ({ os: 'linux', xcode: null, macs: [] }) }, ...o });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('the doctor prints the routes, the next step and the cost, with nothing of his account', async () => {
  const dir = app();
  const r = await run(['doctor'], { cwd: dir, gh: fakeGh({ onGitHub: false }).gh, facts: { os: 'linux', flutter: true } });
  assert.equal(r.code, 0);
  assert.match(r.out, /^iPhone, for ioscli-/);
  assert.match(r.out, /iPhone look {3}ready/);
  assert.match(r.out, /GitHub's Mac {2}missing: the workflow is not in the app yet/);
  assert.match(r.out, /Cost: free\./);
  assert.doesNotMatch(r.out, /account|token|logged/i);
});

test('test: without --yes and no terminal it says what it would write and stops; with --yes it writes, then asks for the push', async () => {
  const dir = app();
  const g = fakeGh({ onGitHub: false });
  const no = await run(['test'], { cwd: dir, gh: g.gh, ask: null });
  assert.equal(no.code, 1);
  assert.match(no.err, /would write \.github\/workflows\/hoprig-ios\.yml into the app; say yes first\. \(or run it again with --yes\)/);
  assert.equal(W.workflowState(dir), 'none');
  const asked = [];
  const yes = await run(['test'], { cwd: dir, gh: g.gh, ask: async (q) => (asked.push(q), true) });
  assert.match(asked[0], /^Write \.github\/workflows\/hoprig-ios\.yml into this app\?/);
  assert.equal(W.workflowState(dir), 'ours');
  assert.equal(yes.code, 1);
  assert.match(yes.err, /commit and push it, then start again/);
});

test('test on GitHub\'s Mac: started, its steps, done, where its files are, and that Preview shows them', async () => {
  const dir = app();
  W.writeWorkflow(dir);
  const r = await run(['test', '--runner', 'macos-26'], { cwd: dir, gh: fakeGh().gh });
  assert.equal(r.code, 0, r.err);
  const lines = r.out.split('\n');
  assert.match(lines[0], /^Started on GitHub's Mac \(macos-26, branch main\): https:\/\/github\.com\/shop-owner\/shop-app\/actions\/runs\/\d+$/);
  assert.deepEqual(lines.slice(1, 4), ['  Simulator', '  Tests', '  Pictures and a video']);
  assert.equal(lines[4], 'Done: it went through.');
  assert.match(lines[5], /^Files in .+: result\.json, screen-1\.png, screen-2\.png, test\.log, video\.mp4$/);
  assert.equal(lines[6], 'The pictures and the video show in Preview, in the iPhone block of this project.');
  const runs = await run(['runs'], { cwd: dir });
  assert.match(runs.out, /^\d+ {2}test {2}done \(success\) {2}\S/);
  const failed = await run(['build'], { cwd: dir, gh: fakeGh({ conclusion: 'failure', files: {} }).gh });
  assert.equal(failed.code, 1);
  assert.match(failed.out, /Done: it failed\./);
});

test('key: kept in the store key folder, never printed; a wrong file is refused', async () => {
  const dir = app();
  const p8 = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const id = 'KEYID' + '67890';
  fs.writeFileSync(path.join(dir, `AuthKey_${id}.p8`), p8);
  const issuer = ['0a1b2c3d', '4e5f', '6a7b', '8c9d', '0e1f2a3b4c5d'].join('-');
  const r = await run(['key', `AuthKey_${id}.p8`, '--issuer', issuer], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `The App Store Connect key ${id} is kept in Hoprig's key folder. You may delete the file you gave.`, 'the words of hoprig store key apple');
  assert.equal(S.readKey().keyId, id);
  assert.ok(!r.out.includes(p8.split('\n')[1]));
  const bad = await run(['key', 'pubspec.yaml', '--key-id', id, '--issuer', issuer], { cwd: dir });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /not an App Store Connect key file/);
});

test('a key hoprig ios kept before 0.5.0 is moved once to the store place, said once; both commands read it there', async () => {
  const before = process.env.HOPRIG_CONFIG_DIR;
  const cfg = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ioscfg-')));
  made.push(cfg);
  process.env.HOPRIG_CONFIG_DIR = cfg;
  try {
    const p8 = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    const id = 'OLDID' + '24680';
    const issuer = ['1a2b3c4d', '5e6f', '4a7b', '8c9d', '0e1f2a3b4c5d'].join('-');
    const old = path.join(cfg, 'store', 'apple');
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, 'key.p8'), p8);
    fs.writeFileSync(path.join(old, 'key.json'), JSON.stringify({ keyId: id, issuerId: issuer }));
    const first = await run(['runs'], { cwd: app() });
    assert.equal(first.out.split('\n')[0], `The App Store Connect key ${id} that hoprig ios kept is moved to the one place hoprig ios and hoprig store share; you need not give it again.`);
    assert.ok(!fs.existsSync(old), 'the old folder is gone');
    const K = await import('../../src/store/keys.mjs');
    const k = K.appleKey();
    assert.deepEqual({ keyId: k.keyId, issuerId: k.issuerId, file: k.file }, { keyId: id, issuerId: issuer, file: path.join(cfg, 'store', `AuthKey_${id}.p8`) });
    assert.equal(fs.readFileSync(k.file, 'utf8'), p8);
    if (process.platform !== 'win32') for (const f of [k.file, path.join(cfg, 'store', 'apple.json')]) assert.equal(fs.statSync(f).mode & 0o777, 0o600, f);
    assert.equal(S.readKey().keyId, id, 'hoprig ios reads it in the store place');
    const again = await run(['runs'], { cwd: app() });
    assert.ok(!again.out.includes('is moved'), 'said once');
  } finally {
    if (before === undefined) delete process.env.HOPRIG_CONFIG_DIR;
    else process.env.HOPRIG_CONFIG_DIR = before;
  }
});

test('help, an unknown command or option, an option without its value', async () => {
  assert.equal((await run(['help'])).out, USAGE);
  assert.equal((await run([])).code, 2);
  assert.match((await run(['deploy'])).err, /deploy is not a command of hoprig ios/);
  assert.match((await run(['test', '--force'])).err, /--force is not an option of hoprig ios/);
  assert.match((await run(['test', '--runner'])).err, /--runner needs a value/);
  assert.match(USAGE, /hoprig ios doctor/);
  assert.doesNotMatch(USAGE, /Apple ID/);
});

test('publish in a session\'s shell is refused before a route is taken: no secret set, no run, and no --yes way around', async () => {
  const dir = app();
  W.writeWorkflow(dir);
  for (const args of [['publish'], ['publish', '--yes'], ['publish', '--yes', '--on', 'github']]) {
    const g = fakeGh();
    const r = await run(args, { cwd: dir, gh: g.gh, env: { CLAUDECODE: '1' }, ask: async () => true });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /^hoprig ios publish: .*your own terminal, not in a session or a terminal of the dashboard \(CLAUDECODE is set here\)/, args.join(' '));
    assert.doesNotMatch(r.err, /--yes/, args.join(' '));
    assert.deepEqual(g.calls, [], `${args.join(' ')}: gh was not asked anything`);
  }
  // test and build are not sends: they still run in a session.
  const t = await run(['build'], { cwd: dir, gh: fakeGh().gh, env: { CLAUDECODE: '1' } });
  assert.equal(t.code, 0, t.err);
});

test('publish asks with the repository and whether it is public before the key goes into its secrets', async () => {
  const keyId = 'ABCDE' + '12345';
  const keyDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ioscli-key-')));
  made.push(keyDir);
  const p8 = path.join(keyDir, `AuthKey_${keyId}.p8`);
  fs.writeFileSync(p8, crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
  assert.deepEqual(S.saveKey({ from: p8, issuerId: ['6b1e0c2a', '4d3f', '4a9b', '8c7d', '0e1f2a3b4c5d'].join('-') }), { keyId });
  const dir = app();
  W.writeWorkflow(dir);
  const g = fakeGh();
  const asked = [];
  const r = await run(['publish', '--on', 'github'], { cwd: dir, gh: g.gh, env: {}, ask: async (q) => (asked.push(q), false) });
  assert.equal(r.code, 1, r.err);
  assert.deepEqual(asked, ['Put your App Store Connect API key into the secrets of shop-owner/shop-app on GitHub, a public repository? [y/N] ']);
  assert.equal(g.calls.filter((c) => c.args[0] === 'secret').length, 0, 'no is no');
});

// `hoprig ios` on the Mac routes (src/ios/cli.mjs with route.mjs and macbuild.mjs): this Mac first; a linked Mac that
// sleeps is woken by one packet and then used; one that does not wake hands the run to GitHub's Mac with its line;
// --on keeps a route or says why not; the doctor names the route. The Macs, the wake and gh are the test's own.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fakeGh } from './fakegh.mjs';
import { fakeMac } from './fakemac.mjs';

const { main } = await import('../../src/ios/cli.mjs');

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function app() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ioscli-mac-')));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
  for (const d of ['lib', 'web', 'ios']) fs.mkdirSync(path.join(dir, d));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'one'], { cwd: dir });
  return dir;
}
const macbook = (o = {}) => ({ name: 'macbook', label: 'MacBook', reach: false, wake: ['a4:83:e7:12:34:56'], ...o });
async function run(args, { facts, mac = fakeMac({ remote: true }), wakes = false, ...o } = {}) {
  const out = [];
  const err = [];
  const sent = [];
  let t = 0;
  const macs = {
    now: () => t,
    facts: async () => facts,
    mac: () => mac.mac,
    send: async (m) => sent.push(m),
    reach: async () => wakes,
    wait: async (ms) => { t += ms; },
  };
  const code = await main(args, { log: (s) => out.push(s), err: (s) => err.push(s), sleep: async () => {}, every: 1, macs, macWait: async () => {}, ...o });
  return { code, out: out.join('\n'), err: err.join('\n'), sent, mac };
}

test('this Mac with Xcode: the build runs here, not on GitHub', async () => {
  const gh = fakeGh();
  const r = await run(['build'], { cwd: app(), gh: gh.gh, facts: { os: 'darwin', xcode: '27.2', macs: [] }, mac: fakeMac() });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^This Mac, with Xcode 27\.2\./);
  assert.match(r.out, /Done: it went through on this Mac\./);
  assert.ok(r.mac.lines().includes('flutter build ios --release --no-codesign'));
  assert.ok(!gh.calls.some((c) => c.args[0] === 'workflow'), 'GitHub was not asked to run anything');
});

test('a linked Mac that sleeps: one wake packet, it wakes, the build runs there', async () => {
  const dir = app();
  const m = fakeMac({ remote: true });
  m.state.sh = '/Users/me/.cache/hoprig-ios/x';
  const r = await run(['build'], { cwd: dir, gh: fakeGh().gh, facts: { os: 'linux', xcode: null, macs: [macbook()] }, mac: m, wakes: true });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.sent, [['a4:83:e7:12:34:56']]);
  assert.match(r.out, /MacBook does not answer: one wake packet sent, waiting up to a minute\.\nMacBook woke up: it runs there\./);
  assert.match(r.out, /Done: it went through on MacBook\./);
});

test('a linked Mac that does not wake: its line, then GitHub\'s Mac', async () => {
  const gh = fakeGh();
  const r = await run(['build', '--yes'], { cwd: app(), gh: gh.gh, facts: { os: 'linux', xcode: null, macs: [macbook()] }, wakes: false });
  assert.match(r.out, /MacBook did not wake within a minute/);
  assert.match(r.out, /MacBook cannot be reached: GitHub's Mac runs it \(about 10 to 20 minutes\)\./);
  assert.match(r.out + r.err, /GitHub/);
});

test('--on: a pinned Mac that cannot run is said, never swapped; --on github skips the Macs', async () => {
  const pinned = await run(['build', '--on', 'macbook'], { cwd: app(), gh: fakeGh().gh, facts: { os: 'linux', xcode: null, macs: [macbook({ wake: [] })] } });
  assert.equal(pinned.code, 1);
  assert.equal(pinned.err, 'hoprig ios build: MacBook does not answer, and Hoprig kept no address to wake it.');
  let asked = false;
  const gh = await run(['build', '--on', 'github', '--yes'], { cwd: app(), gh: fakeGh().gh, facts: { os: 'darwin', xcode: '27.2', macs: [] }, mac: { mac: { run: async () => { asked = true; return { ok: true, out: Buffer.alloc(0) }; } } } });
  assert.equal(asked, false, 'this Mac was not used');
  assert.doesNotMatch(gh.out, /This Mac, with Xcode/);
});

test('the doctor names the Macs and the route a run takes now', async () => {
  const r = await run(['doctor'], { cwd: app(), gh: fakeGh().gh, facts: { os: 'linux', xcode: null, macs: [macbook({ reach: true })] } });
  assert.equal(r.code, 0);
  assert.match(r.out, /MacBook {7}ready: linked, it answers/);
  assert.match(r.out, /Route now: MacBook \(linked\) answers: it runs there\./);
  assert.match(r.out, /Next step: hoprig ios test: the iPhone simulator tests on MacBook/);
});

test('publish in a session\'s shell on this Mac or a linked one: nothing is built, signed or uploaded', async () => {
  for (const facts of [{ os: 'darwin', xcode: '27.2', macs: [] }, { os: 'linux', xcode: null, macs: [macbook({ reach: true })] }]) {
    const sent = [];
    const r = await run(['publish', '--yes'], { cwd: app(), gh: fakeGh().gh, facts, mac: fakeMac({ remote: facts.os !== 'darwin' }), env: { OPENCODE: '1' }, asc: async (x) => (sent.push(x), { ok: true }) });
    assert.equal(r.code, 1, facts.os);
    assert.match(r.err, /OPENCODE is set here/);
    assert.deepEqual(r.mac.lines(), [], 'no line ran on the Mac');
    assert.deepEqual(sent, [], 'App Store Connect was not asked');
    assert.deepEqual(r.sent, [], 'no Mac was woken');
  }
});

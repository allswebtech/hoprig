// Preview's iPhone block, through the sheet's routes (src/check/feature.mjs, src/ios/sheet.mjs) and a made-up gh: the
// block of an app built for iPhone, its one press (the workflow on his yes, then the test run), the run followed to its
// pictures and video, those served only to his page and only by the names the run listed. Nothing reaches GitHub.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { PNG, fakeGh } from './fakegh.mjs';

const box = sandbox('ios-sheet');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const { makeIosSheet } = await import('../../src/ios/sheet.mjs');
const W = await import('../../src/ios/workflow.mjs');

const app = path.join(box.root, 'shop');
const site = path.join(box.root, 'site');
for (const d of ['lib', 'web', 'ios']) fs.mkdirSync(path.join(app, d), { recursive: true });
fs.writeFileSync(path.join(app, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
fs.mkdirSync(site);
const chat = { recordOf: (id) => (id === 'a' ? { cwd: app } : id === 's' ? { cwd: site } : null) };
const ctxOf = (caller = 'page') => ({ caller: () => caller, authed: () => true, readJson: async (req) => req.body });
const call = async (f, method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433' }, body }, []);
};
/** handle() with a response that keeps what was written. */
const get = async (f, url) => {
  const res = { status: 0, headers: {}, body: [], writeHead(s, h) { this.status = s; this.headers = h || {}; return this; }, end(b) { if (b) this.body.push(Buffer.from(b)); this.done = true; }, write(b) { this.body.push(Buffer.from(b)); return true; }, on() { return this; }, once() { return this; }, emit() { return true; }, removeListener() { return this; } };
  const handled = await f.handle({ url, method: 'GET', headers: { host: 'localhost:7433' } }, res);
  return { handled, ...res, bytes: Buffer.concat(res.body) };
};
let clock = 1_000_000;
const world = fakeGh({ onGitHub: false });
// No Mac of this computer is asked: the Mac routes of the block are test/ios/sheet-mac.test.mjs's.
const sheet = makeIosSheet({ gh: world.gh, now: () => clock, io: { sleep: async () => {}, every: 1 }, macs: { facts: async () => ({ os: 'linux', xcode: null, macs: [] }) } });
const mk = (caller) => checkFeature(ctxOf(caller), { chat, ios: sheet, now: () => clock, dir: () => path.join(box.state, 'checks') });

test('a website has no iPhone block', async () => {
  assert.deepEqual(await call(mk(), 'GET', '/api/preview/ios?chat=s'), { show: false });
});

test('an app built for iPhone: the block says what is missing; its press writes the workflow, nothing before', async () => {
  const f = mk();
  const v = await call(f, 'GET', '/api/preview/ios?chat=a');
  assert.equal(v.show, true);
  assert.equal(v.press, 'write');
  assert.equal(v.cloud.state, 'missing');
  assert.match(v.cloud.line, /not in the app yet/);
  assert.match(v.cost, /^Cost: free\./);
  assert.doesNotMatch(v.cost, /docs\.github\.com/, 'the page leaves the source to the docs');
  assert.equal(v.run, null);
  assert.equal(W.workflowState(fs.realpathSync(app)), 'none', 'reading the block writes nothing');
  const w = await call(f, 'POST', '/api/preview/ios/workflow', { chat: 'a' });
  assert.equal(W.workflowState(fs.realpathSync(app)), 'ours');
  assert.equal(w.press, null, 'the push is his own step');
  assert.match(w.cloud.next, /Commit and push \.github\/workflows\/hoprig-ios\.yml to main/);
  await assert.rejects(() => call(f, 'POST', '/api/preview/ios/run', { chat: 'a' }), (e) => e.status === 409 && e.details.code === 'push-workflow');
  await assert.rejects(() => call(f, 'POST', '/api/preview/ios/workflow', { chat: 'a', dir: '/' }), (e) => e.status === 400, 'no path from the browser');
});

test('pushed: Run starts the test on GitHub\'s Mac, the block follows it to its pictures and video', async () => {
  world.w.onGitHub = true;
  clock += 61_000;
  const f = mk();
  assert.equal((await call(f, 'GET', '/api/preview/ios?chat=a')).press, 'run');
  const started = await call(f, 'POST', '/api/preview/ios/run', { chat: 'a' });
  assert.equal(started.run.state, 'running');
  assert.equal(started.press, null, 'one run at a time');
  await assert.rejects(() => call(f, 'POST', '/api/preview/ios/run', { chat: 'a' }), (e) => e.status === 409 && e.details.code === 'busy');
  await sheet.settled();
  const v = await call(f, 'GET', '/api/preview/ios?chat=a');
  assert.equal(v.run.state, 'done');
  assert.equal(v.run.conclusion, 'success');
  const id = v.run.id;
  assert.deepEqual(v.run.pictures, [`/api/preview/ios/file/${id}/screen-1.png`, `/api/preview/ios/file/${id}/screen-2.png`]);
  assert.equal(v.run.video, `/api/preview/ios/file/${id}/video.mp4`);
  assert.equal(v.press, 'run');
  assert.ok(!JSON.stringify(v).includes(box.root), 'no path of this computer');
  // The picture itself, to his page; a name the run did not list, or another chat's folder, is not found.
  const png = await get(f, `${v.run.pictures[0]}?chat=a`);
  assert.equal(png.status, 200);
  assert.equal(png.headers['content-type'], 'image/png');
  assert.deepEqual(png.bytes, PNG);
  assert.equal((await get(f, `/api/preview/ios/file/${id}/other.png?chat=a`)).status, 404);
  assert.equal((await get(f, `/api/preview/ios/file/${id}/screen-1.png?chat=s`)).status, 404);
  assert.equal((await get(f, `/api/preview/ios/file/${id}/..%2Fruns.json?chat=a`)).handled, false, 'not a file name of a run');
  assert.equal((await get(mk('self'), `${v.run.pictures[0]}?chat=a`)).status, 403, 'Tia\'s door: refused');
});

test('the block\'s routes are the owner\'s page only', async () => {
  for (const who of ['self', 'computer']) {
    const f = mk(who);
    await assert.rejects(() => call(f, 'GET', '/api/preview/ios?chat=a'), (e) => e.status === 403);
    await assert.rejects(() => call(f, 'POST', '/api/preview/ios/run', { chat: 'a' }), (e) => e.status === 403);
    await assert.rejects(() => call(f, 'POST', '/api/preview/ios/workflow', { chat: 'a' }), (e) => e.status === 403);
  }
});

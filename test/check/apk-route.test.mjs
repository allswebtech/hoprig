// My own phone's APK and the Web look's Reload on the Preview sheet's routes (src/check/feature.mjs): build, look, stop,
// the link and its QR code only for an address a phone reaches, and the built file itself as a download of its own type
// and name, for the owner's signed-in page or his signed-in phone only (a computer's token and Tia's door are refused).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('check-apk');
test.after(() => box.cleanup());
const { checkFeature, opensFor } = await import('../../src/check/feature.mjs');

const app = path.join(box.root, 'app');
fs.mkdirSync(app);
const real = fs.realpathSync(app);
const chat = { recordOf: (id) => (id === 'a' ? { cwd: app } : null) };
const ID = '0123456789ab';
const built = path.join(box.root, 'built.apk');
fs.writeFileSync(built, Buffer.alloc(2048, 1));

// The APK jobs, played: what each call got, and the view they give.
function jobs() {
  const calls = [];
  let v = { state: 'none' };
  return {
    calls,
    set: (x) => { v = x; },
    view: (dir) => { calls.push(['view', dir]); return v; },
    start: async (dir, o) => { calls.push(['start', dir, o]); v = { state: 'building', seconds: 0, line: '', command: 'flutter build apk --debug' }; return v; },
    stop: async (dir) => { calls.push(['stop', dir]); v = { state: 'none' }; return v; },
    file: (id) => (id === ID ? { path: built, name: 'app-debug.apk', size: 2048 } : null),
  };
}
const READY = { state: 'ready', name: 'app-debug.apk', size: 2048, sizeText: '2 KB', seconds: 95, url: `/api/preview/apk/${ID}/app-debug.apk`, until: 0 };
const mk = ({ caller = 'page', authed = true, apk = jobs(), phoneBase = () => 'https://dash.example.test', previews } = {}) => ({
  apk,
  f: checkFeature({ caller: () => caller, authed: () => authed, readJson: async (req) => req.body }, { chat, apk, phoneBase, previews, dir: () => path.join(box.state, 'checks') }),
});
const call = async (f, method, url, body, headers = {}) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433', ...headers }, body }, []);
};
/** A response that keeps what was written. */
function response() {
  const res = new PassThrough();
  const parts = [];
  res.on('data', (c) => parts.push(c));
  res.writeHead = (status, headers = {}) => { res.status = status; res.headers = headers; return res; };
  res.body = () => Buffer.concat(parts);
  res.done = new Promise((r) => res.on('finish', r));
  return res;
}
const get = async (f, url, { method = 'GET', headers = {} } = {}) => {
  const res = response();
  const took = await f.handle({ url, method, headers }, res);
  if (took && res.status === 200 && method === 'GET') await res.done;
  return { took, res };
};

test('this version opens a Flutter app\'s Web look, its APK and the emulator, on a Mac the iPhone simulator; on Windows the Web look only', () => {
  assert.deepEqual(opensFor('flutter', 'linux'), ['web', 'look', 'phone', 'android']);
  assert.deepEqual(opensFor('flutter', 'darwin'), ['web', 'look', 'phone', 'android', 'iphone']);
  assert.deepEqual(opensFor('flutter', 'win32'), ['web', 'look']);
  assert.deepEqual(opensFor('expo', 'linux'), []);
});

test('build, look and stop: the chat\'s own folder, his press only, no stray field', async () => {
  const { f, apk } = mk();
  assert.deepEqual(await call(f, 'GET', '/api/preview/apk?chat=a'), { state: 'none' });
  const v = await call(f, 'POST', '/api/preview/apk', { chat: 'a' });
  assert.equal(v.state, 'building');
  assert.deepEqual(apk.calls.find((c) => c[0] === 'start'), ['start', real, { chat: 'a' }]);
  await assert.rejects(() => call(f, 'POST', '/api/preview/apk', { chat: 'a', dir: '/' }), (e) => e.status === 400, 'no path from the browser');
  await assert.rejects(() => call(f, 'POST', '/api/preview/apk', { chat: 'zz' }), (e) => e.status === 404);
  assert.deepEqual(await call(f, 'POST', '/api/preview/apk/stop', { chat: 'a' }), { state: 'none' });
  assert.deepEqual(apk.calls.find((c) => c[0] === 'stop'), ['stop', real]);
});

test('a ready APK gets the link on the address a phone reaches and its QR code; a loopback address gets neither', async () => {
  const { f, apk } = mk();
  apk.set(READY);
  const v = await call(f, 'GET', '/api/preview/apk?chat=a');
  assert.equal(v.link, `https://dash.example.test/api/preview/apk/${ID}/app-debug.apk`);
  assert.ok(Array.isArray(v.qr) && v.qr.length > 20 && /^[01]+$/.test(v.qr[0]), 'the QR code as rows');
  const local = mk({ phoneBase: () => 'http://127.0.0.1:7433' });
  local.apk.set(READY);
  const w = await call(local.f, 'GET', '/api/preview/apk?chat=a');
  assert.equal(w.link, null);
  assert.equal(w.qr, null);
  assert.equal(w.url, READY.url, 'the page itself can still download it');
});

test('the sheet\'s APK and Reload routes are the owner\'s page only: Tia\'s door, a computer and any bearer are refused', async () => {
  for (const caller of ['self', 'computer']) {
    const { f } = mk({ caller });
    await assert.rejects(() => call(f, 'GET', '/api/preview/apk?chat=a'), (e) => e.status === 403);
    await assert.rejects(() => call(f, 'POST', '/api/preview/apk', { chat: 'a' }), (e) => e.status === 403);
    await assert.rejects(() => call(f, 'POST', '/api/preview/reload', { chat: 'a' }), (e) => e.status === 403);
  }
  const { f } = mk();
  await assert.rejects(() => call(f, 'POST', '/api/preview/apk', { chat: 'a' }, { authorization: 'Bearer hpd_madeup' }), (e) => e.status === 403);
});

test('Reload goes to the runner\'s hot restart of the chat\'s folder; without a runner it says so', async () => {
  const got = [];
  const previews = { state: () => ({ state: 'running', port: 5100, appKind: 'flutter', tail: [] }), start: async () => {}, stop: async () => {}, portOf: () => 5100, reload: async (dir) => got.push(dir) };
  const { f } = mk({ previews });
  const s = await call(f, 'POST', '/api/preview/reload', { chat: 'a' });
  assert.deepEqual(got, [real]);
  assert.equal(s.appKind, 'flutter');
  const bare = mk();
  await assert.rejects(() => call(bare.f, 'POST', '/api/preview/reload', { chat: 'a' }), (e) => e.status === 501);
});

test('the download: its own type and file name, never a page; owner or his signed-in phone; a missing one says what to do', async () => {
  const { f } = mk();
  const { took, res } = await get(f, `/api/preview/apk/${ID}/app-debug.apk`);
  assert.equal(took, true);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/vnd.android.package-archive');
  assert.equal(res.headers['content-length'], '2048');
  assert.match(res.headers['content-disposition'], /^attachment; filename="app-debug\.apk"/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.match(res.headers['content-security-policy'], /sandbox/);
  assert.equal(res.body().length, 2048);
  const phone = await get(f, `/api/preview/apk/${ID}/app-debug.apk`, { headers: { authorization: 'Bearer hpd_madeup' } });
  assert.equal(phone.res.status, 200, 'his signed-in phone (its device key) may download it');
  const head = await get(f, `/api/preview/apk/${ID}/app-debug.apk`, { method: 'HEAD' });
  assert.equal(head.res.status, 200);
  const computer = await get(f, `/api/preview/apk/${ID}/app-debug.apk`, { headers: { authorization: 'Bearer hpt_madeup' } });
  assert.equal(computer.res.status, 403, 'a computer\'s token is refused');
  for (const caller of ['self', 'computer']) assert.equal((await get(mk({ caller }).f, `/api/preview/apk/${ID}/app-debug.apk`)).res.status, 403);
  assert.equal((await get(mk({ authed: false }).f, `/api/preview/apk/${ID}/app-debug.apk`)).took, false, 'not signed in: the login gate answers');
  const gone = await get(f, '/api/preview/apk/ba9876543210/app-debug.apk');
  assert.equal(gone.res.status, 404);
  assert.equal((await get(f, `/api/preview/apk/${ID}/other-debug.apk`)).res.status, 404, 'only its own name');
  assert.equal((await get(f, `/api/preview/apk/${ID}/app.html`)).took, false, 'not an APK path: not this route');
  assert.equal((await get(f, `/api/preview/apk/${ID}/app-debug.apk`, { method: 'POST' })).took, false);
});

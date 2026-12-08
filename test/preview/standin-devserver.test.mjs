// A1 of the preview lane: the stand-in dev server (test/standin/devserver.mjs) behaves as the real frameworks do where
// a preview depends on it. It refuses a Host that is not its own local one, and a dev resource or hot-reload socket
// from an Origin that is not local; its first page takes 6 s (a first compile); its page connects the hot-reload
// socket on the page's own host and shows a pushed change without a reload; it reads .env without overwriting its
// environment; its sign-in sets a Secure cookie only on an https address; it prints the rows of its database.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';
import { freePort as portIn } from '../../src/preview/port.mjs';
import { ownRange } from './ownports.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..', 'standin', 'devserver.mjs');
const SEED = path.join(HERE, '..', 'standin', 'seed.mjs');
const box = sandbox('standin-devserver');
const kids = [];
test.after(() => {
  for (const k of kids) k.kill('SIGKILL');
  box.cleanup();
});

// A port of the file's own block (ownports.mjs), never one the system hands out: a port asked of the system and let go
// is bound by the stand-in only after it starts, and under a loaded suite another program can take it in between.
const freePort = () => portIn([], ownRange());
const app = (name) => {
  const dir = path.join(box.root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.env'), 'SITE_URL=http://localhost:3000\nDATABASE_URL=file:./real.json\n');
  fs.writeFileSync(path.join(dir, 'real.json'), `${JSON.stringify([{ name: 'REAL' }])}\n`);
  fs.writeFileSync(path.join(dir, 'page.txt'), 'first text\n');
  return dir;
};
async function start(dir, env = {}) {
  const port = await freePort();
  const base = { PATH: process.env.PATH, HOME: box.home }; // seal: the stand-in is node alone and runs no program by name
  const k = spawn(process.execPath, [SERVER, dir, '--port', String(port)], { cwd: dir, env: { ...base, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k);
  let out = '';
  k.stdout.on('data', (c) => (out += c));
  for (const end = Date.now() + 10_000; !/ready on http:\/\/localhost:\d+/.test(out);) {
    if (Date.now() > end) throw new Error(`the stand-in did not start: ${out}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return { port, kid: k };
}
const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
    let t = '';
    res.on('data', (c) => (t += c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t }));
  });
  req.on('error', reject);
  req.end(body);
});
const upgrade = (port, origin) => new Promise((resolve, reject) => {
  const headers = { host: `localhost:${port}`, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', ...(origin ? { origin } : {}) };
  const req = http.request({ host: '127.0.0.1', port, path: '/_dev/hmr', headers });
  req.on('upgrade', (res, sock) => { sock.destroy(); resolve(res.statusCode); });
  req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', reject);
  req.end();
});

test('A1: a Host that is not its own local one is blocked; a dev resource or socket from another Origin is refused', async () => {
  const { port } = await start(app('host'));
  for (const host of ['shop.example.com', `quiet-fox.trycloudflare.com`, `localhost:${port + 1}`]) {
    const r = await ask(port, '/health', { headers: { host } });
    assert.equal(r.status, 403, host);
    assert.equal(r.text, 'Blocked request. This host is not allowed.');
  }
  assert.equal((await ask(port, '/health', { headers: { host: `127.0.0.1:${port}` } })).status, 200);
  assert.equal((await ask(port, '/_dev/loads', { headers: { origin: 'https://shop.example.com' } })).status, 403);
  assert.equal((await ask(port, '/_dev/loads', { headers: { origin: `http://localhost:${port}` } })).status, 200);
  assert.equal(await upgrade(port, 'https://shop.example.com'), 403);
  assert.equal(await upgrade(port, `http://localhost:${port}`), 101);
  assert.equal(await upgrade(port, null), 101);
});

test('A1: the first page takes 6 s, connects the hot-reload socket on its own host, and a changed page.txt is pushed', async () => {
  const dir = app('hmr');
  const { port } = await start(dir);
  const t0 = Date.now();
  const first = await ask(port, '/');
  assert.ok(Date.now() - t0 >= 5900, `the first page took ${Date.now() - t0} ms`);
  assert.match(first.text, /first text/);
  assert.match(first.text, /location\.host/);
  assert.match(first.text, /hmr: connected/);
  const t1 = Date.now();
  await ask(port, '/');
  assert.ok(Date.now() - t1 < 2000, 'a later page is quick');
  assert.equal((await ask(port, '/_dev/loads')).text.trim(), '2');
  const ws = new WebSocket(`ws://localhost:${port}/_dev/hmr`);
  const got = [];
  ws.onmessage = (e) => got.push(String(e.data));
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  fs.writeFileSync(path.join(dir, 'page.txt'), 'second text\n');
  for (const end = Date.now() + 5000; !got.includes('second text');) {
    if (Date.now() > end) throw new Error(`nothing pushed: ${got.join(' | ')}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  ws.close();
  assert.equal((await ask(port, '/_dev/loads')).text.trim(), '2', 'the push loads no page');
});

test('A1: .env never overwrites its environment; the sign-in cookie is Secure and set only on an https address', async () => {
  const plain = await start(app('plain'));
  const a = await ask(plain.port, '/login', { method: 'POST' });
  assert.equal(a.status, 303);
  assert.equal(a.headers.location, 'http://localhost:3000/account', '.env is read when the environment has no SITE_URL');
  assert.equal(a.headers['set-cookie'], undefined);
  const site = 'https://shop' + '-web.example.com';
  const tls = await start(app('tls'), { SITE_URL: site });
  const b = await ask(tls.port, '/login', { method: 'POST' });
  assert.equal(b.headers.location, `${site}/account`, 'the environment wins over .env');
  const cookie = b.headers['set-cookie'][0];
  assert.match(cookie, /^__Host-session=demo;/);
  for (const part of ['Secure', 'Path=/', 'HttpOnly']) assert.ok(cookie.split('; ').includes(part), part);
  assert.match((await ask(tls.port, '/account', { headers: { cookie: '__Host-session=demo' } })).text, /signed in as demo/);
  assert.doesNotMatch((await ask(tls.port, '/account')).text, /signed in as demo/);
});

test('A1: /health answers; /rows prints the rows of the file DATABASE_URL names; seed.mjs writes three demo rows', async () => {
  const dir = app('rows');
  const real = fs.readFileSync(path.join(dir, 'real.json'));
  const own = await start(dir);
  assert.equal((await ask(own.port, '/health')).status, 200);
  assert.match((await ask(own.port, '/rows')).text, /REAL/);
  const env = { PATH: process.env.PATH, HOME: box.home, DATABASE_URL: 'file:./demo.json' }; // seal: seed.mjs is node alone and runs no program by name
  execFileSync(process.execPath, [SEED], { cwd: dir, env });
  const demo = await start(dir, { DATABASE_URL: 'file:./demo.json' });
  const rows = (await ask(demo.port, '/rows')).text;
  assert.deepEqual(rows.trim().split('\n'), ['demo 1', 'demo 2', 'demo 3']);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'real.json')), real, 'the real data is untouched');
});

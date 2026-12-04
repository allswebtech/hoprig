// Fewer bytes per page load and per poll (lane speed, findings S1 and S2): the page's files carry a validator and are
// answered 304 when the browser has them, text goes compressed as the browser asks, a file that changes gets its new
// body at once, the editor's files stay cached for good; a JSON answer to a GET carries the validator of its content
// and is answered 304 while it is the same.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { sandbox } from './helpers.mjs';

const box = sandbox('speedsrv');

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { WEB_DIR, monaco, sendFile } = await import('../../src/server/static.mjs');

let terms = [];
const backend = { kind: 'pty', capabilities: {}, list: async () => terms, capture: async () => '' };
saveConfig({ server: { roots: [box.root], passwordHash: await hashPassword('right-password') } });
const app = createServer({ backend, watch: false });
const { port } = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
test.after(async () => {
  await app.close();
  box.cleanup();
});
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];

/** A raw request (fetch would undo the compression and hide it): status, headers and the bytes as sent. */
function get(p, headers = {}, { method = 'GET', to = port } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: to, path: p, method, headers: { Cookie: cookie, ...headers }, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });
}
const undo = (r) => ({ br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync }[r.headers['content-encoding']] || ((b) => b))(r.body);
const web = (f) => fs.readFileSync(path.join(WEB_DIR, f));

test('S1: a page file carries a validator, and a browser that has it gets 304 with no body', async () => {
  const first = await get('/app.js');
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'no-cache', 'the browser still asks every time');
  assert.match(first.headers.etag, /^"[A-Za-z0-9_-]{22}"$/);
  assert.deepEqual(first.body, web('app.js'));
  const again = await get('/app.js', { 'If-None-Match': first.headers.etag });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
  assert.equal(again.headers.etag, first.headers.etag);
  assert.equal((await get('/app.js', { 'If-None-Match': '"somethingelse0000000000"' })).status, 200, 'another validator: the body');
  assert.equal((await get('/app.js', { 'If-None-Match': first.headers.etag, Cookie: '' })).status, 401, 'never before the login');
});

test('S1: text goes compressed as the browser asks, the same bytes once undone; pictures and small files as they are', async () => {
  const css = web('style.css');
  const br = await get('/style.css', { 'Accept-Encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.match(br.headers.vary, /Accept-Encoding/i);
  assert.ok(br.body.length < css.length / 3, `${br.body.length} of ${css.length} bytes`);
  assert.equal(Number(br.headers['content-length']), br.body.length);
  assert.deepEqual(undo(br), css);
  const gz = await get('/style.css', { 'Accept-Encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(undo(gz), css);
  const plain = await get('/style.css');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.match(plain.headers.vary, /Accept-Encoding/i, 'a cache in between must not hand the plain copy to a browser that takes br');
  assert.deepEqual(plain.body, css);
  assert.equal((await get('/style.css', { 'Accept-Encoding': 'br;q=0, gzip' })).headers['content-encoding'], 'gzip', 'q=0 refuses one');
  // One validator per body, whatever its encoding: a browser that holds the br copy is answered 304 for gzip too.
  assert.notEqual(br.headers.etag, gz.headers.etag);
  const gz304 = await get('/style.css', { 'Accept-Encoding': 'gzip', 'If-None-Match': br.headers.etag });
  assert.equal(gz304.status, 304);
  assert.equal(gz304.headers.etag, gz.headers.etag, 'a 304 carries the validator its 200 would have');
  const png = fs.readdirSync(WEB_DIR).find((f) => f.endsWith('.png'));
  if (png) assert.equal((await get(`/${png}`, { 'Accept-Encoding': 'br' })).headers['content-encoding'], undefined, 'a picture is compressed already');
});

test('S1: HEAD has the headers of GET and no body; a Range request gets the whole file, as before', async () => {
  const g = await get('/style.css', { 'Accept-Encoding': 'br' });
  const h = await get('/style.css', { 'Accept-Encoding': 'br' }, { method: 'HEAD' });
  assert.equal(h.status, 200);
  assert.equal(h.body.length, 0);
  for (const k of ['content-type', 'content-length', 'content-encoding', 'etag', 'cache-control']) assert.equal(h.headers[k], g.headers[k], k);
  const r = await get('/style.css', { Range: 'bytes=0-9', 'Accept-Encoding': 'br' });
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-encoding'], undefined);
  assert.deepEqual(r.body, web('style.css'));
});

test('S1: a file that changes (a go-live) gets a new validator and its new body at once, even at the same size and time', async (t) => {
  const dir = path.join(box.root, 'served');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'page.js');
  const version = (n) => `// version ${n}\n${'const line = "the same words again and again";\n'.repeat(60)}`;
  fs.writeFileSync(file, version(1));
  const srv = http.createServer((req, res) => sendFile(req, res, file, req.method === 'HEAD'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const to = srv.address().port;
  const a = await get('/', { 'Accept-Encoding': 'br' }, { to });
  assert.equal(undo(a).toString(), version(1));
  assert.equal((await get('/', { 'If-None-Match': a.headers.etag }, { to })).status, 304);
  const { mtime } = fs.statSync(file);
  fs.writeFileSync(file, version(2)); // the same size
  fs.utimesSync(file, mtime, mtime); // and the same change time as the old one
  const b = await get('/', { 'Accept-Encoding': 'br', 'If-None-Match': a.headers.etag }, { to });
  assert.equal(b.status, 200);
  assert.notEqual(b.headers.etag, a.headers.etag);
  assert.equal(undo(b).toString(), version(2));
  assert.equal((await get('/', {}, { to })).body.toString(), version(2));
});

test('S1: the editor files stay cached for good under their versioned address', async () => {
  const m = monaco();
  assert.ok(m, 'the editor is installed');
  const r = await get(`${m.base}loader.js`, { 'Accept-Encoding': 'br' });
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'private, max-age=31536000, immutable');
  assert.deepEqual(undo(r), fs.readFileSync(path.join(m.dir, 'loader.js')));
});

test('S2: the sessions list carries the validator of its content and is answered 304 while it is the same', async () => {
  const now = Date.now();
  terms = Array.from({ length: 12 }, (_, i) => ({ id: `pty-${String(i).padStart(12, '0')}`, session: `shell-${i}`, cwd: box.root, pid: 1, activity: now }));
  const a = await get('/api/machines/sessions', { 'Accept-Encoding': 'br' });
  assert.equal(a.status, 200);
  assert.equal(a.headers['cache-control'], 'no-store', 'the browser keeps nothing itself: the 304 is for the page\'s own If-None-Match');
  assert.match(a.headers.etag, /^"[A-Za-z0-9_-]{22}\.br"$/);
  const list = JSON.parse(undo(a));
  assert.equal(list.machines[0].sessions.length, 12);
  assert.ok(undo(a).length >= 1024 && a.headers['content-encoding'] === 'br', 'an answer of 1 kB and more goes compressed');
  const same = await get('/api/machines/sessions', { 'If-None-Match': a.headers.etag });
  assert.equal(same.status, 304);
  assert.equal(same.body.length, 0);
  terms = [...terms, { id: 'pty-0000000000ff', session: 'one-more', cwd: box.root, pid: 1, activity: now }];
  const changed = await get('/api/machines/sessions', { 'If-None-Match': a.headers.etag });
  assert.equal(changed.status, 200, 'a new session: the new list');
  assert.equal(JSON.parse(undo(changed)).machines[0].sessions.length, 13);
});

test('S2: only a GET answered 200 carries a validator; a small answer goes as it is', async () => {
  const me = await get('/api/me', { 'Accept-Encoding': 'br' });
  assert.equal(me.status, 200);
  assert.equal(me.headers['content-encoding'], undefined, 'under 1 kB');
  assert.deepEqual(JSON.parse(me.body), { authed: true });
  const missing = await get('/api/no-such-route');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.etag, undefined);
  const post = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'wrong' }) });
  assert.equal(post.headers.get('etag'), null);
});

test('S3: one call answers the earlier conversations of many folders, the same as one call per folder, with the same rights', async () => {
  const { projectDir } = await import('../../src/sessions.mjs');
  const one = path.join(box.root, 'projects', 'one');
  const two = path.join(box.root, 'projects', 'two');
  const empty = path.join(box.root, 'projects', 'empty');
  for (const d of [one, two, empty]) fs.mkdirSync(d, { recursive: true });
  const ids = { one: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], two: ['33333333-3333-4333-8333-333333333333'] };
  let at = Date.now() - 60_000;
  for (const [dir, list] of [[one, ids.one], [two, ids.two]]) {
    fs.mkdirSync(projectDir(dir), { recursive: true });
    for (const id of list) {
      const f = path.join(projectDir(dir), `${id}.jsonl`);
      fs.writeFileSync(f, `${JSON.stringify({ type: 'user', sessionId: id, cwd: dir, message: { role: 'user', content: `work in ${path.basename(dir)}` } })}\n`);
      at += 1000;
      fs.utimesSync(f, new Date(at), new Date(at));
    }
  }
  const outside = path.join(path.dirname(box.root), 'not-a-root');
  const q = new URLSearchParams([one, two, empty, outside, 'relative'].map((p) => ['path', p]));
  const all = await fetch(`${base}/api/folders/sessions/all?${q}`, { headers: { Cookie: cookie } });
  assert.equal(all.status, 200);
  const { folders } = await all.json();
  assert.deepEqual(folders.map((f) => f.path), [one, two, empty, outside, 'relative'], 'one entry per folder asked, in its order');
  for (const dir of [one, two, empty]) {
    const single = await (await fetch(`${base}/api/folders/sessions?path=${encodeURIComponent(dir)}`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(folders.find((f) => f.path === dir).sessions, single.sessions.map((c) => ({ ...c, tool: 'claude' })), `${dir}: the single route's fields, with the tool`);
  }
  assert.deepEqual(folders[0].sessions.map((c) => c.id), [...ids.one].reverse(), 'newest first');
  assert.equal(folders[2].sessions.length, 0);
  for (const f of folders.slice(3)) assert.deepEqual(f, { path: f.path, error: 'folder not found or not allowed' }, 'outside the folders: said, nothing read');
  assert.equal((await fetch(`${base}/api/folders/sessions/all`, { headers: { Cookie: cookie } })).status, 400, 'no folder named');
  const many = new URLSearchParams(Array.from({ length: 101 }, (_, i) => ['path', `${one}-${i}`]));
  assert.equal((await fetch(`${base}/api/folders/sessions/all?${many}`, { headers: { Cookie: cookie } })).status, 400, 'at most 100 folders');
  assert.equal((await fetch(`${base}/api/folders/sessions/all?${q}`)).status, 401, 'never before the login');
});

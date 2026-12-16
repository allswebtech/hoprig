// POST /api/local/code-open (src/editor/codeopen.mjs) and the pages that show a terminal (src/server/termpages.mjs):
// which folder the editor opens a file on, the editor's rules for what it refuses (a terminal of the owner's opens any
// folder this user can open, outside the setting's folders too), files of one folder sent together,
// the page typed into last is the one told, an older page (no hello) is never sent anything, and the route is reached
// only with the dashboard file's key.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('codeopen');
test.after(() => box.cleanup());
const { codeOpenFeature, groupOpens, planItem } = await import('../../src/editor/codeopen.mjs');
const { termPages } = await import('../../src/server/termpages.mjs');
const { attachTerminal } = await import('../../src/server/terminal.mjs');

const projects = path.join(box.root, 'projects');
const repo = path.join(projects, 'shop');
const loose = path.join(projects, 'loose');
const outside = path.join(box.root, 'elsewhere');
for (const d of [path.join(repo, '.git'), path.join(repo, 'src', 'deep'), loose, outside]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(repo, 'src', 'cart.js'), 'a\nb\nc\n');
fs.writeFileSync(path.join(repo, 'src', 'deep', 'x.js'), 'x\n');
fs.writeFileSync(path.join(loose, 'notes.md'), '# n\n');
fs.writeFileSync(path.join(outside, 'secret.txt'), 's\n');
fs.mkdirSync(path.join(outside, 'no-ai'), { recursive: true });
fs.writeFileSync(path.join(outside, 'no-ai', 'mine.md'), 'p\n');
fs.writeFileSync(path.join(repo, '.git', 'config'), '[core]\n');
const roots = [projects];

test('the folder a file opens on: its repository, else the shell\'s folder, else its own folder; a folder opens itself', () => {
  assert.deepEqual(planItem({ path: path.join(repo, 'src', 'cart.js'), line: 2, col: 0 }, path.join(repo, 'src', 'deep'), roots), { dir: repo, file: 'src/cart.js', line: 2, col: 0 });
  assert.deepEqual(planItem({ path: path.join(loose, 'notes.md'), line: 0, col: 0 }, loose, roots), { dir: loose, file: 'notes.md', line: 0, col: 0 });
  assert.deepEqual(planItem({ path: path.join(loose, 'notes.md'), line: 0, col: 0 }, projects, roots), { dir: projects, file: 'loose/notes.md', line: 0, col: 0 }, 'the shell\'s folder holds it');
  assert.deepEqual(planItem({ path: repo, line: 0, col: 0 }, '/', roots), { dir: repo });
});

test('refused by the editor\'s rules: outside its folders, not there, git\'s own folder', () => {
  const why = async (p) => {
    const { whyNot } = await import('../../src/editor/codeopen.mjs');
    try {
      planItem({ path: p, line: 0, col: 0 }, repo, roots);
      return null;
    } catch (e) {
      return whyNot(e);
    }
  };
  return Promise.all([
    why(path.join(outside, 'secret.txt')).then((w) => assert.match(w, /^outside the folders Hoprig's editor may open/)),
    why('/etc/hosts').then((w) => assert.match(w, /^outside the folders/)),
    why(path.join(repo, 'src', 'gone.js')).then((w) => assert.equal(w, 'there is no such file or folder')),
    why(path.join(repo, '.git', 'config')).then((w) => assert.match(w, /git's own folder/)),
  ]);
});

test('files of one folder go together: the last is shown, the others open as tabs before it', () => {
  assert.deepEqual(groupOpens([{ dir: '/a', file: 'x.js', line: 3, col: 0 }, { dir: '/b' }, { dir: '/a', file: 'y.js', line: 0, col: 0 }]), [
    { dir: '/a', file: 'y.js', line: 0, col: 0, also: [{ file: 'x.js', line: 3, col: 0 }] },
    { dir: '/b' },
  ]);
});

/** A socket as attachTerminal gets one: what it is sent, and messages from its page. */
function fakeWs() {
  const ws = new EventEmitter();
  Object.assign(ws, { OPEN: 1, readyState: 1, bufferedAmount: 0, sent: [], send: (d, o) => ws.sent.push({ d, binary: Boolean(o && o.binary) }), close: () => {} });
  ws.say = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
  return ws;
}
const stream = () => ({ onData() {}, onExit() {}, write() {}, resize() {}, pause() {}, resume() {}, close() {} });
const tick = () => new Promise((r) => setTimeout(r, 10));

test('the page that said hello and was typed into last is told, as a binary frame; an older page never', async () => {
  const pages = termPages();
  const backend = { list: async () => [{ session: 'shop', id: '%3', sid: '$1' }, { session: 'shop', id: '%4', sid: '$1' }], attach: () => stream() };
  const a = fakeWs();
  const b = fakeWs();
  const old = fakeWs();
  for (const w of [a, b, old]) attachTerminal(w, { backend, name: 'shop', cols: 80, rows: 24, pages });
  a.say({ t: 'hello', open: true });
  b.say({ t: 'hello', open: true });
  await tick();
  old.say({ t: 'in', d: 'x' }); // typed last, but it never said it can open the editor
  a.say({ t: 'in', d: 'code src/cart.js\r' });
  const call = (body) => codeOpenFeature({ backend, readJson: async () => body, config: () => ({ server: { roots } }) }, { pages }).localRoutes[0][2]({});
  // Another pane of the same session (a split) is the same terminal for the page. The terminal is the owner's: a file
  // outside the folders of the setting opens too (in its own folder); a private folder and Hoprig's own never.
  const r = await call({ term: '%4', cwd: repo, items: [{ path: path.join(repo, 'src', 'cart.js'), line: 2 }, { path: path.join(outside, 'secret.txt') }, { path: path.join(outside, 'no-ai', 'mine.md') }, { path: process.env.HOPRIG_STATE_DIR }] });
  assert.equal(r.page, true);
  assert.equal(r.shown, 2);
  assert.deepEqual(r.refused.map((x) => x.i), [2, 3]);
  assert.match(r.refused[0].why, /private/);
  assert.match(r.refused[1].why, /own folders/);
  assert.equal(a.sent.length, 1);
  assert.equal(a.sent[0].binary, true);
  assert.deepEqual(JSON.parse(a.sent[0].d.toString('utf8')), { t: 'open', opens: [{ dir: repo, file: 'src/cart.js', line: 2, col: 0 }, { dir: outside, file: 'secret.txt', line: 0, col: 0 }] });
  assert.deepEqual([b.sent.length, old.sent.length], [0, 0]);
  // a closes: b is the page now; b closes: there is none.
  a.emit('close');
  await call({ term: '%3', cwd: repo, items: [{ path: repo }] });
  assert.equal(b.sent.length, 1);
  b.emit('close');
  assert.deepEqual(await call({ term: '%3', cwd: repo, items: [{ path: repo }] }), { page: false, refused: [], shown: 0 });
  assert.deepEqual(await call({ term: '%9', cwd: repo, items: [{ path: repo }] }), { term: false }, 'not a terminal of this dashboard');
  await assert.rejects(call({ term: 'x y', items: [{ path: repo }] }), (e) => e.status === 400);
  await assert.rejects(call({ term: '%3', items: [] }), (e) => e.status === 400);
});

test('the route answers only this computer with the key of the dashboard file', { timeout: 60_000 }, async (t) => {
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  const { runningKey } = await import('../../src/server/dashboardfile.mjs');
  saveConfig({ server: { backend: 'pty', roots, passwordHash: await hashPassword('first-password') } });
  const backend = { kind: 'pty', capabilities: {}, list: async () => [{ session: 's', id: 'pty-1', sid: 'pty-1' }], capture: async () => '' };
  const app = createServer({ backend, watch: false, serverFacts: { publicIps: [], dmi: {}, localDisplay: false } });
  const { port } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const url = `http://127.0.0.1:${port}/api/local/code-open`;
  const body = JSON.stringify({ term: 'pty-1', cwd: repo, items: [{ path: repo }] });
  const post = (headers) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
  for (const headers of [{}, { 'x-hoprig-local-key': 'wrong' }, { 'x-hoprig-local-key': runningKey(), 'x-forwarded-for': '203.0.113.9' }]) {
    const r = await post(headers);
    assert.ok([403, 404].includes(r.status), `${JSON.stringify(Object.keys(headers))}: ${r.status}`);
  }
  const ok = await post({ 'x-hoprig-local-key': runningKey() });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { page: false, refused: [], shown: 0 }, 'no page shows it');
});

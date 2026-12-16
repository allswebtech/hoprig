// The editor opens folders and files outside the folders the dashboard may show, for the owner's own page only (this
// dashboard's signed-in page, or a main computer of the owner's that relays its own page): every folder this user can
// open, as a terminal can. The locks stay: Hoprig's state and settings folders, the workspace's credentials folder,
// any private folder (no-ai), git's own folder, a link that leads into one of them. Anyone else (another dashboard's
// plain token, Tia's token) keeps to the folders of the setting. A save outside asks for the version it read, a delete
// for its confirm, as inside. Also: the open box's completion (/api/code/complete), where a full path opens
// (/api/code/where), and a file's bytes for a picture, a PDF or a download (/api/code/raw).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('editor-outside');
test.after(() => box.cleanup());
process.env.HOME = box.home;
process.env.USERPROFILE = box.home; // os.homedir() reads this one on Windows (the open box's "~")

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');
const { OWNER_PAGE_HEADER } = await import('../../src/machines/relay.mjs');

const projects = path.join(box.root, 'projects');
const outside = path.join(box.root, 'elsewhere');
const ws = box.workspace;
for (const d of [path.join(projects, 'app'), path.join(outside, 'docs'), path.join(outside, 'no-ai'), path.join(ws, 'credentials'), path.join(box.home, 'notes')]) fs.mkdirSync(d, { recursive: true });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnxEIGBgYGBgYAAAX+wP9Rp0eTQAAAABJRU5ErkJggg==', 'base64');
fs.writeFileSync(path.join(outside, 'notes.txt'), 'outside\n');
fs.writeFileSync(path.join(outside, 'docs', 'guide.md'), '# Guide\n');
fs.writeFileSync(path.join(outside, 'shot.png'), PNG);
fs.writeFileSync(path.join(outside, 'fake.png'), '<html><script>alert(1)</script></html>');
fs.writeFileSync(path.join(outside, 'paper.pdf'), '%PDF-1.4\n%fake but shaped\n');
fs.writeFileSync(path.join(outside, 'page.html'), '<script>alert(1)</script>');
fs.writeFileSync(path.join(outside, 'blob.dat'), PNG); // a picture under another name: shown as one
fs.writeFileSync(path.join(outside, 'no-ai', 'mine.md'), 'private\n');
fs.writeFileSync(path.join(ws, 'credentials', 'key.env'), 'KEY=fake-key-123\n');
fs.writeFileSync(path.join(box.state, 'state.json'), '{}\n');
fs.writeFileSync(path.join(box.home, 'notes', 'todo.md'), 'milk\n');
const links = process.platform !== 'win32';
if (links) {
  fs.symlinkSync(box.state, path.join(outside, 'to-state'));
  fs.symlinkSync(path.join(outside, 'no-ai'), path.join(outside, 'to-private'));
  fs.symlinkSync(path.join(ws, 'credentials', 'key.env'), path.join(outside, 'key-link.env'));
  fs.symlinkSync(path.join(outside, 'docs'), path.join(outside, 'docs-link'));
}

saveConfig({ server: { passwordHash: await hashPassword('right-password'), port: 1, roots: [projects] } });
const backend = { kind: 'pty', capabilities: {}, list: async () => [], capture: async () => '', create: async ({ name }) => ({ name }) };
const app = createServer({ backend, watch: false, dashboardFile: false, machines: { claudeVersion: async () => null }, editor: { cleanup: false } });
const { port } = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
test.after(() => app.close());

const call = async (method, p, body, headers = {}) => {
  const r = await fetch(base + p, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Origin: base, ...headers }, body: body ? JSON.stringify(body) : undefined,
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    /* bytes */
  }
  return { status: r.status, json, buf, headers: r.headers };
};
const cookie = (await call('POST', '/api/login', { password: 'right-password' })).headers.get('set-cookie').split(';')[0];
const q = (o) => new URLSearchParams(o).toString();
const get = (p, o, h = { Cookie: cookie }) => call('GET', `${p}?${q(o)}`, null, h);
const post = (p, body, h = { Cookie: cookie }) => call('POST', p, body, h);

test('the owner opens a folder outside the allowed ones: list, read, save over the version read, delete only with its confirm', async () => {
  let r = await get('/api/code/tree', { root: outside, dir: '' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const names = r.json.entries.map((e) => e.name);
  assert.ok(names.includes('notes.txt') && names.includes('docs'));
  assert.ok(!names.includes('no-ai'), 'a private folder is never listed');
  if (links) assert.ok(!names.includes('to-state') && !names.includes('to-private') && !names.includes('key-link.env'), 'links into a locked place are not listed');
  r = await get('/api/code/file', { root: outside, path: 'notes.txt' });
  assert.deepEqual([r.status, r.json.text], [200, 'outside\n']);
  const v = r.json.version;
  assert.equal((await post('/api/code/file', { root: outside, path: 'notes.txt', text: 'changed\n', version: '0000000000000000' })).status, 409, 'a save over another version');
  assert.equal((await post('/api/code/file', { root: outside, path: 'notes.txt', text: 'changed\n' })).status, 400, 'a save without a version');
  assert.equal(fs.readFileSync(path.join(outside, 'notes.txt'), 'utf8'), 'outside\n');
  r = await post('/api/code/file', { root: outside, path: 'notes.txt', text: 'changed\n', version: v });
  assert.equal(r.status, 200);
  assert.equal(fs.readFileSync(path.join(outside, 'notes.txt'), 'utf8'), 'changed\n');
  assert.equal((await post('/api/code/create', { root: outside, path: 'gone.txt', kind: 'file' })).status, 200);
  assert.equal((await post('/api/code/delete', { root: outside, path: 'gone.txt' })).status, 400, 'a delete without its confirm');
  assert.ok(fs.existsSync(path.join(outside, 'gone.txt')));
  assert.equal((await post('/api/code/delete', { root: outside, path: 'gone.txt', confirm: true })).status, 200);
  assert.ok(!fs.existsSync(path.join(outside, 'gone.txt')));
  // A folder of the home that is no project opens too.
  assert.equal((await get('/api/code/file', { root: path.join(box.home, 'notes'), path: 'todo.md' })).status, 200);
});

test('the locks hold outside too: Hoprig\'s own folders, the credentials folder, a private folder, git\'s, a link into one, a relative path', async () => {
  const no = async (root, p = '') => (await get(p ? '/api/code/file' : '/api/code/tree', p ? { root, path: p } : { root, dir: '' })).status;
  assert.equal(await no(box.state), 403, 'the state folder');
  assert.equal(await no(box.config), 403, 'the settings folder');
  assert.equal(await no(box.state, 'state.json'), 403);
  assert.equal(await no(path.join(ws, 'credentials')), 403, 'the credentials folder');
  assert.equal(await no(ws, 'credentials/key.env'), 403);
  assert.equal(await no(box.profiles), 403, 'the providers\' folder');
  assert.equal(await no(path.join(outside, 'no-ai')), 403, 'a private folder as the root');
  assert.equal(await no(outside, 'no-ai/mine.md'), 403, 'a private folder inside');
  assert.equal(await no('elsewhere'), 403, 'a relative root');
  assert.equal(await no(`${outside}/../elsewhere`), 200, 'a path with .. is the folder it names (resolved first)');
  assert.equal((await get('/api/code/file', { root: outside, path: '../elsewhere/notes.txt' })).status, 400, 'a path inside cannot go up');
  if (links) {
    assert.equal(await no(path.join(outside, 'to-state')), 403, 'a link to the state folder as the root');
    assert.equal(await no(outside, 'to-state/state.json'), 403, 'through a link to the state folder');
    assert.equal(await no(path.join(outside, 'to-private')), 403, 'a link to a private folder');
    assert.equal(await no(outside, 'to-private/mine.md'), 403);
    assert.equal(await no(outside, 'key-link.env'), 403, 'a link to a sign-in file');
    assert.equal(await no(outside, 'docs-link/guide.md'), 200, 'a link that stays inside the opened folder opens');
  }
  if (process.platform === 'linux') assert.equal(await no('/proc/self', 'environ'), 403, 'the system\'s view of a process');
  assert.equal(fs.readFileSync(path.join(ws, 'credentials', 'key.env'), 'utf8'), 'KEY=fake-key-123\n');
});

test('only the owner\'s own page reaches outside: another dashboard\'s plain token keeps to the setting, Tia never, a main computer of the owner\'s with its page mark does', async () => {
  const plain = createToken('script').token;
  const hub = createToken('main', { hub: true }).token;
  const t = (tok, extra = {}) => ({ Authorization: `Bearer ${tok}`, Origin: '', ...extra });
  assert.equal((await get('/api/code/file', { root: outside, path: 'docs/guide.md' }, t(plain))).status, 403, 'a plain token: outside the setting');
  assert.equal((await get('/api/code/tree', { root: path.join(projects, 'app'), dir: '' }, t(plain))).status, 200, 'a plain token still reaches the allowed folders');
  assert.equal((await get('/api/code/file', { root: outside, path: 'docs/guide.md' }, t(hub))).status, 403, 'a main computer without its page mark');
  assert.equal((await get('/api/code/file', { root: outside, path: 'docs/guide.md' }, t(hub, { [OWNER_PAGE_HEADER]: '1' }))).status, 200, 'a main computer\'s own page');
  assert.ok([401, 403].includes((await get('/api/code/file', { root: outside, path: 'docs/guide.md' }, t(`tia_${'A'.repeat(43)}`))).status), 'Tia');
  assert.equal((await get('/api/code/complete', { path: `${outside}/` }, t(plain))).status, 403, 'the open box too');
  assert.equal((await get('/api/code/raw', { root: outside, path: 'shot.png' }, t(plain))).status, 403, 'and the bytes');
  assert.ok([401, 403].includes((await get('/api/code/file', { root: outside, path: 'docs/guide.md' }, {})).status), 'no sign-in');
});

test('the open box completes a typed path: folders first, a private folder never, ~ is the home folder; a relative path is refused', async () => {
  let r = await get('/api/code/complete', { path: `${outside}/` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.dir, outside);
  const names = r.json.entries.map((e) => e.name);
  assert.equal(r.json.entries[0].kind, 'dir');
  assert.ok(names.includes('docs') && names.includes('notes.txt'));
  assert.ok(!names.includes('no-ai'), 'never a private folder');
  if (links) assert.ok(!names.includes('to-state') && !names.includes('to-private'), 'never a link into a locked place');
  r = await get('/api/code/complete', { path: path.join(outside, 'DO') });
  assert.deepEqual(r.json.entries.map((e) => [e.name, e.kind, e.path]), [['docs', 'dir', path.join(outside, 'docs')], ...(links ? [['docs-link', 'dir', path.join(outside, 'docs-link')]] : [])], 'by the start of the name, any case');
  r = await get('/api/code/complete', { path: '~/no' });
  assert.deepEqual(r.json.entries.map((e) => e.path), [path.join(box.home, 'notes')]);
  assert.equal((await get('/api/code/complete', { path: 'elsewhere/' })).status, 400, 'a relative path');
  assert.equal((await get('/api/code/complete', { path: `${box.state}/` })).status, 403, 'Hoprig\'s own folder is not listed');
  assert.equal((await get('/api/code/complete', { path: `${outside}/no-ai/` })).status, 403);
});

test('where a full path opens: a folder itself, a file in its repository or its own folder; the locks refuse', async () => {
  fs.mkdirSync(path.join(outside, 'repo', '.git'), { recursive: true });
  fs.mkdirSync(path.join(outside, 'repo', 'src'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'repo', 'src', 'a.js'), 'a\n');
  assert.deepEqual((await get('/api/code/where', { path: path.join(outside, 'docs') })).json, { dir: path.join(outside, 'docs') });
  assert.deepEqual((await get('/api/code/where', { path: path.join(outside, 'docs', 'guide.md') })).json, { dir: path.join(outside, 'docs'), file: 'guide.md' });
  assert.deepEqual((await get('/api/code/where', { path: path.join(outside, 'repo', 'src', 'a.js') })).json, { dir: path.join(outside, 'repo'), file: 'src/a.js' });
  assert.deepEqual((await get('/api/code/where', { path: '~/notes/todo.md' })).json, { dir: path.join(box.home, 'notes'), file: 'todo.md' });
  assert.equal((await get('/api/code/where', { path: 'notes.txt' })).status, 400);
  assert.equal((await get('/api/code/where', { path: path.join(outside, 'nothing') })).status, 404);
  assert.equal((await get('/api/code/where', { path: path.join(outside, 'no-ai', 'mine.md') })).status, 403);
  assert.equal((await get('/api/code/where', { path: path.join(box.state, 'state.json') })).status, 403);
  fs.rmSync(path.join(outside, 'repo'), { recursive: true });
});

test('a file\'s bytes: a picture or a PDF shown when the bytes are one, anything else only as a download; never a page of this site', async () => {
  let r = await get('/api/code/raw', { root: outside, path: 'shot.png' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.match(r.headers.get('content-disposition'), /^inline/);
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(r.buf, PNG);
  r = await get('/api/code/raw', { root: outside, path: 'blob.dat' });
  assert.equal(r.headers.get('content-type'), 'image/png', 'judged by its bytes, not its name');
  r = await get('/api/code/raw', { root: outside, path: 'paper.pdf' });
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^inline/);
  for (const f of ['fake.png', 'page.html', 'notes.txt']) {
    r = await get('/api/code/raw', { root: outside, path: f });
    assert.equal(r.headers.get('content-type'), 'application/octet-stream', f);
    assert.match(r.headers.get('content-disposition'), /^attachment/, f);
  }
  r = await get('/api/code/raw', { root: outside, path: 'shot.png', download: '1' });
  assert.match(r.headers.get('content-disposition'), /^attachment/);
  assert.equal((await get('/api/code/raw', { root: ws, path: 'credentials/key.env' })).status, 403);
  assert.equal((await get('/api/code/raw', { root: outside, path: 'no-ai/mine.md' })).status, 403);
  if (links) assert.equal((await get('/api/code/raw', { root: outside, path: 'key-link.env' })).status, 403);
});

test('a file read for the editor says how it is shown: a picture or a PDF by its bytes, other binary files not as text', async () => {
  const kind = async (p) => {
    const r = await get('/api/code/file', { root: outside, path: p });
    return [r.json.binary === true, r.json.view || null];
  };
  assert.deepEqual(await kind('shot.png'), [true, 'image']);
  assert.deepEqual(await kind('blob.dat'), [true, 'image']);
  assert.deepEqual(await kind('paper.pdf'), [false, null], 'this one is text-shaped bytes');
  fs.writeFileSync(path.join(outside, 'real.pdf'), Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 0xff, 0xfe, 1])]));
  assert.deepEqual(await kind('real.pdf'), [true, 'pdf']);
  assert.deepEqual(await kind('fake.png'), [false, null], 'a page named .png is text, never a picture');
  fs.writeFileSync(path.join(outside, 'zip.bin'), Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0xff]));
  assert.deepEqual(await kind('zip.bin'), [true, null]);
});

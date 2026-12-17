// A picture the chat names opens in its viewer (src/chat/picture.mjs, GET /api/chats/<id>/picture?path=): a picture
// of the chat's folder; one in another folder that the chat itself read and then named by its file name only (a
// helper wrote it in another project of the workspace); one outside the folders Files may open that the chat named.
// Only real pictures by their content, never one in a folder of keys, a private folder or one the chat never named, and
// behind the sign-in; a refusal says the path and why. Claude Code is the stand-in (fixtures/fake-claude.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(32, 1)]);
const JPEG = Buffer.concat([Buffer.from('ffd8ffe000104a464946', 'hex'), Buffer.alloc(16, 2)]);

const until = async (what, fn, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const x = await fn();
    if (x) return x;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
};

function request(base, method, p, { body, raw, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw || (body === undefined ? null : JSON.stringify(body));
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', Origin: base } : {}), ...headers } }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const bytes = Buffer.concat(parts);
        let json = null;
        try {
          json = JSON.parse(bytes.toString('utf8'));
        } catch {
          /* a picture */
        }
        resolve({ status: res.statusCode, json, bytes, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('the kind of a picture is read from its first bytes, not its name', async () => {
  const { pictureType } = await import('../../src/chat/picture.mjs');
  assert.equal(pictureType(PNG), 'image/png');
  assert.equal(pictureType(JPEG), 'image/jpeg');
  assert.equal(pictureType(Buffer.from('GIF89a......')), 'image/gif');
  assert.equal(pictureType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  for (const no of ['<svg xmlns="x">', '<html><script>', 'just text', '']) assert.equal(pictureType(Buffer.from(no)), null, no);
});

test('what a chat names: paths of its tools, paths and names in its texts', async () => {
  const { namedPictures } = await import('../../src/chat/picture.mjs');
  const n = namedPictures([
    { kind: 'tool', input: { file_path: '/w/other/shots/a.png' } },
    { kind: 'tool', input: { command: 'ls /w/third/b.jpg && cp x.png /tmp/c.webp', path: '/w/logs' } },
    { kind: 'tool-result', text: 'wrote /w/fourth/d.gif.' },
    { kind: 'text', text: '| `e.png` | feed |' },
  ]);
  // Each as this computer's absolute path (on Windows with its drive and backslashes).
  assert.deepEqual(n.files, ['/w/other/shots/a.png', '/w/third/b.jpg', '/tmp/c.webp', '/w/fourth/d.gif'].map((p) => path.resolve(p)));
  assert.ok(n.folders.includes(path.resolve('/w/logs')) && n.folders.includes(path.resolve('/w/other/shots')));
  for (const name of ['a.png', 'b.jpg', 'x.png', 'c.webp', 'd.gif', 'e.png']) assert.ok(n.names.has(name), name);
});

test('the picture route of a chat', { timeout: 120_000, skip: process.platform === 'win32' && 'the stand-ins are POSIX' }, async (t) => {
  const box = sandbox('chatpic');
  const work = path.join(box.root, 'work'); // the folders Files may open
  const proj = path.join(work, 'proj'); // the chat's folder
  const other = path.join(work, 'site', 'marketing', 'stars'); // another project of the same workspace
  const far = path.join(box.root, 'far'); // outside the folders Files may open
  for (const d of [path.join(proj, 'shots'), other, path.join(far, 'credentials'), path.join(far, 'no-ai')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(proj, 'shots', 'cart.png'), PNG);
  fs.writeFileSync(path.join(proj, 'fake.png'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  for (const n of ['Stars-4x5.png', 'Stars-1x1.png']) fs.writeFileSync(path.join(other, n), PNG);
  fs.writeFileSync(path.join(far, 'shot.jpg'), JPEG);
  fs.writeFileSync(path.join(far, 'never-named.png'), PNG);
  fs.writeFileSync(path.join(far, 'credentials', 'key.png'), PNG);
  fs.writeFileSync(path.join(far, 'no-ai', 'note.png'), PNG);

  const { saveConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') }, sessionDefaults: { permissionMode: 'bypassPermissions' } });
  writeProfile('sub', { label: 'Main' });
  const { createToken } = await import('../../src/machines/tokens.mjs');
  const hub = createToken('hub', { hub: true }).token; // the main computer that relays this computer's pages
  const app = createServer({
    watchTickMs: 300, dashboardFile: false,
    chat: { command: { command: process.execPath, args: [FAKE_CLAUDE] }, resolveEnv: async () => ({ ...process.env }), idleMs: 60_000 },
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  const cookie = await new Promise((resolve) => {
    const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => {
      res.resume();
      resolve(res.headers['set-cookie'][0].split(';')[0]);
    });
    req.end(JSON.stringify({ password: 'pw-for-tests' }));
  });
  const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie } });
  const id = (await owner('POST', '/api/chats', { dir: proj, profile: 'sub' })).json.id;
  const A = `/api/chats/${id}`;
  const say = async (text, done) => {
    assert.equal((await owner('POST', `${A}/send`, { text })).status, 200);
    await until(text, async () => (await owner('GET', A)).json.events.some(done));
  };
  // The chat reads a picture a helper wrote in another project, one far outside, one in a folder of keys, then names
  // them by their file names only, as a reply's table does.
  for (const f of [path.join(other, 'Stars-4x5.png'), path.join(far, 'shot.jpg'), path.join(far, 'credentials', 'key.png'), path.join(far, 'no-ai', 'note.png')]) {
    await say(`read ${f}`, (e) => e.kind === 'tool' && e.input && e.input.file_path === f);
  }
  await say('see Stars-4x5.png and Stars-1x1.png', (e) => e.kind === 'text' && e.text.includes('Stars-1x1.png'));
  const pic = (p) => owner('GET', `${A}/picture?path=${encodeURIComponent(p)}`);

  // ---- a picture of the chat's folder: by its path in the folder and by its full path ----
  for (const p of ['shots/cart.png', './shots/cart.png', path.join(proj, 'shots', 'cart.png')]) {
    const r = await pic(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers['content-type'], 'image/png');
    assert.equal(r.bytes.compare(PNG), 0);
    assert.match(r.headers['content-security-policy'], /sandbox/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  }
  // ---- named by its file name only, in another project: found where the chat read it; its neighbour the chat named ----
  for (const p of ['Stars-4x5.png', 'Stars-1x1.png', path.join(other, 'Stars-4x5.png')]) {
    const r = await pic(p);
    assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.json)}`);
    assert.equal(r.bytes.compare(PNG), 0);
  }
  // ---- outside the folders Files may open: only what the chat named; the kind by the content ----
  const shot = await pic(path.join(far, 'shot.jpg'));
  assert.equal(shot.status, 200, JSON.stringify(shot.json));
  assert.equal(shot.headers['content-type'], 'image/jpeg');
  assert.equal((await pic('shot.jpg')).status, 200, 'by its name, where the chat read it');
  const never = await pic(path.join(far, 'never-named.png'));
  assert.equal(never.status, 403);
  assert.equal(never.json.path, path.join(far, 'never-named.png'), 'the refusal says the path');
  assert.match(never.json.error, /outside the folders Files may open, and this chat never named it/);
  // ---- never: a folder of keys, a private folder, a file that is no picture, a way up ----
  const key = await pic(path.join(far, 'credentials', 'key.png'));
  assert.equal(key.status, 403);
  assert.match(key.json.error, /holds keys or a sign-in/);
  assert.equal((await pic(path.join(far, 'no-ai', 'note.png'))).status, 403);
  const fake = await pic('fake.png');
  assert.equal(fake.status, 415);
  assert.match(fake.json.error, /is not a picture/);
  assert.equal((await pic('../far/shot.jpg')).status, 400);
  assert.equal((await pic('notes.txt')).status, 400);
  // ---- gone: the path it looked for, and why ----
  const gone = await pic('shots/gone.png');
  assert.equal(gone.status, 404);
  assert.equal(gone.json.path, path.join(proj, 'shots', 'gone.png'));
  assert.match(gone.json.error, /There is no picture at/);
  // ---- behind the sign-in; the main computer's token (its page shows this computer's chat) is let in, Tia's is not ----
  assert.equal((await request(base, 'GET', `${A}/picture?path=shots%2Fcart.png`)).status, 401);
  const relayed = await request(base, 'GET', `${A}/picture?path=Stars-4x5.png`, { headers: { Authorization: `Bearer ${hub}` } });
  assert.equal(relayed.status, 200);
  assert.equal(relayed.bytes.compare(PNG), 0);
  assert.equal((await request(base, 'GET', `${A}/picture?path=shots%2Fcart.png`, { headers: { Authorization: 'Bearer tia_made-up' } })).status, 401);

  // ---- a picture the owner attached: its thumbnail, here and through the main computer ----
  const up = await request(base, 'POST', `${A}/upload`, { raw: PNG, headers: { Cookie: cookie, 'X-File-Name': 'shot.png' } });
  assert.equal(up.status, 200);
  const name = path.basename(up.json.path);
  assert.equal((await owner('GET', `${A}/attachment?name=${encodeURIComponent(name)}`)).status, 200);
  const thumb = await request(base, 'GET', `${A}/attachment?name=${encodeURIComponent(name)}`, { headers: { Authorization: `Bearer ${hub}` } });
  assert.equal(thumb.status, 200, 'the main computer relays the thumbnail of a chat here');
  assert.equal(thumb.bytes.compare(PNG), 0);
  assert.equal((await request(base, 'GET', `${A}/attachment?name=${encodeURIComponent(name)}`, { headers: { Authorization: 'Bearer tia_made-up' } })).status, 401);
});

// What the page shows of an error the server answered (web/lib.js api()): the server's sentence as it wrote it. Only a
// plain first word gets its capital; a name, an address or a path stays as it is, since a copied user or host name
// with a capital is another one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

globalThis.location ||= { hash: '', search: '', pathname: '/', origin: 'http://localhost:7433', href: 'http://localhost:7433/' };
let answer = { status: 400, body: {} };
globalThis.fetch = async () => ({ status: answer.status, ok: answer.status < 400, json: async () => answer.body });
const { api } = await import('../../web/lib.js');

const shown = async (error) => {
  answer = { status: 400, body: { error } };
  try {
    await api('/api/x', {});
  } catch (e) {
    return e.message;
  }
  throw new Error('no error');
};

test('COMPUTERS-23: a server sentence that starts with a name, an address or a path is shown as the server wrote it', async () => {
  for (const s of [
    "testpc's host key is not known yet (or changed). Connect once by hand to check and accept it: ssh testpc",
    "nobody@127.0.0.1's host key is not known yet (or changed).",
    'http://192.0.2.10:7433 is not encrypted (http://): the token would cross the network readable.',
    'instance-20261118-103654 was not added with a key file.',
    'pc-b is offline or its dashboard is not running.',
    '~/shop is not a folder',
    'testpc did not answer in time.',
    'git could not read the AI brain',
    '/srv/app is not a folder',
    'shop/README.md is not a file: nothing was moved',
  ]) assert.equal(await shown(s), s);
});

test('COMPUTERS-23: a sentence the server starts with a plain small word still gets its capital', async () => {
  assert.equal(await shown('there is no AI brain in the workspace yet'), 'There is no AI brain in the workspace yet');
  assert.equal(await shown('give at least one folder'), 'Give at least one folder');
  assert.equal(await shown('name: a project name'), 'Name: a project name');
  assert.equal(await shown('Wrong password.'), 'Wrong password.');
  answer = { status: 500, body: {} };
  await assert.rejects(api('/api/x', {}), { message: 'Request failed (500)' });
});

test('SETTINGS-20: a page that finds itself signed out goes to the sign-in page with its #part, to come back to it', async () => {
  location.hash = '#/settings/security';
  answer = { status: 401, body: { error: 'log in first' } };
  await assert.rejects(api('/api/x'), { status: 401, message: 'Signed out' });
  assert.equal(location.href, '/login#/settings/security');
  location.hash = '';
  await assert.rejects(api('/api/x'), { status: 401 });
  assert.equal(location.href, '/login');
});

// The words the server starts a sentence with in small letters (every literal error of src/): each gets its capital,
// except a program or a field name, which is shown as written.
const NAMES = new Set(['approx', 'asc', 'cloudflared', 'cpu', 'do', 'gh', 'git', 'github', 'http', 'ids', 'n', 'op', 'sudo', 'tar', 'tls', 'unzip', 'ultracode']);
test('COMPUTERS-23: every plain word the server starts an error with still gets its capital', async () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.mjs')) files.push(p); } };
  walk(fileURLToPath(new URL('../../src', import.meta.url)));
  // Desk's own process (src/desk, but for the dashboard's side of it, dashfeature.mjs) answers Desk's own page
  // (web/desk/desk.js), which turns its code words into words of its own: none of its errors reaches web/lib.js.
  const deskDir = fileURLToPath(new URL('../../src/desk', import.meta.url)) + path.sep;
  files.splice(0, files.length, ...files.filter((f) => !f.startsWith(deskDir) || path.basename(f) === 'dashfeature.mjs'));
  // Also a fallback (e.message || 'server error') and an error made with its sentence first (new Error('…')).
  const lead = /(?:error: |Error\(\s*(?:\d+|'[a-z-]+'),\s*|\bbad\(|\bfail\(\d+,\s*|new [A-Za-z]*Error\(\s*|(?:message|error) \|\| )['`]([a-z]+)[ ,:'`]/g;
  const words = new Set(files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(lead)].map((m) => m[1])));
  assert.ok(words.size > 200, `${words.size} words found`);
  assert.ok(words.has('server'), 'the fallback "server error" is among them');
  for (const w of words) {
    const s = await shown(`${w} x`);
    assert.equal(s, NAMES.has(w) ? `${w} x` : `${w[0].toUpperCase()}${w.slice(1)} x`, w);
  }
});

// Desk's pages (web/desk/) against Desk's real server (src/desk/server.mjs), through the server tests'
// kit: the server answers the three page files of web/desk with the strict CSP, and the pages, run in the stand-in
// DOM with their fetch sent to the real listener, sign in with the owner's ticket (/#signin=<token>), open the inbox
// and a chat the fake transport brought, reply through the outbox, and say a refusal in their own words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd4s-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const WEB = fileURLToPath(new URL('../../web/desk/', import.meta.url));
const { FakeElement, texts } = await import('../chat/fakedom.mjs');
const { kit, clock } = await import('./server/kit.mjs');
const { callDesk } = await import('../../src/desk/localapi.mjs');
const { fakePerson } = await import('./fakes/transport.mjs');

const now = clock(Date.UTC(2026, 11, 21, 9));
const k = await kit(tmp, { now });
// The store and the sign-ins are closed before the folder goes (Windows refuses to delete a SQLite file that is open).
test.after(async () => {
  await k.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
// The kit writes stand-in page files; the real ones are served here.
for (const f of ['index.html', 'desk.js', 'desk.css']) fs.copyFileSync(path.join(WEB, f), path.join(k.dir, 'web', f));
fs.cpSync(path.join(WEB, 'm'), path.join(k.dir, 'web', 'm'), { recursive: true });

// The pages' fetch, sent to the real listener with the cookie the server set (a browser keeps it for its origin).
let cookie = null;
globalThis.fetch = async (url, init = {}) => {
  const r = await k.call(init.method || 'GET', url, { cookie, ...(init.body ? { body: JSON.parse(init.body) } : {}) });
  const set = [].concat(r.headers['set-cookie'] || [])[0];
  if (set) cookie = set.split(';')[0];
  return { status: r.status, ok: r.status < 300, json: async () => r.json ?? {} };
};
delete globalThis.WebSocket;
globalThis.matchMedia = (q) => ({ matches: q.includes('min-width') });
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '', pathname: '/', search: '', protocol: 'https:', host: 'shop-desk.example.test' };
globalThis.history = { replaceState: () => (location.hash = '') };
const D = await import('../../web/desk/desk.js');

const all = (n, out = []) => {
  if (n instanceof FakeElement) {
    out.push(n);
    for (const c of n.children) all(c, out);
  }
  return out;
};
const words = (n) => texts(n).join(' ').replace(/\s+/g, ' ');

test('the server answers the three page files with the strict CSP', async () => {
  for (const [p, type, file] of [['/', /^text\/html/, 'index.html'], ['/desk.js', /^text\/javascript/, 'desk.js'], ['/desk.css', /^text\/css/, 'desk.css']]) {
    const r = await k.call('GET', p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-type'], type, p);
    assert.equal(r.text, fs.readFileSync(path.join(WEB, file), 'utf8'), `${p} is web/desk/${file}`);
    const csp = r.headers['content-security-policy'];
    for (const part of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'"]) assert.ok(csp.includes(part), `${p}: ${part}`);
  }
});

test('the pages sign in with the owner\'s ticket, show the inbox, open a chat and reply through the outbox', async () => {
  const ownerCookie = await k.owner();
  const linked = await k.call('POST', '/api/numbers/link', { cookie: ownerCookie, body: { label: 'Shop' } });
  assert.equal(linked.status, 200, linked.text);
  const fake = k.fakes.get(linked.json.number);
  await fake.scan();
  await fake.inbound({ text: 'Namaste, price list?', person: fakePerson(1) });
  const { ticket } = await callDesk('POST /local/ticket', {}, { key: k.key, socket: k.socket });
  location.hash = `#signin=${ticket}`;
  const root = new FakeElement('div');
  await D.boot(root);
  assert.equal(root.dataset.screen, 'inbox', words(root));
  assert.equal(location.hash, '', 'the ticket leaves the address');
  const row = all(root).find((e) => e.tag === 'a' && /\brow\b/.test(e.className));
  assert.ok(row && words(row).includes('Test Person 1') && words(row).includes('Namaste, price list?'), words(root));
  location.hash = row.attrs.href;
  await D.route();
  assert.equal(root.dataset.screen, 'chat');
  assert.ok(words(root).includes('Namaste, price list?'));
  const text = all(root).find((e) => e.tag === 'textarea');
  text.value = 'Ji, abhi bhejte hain';
  const form = all(root).find((e) => e.tag === 'form' && /\bcomposer\b/.test(e.className));
  await form.listeners.submit({ preventDefault() {} });
  await k.settle();
  assert.ok(fake.sent.some((s) => s.message.body === 'Ji, abhi bhejte hain'), 'the fake transport sent the reply');
});

test('a refusal of the server is said in the page\'s words, never as its code', async () => {
  const e = await D.api('chat', { params: { chat: 'h_doesnotexist0' } }).catch((x) => x);
  assert.equal(e.status, 404);
  assert.equal(e.code, 'not-found');
  assert.equal(e.message, D.WORDS.errors['not-found']);
});

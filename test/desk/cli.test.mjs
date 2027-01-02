// `hoprig desk` (src/addons/deskcli.mjs): its state, on and off through the add-on, link by QR or pairing code,
// unlink and export through Desk's local routes (stand-ins here), and its refusal inside a coding tool's shell.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-cli-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'st'), HOPRIG_TOOLS_DIR: path.join(home, 'tools') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const C = await import('../../src/addons/deskcli.mjs');
const P = await import('../../src/desk/paths.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { RESERVED } = await import('../../src/profiles.mjs');
const { helpText } = await import('../../src/helptext.mjs');
const { HELP_ALL } = await import('../../src/helpall.mjs');

const io = () => {
  const o = { lines: [], errs: [] };
  o.out = (t) => o.lines.push(String(t));
  o.err = (t) => o.errs.push(String(t));
  return o;
};
const STATUS = { schema: 1, numbers: [{ id: 'n_shop1234', kind: 'qr', label: 'Shop', state: 'open', phone: '919800000000' }, { id: 'n_api99999', kind: 'api', label: 'Sales', state: 'token' }], waiting: 2, rulesToApprove: 1, tokenEnds: [] };
const fakeDesk = (o = {}) => ({
  calls: [],
  look: async () => (o.up === false ? null : STATUS),
  address: () => ({ url: 'https://pc-desk.example.com', kind: 'custom' }),
  status: async () => ({ installed: !!o.installed }),
  async install() { this.calls.push('install'); return { ok: true }; },
  async start() { this.calls.push('start'); return { ok: true, said: 'Inbox runs: https://pc-desk.example.com' }; },
  async stop() { this.calls.push('stop'); return { ok: true, said: 'Inbox is off. Its chats, numbers and settings stay on this computer.' }; },
});
const ROUTES = { 'POST /local/link': {}, 'POST /local/unlink': {}, 'POST /local/export': {}, 'POST /local/api-check': {} };
fs.mkdirSync(P.deskKeyDir(), { recursive: true });
fs.writeFileSync(P.localKeyFile(), `${'k'.repeat(43)}\n`);

test('desk is a command word, with its help and its line in the long help', async () => {
  assert.ok(RESERVED.has('desk'), 'a provider cannot be named desk');
  const text = await helpText('desk', null, '');
  assert.match(text, /hoprig desk on \| off/);
  assert.match(text, /hoprig desk link \[--phone <number>\]/);
  assert.match(HELP_ALL, /hoprig desk {17}Inbox \(your WhatsApp numbers\)/);
  assert.doesNotMatch(C.USAGE, /serve/, 'serve is what the add-on runs, not in the list');
});

test('inside a coding tool\'s shell every desk command is refused', async () => {
  for (const args of [[], ['on'], ['off'], ['link'], ['export'], ['api-check'], ['api-check', 'off']]) {
    const o = io();
    const d = fakeDesk();
    assert.equal(await C.main(args, { ...o, desk: d, env: { CLAUDECODE: '1' } }), 2);
    assert.match(o.errs[0], /not from inside a coding tool's session \(CLAUDECODE is set\)/);
    assert.deepEqual(d.calls, []);
  }
});

test('status: off, on with its numbers and what waits, on but not answering', async () => {
  let o = io();
  assert.equal(await C.main([], { ...o, desk: fakeDesk(), env: {} }), 0);
  assert.deepEqual(o.lines, ['Inbox is off. Turn it on: hoprig desk on']);
  saveConfig({ desk: { on: true, port: 7436 } });
  o = io();
  assert.equal(await C.main([], { ...o, desk: fakeDesk(), env: {} }), 0);
  assert.deepEqual(o.lines, ['Inbox is on: https://pc-desk.example.com', '  Shop (QR, n_shop1234): open, +919800000000', '  Sales (API, n_api99999): token', '2 chats wait, 1 rule to approve.']);
  o = io();
  assert.equal(await C.main(['status'], { ...o, desk: fakeDesk({ up: false }), env: {} }), 1);
  assert.match(o.lines[0], /does not answer/);
});

test('on installs the first time, then starts; off stops', async () => {
  const d = fakeDesk({ installed: false });
  const o = io();
  assert.equal(await C.main(['on'], { ...o, desk: d, env: {} }), 0);
  assert.deepEqual(d.calls, ['install', 'start']);
  const d2 = fakeDesk({ installed: true });
  assert.equal(await C.main(['on'], { ...io(), desk: d2, env: {} }), 0);
  assert.deepEqual(d2.calls, ['start']);
  const o3 = io();
  assert.equal(await C.main(['off'], { ...o3, desk: d2, env: {} }), 0);
  assert.equal(d2.calls.at(-1), 'stop');
  assert.match(o3.lines.at(-1), /chats, numbers and settings stay/);
  assert.equal(await C.main(['on', 'now'], { ...io(), desk: d2, env: {} }), 2);
});

test('link by QR: the code drawn here until the phone links; by --phone: the 8-character code', async () => {
  const seq = [{ number: 'n_new12345', state: 'qr', qr: 'QR-ONE' }, { number: 'n_new12345', state: 'qr', qr: 'QR-ONE' }, { number: 'n_new12345', state: 'qr', qr: 'QR-TWO' }, { number: 'n_new12345', state: 'open' }];
  const asked = [];
  const call = async (route, body) => (asked.push({ route, body }), seq.shift());
  const o = io();
  assert.equal(await C.main(['link'], { ...o, call, routes: ROUTES, env: {}, qr: async (t) => `[qr ${t}]`, pollMs: 1 }), 0);
  assert.deepEqual(asked.map((a) => a.body), [{}, { number: 'n_new12345' }, { number: 'n_new12345' }, { number: 'n_new12345' }]);
  assert.deepEqual(o.lines.filter((l) => l.startsWith('[qr')), ['[qr QR-ONE]', '[qr QR-TWO]'], 'each new code once');
  assert.match(o.lines.at(-1), /^Linked: n_new12345\./);
  const o2 = io();
  const c2 = async (route, body) => (body.phone ? { number: 'n_new22222', state: 'code', code: 'ABCD-1234' } : { number: 'n_new22222', state: 'open' });
  assert.equal(await C.main(['link', '--phone', '+919800000000'], { ...o2, call: c2, routes: ROUTES, env: {}, pollMs: 1 }), 0);
  assert.match(o2.lines[0], /Link with phone number instead\. Type: ABCD-1234$/);
  assert.equal(await C.main(['link', '--phone', 'call me'], { ...io(), call: c2, routes: ROUTES, env: {} }), 2);
});

test('a route Inbox does not answer in this build says so and points to the page', async () => {
  const o = io();
  assert.equal(await C.main(['unlink', 'n_shop1234'], { ...o, call: async () => assert.fail('not called'), routes: {}, env: {} }), 1);
  assert.match(o.errs[0], /POST \/local\/unlink is not in this build of Inbox's local routes yet: use Inbox's page/);
  assert.equal(await C.main(['unlink', '../x'], { ...io(), routes: ROUTES, env: {} }), 2);
});

test('export: Inbox\'s own file copied here (600), Inbox\'s copy deleted; a file outside Inbox\'s folder is not taken', async () => {
  const file = path.join(P.deskDataDir(), 'export.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"contacts":[]}');
  const cwd = path.join(tmp, 'here');
  fs.mkdirSync(cwd);
  const o = io();
  const now = () => Date.UTC(2026, 11, 21);
  assert.equal(await C.main(['export', '--contact', 'c_ravi1'], { ...o, call: async (route, body) => (assert.deepEqual(body, { contact: 'c_ravi1' }), { file, bytes: 15 }), routes: ROUTES, env: {}, cwd, now }), 0);
  const to = path.join(cwd, 'desk-export-c_ravi1-2026-12-21.json');
  assert.equal(fs.readFileSync(to, 'utf8'), '{"contacts":[]}');
  if (process.platform !== 'win32') assert.equal(fs.statSync(to).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(file), false);
  const elsewhere = path.join(tmp, 'mine.txt');
  fs.writeFileSync(elsewhere, 'keep');
  const o2 = io();
  assert.equal(await C.main(['export'], { ...o2, call: async () => ({ file: elsewhere, bytes: 4 }), routes: ROUTES, env: {}, cwd, now }), 1);
  assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'keep', 'not taken, not deleted');
});

test('api-check: for a check only, the API allowed on the temporary address until it changes; off ends it', async () => {
  const asked = [];
  const answer = { state: 'on', url: 'https://some-words.trycloudflare.com' };
  const call = async (route, body) => (asked.push([route, body]), answer);
  let o = io();
  assert.equal(await C.main(['api-check'], { ...o, call, routes: ROUTES, env: {} }), 0);
  assert.deepEqual(asked, [['POST /local/api-check', { on: true }]]);
  assert.match(o.lines[0], /^For a check only: Connect the WhatsApp API is allowed on Inbox's temporary address https:\/\/some-words\.trycloudflare\.com\.$/);
  assert.match(o.lines[1], /Meta's messages stop when that address changes/);
  assert.match(o.lines[1], /Real use needs the Custom public link/);
  assert.match(o.lines[2], /^Once the Custom public link is set, paste the number's new callback address into Meta again \(Inbox, Settings, Numbers, Callback address\)\.$/);
  assert.match(o.lines[3], /ends by itself when Inbox starts again or the address changes; hoprig desk api-check off ends it now/);
  assert.doesNotMatch(o.lines.join('\n'), /Hoprig or Inbox/, 'a restart of the dashboard alone keeps the allowance while the address stays');
  for (const [state, code, re] of [['off', 0, /needs the Custom public link again/], ['custom', 0, /needs nothing more/], ['none', 1, /no temporary address now/]]) {
    answer.state = state;
    o = io();
    assert.equal(await C.main(state === 'off' ? ['api-check', 'off'] : ['api-check'], { ...o, call, routes: ROUTES, env: {} }), code);
    assert.match([...o.lines, ...o.errs].join('\n'), re);
  }
  assert.deepEqual(asked.at(1), ['POST /local/api-check', { on: false }]);
  o = io();
  assert.equal(await C.main(['api-check', 'on'], { ...o, call, routes: ROUTES, env: {} }), 2, 'only off is a word after it');
  assert.match(C.USAGE, /hoprig desk api-check \[off\]/);
});

// Desk's pages against their contracts, read from the files: they call only the routes of
// src/desk/routes.list.mjs, exactly as listed; the page loads only Desk's three page routes and nothing Desk's strict CSP
// refuses; the style sheet names only colours and sizes it defines; the QR drawn from Desk's QR
// string is the code qrcode-terminal (the encoder Hoprig already pins) makes of it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ROUTES, routeNamed } from '../../src/desk/routes.list.mjs';
import '../chat/fakedom.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const js = read('web/desk/desk.js');
const html = read('web/desk/index.html');
const css = read('web/desk/desk.css');
const D = await import('../../web/desk/desk.js');
const modules = fs.readdirSync(new URL('../../web/desk/m/', import.meta.url)).filter((f) => f.endsWith('.js'));
const { qrMatrix } = await import('../../web/desk/m/qr.js');
const moduleJs = modules.map((f) => read(`web/desk/m/${f}`)).join('\n');
for (const f of modules) (await import(`../../web/desk/m/${f}`)).setup?.();

test('every call of the pages is a route of the list, with its method and path', () => {
  assert.ok(Object.keys(D.CALLS).length >= 50);
  for (const [name, [method, p]] of Object.entries(D.CALLS)) {
    const r = routeNamed(name);
    assert.ok(r, `${name} is a route of Inbox`);
    assert.deepEqual([method, p], [r.method, r.path], name);
  }
  // Every route a person or the owner uses has a call (the hook is Meta's; the three page routes are the page itself).
  const left = ROUTES.filter((r) => r.who !== 'public' && !D.CALLS[r.name]).map((r) => r.name);
  // upload: its body is not JSON and the list does not say its form yet (a file in the composer waits for the server's answer).
  assert.deepEqual(left, ['upload'], 'routes the pages never call');
});

test('the pages name no address of Inbox outside CALLS', () => {
  // A page module's own calls (addCalls) are written as CALLS' own are; the test above holds each to the route list.
  const body = (js.slice(js.indexOf('// ---------- DOM helpers')) + moduleJs).replace(/\['(?:GET|POST)', '\/[^']*'\]/g, '');
  assert.doesNotMatch(body, /['"`]\/(api|live|hook)\b/, 'an address written outside CALLS');
  const all = js + moduleJs;
  assert.equal((all.match(/\bfetch\(/g) || []).length, 1, 'one fetch, in api()');
  assert.equal((all.match(/new WebSocket\(/g) || []).length, 1, 'one socket, the live one');
});

test('the page loads only /desk.css and /desk.js, and nothing the strict CSP refuses', () => {
  const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(refs.sort(), ['/desk.css', '/desk.js']);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script');
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, 'no inline style or handler');
  assert.doesNotMatch(js + moduleJs, /\.innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(|setAttribute\(\s*['"](style|on[a-z]+|href)['"]/, 'text only; no code from strings; no inline style');
  // Only Desk's own: the shell's one loader of a page module, and a module's imports of the shell or another module.
  assert.deepEqual(js.match(/^import .*|\bimport\([^)]*\)/gm), ['import(`./m/${name}.js`)']);
  for (const m of moduleJs.matchAll(/^(?:import|export) .* from '([^']+)';/gm)) assert.match(m[1], /^(\.\.\/desk\.js|\.\/[a-z-]+\.js)$/);
  assert.doesNotMatch(moduleJs, /\bimport\(/);
  assert.doesNotMatch(css, /@import|url\(/, 'the sheet loads nothing');
  assert.match(html, /interactive-widget=resizes-content/, 'a phone keyboard shrinks the page, so the composer stays in view');
});

test('the sheet names only the tokens it defines', () => {
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]));
  for (const v of used) assert.ok(defined.has(v), `${v} is used but not defined`);
  // The dashboard's colours, the same values (web/style.css), so Desk looks like Hoprig.
  const dash = read('web/style.css');
  for (const t of ['--bg', '--surface', '--text', '--muted', '--accent', '--border']) {
    const want = new RegExp(`${t}:\\s*([^;]+);`).exec(dash)[1].trim();
    assert.equal(new RegExp(`${t}:\\s*([^;]+);`).exec(css)[1].trim(), want, t);
  }
});

test('the QR drawn from Inbox\'s QR string is the code qrcode-terminal makes of it', () => {
  const require = createRequire(import.meta.url);
  const QRCode = require('qrcode-terminal/vendor/QRCode');
  const L = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel').L;
  const baileysLike = `2@${'Ab3+/x'.repeat(10)},${'k'.repeat(44)},${'p'.repeat(44)},${'s'.repeat(44)}`;
  for (const text of ['a', 'https://example.test/', baileysLike, 'x'.repeat(600), 'y1,'.repeat(500)]) {
    const q = new QRCode(-1, L);
    q.addData(text);
    q.make();
    const want = q.modules.map((row) => row.map(Boolean));
    assert.deepEqual(qrMatrix(text), want, `${text.length} characters (${want.length} modules)`);
  }
});

test('Inbox\'s copy of the one time form gives the answers of web/timeform.js', async () => {
  const T = await import('../../web/timeform.js');
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  for (const ms of [now, new Date(2026, 0, 1, 0, 7).getTime(), new Date(2025, 5, 30, 23, 59).getTime(), new Date(2027, 1, 28, 12, 0).getTime()]) {
    assert.equal(D.timeOf(ms), T.timeOf(ms));
    assert.equal(D.timeOf(ms, { seconds: true }), T.timeOf(ms, { seconds: true }));
    assert.equal(D.dateOf(ms, now), T.dateOf(ms, now));
    assert.equal(D.dateOf(ms, now, { weekday: false }), T.dateOf(ms, now, { weekday: false }));
  }
});

test('time words: the hour today, Yesterday, the day this week, else the date', () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  assert.equal(D.timeWord(new Date(2026, 11, 21, 9, 5).getTime(), now), '09:05');
  assert.equal(D.timeWord(new Date(2026, 11, 20, 9, 5).getTime(), now), 'Yesterday');
  assert.equal(D.timeWord(new Date(2026, 11, 17, 9, 5).getTime(), now), 'Thu');
  assert.equal(D.timeWord(new Date(2026, 10, 2, 9, 5).getTime(), now), '2 Nov');
  assert.equal(D.dayWord(new Date(2026, 11, 14, 9, 5).getTime(), now), 'Mon 14 Dec');
  assert.equal(D.parseRoute('#/chat/h_abcdEFGH1234').id, 'h_abcdEFGH1234');
  assert.equal(D.parseRoute('#/chat/../x').screen, 'inbox', 'anything else is the inbox');
  assert.equal(D.parseRoute('#chat=h_abcdEFGH1234').id, 'h_abcdEFGH1234', 'a chat link of Inbox (src/desk/routes.mjs: /#chat=<id>)');
  assert.match(js, /const LINK = \/\^#signin=/, 'the sign-in link of Inbox: /#signin=<token>');
});

test('every refusal code Inbox answers has its own words on the page', () => {
  const server = ['src/desk/routes.mjs', 'src/desk/server.mjs', 'src/desk/signin.mjs'].filter((f) => fs.existsSync(path.join(ROOT, f))).map(read).join('\n');
  const codes = new Set([...server.matchAll(/(?:\bno|DeskError)\(\d{3}, '([a-z0-9-]+)'\)/g), ...server.matchAll(/no\(409, c\.number_kind === 'qr' \? '([a-z-]+)' : '([a-z-]+)'\)/g)].flatMap((m) => m.slice(1)).filter(Boolean));
  // The ones a person never meets on a page (the page always sends JSON of the route's shape, from its own origin).
  for (const c of ['body', 'query', 'json', 'type', 'upload', 'websocket', 'owner']) codes.delete(c);
  for (const c of codes) assert.ok(Object.hasOwn(D.WORDS.errors, c), `words for ${c}`);
  assert.equal(D.errorWords('made-up-code'), D.WORDS.failed);
});

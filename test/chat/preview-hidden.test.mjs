// B1 of the preview lane: the Preview button is built hidden and shown when GET /api/preview/candidates says show (read
// at the chat's opening, after each turn's end and when the page gets the focus); its title names what runs. With the
// button hidden, the sheet This session ends with Set up a preview, which opens the form for the session's folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { CANDIDATES, CANDIDATES_NONE, VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
FakeElement.prototype.fire = function fire(k) { if (this.listeners[k]) this.listeners[k]({ preventDefault() {}, stopPropagation() {} }); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const heard = {};
globalThis.window = { addEventListener: (k, f) => { (heard[k] ||= []).push(f); }, removeEventListener() {} };
const { createPreview, previewSetUp } = await import('../../web/chat/preview.js');
const { buttonTitle } = await import('../../web/chat/previewwords.js');

let cands = CANDIDATES_NONE;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push([init.method || 'GET', u, body]);
  const data = u.startsWith('/api/preview/candidates') ? cands : u.startsWith('/api/preview/devices') ? { mobile: false } : u === '/api/preview/start' ? VIEWS.app : u.startsWith('/api/preview?') ? { ...VIEWS.none, needCommand: true } : {};
  return { ok: true, status: 200, json: async () => data };
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const reads = () => calls.filter(([, u]) => u.startsWith('/api/preview/candidates')).length;

test('B1: the button\'s title names the preview that is live or starting', () => {
  assert.equal(buttonTitle(VIEWS.live), 'Preview: shop-web is live');
  assert.equal(buttonTitle(VIEWS.app), 'Preview: shop-web is starting');
  assert.equal(buttonTitle(VIEWS.none), 'Preview');
  assert.equal(buttonTitle(null), 'Preview');
});

test('B1: nothing to preview: the button is hidden, and This session offers Set up a preview, which opens the form', async () => {
  cands = CANDIDATES_NONE;
  const pv = createPreview({ id: 'h1', put() {} });
  assert.equal(pv.el.hidden, true, 'built hidden');
  await settle();
  assert.equal(pv.el.hidden, true, 'candidates said show: false');
  const setUp = previewSetUp('h1');
  assert.equal(typeof setUp, 'function');
  setUp();
  await settle();
  const sheet = byClass(document.body, 'pv').at(-1);
  assert.match(texts(sheet).join(' | '), /Type the command that starts your site\./);
  // Once kept, the button is there.
  cands = CANDIDATES;
  const input = sheet.querySelector('input');
  input.value = 'npm run dev';
  input.listeners.input();
  byClass(sheet, 'btn').find((b) => texts(b).join('') === 'Save and start').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/start', { chat: 'h1', command: ['npm', 'run', 'dev'] }]);
  for (const d of byClass(document.body, 'sheet')) d.close();
  await settle();
  assert.equal(pv.el.hidden, false);
  assert.equal(previewSetUp('h1'), null, 'with the button there, This session has no Set up a preview');
});

test('B1: the candidates are read again after a turn ends and when the page gets the focus', async () => {
  cands = CANDIDATES_NONE;
  const pv = createPreview({ id: 'h2', put() {} });
  await settle();
  const first = reads();
  pv.turn(true);
  pv.turn(true);
  await settle();
  assert.equal(reads(), first, 'nothing is read while the turn runs');
  cands = CANDIDATES;
  pv.turn(false);
  await settle();
  assert.equal(reads(), first + 1, 'read once at the turn\'s end');
  assert.equal(pv.el.hidden, false);
  cands = CANDIDATES_NONE;
  for (const f of heard.focus || []) f();
  await settle();
  assert.equal(reads(), first + 2 + (heard.focus.length - 1), 'read when the page gets the focus');
  assert.equal(pv.el.hidden, true);
});

test('B1: the head tells the button each turn, and This session ends with Set up a preview while the button is hidden', () => {
  const header = fs.readFileSync(new URL('../../web/chat/header.js', import.meta.url), 'utf8');
  assert.match(header, /preview\.turn\(turnRuns\(v\)\)/);
  const composer = fs.readFileSync(new URL('../../web/chat/composer.js', import.meta.url), 'utf8');
  assert.match(composer, /previewSetUp\(o\.id\) \? row\('Set up a preview'/);
});

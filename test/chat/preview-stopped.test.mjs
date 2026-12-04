// The Preview sheet of a website that stopped by itself (web/chat/preview.js, src/preview/words.mjs), without a browser:
// the reason, its last lines, Ask the chat to fix it and Start again (PREVIEW-2); a command he typed can be changed
// from the sheet (PREVIEW-4); Start of the typed command waits for words (PREVIEW-5).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { failedMessage, stateWords } from '../../web/chat/previewwords.js';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const CRASHED = { project: 'broken', id: 'ab12cd34ef56', state: 'stopped', port: 43077, appKind: 'script', command: 'npm run dev', guess: 'npm run dev', needCommand: false, reason: 'It stopped: exit code 1.', exit: 1, asked: null, tail: ['> dev', 'Error: Cannot find module ./config.json'], kinds: [], checking: 0, check: null };
const WRONG = { ...CRASHED, project: 'nocmd', appKind: 'custom', command: 'no-such-program-xyz --port 35127', guess: 'no-such-program-xyz --port {port}', reason: 'It stopped: exit code 127.', exit: 127, asked: ['no-such-program-xyz', '--port', '{port}'], tail: ["env: 'no-such-program-xyz': No such file or directory"] };
const STARTING = { ...CRASHED, state: 'starting', reason: null, exit: null, tail: [] };

function serve(first) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || 'GET', String(url), body]);
    const u = String(url);
    const data = u.startsWith('/api/preview/devices') ? { mobile: false } : u === '/api/preview/start' ? STARTING : u.startsWith('/api/preview?') ? first : {};
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const btn = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const posts = (calls) => calls.filter(([m]) => m === 'POST');

test('PREVIEW-2: a website that stopped by itself with an error says why, as a fault', () => {
  assert.deepEqual(stateWords(CRASHED), { head: 'Stopped', tone: 'bad', line: 'It stopped: exit code 1.' });
  assert.deepEqual(stateWords({ ...CRASHED, reason: null }), { head: 'Stopped', tone: 'bad', line: 'It stopped: exit code 1.' });
  assert.deepEqual(stateWords({ ...CRASHED, exit: 0, reason: 'It stopped: exit code 0.' }).tone, 'idle', 'a clean end is no fault');
  assert.deepEqual(stateWords({ state: 'stopped', reason: 'Stopped.', exit: null }).tone, 'idle', 'his own Stop is no fault');
});

test('PREVIEW-2: the sheet of a crashed start shows the reason, its last lines, Ask the chat to fix it and Start again, and starts nothing by itself', async () => {
  const calls = serve(CRASHED);
  const put = [];
  const pv = createPreview({ id: 'c1', put: (t) => put.push(t) });
  await settle();
  await pv.open();
  await settle();
  assert.deepEqual(posts(calls), [], 'opening the sheet does not run the crashing command again');
  const w = words();
  assert.match(w, /Stopped \| It stopped: exit code 1\./);
  assert.match(w, /Cannot find module \.\/config\.json/);
  assert.ok(btn('Ask the chat to fix it'), w);
  assert.ok(btn('Start again'), w);
  assert.equal(btn('Change the command'), undefined, 'a command the project gave is not his to change here');
  btn('Ask the chat to fix it').listeners.click();
  assert.deepEqual(put, [failedMessage(CRASHED)]);
  assert.deepEqual(posts(calls), [], 'Ask the chat only fills the box');
  closeAll();
  const again = serve(CRASHED);
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  btn('Start again').listeners.click();
  await settle();
  assert.deepEqual(posts(again).map(([, u]) => u), ['/api/preview/start']);
  closeAll();
});

test('PREVIEW-4: a command he typed that stopped: the reason, its output and Change the command, which opens the form with his words and starts the new ones', async () => {
  const calls = serve(WRONG);
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  assert.match(words(), /It stopped: exit code 127\./);
  assert.match(words(), /no-such-program-xyz': No such file or directory/);
  assert.ok(btn('Change the command'), words());
  btn('Change the command').listeners.click();
  await settle();
  const input = sheet().querySelector('input');
  assert.ok(input, 'the form is shown');
  assert.equal(input.value, 'no-such-program-xyz --port {port}', 'his remembered words, with {port} as he wrote it');
  input.value = 'python3 -m http.server {port}';
  input.listeners.input();
  btn('Save and start').listeners.click();
  await settle();
  const [start] = posts(calls);
  assert.deepEqual(start.slice(1), ['/api/preview/start', { chat: 'c1', command: ['python3', '-m', 'http.server', '{port}'] }], 'the new words are sent and kept');
  closeAll();
});

test('PREVIEW-5: How do I start it? keeps Start disabled while the field is empty', async () => {
  const calls = serve({ ...CRASHED, state: 'none', command: null, guess: null, needCommand: true, reason: null, exit: null, tail: [] });
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  const input = sheet().querySelector('input');
  assert.ok(input, words());
  assert.equal(btn('Save and start').disabled, true, 'nothing to start yet');
  input.value = 'npm run dev';
  input.listeners.input();
  assert.equal(btn('Save and start').disabled, false);
  input.value = '   ';
  input.listeners.input();
  assert.equal(btn('Save and start').disabled, true, 'blanks are no command');
  btn('Save and start').listeners.click();
  await settle();
  assert.deepEqual(posts(calls), []);
  closeAll();
});

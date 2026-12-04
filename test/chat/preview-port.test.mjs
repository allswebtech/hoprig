// The Preview sheet when the port a preview needs is held (web/chat/preview.js, src/preview/words.mjs portTakenWords),
// without a browser: one line that stays in the sheet with what to do, Stop it for a program of his own (POST
// /api/preview/free, then the start again), the process id only in a detail, and never a toast (PREVIEW-7, PREVIEW-8).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { portTakenWords } from '../../src/preview/words.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const NONE = { project: 'fixed', id: 'ab12cd34ef56', state: 'none', port: null, appKind: null, command: null, guess: 'python3 -m http.server 8907', needCommand: false, reason: null, exit: null, asked: null, tail: [], kinds: [], checking: 0, check: null };
const STARTING = { ...NONE, state: 'starting', port: 8907 };
const taken = (mine) => ({ code: 'port-taken', port: 8907, owner: { name: 'node', pid: 4123, mine }, error: 'Port 8907 is used by node (pid 4123).' });

function serve(owner) {
  const calls = [];
  let held = true;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push([init.method || 'GET', String(url), body]);
    const u = String(url);
    if (u === '/api/preview/start' && held) return { ok: false, status: 409, json: async () => owner };
    if (u === '/api/preview/free') held = false;
    const data = u.startsWith('/api/preview/devices') ? { mobile: false } : u === '/api/preview/start' ? STARTING : u === '/api/preview/free' ? { freed: true, name: 'node' } : u.startsWith('/api/preview?') ? NONE : {};
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const btn = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const toasts = () => byClass(document.body, 'toast').filter((t) => t.parentNode);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const posts = (calls) => calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]);

test('PREVIEW-8: the words of a held port say whose program it is and what to do; the process id is a detail', () => {
  assert.deepEqual(portTakenWords(taken(true)), { line: 'Port 8907 is used by another program of yours (node). Stop it here, or change "port" in project.json.', stop: true, more: 'Its process id is 4123.' });
  assert.deepEqual(portTakenWords(taken(false)), { line: 'Port 8907 is used by another program (node). Stop that program, or change "port" in project.json.', stop: false, more: 'Its process id is 4123.' });
  assert.equal(portTakenWords(taken(true), true).line, 'Port 8907 is used by another program of yours (node). Stop it here, or change the command.');
  assert.deepEqual(portTakenWords({ port: 8907, owner: null }), { line: 'Port 8907 is used by another program. Stop that program, or change "port" in project.json.', stop: false, more: '' });
  assert.doesNotMatch(portTakenWords(taken(true)).line, /pid/);
});

test('PREVIEW-7, PREVIEW-8: a port held by his own program: the line stays in the sheet, no toast, and Stop it frees it and starts', async () => {
  const calls = serve(taken(true));
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  assert.match(words(), /Port 8907 is used by another program of yours \(node\)\. Stop it here, or change "port" in project\.json\./);
  assert.match(words(), /Its process id is 4123\./, 'in the detail');
  assert.equal(toasts().length, 0, 'no toast');
  btn('Start').listeners.click();
  await settle();
  assert.equal(toasts().length, 0, 'a second press: still no toast');
  assert.equal(words().split('Port 8907 is used').length - 1, 1, 'said once');
  assert.ok(btn('Stop it'), words());
  assert.match(btn('Stop it').className, /\bprimary\b/);
  assert.match(btn('Start').className, /\bsecondary\b/, 'one filled press: Stop it');
  btn('Stop it').listeners.click();
  await settle();
  assert.deepEqual(posts(calls).slice(-2), [['/api/preview/free', { port: 8907 }], ['/api/preview/start', { chat: 'c1' }]]);
  assert.match(words(), /Starting…/);
  assert.doesNotMatch(words(), /Port 8907 is used/, 'the line goes once it started');
  closeAll();
});

test('PREVIEW-8: a port held by another user\'s program: what to do, and no Stop it', async () => {
  serve(taken(false));
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  assert.match(words(), /Stop that program, or change "port" in project\.json\./);
  assert.equal(btn('Stop it'), undefined);
  assert.equal(toasts().length, 0);
  closeAll();
});

test('PREVIEW-6: the confirm card says the port the project will use; a bare number in its words without "port" is named', async () => {
  const { portUseWords } = await import('../../src/preview/words.mjs');
  assert.equal(portUseWords({ port: 8907, words: ['python3', '-m', 'http.server', '8907'] }), 'It uses port 8907. Hoprig checks that it is free first.');
  assert.equal(portUseWords({ port: '{port}', words: ['vite', '--port', '{port}'] }), 'Hoprig gives it a free port where {port} stands.');
  assert.equal(portUseWords({ port: 'auto', words: ['node', 'server.js'] }), 'Hoprig gives it a free port in PORT.');
  assert.equal(portUseWords({ port: 'auto', words: ['python3', '-m', 'http.server', '8787', '--bind', '127.0.0.1'] }), 'Hoprig gives it a free port in PORT. If it listens on 8787 instead, add "port": 8787 to project.json so that Hoprig checks that port first.');
  const ask = { kind: 'confirm', text: 'python3 -m http.server 8787', seen: 'x', dir: '/w/fixed', port: 'auto', words: ['python3', '-m', 'http.server', '8787'] };
  globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith('/api/preview/devices') ? { mobile: false } : String(url).startsWith('/api/preview?') || String(url) === '/api/preview/start' ? { ...NONE, ask } : {}) });
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  assert.match(words(), /Hoprig will run this on your computer: \| python3 -m http\.server 8787 \| Hoprig gives it a free port in PORT\. If it listens on 8787 instead/);
  closeAll();
});

test('PREVIEW-1: the Check card: the verdict and the pictures first, the project\'s own rows folded under one closed line after them', async () => {
  const result = { id: 'k1', at: 1, reached: true, count: 0, browser: true, headline: 'No problems found at phone, tablet and wide.', lines: [], notes: ['The site has no dark theme, so the pictures are light only.'], more: ['lint and types: not checked: no lint or type tool found', 'dead code: not checked: no dead-code tool found'], tested: 'Tested: page loads.', pictures: [{ size: 'phone', theme: 'light', url: '/p.webp' }], fix: '', last: 'Last check: no problems · just now' };
  const RUN = { ...NONE, state: 'running', port: 5100, address: 'http://localhost:5100/', open: 'http://localhost:5100/', check: { last: result.last } };
  globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith('/api/preview/devices') ? { mobile: false } : String(url) === '/api/preview/check' ? result : String(url).startsWith('/api/preview?') || String(url) === '/api/preview/start' ? RUN : {}) });
  await createPreview({ id: 'c1', put() {} }).open();
  await settle();
  btn('Check').listeners.click();
  await settle();
  const card = byClass(sheet(), 'pv-card')[0];
  assert.ok(card, words());
  const kids = card.children.filter((c) => c.className !== undefined);
  const at = (cls) => kids.findIndex((c) => c.className.split(' ').includes(cls));
  assert.ok(at('pv-pics') >= 0 && at('pv-more') > at('pv-pics'), 'the folded rows come after the pictures');
  const more = kids[at('pv-more')];
  assert.equal(more.tag, 'details');
  assert.ok(!more.open, 'closed');
  assert.equal(texts(more.children[0]).join(''), 'Checks of the project itself (2)');
  const before = kids.slice(0, at('pv-pics')).flatMap(texts).join(' ');
  assert.doesNotMatch(before, /not checked/, 'nothing of it above the pictures');
  closeAll();
});

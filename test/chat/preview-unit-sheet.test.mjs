// B2 of the preview lane (docs/PREVIEW.md "The link: who opens it, and when it is there"): the sheet of one candidate
// says each phase of a start, gives no address, Open or code before Ready, says who can open the link and when it
// stops by itself beside every shown link, has On my phone and the fold Details. Painted from P0's fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { PHASES, PHONE, VIEWS } from '../preview/fixtures/views.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');
const { stateWords } = await import('../../web/chat/previewwords.js');

function serve(view) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const u = String(url);
    calls.push([init.method || 'GET', u, body]);
    const data = u.startsWith('/api/preview/candidates') ? { show: true, list: [] } : u.startsWith('/api/preview/devices') ? { mobile: false }
      : u === '/api/preview/phone' ? { ...PHONE, qr: ['1010', '0101', '1010', '0101'] } : u.startsWith('/api/preview?') ? view : view;
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const btn = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const opened = async (view) => {
  const calls = serve(view);
  await createPreview({ id: 'u1', put() {} }).open();
  await settle();
  return calls;
};

test('B2: each phase of a start has its own line', () => {
  // the waiting page inlines stateWords by its text: it names nothing outside itself but AGAIN_WORDS
  assert.doesNotMatch(stateWords.toString(), /stepText|ADDRESS_AGAIN|DATA_WORDS/);
  assert.equal(stateWords({ ...VIEWS.setup, steps: [['npm', 'ci']] }).line, 'Setting up: npm ci');
  assert.equal(stateWords(VIEWS.address).line, 'Getting the address…');
  assert.match(stateWords(VIEWS.app).line, /^19 s so far\. First start can take a minute\.$/, 'today\'s line');
  assert.equal(stateWords(VIEWS.answer).line, 'The site answers here. Waiting for the address to answer…');
});

test('B2: no address, Open or code before Ready, in any phase', async () => {
  for (const p of PHASES) {
    await opened(VIEWS[p]);
    const w = words();
    assert.doesNotMatch(w, /trycloudflare|https:/, p);
    assert.equal(!!btn('Open'), false, p);
    assert.equal(!!btn('On my phone'), false, p);
    assert.ok(btn('Stop'), p);
    closeAll();
  }
  // a view without an address shows no Open, even with a way to open it
  await opened({ ...VIEWS.live, address: null });
  assert.equal(!!btn('Open'), false);
  closeAll();
});

test('B2: Ready on a temporary address: the link, who opens it, when it stops, Open, On my phone, Check, Stop', async () => {
  await opened(VIEWS.live);
  const w = words();
  assert.match(w, /https:\/\/quiet-fox-example\.trycloudflare\.com\/ \| Anyone who has this link can open it\. \| It stops by itself after 2 hours without a visit\./);
  for (const b of ['Open', 'On my phone', 'Check', 'Stop']) assert.ok(btn(b), b);
  assert.doesNotMatch(w, /Only you can open it/);
  closeAll();
});

test('B2: Ready on his own domain keeps its sign-in, and says so', async () => {
  await opened(VIEWS.liveDomain);
  assert.match(words(), /Only you can open it: Open signs you in\. Anyone else sees that it is private\./);
  closeAll();
});

test('B2: On my phone shows the QR code of the link and what it does', async () => {
  const calls = await opened(VIEWS.live);
  btn('On my phone').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/phone', { chat: 'u1' }]);
  assert.equal(byClass(sheet(), 'pv-qr').length, 1);
  assert.match(words(), /Scan it with your phone's camera\./);
  closeAll();
});

test('B2: Details: the dev server, the idle stop, the address names, the branch and the command, with Restart and Edit how it starts', async () => {
  const calls = await opened(VIEWS.live);
  const d = byClass(sheet(), 'pv-details')[0];
  assert.ok(d, 'the fold Details');
  const w = texts(d).join(' | ');
  assert.match(w, /^Details \| This is the dev server: your changes show by themselves\. A page compiles at its first visit, so its first load can take some seconds\./);
  assert.match(w, /The app gets this address as SITE_URL\. None of your files is changed\./);
  assert.match(w, /This app names no database, so there is nothing to set up\./);
  assert.match(w, /main · 3f2a1bc/);
  assert.match(w, /npm run dev -- -p 7440 -H 127\.0\.0\.1/);
  assert.equal(byClass(d, 'pv-url')[0].parentNode.className, 'pv-addr', 'the command is a block of its own, as the address is');
  byClass(d, 'btn').find((b) => texts(b).join('') === 'Restart').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').at(-1), ['POST', '/api/preview/restart', { chat: 'u1' }]);
  closeAll();
  await opened({ ...VIEWS.live, envKeys: [], signin: 'demo@example.com / demo', standing: true });
  const w2 = texts(byClass(sheet(), 'pv-details')[0]).join(' | ');
  assert.match(w2, /The app is not told its address\./);
  assert.match(w2, /Sign-in: demo@example\.com \/ demo/);
  assert.match(w2, /Chats start previews of this project without asking\. \| Ask again/);
  closeAll();
});

test('B2: the lines that come by themselves: the branch moved, the address ended, a redirect to this computer', async () => {
  await opened(VIEWS.moved);
  assert.match(words(), /The branch changed under the running preview \(main → feature-orders\)\. Restart it, or switch back\./);
  closeAll();
  await opened({ ...VIEWS.live, again: true });
  assert.match(words(), /The temporary address ended, so the site was started again with a new one\./);
  closeAll();
  await opened(VIEWS.hint);
  assert.match(words(), /The app sent the browser to http:\/\/localhost:3000\/account, an address of this computer\. It reads its own address from a setting: add that setting's name under Edit how it starts\./);
  closeAll();
});

test('B2: a folder that is its own only preview, opened on this computer: today\'s sheet with the line WHO, no idle stop', async () => {
  await opened(VIEWS.liveHere);
  assert.match(words(), /http:\/\/127\.0\.0\.1:7441\/ \| Only you can open it: Open signs you in\./);
  assert.doesNotMatch(words(), /7441\/ \| Anyone who has|stops by itself/);
  assert.match(words(), /Makes a temporary https address\./, 'On my phone makes one first');
  assert.ok(btn('Open'));
  closeAll();
});

test('a busy address service: the line says it tries again; at the end one sentence and Try again, no log', async () => {
  const busy = { ...VIEWS.address, busy: { attempt: 2, of: 3, inS: 18 } };
  assert.equal(stateWords(busy).line, 'The address service is busy. Hoprig tries again in 18 s (2 of 3).');
  await opened(busy);
  assert.match(words(), /tries again in 18 s/);
  assert.equal(!!btn('Open'), false);
  closeAll();
  const failed = { ...VIEWS.failed, reason: 'The address service stayed busy, so the preview got no address. Try again in a few minutes.', retry: true, tail: [] };
  await opened(failed);
  assert.match(words(), /stayed busy/);
  assert.ok(btn('Try again'));
  assert.equal(!!btn('Ask the chat to fix it'), false);
  assert.equal(byClass(sheet(), 'pv-tail').length, 0);
  closeAll();
});

test('a new address after Hoprig restarted is said beside the link; the idle stop only where it exists', async () => {
  assert.equal(stateWords({ ...VIEWS.live, renewed: 'restart' }).line, 'Hoprig restarted, so this preview has a new temporary address.');
  assert.equal(stateWords({ ...VIEWS.live, renewed: true }).line, 'The temporary address ended, so the site was started again with a new one.');
  await opened(VIEWS.liveDomain);
  assert.doesNotMatch(words(), /without a visit/, 'no idle stop on his domain');
  closeAll();
});

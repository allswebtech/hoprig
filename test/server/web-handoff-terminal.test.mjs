// A terminal opened from a chat by Continue in Terminal, on the session page (web/session.js, web/handsoff.js) and its
// route (src/chat/handoff.mjs): the trust question answered by buttons (CHATS-15), the ways on from a terminal whose
// coding tool ended there (CHATS-13), the conversation's name and a Sessions list read anew (CHATS-14).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';


const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {} });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(k, fn) { this.listeners[k] = fn; }
  append(...nodes) { for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n))); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
const texts = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(texts));


const { exactCard, answerOnScreen, chosenAnswer, trustButtons } = await import('../../web/handsoff.js');
// The route that names the chat a terminal was opened from: its folders and imports before the first test.

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-handed-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.HOPRIG_WORKSPACE_DIR = path.join(tmp, 'ws');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { handoffRoutes } = await import('../../src/chat/handoff.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
writeProfile('work', { label: 'Work', env: { ANTHROPIC_API_KEY: 'sk-test-not-real' } });
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const CONV = 'c0ffee00-0000-4000-8000-00000000013a';

const tagged = (n, tag) => (n instanceof FakeText ? [] : [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => tagged(c, tag))]);
const session = fs.readFileSync(path.join(WEB, 'session.js'), 'utf8');
const ANSWERS = ['No, exit', 'Yes, I trust this folder'];
const trust = { kind: 'notice', source: 'screen', notice: { type: 'trust', folder: '/w/shop', text: 'Quick safety check: Is this a project you created or one you trust?', detail: '', answers: ANSWERS } };

test('CHATS-15: the trust card on its session page has Yes and No as buttons that answer', () => {
  const asked = [];
  const card = exactCard(trust, { answer: (a) => asked.push(a) });
  assert.equal(texts(card).includes('No, exit'), false, 'on its page the answers are the buttons, not a list as well');
  const buttons = tagged(trustButtons(ANSWERS, (a) => asked.push(a)), 'button');
  assert.deepEqual(buttons.map((b) => texts(b).join('')), ANSWERS, 'both answers, in the tool\'s order');
  buttons[1].listeners.click();
  assert.deepEqual(asked, ['Yes, I trust this folder']);
  // Where the page cannot answer (Home's card), the answers stay plain lines, as before.
  assert.equal(tagged(exactCard(trust), 'button').length, 0);
  // The session page gives the card its answer and no "Answer in the terminal below" under buttons that answer.
  assert.match(session, /exactCard\(s\.askCard, \{ answer: trust \? \(a\) => answerTrust\(a, trust\) : null \}\)/);
  // The buttons stand under the card, outside its scrolling box (a phone gives the card a quarter of the screen).
  assert.match(session, /trust && trust\.length === 2 \? trustButtons\(trust, \(a\) => answerTrust\(a, trust\)\) : permissionActions\(/);
});

/** A screen with the trust menu whose arrow moves on Down (and wraps, as Claude Code's does), or `stuck`. */
function screen({ on = 0, stuck = false, gone = false } = {}) {
  const keys = [];
  let at = on;
  const lines = () => (gone ? ['$ ', '❯ '] : ['Quick safety check:', ...ANSWERS.map((a, i) => `${i === at ? ' ❯ ' : '   '}${a}`), ' Enter to confirm · Esc to cancel']);
  return {
    keys,
    read: async () => lines(),
    press: async (k) => { keys.push(k); if (k === 'Down' && !stuck) at = (at + 1) % ANSWERS.length; },
    wait: async () => {},
  };
}

test('CHATS-15: an answer button moves the arrow to its answer and only then takes it with Enter', async () => {
  let s = screen();
  assert.equal(await answerOnScreen('Yes, I trust this folder', ANSWERS, s), true);
  assert.deepEqual(s.keys, ['Down', 'Enter']);
  s = screen();
  assert.equal(await answerOnScreen('No, exit', ANSWERS, s), true);
  assert.deepEqual(s.keys, ['Enter'], 'already on it');
  s = screen({ stuck: true });
  assert.equal(await answerOnScreen('Yes, I trust this folder', ANSWERS, s), false);
  assert.ok(!s.keys.includes('Enter'), 'an arrow that does not move: nothing is taken');
  s = screen({ gone: true });
  assert.equal(await answerOnScreen('Yes, I trust this folder', ANSWERS, s), false);
  assert.deepEqual(s.keys, [], 'the question is gone: no key at all');
  // Only the last arrow line counts: an older menu above it was answered already, the prompt line is not an answer.
  assert.equal(chosenAnswer([' ❯ No, exit', '   Yes, I trust this folder', '❯ '], ANSWERS), null);
});


test('CHATS-13: a terminal opened from a chat names that chat while it is the same terminal and the chat is open', async () => {
  let terms = [];
  const chat = { id: CONV, conversationId: CONV, engine: { id: 'claude', exists: async () => true }, cwd: tmp, profile: 'work', permissionMode: null, busy: () => false, o: {}, emit() {}, stopAndWait: async () => {} };
  const chats = new Map([[CONV, chat]]);
  const ctx = {
    HttpError, config: () => ({ handsOff: { offered: false } }), root: false, backend: { list: async () => terms }, poke() {},
    readJson: async (req) => req.body || {},
    deck: { start: async () => { terms = [{ session: 'shop', id: 'pty-1' }]; return 'shop'; } },
  };
  const o = {
    chats, make() {}, save() {}, load() {}, chatOr404: () => chat, memory: { last: () => null }, models: () => [],
    openChatOf: () => null, freeId: (id) => id, terminalOf: async () => null, claim: async (id, fn) => ({ started: await fn() }),
    serial: (id, fn) => fn(), forget() {}, auto: { name: 'auto', on: () => false }, handedFile: path.join(tmp, 'state', 'handed.json'),
  };
  const routes = handoffRoutes(ctx, o);
  const call = (method, url, body = {}) => {
    const u = new URL(url, 'http://x');
    const r = routes.find(([m, re]) => m === method && re.test(u.pathname));
    assert.ok(r, `${method} ${u.pathname}`);
    return r[2]({ body }, r[1].exec(u.pathname), u.searchParams);
  };
  assert.deepEqual(await call('GET', '/api/chats/handed?session=shop'), { id: null }, 'nothing opened yet');
  await call('POST', `/api/chats/${CONV}/terminal`);
  assert.deepEqual(await call('GET', '/api/chats/handed?session=shop'), { id: CONV });
  assert.deepEqual(await call('GET', '/api/chats/handed?session=other'), { id: null });
  terms = [{ session: 'shop', id: 'pty-2' }];
  assert.deepEqual(await call('GET', '/api/chats/handed?session=shop'), { id: null }, 'another terminal of the same name is not it');
  terms = [{ session: 'shop', id: 'pty-1' }];
  chats.delete(CONV);
  assert.deepEqual(await call('GET', '/api/chats/handed?session=shop'), { id: null }, 'the chat is gone');
  await assert.rejects(call('GET', '/api/chats/handed?session=..%2Fx'), /bad session name/);
});

test('CHATS-13: the Did not start card of a terminal from a chat has Start again and Back to the chat as buttons', () => {
  const card = session.slice(session.indexOf('function didNotStart('), session.indexOf('// ---------- Hands-off for this session'));
  assert.match(card, /'Start again'/);
  assert.match(card, /backToChat\(chat\)/);
  assert.match(card, /Start again once the cause is fixed, or go on in the App chat\./);
  assert.match(session, /h\('span', 'Back to the App chat'\)/);
  // A terminal whose coding tool ended there after a No (no failed start): still the way back to its chat.
  assert.match(session, /: chat \? chatLine\(chat\) : null\)/);
  // Start again opens the chat's conversation in a new terminal first, and only then ends this plain shell.
  const again = session.slice(session.indexOf('async function startAgain('));
  assert.ok(again.indexOf('/terminal`') < again.indexOf('/kill`'), 'the new terminal first');
});

test('CHATS-14: the session page is named after its conversation, and its Sessions list is read anew when opened', () => {
  assert.match(session, /if \(s\) fill\(nameEl, s\.display \|\| name, where\);/);
  const sw = session.slice(session.indexOf('async function switcher()'));
  assert.ok(sw.indexOf('store.refresh()') >= 0 && sw.indexOf('store.refresh()') < sw.indexOf('const d = store.data;'), 'refreshed before the list is drawn');
});

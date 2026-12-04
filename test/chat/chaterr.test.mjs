// What a chat says when its provider fails (web/chat/timeline.js, limit.js, statusline.js; src/chat/hear.mjs): a refused
// sign-in is never called a usage limit, the trying-again line ends with the turn, a limit says itself in plain words,
// a provider that sends nothing is said before Claude Code gives up, a timeout offers the ways on, Hoprig's own message
// after a restart is Hoprig's note, and the working line counts from the step's real start. No browser, no process.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('chaterr');
test.after(() => box.cleanup());
globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;
const { Chat } = await import('../../src/chat/chat.mjs');
const { hear } = await import('../../src/chat/hear.mjs');
const { createTimeline } = await import('../../web/chat/timeline.js');
const L = await import('../../web/chat/limit.js');
const S = await import('../../web/chat/statusline.js');

const draw = (events, o = {}) => {
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', ...o });
  tl.apply({ reset: true, events: events.map((e, i) => ({ i, ...e })), next: events.length });
  return tl;
};
const words = (el) => texts(el).join('');
const buttons = (el) => byClass(el, 'btn').map((b) => words(b));
const REFUSED = 'Failed to authenticate. API Error: 401 OAuth token has been revoked. Please obtain a new token or refresh your existing token.';
const user = { kind: 'user', text: 'Refused one: hello', messageId: 'm1' };

test('CHATS-17: a refused sign-in ends the turn marked as a refused sign-in, not as a usage limit', () => {
  const c = new Chat({ id: crypto.randomUUID(), cwd: fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'p-'))), profile: 'plana', command: { command: process.execPath, args: [] } });
  hear(c, { kind: 'turn-end', ok: false, subtype: 'success', error: REFUSED, costUsd: null });
  const end = c.events.at(-1);
  assert.equal(end.kind, 'turn-end');
  assert.equal(end.signin, true);
  assert.equal(c.limit.error, 'auth');
});

test('CHATS-17: the timeline says the sign-in was refused, and the trying-again line ends with the turn', () => {
  const tl = draw([user, { kind: 'notice', level: 'warning', text: 'The provider did not answer (authentication failed); trying again…' }, { kind: 'turn-end', ok: false, limited: true, signin: true, error: null }]);
  const t = words(tl.el);
  assert.match(t, /The provider did not answer \(authentication failed\)\./);
  assert.doesNotMatch(t, /trying again/i);
  assert.match(t, /Stopped: the provider did not accept the sign-in\./);
  assert.doesNotMatch(t, /usage limit|see above/);
});

test('CHATS-17: the card says the sign-in is no longer accepted and offers Sign in again beside the move', () => {
  globalThis.location = { hash: '', pathname: '/' };
  const v = { limit: { error: 'auth', text: REFUSED }, profile: { name: 'plana', label: 'Plan A', kind: 'subscription' }, engine: { id: 'claude' } };
  const card = L.limitCard(v, { moveProvider() {}, profiles: [] });
  assert.equal(words(byClass(card, 'chat-limit-say')[0]), 'Plan A did not accept the sign-in, so it cannot answer. Sign it in again, or move this chat to another provider.');
  assert.doesNotMatch(words(card), /usage limit/);
  assert.match(words(byClass(card, 'adv')[0]), /401 OAuth token has been revoked/, 'the tool\'s own words stay, under Details');
  assert.deepEqual(buttons(card), ['Move to another provider', 'Sign in again']);
  byClass(card, 'btn')[1].listeners.click();
  assert.equal(globalThis.location.hash, '#/providers/plana', 'a provider with its own token is signed in again on its row');
});

test('CHATS-18: the limit line points at nothing that is not there, and the card says the limit in plain words', () => {
  const t = words(draw([user, { kind: 'turn-end', ok: false, limited: true, error: null }]).el);
  assert.match(t, /Stopped at the provider's usage limit\./);
  assert.doesNotMatch(t, /see above|see below/);
  const raw = 'API Error: Request rejected (429) · This request would exceed your account\'s rate limit. Please try again later.';
  const v = { limit: { error: 'rate_limit', text: raw }, profile: { name: 'gatewayk', label: 'Gateway K', kind: 'api' }, engine: { id: 'claude' } };
  const card = L.limitCard(v, { moveProvider() {}, profiles: [] });
  assert.equal(words(byClass(card, 'chat-limit-say')[0]), 'Gateway K has reached its usage limit, so it cannot answer now.');
  assert.match(words(byClass(card, 'adv')[0]), /Request rejected \(429\)/);
  const told = L.limitCard({ ...v, limit: { error: 'rate_limit', text: 'You\'ve hit your usage limit · resets 5pm (Europe/Berlin)' } }, { moveProvider() {}, profiles: [] });
  assert.equal(words(byClass(told, 'chat-limit-say')[0]), 'Gateway K has reached its usage limit, so it cannot answer now. It is free again at 5pm (Europe/Berlin).');
});

test('CHATS-19: while nothing at all has come from the provider for 30 s, the line says so', () => {
  const real = Date.now;
  try {
    Date.now = () => 100_000;
    const line = S.createLiveLine();
    const v = { status: 'working', turn: true, engine: { id: 'claude' }, live: [], tasks: [], activity: 'requesting' };
    line.paint(v, { since: 100_000 });
    assert.equal(words(byClass(line.el, 'chat-live-word')[0]), 'Thinking');
    Date.now = () => 131_000;
    line.paint(v, { since: 100_000 });
    assert.equal(words(byClass(line.el, 'chat-live-word')[0]), 'Waiting for the provider: no answer yet');
    line.paint({ ...v, activity: null, live: [{ kind: 'text', text: 'Hel' }] }, { since: 100_000 });
    assert.equal(words(byClass(line.el, 'chat-live-word')[0]), 'Writing');
    line.stop();
  } finally {
    Date.now = real;
  }
});

test('CHATS-19: a timeout is said once, in one plain sentence, with Try again and Move to another provider', async () => {
  const err = 'Request timed out. No data arrived for more than 5 minutes. If a proxy or gateway on your network holds responses until they complete, set CLAUDE_STREAM_IDLE_TIMEOUT_MS above the limit in force (300000 by default, up to 1800000), and API_TIMEOUT_MS at least as high.';
  let moved = 0;
  const sent = [];
  globalThis.fetch = async (u, init) => {
    sent.push([u, JSON.parse(init.body)]);
    return { status: 200, ok: true, json: async () => ({ id: 'n1', queued: false }) };
  };
  const tl = draw([{ ...user, text: 'Silent one: hello' }, { kind: 'notice', level: 'warning', text: 'The provider did not answer (unknown); trying again…' }, { kind: 'notice', level: 'error', text: err }, { kind: 'turn-end', ok: false, limited: false, error: err }],
    { provider: () => ({ profile: { name: 'planb', label: 'Plan B', kind: 'subscription' }, tool: 'claude' }), moveProvider: () => moved++ });
  const t = words(tl.el);
  assert.equal(t.split('Request timed out').length - 1, 1, 'the tool\'s text once, under Details');
  assert.match(t, /Plan B did not answer for 5 minutes, so Claude stopped waiting\./);
  const errBox = byClass(tl.el, 'chat-error')[0];
  assert.deepEqual(buttons(errBox), ['Try again', 'Move to another provider']);
  byClass(errBox, 'btn')[1].listeners.click();
  assert.equal(moved, 1);
  byClass(errBox, 'btn')[0].listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [['/x/send', { text: 'Try again.' }]], 'the message is still in the conversation: not sent twice');
  tl.apply({ events: [{ i: 4, kind: 'user', text: 'Try again.', messageId: 'm3' }], next: 5 });
  assert.deepEqual(buttons(byClass(tl.el, 'chat-error')[0]), [], 'a later message: the old box keeps its words, not its buttons');
});

test('CHATS-23: Hoprig\'s continue message after a restart is Hoprig\'s note, not a bubble of the person', () => {
  const src = fs.readFileSync(new URL('../../src/chat/restart.mjs', import.meta.url), 'utf8');
  assert.match(src, /const base = `The dashboard restarted while you were working\. /, 'the words the page knows the message by');
  const text = 'The dashboard restarted while you were working. A step that was running may already have been done: check before you repeat it. Continue from where you stopped.';
  const tl = draw([{ kind: 'notice', level: 'info', text: 'The dashboard restarted at 07:48. Carrying on.' }, { kind: 'user', text, messageId: 'm2' }]);
  assert.equal(byClass(tl.el, 'chat-user').length, 0);
  assert.equal(byClass(tl.el, 'chat-rewindbtn').length + byClass(tl.el, 'chat-copybtn').length, 0);
  const note = byClass(tl.el, 'chat-hoprigsaid')[0];
  assert.match(words(note), /^Hoprig asked Claude to carry on after the restart/);
  assert.match(words(note), /check before you repeat it/, 'the whole message one press away');
});

test('CHATS-22: the working line counts from when the turn began on the chat\'s computer, not from a reload', () => {
  const real = Date.now;
  try {
    Date.now = () => 100_000;
    const line = S.createLiveLine();
    const v = { status: 'working', turn: true, engine: { id: 'claude' }, live: [{ kind: 'text', text: 'x' }], tasks: [] };
    line.paint({ ...v, turnAt: 50_000, skew: 0 }, { since: 95_000 });
    assert.equal(words(byClass(line.el, 'chat-live-time')[0]), '· 50 s');
    line.paint({ ...v, turnAt: 50_000, skew: 2_000 }, { since: 95_000 });
    assert.equal(words(byClass(line.el, 'chat-live-time')[0]), '· 48 s', 'the chat\'s clock in this page\'s clock');
    line.paint(v, { since: 95_000 });
    assert.equal(words(byClass(line.el, 'chat-live-time')[0]), '· 5 s', 'an older computer: from the page\'s own start');
    line.stop();
  } finally {
    Date.now = real;
  }
});

test('CHATS-9: Claude Code\'s word on a model change reads Model: Haiku', () => {
  const tl = draw([{ kind: 'notice', level: 'info', local: true, text: 'Set model to `haiku (claude-haiku-5-5)`' }]);
  assert.equal(words(tl.el).includes('Model: Haiku'), true, words(tl.el));
  assert.doesNotMatch(words(tl.el), /Set model to|claude-haiku/);
  const now = draw([{ kind: 'notice', level: 'info', local: true, text: 'Set model to `Haiku 5.5` for this session only' }]);
  assert.ok(words(now.el).includes('Model: Haiku 5.5, for this session only'), words(now.el));
  assert.doesNotMatch(words(now.el), /Set model to/, 'the words of Claude Code 2.1.333, said plainly');
});

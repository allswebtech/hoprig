// A new sign-in of the provider a chat runs as, picked by hand (not the Auto provider): its process starts again with
// the new sign-in whatever Auto mode says, never as a move to another provider. The rows of the closed table: K1 Auto
// mode off, K2 Auto mode on, K3 a chat on the Auto provider (as before); S1 to S6 the state of the chat when the new
// sign-in comes, N1 to N3 what must not happen. The live rows with the stand-in coding tool: signin-handpicked-live.test.mjs.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const LINE = 'Max was signed in again: this chat starts again with the new sign-in.';
const PROMPT = 'Continue from where you stopped.';
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', key: 'Key', auto: 'Auto' }[n] || n);

async function setup(t, enabled = false) {
  const box = sandbox('signin-handpicked');
  t.after(() => box.cleanup());
  const P = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const S = await import('../../src/routerstate.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const L = await import('../../src/chat/providerlimit.mjs');
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-old-signin' } });
  P.writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-other-signin' } });
  P.writeProfile('key', { label: 'Key', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'made-up-gateway' } });
  A.setAutoSwitch({ enabled, order: ['sub', 'sub2'] });
  const oldTag = S.tokenTag('made-up-old-signin');
  const newTag = S.tokenTag('made-up-new-signin');
  const signIn = () => P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-new-signin' } });
  return { P, A, S, M, L, oldTag, newTag, signIn };
}

// work: [{ type, taskId, title }] that runs in the background (busy) until the process ends.
function chat(profile, extra = {}, work = []) {
  const c = new EventEmitter();
  let running = [...work];
  Object.assign(c, {
    profile, engine: { id: 'claude' }, session: {}, limits: {}, pushed: [], stops: 0, conversationId: 'conv-1', pending: new Map(),
    tasks: { values: () => running.map((w) => ({ ...w, status: 'running' })), work: () => running.map((w) => ({ ...w })), busy: () => running.length > 0 },
    busy() { return !!this.turn || running.length > 0; },
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; this.session = null; this.startTag = ''; running = []; },
    setProfile() { assert.fail('a new sign-in is no move to another provider'); },
  }, extra);
  return c;
}
const words = (c) => c.pushed.map((e) => e.text);
const sender = () => {
  const sent = [];
  return { sent, send: async (x, text) => { sent.push(text); } };
};
const WORK = [{ type: 'agent', taskId: 'agent1', title: 'Read the code' }, { type: 'shell', taskId: 'shell1', title: 'npm test' }];
const look = (M, c, s) => M.lookOn(c, { auto: 'auto', label, send: s.send });
const settle = () => new Promise((r) => setTimeout(r, 20));

test('K1-S1: no process: nothing to do, the next start has the new sign-in', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  const c = chat('sub', { session: null, lastEnd: 'ok' });
  signIn();
  assert.equal(M.moveDue(c, { auto: 'auto' }), null);
  assert.equal(look(M, c, sender()), false);
  assert.equal(M.signinFirst(c, { auto: 'auto', label }), null);
  assert.equal(c.stops, 0);
});

test('K1-S2: an idle process ends at the look, once, nothing sent; and before a message when the look has not run', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag });
  assert.deepEqual(M.moveDue(c, { auto: 'auto' }), { kind: 'on', from: 'sub', to: 'sub', why: 'signin' });
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.deepEqual(s.sent, []);
  assert.deepEqual(words(c), [LINE]);
  assert.equal(look(M, c, s), false, 'no process: nothing more');
  const d = chat('sub', { startTag: oldTag });
  const ended = M.signinFirst(d, { auto: 'auto', label });
  assert.deepEqual(ended, { lost: [], shells: [] });
  assert.equal(d.stops, 1, 'the message never goes into the old process');
  assert.equal(M.withEnded('hello', ended), 'hello');
  assert.deepEqual(words(d), [LINE]);
});

test('K1-S3: background work at the look: ended, named, and the chat carries on under the new sign-in', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag }, WORK);
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.equal(c.profile, 'sub');
  assert.deepEqual(s.sent, [`${PROMPT} The new start ended this work: agent agent1. Resume it (for a workflow, Workflow resume with its id) and do not start it over. Ended by the new start: shell shell1 (run it again if it is still needed).`]);
  assert.deepEqual(words(c), [LINE, 'The new start ended 1 agent: Read the code. Max is told to resume it. The new start ended 1 shell (npm test): Max is told to run it again if needed.']);
});

test('K1-S3 with a message: the restart first, then the message to the new process with what was ended', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag }, WORK);
  const ended = M.signinFirst(c, { auto: 'auto', label });
  assert.equal(c.stops, 1);
  assert.deepEqual(ended.lost.map((x) => x.id), ['agent agent1']);
  assert.deepEqual(ended.shells.map((x) => x.id), ['shell shell1']);
  assert.equal(M.withEnded('go on please', ended), 'go on please\n\nThe new start ended this work: agent agent1. Resume it (for a workflow, Workflow resume with its id) and do not start it over. Ended by the new start: shell shell1 (run it again if it is still needed).');
  assert.deepEqual(words(c), [LINE, 'The new start ended 1 agent: Read the code. Max is told to resume it. The new start ended 1 shell (npm test): Max is told to run it again if needed.']);
});

test('K1-S4: nothing in the middle of a turn', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag, turn: { at: Date.now() } }, WORK);
  assert.equal(M.moveDue(c, { auto: 'auto' }), null);
  assert.equal(look(M, c, sender()), false);
  assert.equal(M.signinFirst(c, { auto: 'auto', label }), null);
  assert.equal(c.stops, 0);
});

test('K1-S4 a 401 end: no mark, restarted under the new sign-in and carried on by itself', async (t) => {
  const { A, S, M, L, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'API Error: 401 OAuth access token has been revoked' } });
  L.limitMark(c, { ok: false }, { auto: 'auto' });
  assert.equal(S.refusedOf('sub'), null);
  assert.equal(A.unavailableProfiles().sub, undefined);
  const s = sender();
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, replyEnd: true, send: s.send }), true);
  assert.equal(c.stops, 1);
  assert.deepEqual(s.sent, [PROMPT]);
  assert.deepEqual(words(c), [LINE]);
});

test('K1-S4 a limit end: the old account is not marked, restarted and carried on by itself', async (t) => {
  const { A, M, L, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: "You've hit your 5-hour limit · resets 10:50pm (Asia/Kolkata)" } });
  L.limitMark(c, { ok: false }, { auto: 'auto' });
  assert.equal(A.unavailableProfiles().sub, undefined, 'the limit was the old account');
  const s = sender();
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, replyEnd: true, send: s.send }), true);
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.stops, 1);
});

test('K1-S4 ended fine: nothing at the end itself; S2 at the look', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag, lastEnd: 'ok' });
  const s = sender();
  assert.equal(await M.carryOn(c, { ok: true, usage: { output: 5 } }, { auto: 'auto', label, replyEnd: true, send: s.send }), false);
  assert.equal(c.stops, 0);
  assert.equal(look(M, c, s), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.deepEqual(s.sent, []);
});

test('K1-S5 process alive: a turn cut by a refusal goes on by itself at the new sign-in', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: oldTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'OAuth token revoked' } });
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.stops, 1);
});

test('K1-S5 process gone: work owed under the old sign-in goes on by itself; owed under another provider it does not', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const cut = { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: "You've hit your weekly limit · resets Dec 4, 4:30am (Asia/Kolkata)" } };
  const c = chat('sub', { session: null, signinOwed: { as: 'sub', tag: oldTag }, ...cut });
  assert.deepEqual(M.moveDue(c, { auto: 'auto' }), { kind: 'on', from: 'sub', to: 'sub', why: 'signin' });
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.deepEqual(words(c), [LINE]);
  assert.equal(M.moveDue(chat('sub', { session: null, signinOwed: { as: 'sub2', tag: oldTag }, ...cut }), { auto: 'auto' }), null);
  assert.equal(M.moveDue(chat('sub', { session: null, lastEnd: 'ok' }), { auto: 'auto' }), null, 'nothing owed: S1');
});

test('K1-S6: after the person\'s Stop nothing carries on by itself; his next message starts under the new sign-in', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const busy = chat('sub', { startTag: oldTag, handStop: true }, WORK);
  assert.equal(M.moveDue(busy, { auto: 'auto' }), null);
  assert.equal(look(M, busy, sender()), false);
  const cut = { lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'OAuth token revoked' } };
  const idle = chat('sub', { startTag: oldTag, handStop: true, ...cut });
  const s = sender();
  assert.equal(look(M, idle, s), true, 'an idle process only ends');
  await settle();
  assert.equal(idle.stops, 1);
  assert.deepEqual(s.sent, [], 'nothing carried on');
  assert.equal(M.moveDue(chat('sub', { session: null, signinOwed: { as: 'sub', tag: oldTag }, handStop: true, ...cut }), { auto: 'auto' }), null);
  busy.handStop = false; // deliver: his message ends the Stop first
  assert.ok(M.signinFirst(busy, { auto: 'auto', label }));
  assert.equal(busy.stops, 1);
});

test('K2-S3 with a message: Auto mode on, the same restart first', async (t) => {
  const { M, oldTag, signIn } = await setup(t, true);
  signIn();
  const c = chat('sub', { startTag: oldTag }, WORK);
  const ended = M.signinFirst(c, { auto: 'auto', label });
  assert.equal(c.stops, 1);
  assert.equal(c.profile, 'sub');
  assert.deepEqual(ended.lost.map((x) => x.id), ['agent agent1']);
});

test('K2-S5 process gone: Auto mode on, carried on by itself on the same provider', async (t) => {
  const { M, oldTag, signIn } = await setup(t, true);
  signIn();
  const c = chat('sub', { session: null, signinOwed: { as: 'sub', tag: oldTag }, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'OAuth token revoked' } });
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.profile, 'sub');
});

test('K2-S6: Auto mode on, after the person\'s Stop the work is not ended by itself', async (t) => {
  const { M, oldTag, signIn } = await setup(t, true);
  signIn();
  const c = chat('sub', { startTag: oldTag, handStop: true }, WORK);
  assert.equal(M.moveDue(c, { auto: 'auto' }), null);
  assert.equal(look(M, c, sender()), false);
});

test('G2: a chat on the Auto provider with Auto mode off starts again for a new sign-in of the account it runs as', async (t) => {
  const { A, M, oldTag, newTag, signIn } = await setup(t);
  signIn();
  const busy = chat('auto', { startTag: oldTag, autoAs: 'sub' }, WORK);
  assert.deepEqual(M.moveDue(busy, { auto: 'auto' }), { kind: 'on', from: 'sub', to: 'sub', why: 'signin' });
  const s = sender();
  assert.equal(look(M, busy, s), true);
  await settle();
  assert.equal(busy.stops, 1, 'its process with the old sign-in ended');
  assert.equal(busy.profile, 'auto', 'still on the Auto provider');
  assert.equal(s.sent.length, 1);
  assert.ok(s.sent[0].startsWith(PROMPT), s.sent[0]);
  assert.ok(words(busy).includes(LINE), words(busy).join(' | '));
  const idle = chat('auto', { startTag: oldTag, autoAs: 'sub' });
  const q = sender();
  assert.equal(look(M, idle, q), true);
  await settle();
  assert.equal(idle.stops, 1, 'an idle process ends at the look');
  assert.deepEqual(q.sent, [], 'nothing sent');
  // Nothing else moves with Auto mode off: the same chat at a limit of the account it runs as stays where it is.
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'chat', text: 'limit' });
  const stays = chat('auto', { startTag: newTag, autoAs: 'sub' }, WORK);
  assert.equal(M.moveDue(stays, { auto: 'auto' }), null);
  assert.equal(await M.carryOn(stays, { ok: false }, { auto: 'auto', label, looked: true, send: async () => assert.fail('nothing sent') }), false);
  assert.equal(stays.stops, 0);
});

// K3-S3 with a message: a chat on the Auto provider with background work, its account signed in again, the message
// before the look. The old process ends first, as for a provider picked by hand; the Auto provider stays, and where the
// new process runs is left to the router (no autoTo).
async function autoS3Message(t, enabled) {
  const { M, oldTag, signIn } = await setup(t, enabled);
  signIn();
  const c = chat('auto', { startTag: oldTag, autoAs: 'sub' }, WORK);
  const ended = M.signinFirst(c, { auto: 'auto', label });
  assert.equal(c.stops, 1, 'the message never goes into the old process');
  assert.equal(c.profile, 'auto', 'still on the Auto provider');
  assert.equal(c.autoTo, undefined, 'the router picks where it starts');
  assert.deepEqual(ended.lost.map((x) => x.id), ['agent agent1']);
  assert.deepEqual(ended.shells.map((x) => x.id), ['shell shell1']);
  assert.equal(M.withEnded('go on please', ended), 'go on please\n\nThe new start ended this work: agent agent1. Resume it (for a workflow, Workflow resume with its id) and do not start it over. Ended by the new start: shell shell1 (run it again if it is still needed).');
  assert.deepEqual(words(c), [LINE, 'The new start ended 1 agent: Read the code. Max is told to resume it. The new start ended 1 shell (npm test): Max is told to run it again if needed.']);
  // The lines after it in deliver: no second stop, and no second restart for the same sign-in.
  assert.equal(M.moveDue(c, { auto: 'auto' }), null);
  assert.equal(M.signinFirst(c, { auto: 'auto', label }), null);
  assert.equal(c.stops, 1);
  // Nothing in the middle of a turn; after the person's Stop with work running, not for a message that does not end it.
  const turn = chat('auto', { startTag: oldTag, autoAs: 'sub', turn: { at: Date.now() } }, WORK);
  assert.equal(M.signinFirst(turn, { auto: 'auto', label }), null);
  const stopped = chat('auto', { startTag: oldTag, autoAs: 'sub', handStop: true }, WORK);
  assert.equal(M.signinFirst(stopped, { auto: 'auto', label }), null);
  assert.equal(turn.stops + stopped.stops, 0);
  stopped.handStop = false; // deliver: his message ends the Stop first
  assert.ok(M.signinFirst(stopped, { auto: 'auto', label }));
  assert.equal(stopped.stops, 1);
}

test('K3-S3 with a message: Auto mode on, a chat on the Auto provider with background work restarts first', (t) => autoS3Message(t, true));

test('K3-S3 with a message, Auto mode off: the same restart first', (t) => autoS3Message(t, false));

test('N1: a refusal again with the same token after the restart: no second restart, the refusal is noted', async (t) => {
  const { S, M, L, newTag, signIn } = await setup(t);
  signIn();
  const c = chat('sub', { startTag: newTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'OAuth token revoked' } });
  assert.equal(M.moveDue(c, { auto: 'auto' }), null);
  L.limitMark(c, { ok: false }, { auto: 'auto' });
  assert.ok(S.refusedOf('sub'), 'the plain mark of a refused sign-in');
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, replyEnd: true, send: async () => assert.fail('nothing sent') }), false);
  assert.equal(look(M, c, sender()), false);
  assert.equal(c.stops, 0);
});

test('N2: refused with the same token first, the new sign-in written afterwards: carried on by itself', async (t) => {
  const { S, M, L, oldTag, signIn } = await setup(t);
  const c = chat('sub', { startTag: oldTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'API Error: 401 OAuth access token has been revoked' } });
  L.limitMark(c, { ok: false }, { auto: 'auto' });
  assert.ok(S.refusedOf('sub'), 'truly signed out: noted');
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, replyEnd: true, send: async () => assert.fail('nothing sent yet') }), false);
  assert.equal(look(M, c, sender()), false, 'nothing new yet');
  signIn();
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.stops, 1);
});

test('N3: another coding tool, and a provider with no subscription token: nothing changes', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  signIn();
  const other = chat('sub', { startTag: oldTag, engine: { id: 'opencode' } }, WORK);
  assert.equal(M.moveDue(other, { auto: 'auto' }), null);
  assert.equal(M.signinFirst(other, { auto: 'auto', label }), null);
  assert.equal(look(M, other, sender()), false);
  const key = chat('key', { startTag: '' }, WORK);
  assert.equal(M.moveDue(key, { auto: 'auto' }), null);
  assert.equal(M.signinFirst(key, { auto: 'auto', label }), null);
  const keyed = chat('key', { startTag: oldTag });
  assert.equal(M.moveDue(keyed, { auto: 'auto' }), null, 'no tag in its file: nothing to compare');
  assert.equal(other.stops + key.stops + keyed.stops, 0);
});

const FIVE = "You've hit your 5-hour limit · resets 10:50pm (Asia/Kolkata)";

test('G1: the work owed under the older sign-in is kept in the record of the chat, and only a well-formed one is read back', async (t) => {
  const { oldTag } = await setup(t);
  const { Chat } = await import('../../src/chat/chat.mjs');
  const base = { id: 'g1-chat', engine: 'claude', cwd: process.cwd(), profile: 'sub' };
  const c = new Chat(base);
  assert.equal(c.signinOwed, null);
  c.signinOwed = { as: 'sub', tag: oldTag };
  const rec = c.record();
  assert.deepEqual(rec.signinOwed, { as: 'sub', tag: oldTag });
  assert.deepEqual(new Chat({ ...base, ...JSON.parse(JSON.stringify(rec)) }).signinOwed, { as: 'sub', tag: oldTag }, 'back after a restart of the dashboard');
  assert.equal(new Chat({ ...base, signinOwed: { as: 'sub', tag: 'not-a-tag' } }).signinOwed, null);
  assert.equal(new Chat({ ...base, signinOwed: { as: 7, tag: oldTag } }).signinOwed, null);
  c.signinOwed = null;
  assert.equal('signinOwed' in c.record(), false);
  c.signinOwed = { as: 'sub', tag: oldTag };
  c.setProfile('sub2', 'Max 2', { quiet: true });
  assert.equal(c.signinOwed, null, 'another provider owes nothing under this one');
});

test('G1 and S5: a cut turn, then a turn that asked nothing, then the new sign-in: the look carries on; at an answered turn nothing is owed', async (t) => {
  const { M, L, oldTag, signIn } = await setup(t);
  const { Chat } = await import('../../src/chat/chat.mjs');
  const { hear } = await import('../../src/chat/hear.mjs');
  const c = new Chat({ id: 'g1-s5', engine: 'claude', cwd: process.cwd(), profile: 'sub' });
  c.askTitle = () => {};
  c.session = { close: async () => {}, send() {}, interrupt() {}, kill() {} };
  c.startTag = oldTag;
  const o = { auto: 'auto', label, send: async () => {} };
  const turnEnd = async (ev) => {
    // what the turn handler of feature.mjs does at every turn end
    hear(c, { kind: 'turn-end', costUsd: null, durationMs: 5, ...ev });
    L.limitMark(c, ev, { auto: 'auto' });
    await M.carryOn(c, ev, { ...o, replyEnd: true });
  };
  c.turn = { messageId: null, auto: false, at: Date.now() };
  await turnEnd({ ok: false, subtype: 'success', error: FIVE, usage: { output: 0 } });
  assert.deepEqual([c.lastEnd, L.endedOnUsageLimit(c)], ['limit', true], 'cut by the limit');
  assert.deepEqual(c.signinOwed, { as: 'sub', tag: oldTag }, 'work is owed under that sign-in');
  // At a limit Claude Code ends the turn a background task's notice starts as "success" with no request.
  c.turn = { messageId: null, auto: true, at: Date.now() };
  await turnEnd({ ok: true, subtype: 'success', usage: { output: 0 } });
  assert.equal(c.lastEnd, 'ok');
  assert.deepEqual(c.signinOwed, { as: 'sub', tag: oldTag }, 'a turn that asked nothing does not pay it');
  signIn();
  const s = sender();
  assert.equal(M.lookOn(c, { ...o, send: s.send }), true);
  await settle();
  clearTimeout(c.idleTimer);
  assert.deepEqual([!!c.session, s.sent], [false, [PROMPT]]);
  assert.equal(c.signinOwed, null, 'the restart took it');
  // An answered turn: nothing is owed any more.
  c.session = { close: async () => {}, send() {}, interrupt() {}, kill() {} };
  c.startTag = oldTag;
  c.signinOwed = { as: 'sub', tag: oldTag };
  c.turn = { messageId: null, auto: false, at: Date.now() };
  await turnEnd({ ok: true, subtype: 'success', usage: { output: 9 } });
  assert.equal(c.signinOwed, null);
  clearTimeout(c.idleTimer);
});

test('G1: no process, the record says work is owed under the older sign-in: the new sign-in carries on by itself, once', async (t) => {
  const { M, oldTag, signIn } = await setup(t);
  const c = chat('sub', { session: null, signinOwed: { as: 'sub', tag: oldTag }, lastEnd: null, limit: null });
  assert.equal(M.moveDue(c, { auto: 'auto' }), null, 'no new sign-in yet');
  signIn();
  assert.deepEqual(M.moveDue(c, { auto: 'auto' }), { kind: 'on', from: 'sub', to: 'sub', why: 'signin' });
  const s = sender();
  assert.equal(look(M, c, s), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.signinOwed, null);
  assert.equal(look(M, c, s), false, 'one restart');
});

async function waiting(t, order, others) {
  const env = await setup(t, true);
  const { A, M, L, oldTag } = env;
  A.setAutoSwitch({ enabled: true, order });
  for (const n of others) A.markLimited(n, { until: Date.now() + 3 * 3600_000, reason: 'chat', text: FIVE });
  const c = chat('sub', { startTag: oldTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: FIVE } });
  L.limitMark(c, { ok: false }, { auto: 'auto' });
  assert.ok(A.limitedProfiles().sub, 'the limit is marked');
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, replyEnd: true, send: async () => {} }), false);
  assert.ok(c.limitWait, 'the chat waits for a free provider');
  t.after(() => clearTimeout(c.limitTimer));
  return { ...env, c };
}

test('limitWait K1: the wait began with Auto mode on, Auto mode is switched off, then the new sign-in: the look carries on', async (t) => {
  const { A, M, c, signIn } = await waiting(t, ['sub'], []);
  A.setAutoSwitch({ enabled: false });
  signIn();
  A.clearLimited('sub'); // as a sign-in does
  const s = sender();
  const o = { auto: 'auto', label, send: s.send };
  assert.equal(M.wakeIfFree(c, o), false, 'Auto mode off: the wait does not wake');
  assert.equal(M.lookOn(c, o), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.limitWait, null);
});

test('limitWait K2: picked by hand outside the order, every provider of the order out: its new sign-in carries on', async (t) => {
  const { A, M, c, signIn } = await waiting(t, ['sub2'], ['sub2']);
  signIn();
  A.clearLimited('sub');
  const s = sender();
  const o = { auto: 'auto', label, send: s.send };
  assert.equal(M.wakeIfFree(c, o), false, 'nobody of the order is free');
  assert.equal(M.lookOn(c, o), true);
  await settle();
  assert.deepEqual(s.sent, [PROMPT]);
  assert.equal(c.profile, 'sub');
});

test('limitWait: with no new sign-in the look still leaves a waiting chat alone', async (t) => {
  const { M, c } = await waiting(t, ['sub'], []);
  assert.equal(M.lookOn(c, { auto: 'auto', label, send: async () => assert.fail('nothing sent') }), false);
});

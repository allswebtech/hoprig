// A chat whose process started with an older sign-in than the one in its provider's file now starts again on the same
// provider with the new one (automove.mjs, the move machinery): at rest at the next look, or at once after a refusal of
// the old sign-in, never as a move to another provider. Its refusal marks nothing (providerlimit.mjs).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const LINE = 'Max was signed in again: this chat starts again with the new sign-in.';
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', auto: 'Auto' }[n] || n);

async function setup(t) {
  const box = sandbox('old-signin');
  t.after(() => box.cleanup());
  const P = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const S = await import('../../src/routerstate.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const L = await import('../../src/chat/providerlimit.mjs');
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-old-signin' } });
  P.writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-other-signin' } });
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'] });
  const startTag = S.tokenTag('made-up-old-signin');
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-new-signin' } }); // signed in again
  return { A, S, M, L, startTag };
}

function chat(profile, extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile, engine: { id: 'claude' }, session: {}, limits: {}, pushed: [], stops: 0, busy: () => false, conversationId: 'conv-1',
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; this.session = null; },
    setProfile() { assert.fail('a new sign-in is no move to another provider'); },
  }, extra);
  return c;
}
const words = (c) => c.pushed.map((e) => e.text);

test('at rest: the next look ends the process once, on the same provider, with one line', async (t) => {
  const { M, startTag } = await setup(t);
  const c = chat('sub', { startTag });
  assert.deepEqual(M.moveDue(c, { auto: 'auto' }), { kind: 'on', from: 'sub', to: 'sub', why: 'signin' });
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, looked: true, send: async () => assert.fail('nothing is sent at rest') }), true);
  assert.equal(c.profile, 'sub');
  assert.equal(c.stops, 1);
  assert.deepEqual(words(c), [LINE]);
  assert.equal(M.moveDue(c, { auto: 'auto' }), null, 'no process: the next start reads the new sign-in');
});

test('a process started with the current sign-in is left alone; never in a turn', async (t) => {
  const { M, S } = await setup(t);
  assert.equal(M.moveDue(chat('sub', { startTag: S.tokenTag('made-up-new-signin') }), { auto: 'auto' }), null);
  assert.equal(M.moveDue(chat('sub', { startTag: S.tokenTag('made-up-old-signin'), turn: {} }), { auto: 'auto' }), null);
});

test('a refusal of the old sign-in marks nothing and starts again with the continue prompt, never a move', async (t) => {
  const { A, S, M, L, startTag } = await setup(t);
  const c = chat('sub', { startTag, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'OAuth token has expired' } });
  L.limitMark(c, { ok: false }, { auto: 'auto' });
  assert.equal(S.refusedOf('sub'), null, 'the provider is not refused');
  assert.equal(A.unavailableProfiles().sub, undefined);
  const sent = [];
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, send: async (x, text) => sent.push(text) }), true);
  assert.equal(c.profile, 'sub');
  assert.deepEqual(sent, ['Continue from where you stopped.']);
  assert.deepEqual(words(c), [LINE]);
});

test('an Auto chat that runs as the provider signed in again starts again and stays Auto', async (t) => {
  const { M, startTag } = await setup(t);
  const c = chat('auto', { startTag, autoAs: 'sub' });
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, looked: true, send: async () => {} }), true);
  assert.equal(c.profile, 'auto');
  assert.equal(c.autoTo, 'sub');
  assert.deepEqual(words(c), [LINE]);
});

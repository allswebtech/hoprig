// A chat that ends at the limit of ONE model ("You've hit your Fable limit") marks its provider for that model family
// only (src/chat/providerlimit.mjs limitMark): a chat on that provider with another model is not moved, a chat on the
// limited model moves on as before (src/chat/automove.mjs), and only a good turn on that model takes the mark off.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

// The words Claude Code printed on 16 Dec 2026 (the plan itself was at 50 % of its week, "allowed"), with a reset two
// days ahead: the printed "Dec 18" was read as passed from that morning on, and the test failed by the calendar.
const RESET = new Date(Date.now() + 2 * 86400_000).toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' });
const FABLE = `You've hit your Fable limit · resets ${RESET}, 4:30am (Asia/Kolkata). Switch to another model to continue.`;

async function setup(t) {
  const box = sandbox('mlimit-chat');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const L = await import('../../src/chat/providerlimit.mjs');
  writeProfile('sub2', { label: 'Max 2' });
  writeProfile('sub', { label: 'Max' });
  writeProfile('key', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'https://api.example.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'test-value' } });
  A.setAutoSwitch({ enabled: true, order: ['sub2', 'sub', 'key'] });
  return { A, M, L };
}

function chat(profile, extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile, engine: { id: 'claude' }, limits: {}, model: null, liveModel: null, session: {},
    pushed: [], busy: () => false,
    push(ev) { this.pushed.push(ev); },
    stop() {},
    setProfile(name) { this.profile = name; this.limit = null; },
  }, extra);
  return c;
}
const atFable = (extra) => chat('sub2', { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: FABLE }, ...extra });
const good = { ok: true, usage: { output: 12 } };
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', key: 'Kimi' }[n] || n);

test('the real Fable limit marks the provider for Fable only, until the time Claude Code said', async (t) => {
  const { A, L } = await setup(t);
  L.limitMark(atFable({ model: 'fable' }), { ok: false });
  const m = A.limitedProfiles().sub2;
  assert.equal(m.model, 'fable');
  assert.equal(m.exact, true);
  assert.equal(m.reason, 'chat');
  assert.equal('sub2' in A.unavailableProfiles(Date.now(), 'claude-opus-4-8'), false);
});

test('a chat on that provider with Opus is not moved; one on Fable moves on to the next provider of the order', async (t) => {
  const { A, M } = await setup(t);
  A.markLimited('sub2', { until: Date.now() + 40 * 3600_000, reason: 'chat', text: FABLE });
  assert.equal(M.moveDue(chat('sub2', { model: 'claude-opus-4-8' }), { auto: 'auto' }), null, 'Opus on Max 2 works');
  assert.equal(M.moveDue(chat('sub2', { model: null, liveModel: 'claude-opus-4-8' }), { auto: 'auto' }), null, 'Claude Code said it runs Opus');
  assert.deepEqual(M.moveDue(chat('sub2', { model: 'fable' }), { auto: 'auto' }), { kind: 'on', from: 'sub2', to: 'sub', why: 'limit' });
  // A model not known (the plain default of a plan may be Fable): it moves, as before.
  assert.deepEqual(M.moveDue(chat('sub2'), { auto: 'auto' }), { kind: 'on', from: 'sub2', to: 'sub', why: 'limit' });
  // A Fable chat that ended there carries on under the next provider, as at any limit.
  const c = atFable({ model: 'fable' });
  const sent = [];
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, send: async (x, text) => sent.push(text) }), true);
  assert.equal(c.profile, 'sub');
  assert.deepEqual(sent, ['Continue from where you stopped.']);
});

test('a good turn on another model leaves the Fable mark; a good turn on Fable takes it off; a whole mark goes as before', async (t) => {
  const { A, L } = await setup(t);
  A.markLimited('sub2', { until: Date.now() + 40 * 3600_000, reason: 'chat', text: FABLE });
  L.limitMark(chat('sub2', { lastEnd: 'done', model: 'claude-opus-4-8' }), good);
  assert.equal(A.limitedProfiles().sub2?.model, 'fable', 'Opus answering says nothing of the Fable limit');
  L.limitMark(chat('sub2', { lastEnd: 'done' }), good);
  assert.equal(A.limitedProfiles().sub2?.model, 'fable', 'a turn of a model not known neither');
  L.limitMark(chat('sub2', { lastEnd: 'done', liveModel: 'claude-fable-5-2' }), good);
  assert.equal(A.limitedProfiles().sub2, undefined, 'Fable answered: free again');
  A.markLimited('sub2', { until: Date.now() + 3600_000, reason: 'chat', text: "You've hit your 5-hour limit · resets 5pm" });
  L.limitMark(chat('sub2', { lastEnd: 'done', model: 'claude-opus-4-8' }), good);
  assert.equal(A.limitedProfiles().sub2, undefined, 'a limit of the plan goes with any good turn');
});

test('chatModel: the model chosen, else the one Claude Code said it started on, else none', async (t) => {
  const { L } = await setup(t);
  assert.equal(L.chatModel({ model: 'opus', liveModel: 'claude-fable-5-2' }), 'opus', 'a live change of the model counts at once');
  assert.equal(L.chatModel({ model: null, liveModel: 'claude-fable-5-2' }), 'claude-fable-5-2');
  assert.equal(L.chatModel({}), '');
  assert.equal(L.chatModel(null), '');
});

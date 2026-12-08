// Round of 8 Dec 2026, lane roles: what the helper and lead texts say, the effort of each role, and a Fable role
// replaced by a move said once with the time it ends.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TaskTable } from '../../src/chat/tasks.mjs';

const box = sandbox('rolestexts');
test.after(() => box.cleanup());
const { agentsFor, leadWords, pickTiers } = await import('../../src/models/tiers.mjs');
const tiers = pickTiers({ models: [{ id: 'sonnet' }, { id: 'opus' }, { id: 'fable' }] });

test('a helper waits for its own runs, reports once with their summary lines, never promises a later report', () => {
  for (const [name, a] of Object.entries(agentsFor(tiers))) {
    assert.match(a.prompt, /Wait for your own runs to end, then report once/, name);
    assert.match(a.prompt, /summary lines of the runs as proof/, name);
    assert.match(a.prompt, /Never end with a promise to report later/, name);
  }
});

test('each helper runs at the effort of its role; the lead names none', () => {
  const a = agentsFor(tiers);
  assert.deepEqual(Object.fromEntries(Object.entries(a).map(([n, x]) => [n, x.effort])), { 'hoprig-runner': 'low', 'hoprig-coder': 'high', 'hoprig-thinker': 'xhigh' });
  assert.doesNotMatch(leadWords(tiers), /\b(low|medium|xhigh) effort|--effort/, 'the lead keeps the session default');
});

test('the lead never polls a helper, ends a turn only on proven work or a real question, and reports plainly', () => {
  const w = leadWords(tiers);
  assert.match(w, /never message it to ask how far it is/);
  assert.match(w, /End a turn only with proven work, a question only the owner can answer, or what blocks you, said exactly, once everything else is done;/);
  assert.match(w, /read the rules and the memory before asking/);
  assert.match(w, /one suggestion a point/);
});

const CONV = 'c0ffee00-0000-4000-8000-0000000000d1';
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token
const label = (n) => ({ sub: 'Max', gw: 'Gateway', auto: 'Auto' }[n] || n);
const words = (c) => c.pushed.filter((e) => e.kind === 'notice').map((e) => e.text);
function chat(extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile: 'auto', engine: { id: 'claude' }, conversationId: CONV, autoAs: 'sub', session: {}, turn: null, tasks: new TaskTable(),
    queue: { items: [], get length() { return this.items.length; } }, pending: new Map(), held: new Map(), lastEnd: 'ok', limit: null, limits: {},
    usage: { contextUsed: 20_000, contextWindow: 200_000 }, lastAnswer: 'sub',
    pushed: [], stops: 0, busy() { return !!this.turn || this.tasks.busy(); },
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; this.session = null; this.autoAs = null; },
    setProfile(name) { this.profile = name; this.session = null; },
  }, extra);
  return c;
}

test('Q1: a move off the provider with Fable onto one without says once that Fable work runs on another model, and until when', async () => {
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const R = await import('../../src/routerstate.mjs');
  writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
  // A second provider whose own map sends Fable to Opus: it serves no Fable.
  writeProfile('gw', { label: 'Gateway', models: 'fable=claude-opus-5-5', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });
  assert.deepEqual(A.usableOrder ? (A.setAutoSwitch({ enabled: true, order: ['sub', 'gw'], mode: 'order' }), A.usableOrder()) : [], ['sub', 'gw'], 'both providers are in the usable order');
  A.setAutoSwitch({ enabled: true, order: ['sub', 'gw'], mode: 'order' });
  const until = Date.now() + 3 * 24 * 3600_000;
  A.markLimited('sub', { until });
  R.saveRouterSessions({ [CONV]: { profile: 'gw', at: Date.now() } });
  const c = chat();
  const o = { auto: 'auto', label, send: async () => {} };
  assert.equal(M.noteAnswer(c, { ok: true }, o), true);
  const said = words(c);
  assert.equal(said.length, 1, 'one line for the move and the replaced model');
  assert.match(said[0], /^Moved to Gateway at the end of this reply: Max reached its limit\. Gateway has no Fable: work meant for Fable runs on Opus until Max is free again at [A-Z][a-z]{2} \d{2}:\d{2}\.$/);
  // The look after it says nothing again.
  assert.equal(await M.carryOn(c, { ok: false }, { ...o, looked: true }), true);
  assert.equal(words(c).length, 1);
  // Between two providers that both serve Fable, or both lack it, nothing more is said.
  assert.equal(M.replacedLine(o, 'gw', 'sub'), '');
  assert.equal(M.replacedLine(o, 'gw', 'gw'), '');
  // Left for its sign-in, not a limit: no "free again", no time.
  assert.equal(M.replacedLine(o, 'sub', 'gw', { sub: { reason: 'auth', until, at: Date.now() } }), ' Gateway has no Fable: work meant for Fable runs on Opus.');
  assert.equal(M.replacedLine(o, 'sub', 'gw', {}), ' Gateway has no Fable: work meant for Fable runs on Opus.');
});

test('a served model is named as the chat page names it: a family, a Claude id with its version, else the id', async () => {
  const { modelWords } = await import('../../src/models/tiers.mjs');
  assert.equal(modelWords('opus'), 'Opus');
  assert.equal(modelWords('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(modelWords('claude-sonnet-4-5-20250929'), 'Sonnet 4.5');
  assert.equal(modelWords('claude-fable-5'), 'Fable 5');
  assert.equal(modelWords('gpt-5.1-codex'), 'gpt-5.1-codex');
});

// A limit of ONE model ("You've hit your Fable limit") is a limit of that model family only: the plan itself still has
// room, so the provider takes work on every other model. The words are read in one place (src/server/limits.mjs
// limitFamily), the mark keeps the family (src/autoswitch.mjs markLimited), and every chooser asks with the model of
// its work (limitedProfiles / unavailableProfiles / nextProfile). A limit of the plan (5-hour, weekly, usage, credits)
// holds the whole provider as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-mlimit-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const { limitFamily, modelFamily } = await import('../src/server/limits.mjs');
const { planAutoSwitch } = await import('../src/server/watcher.mjs');

// The words Claude Code printed on 16 Dec 2026, and the mark Hoprig wrote for them.
const FABLE = "You've hit your Fable limit · resets Dec 18, 4:30am (Asia/Kolkata). Switch to another model to continue.";
const H = 3600_000;

P.writeProfile('sub', { label: 'Max' });
P.writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-second' } });
P.writeProfile('key', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'https://api.example.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'test-value' } });
A.setAutoSwitch({ enabled: true, order: ['sub2', 'sub', 'key'] });
const clear = () => { for (const n of ['sub', 'sub2', 'key']) A.clearLimited(n); };

test('the words of a limit of one model name its family; a limit of the plan names none', () => {
  for (const [text, family] of [
    [FABLE, 'fable'],
    ["You've reached your Fable limit for this week. Switch models?", 'fable'],
    ['Fable limit reached', 'fable'],
    ['Opus limit reached ∙ resets 2am', 'opus'],
    ["You’ve hit your Opus weekly limit · resets Nov 18, 9am (UTC)", 'opus'],
    ['Sonnet 4.5 requires usage credits.', 'sonnet'],
    ['Mythos requires usage credits.', 'mythos'],
    ['Haiku limit reached', 'haiku'],
  ]) assert.equal(limitFamily(text), family, text);
  for (const text of [
    "You've hit your 5-hour limit · resets 5pm (Europe/Berlin)",
    "You've hit your weekly limit · resets Nov 18, 9am (UTC)",
    "You've hit your usage limit · resets 5pm",
    'Usage limit reached · continuing automatically in 2h 10m · esc to cancel',
    "You're out of usage credits. See Usage in Settings",
    'Claude AI usage limit reached|1712345678',
    '5-hour limit reached ∙ resets 2am',
    "You've hit your weekly limit · resets 5pm. Switch to Opus to keep working on your plan",
    '',
  ]) assert.equal(limitFamily(text), null, text);
  assert.equal(limitFamily(undefined), null);
});

test('the family of a model id or alias; none for no model, an alias of none, or two', () => {
  for (const [m, f] of [['claude-opus-4-8', 'opus'], ['opus[1m]', 'opus'], ['Fable', 'fable'], ['claude-fable-5-2', 'fable'], ['claude-haiku-5-5', 'haiku'], ['sonnet', 'sonnet']]) assert.equal(modelFamily(m), f, m);
  for (const m of ['', null, undefined, 'default', 'opusplan', 'kimi-k2', 'opus-or-sonnet']) assert.equal(modelFamily(m), null, String(m));
});

test('the real mark holds only Fable work: Opus, Sonnet and Haiku work use the provider; a model not known is held', () => {
  clear();
  const now = Date.now();
  const e = A.markLimited('sub2', { until: now + 40 * H, reason: 'chat', text: FABLE }, now);
  assert.deepEqual([e.model, e.exact, e.reason], ['fable', true, 'chat']);
  assert.equal(A.limitedProfiles(now).sub2.model, 'fable', 'every mark when no model is asked, with its family');
  assert.equal('sub2' in A.limitedProfiles(now, 'claude-opus-4-8'), false);
  assert.equal('sub2' in A.unavailableProfiles(now, 'sonnet'), false);
  assert.equal('sub2' in A.unavailableProfiles(now, 'claude-haiku-5-5'), false);
  assert.equal('sub2' in A.unavailableProfiles(now, 'claude-fable-5-2'), true);
  for (const unknown of ['', 'default', 'opusplan']) assert.equal('sub2' in A.unavailableProfiles(now, unknown), true, `"${unknown}": the plain default may be Fable`);
  assert.equal(A.limitModelNames(A.limitedProfiles(now).sub2), 'Fable');
  // The moves: Opus work stays first in the order on sub2; Fable work (or work of a model not known) goes on.
  assert.equal(A.nextProfile('key', now, 'claude-opus-4-8'), 'sub2');
  assert.equal(A.nextProfile('key', now, 'claude-fable-5-2'), 'sub');
  assert.equal(A.nextProfile('key', now), 'sub');
  assert.equal(A.preferredAvailable('sub', now, 'opus'), 'sub2');
  assert.equal(A.preferredAvailable('sub', now, 'fable'), null);
  // "It is free again" clears it, as any mark.
  assert.equal(A.clearLimited('sub2'), true);
  assert.deepEqual(A.limitedProfiles(now), {});
});

test('a limit of the whole provider holds every model, as before', () => {
  clear();
  const now = Date.now();
  const e = A.markLimited('sub', { until: now + 2 * H, reason: 'chat', text: "You've hit your 5-hour limit · resets 5pm (Europe/Berlin)" }, now);
  assert.equal('model' in e, false);
  for (const m of ['', 'claude-opus-4-8', 'claude-fable-5-2', 'haiku']) assert.equal('sub' in A.unavailableProfiles(now, m), true, m);
  assert.equal(A.limitModelNames(A.limitedProfiles(now).sub), '');
  assert.equal(A.nextProfile('sub2', now, 'opus'), 'key');
});

test('a mark an older version wrote (no model, the words of one model) is read the same: Opus is not held', () => {
  clear();
  const now = Date.now();
  const file = path.join(process.env.HOPRIG_STATE_DIR, 'limits.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ sub2: { at: now - 60_000, until: now + 40 * H, reason: 'chat', text: FABLE, exact: true } }));
  assert.equal('sub2' in A.unavailableProfiles(now, 'claude-opus-4-8'), false);
  assert.equal('sub2' in A.unavailableProfiles(now, 'claude-fable-5-2'), true);
  assert.equal(A.limitedProfiles(now).sub2.model, 'fable');
  // A made-up family in the file is no family: the words decide.
  fs.writeFileSync(file, JSON.stringify({ sub2: { at: now, until: now + H, reason: 'chat', text: 'Usage limit reached', model: 'gpt' } }));
  assert.equal('sub2' in A.unavailableProfiles(now, 'opus'), true);
  assert.equal('model' in A.limitedProfiles(now).sub2, false);
});

test('a second model at its limit while the first still holds: both are held, until the later end', () => {
  clear();
  const now = Date.now();
  A.markLimited('sub2', { until: now + 40 * H, reason: 'chat', text: FABLE }, now);
  const e = A.markLimited('sub2', { until: now + 50 * H, reason: 'chat', text: 'Opus limit reached ∙ resets Dec 19, 2am (UTC)' }, now + 1000);
  assert.equal(e.model, 'fable,opus');
  assert.equal(A.limitModelNames(e), 'Fable and Opus');
  assert.ok(e.until >= now + 40 * H);
  assert.equal('sub2' in A.unavailableProfiles(now + 2000, 'opus'), true);
  assert.equal('sub2' in A.unavailableProfiles(now + 2000, 'fable'), true);
  assert.equal('sub2' in A.unavailableProfiles(now + 2000, 'sonnet'), false);
  // The same model again is one family, with the newer end.
  const again = A.markLimited('sub', { until: now + H, reason: 'chat', text: FABLE }, now);
  assert.equal(A.markLimited('sub', { until: now + 2 * H, reason: 'chat', text: 'Fable limit reached' }, now + 1).model, 'fable');
  assert.equal(again.model, 'fable');
  // A limit of the whole plan after it holds everything.
  assert.equal('model' in A.markLimited('sub2', { until: now + H, reason: 'chat', text: "You've hit your weekly limit · resets 5pm" }, now + 3000), false);
  assert.equal('sub2' in A.unavailableProfiles(now + 4000, 'sonnet'), true);
});

test('the terminal screen: a session stopped at the Fable limit moves past a provider at its Fable limit only', () => {
  const asked = [];
  const nextProfile = (name, now, model) => (asked.push(model), 'sub');
  const card = { name: 's1', kind: 'claude', tool: 'claude', runId: 'r1', canSwitch: true, profile: { name: 'sub2' }, limit: { text: FABLE } };
  const seen = new Map();
  const moves = planAutoSwitch({ cards: [card], auto: { enabled: true }, now: 10_000_000, seen, done: new Set(), nextProfile, graceMs: 0 });
  assert.deepEqual(moves.map((m) => [m.from, m.to]), [['sub2', 'sub']]);
  assert.deepEqual(asked, ['fable'], 'the move asks for a provider that serves Fable');
});

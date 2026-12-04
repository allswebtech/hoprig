// "Use these names for every session" with a rule that renames models (a profile's MODELS, MAPSESSIONS=on): the Lead
// line names what a session really sends (src/models/lead.mjs ownPlan). Helpers on another provider go through the
// route, which sends their names unmapped (src/router.mjs noMap): that provider's rename rule does not decide what they
// are offered, its own list does.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('lead-rename');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { modelsFor } = await import('../../src/models/catalog.mjs');
const { leadPlan } = await import('../../src/models/lead.mjs');

const list = (ids) => ({ fetchImpl: async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id })) })) });
const gate = (name, port, o = {}) => writeProfile(name, { label: name.toUpperCase(), ...o, env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_AUTH_TOKEN: 'sk-' + `${name}-test-0123456789` } });
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
gate('all', 8271, { models: '*=claude-opus-5-5', mapSessions: true });
gate('one', 8272, { models: 'claude-sonnet-4-5=claude-sonnet-4-6', mapSessions: true });
gate('off', 8273, { models: '*=claude-opus-5-5' });
gate('helps', 8274, { models: '*=claude-opus-5-5', mapSessions: true });
for (const n of ['all', 'one', 'off']) await modelsFor(n, list(['claude-sonnet-4-5', 'claude-opus-5-5']));
await modelsFor('helps', list(['claude-sonnet-4-5', 'claude-opus-5-5', 'claude-fable-5-2']));

test('Z1-2: Lead on a provider whose names are used for every session: the line names the model each part is sent as', () => {
  assert.equal(leadPlan('all').line, 'This provider has one model: every part runs on claude-opus-5-5, so Lead saves nothing here.');
  assert.match(leadPlan('one').line, /^Running and recording: claude-sonnet-4-6, low effort\nWriting and reviewing code: claude-opus-5-5, medium effort/);
  // The switch off: a session is not renamed, so the line is the list's own.
  assert.match(leadPlan('off').line, /^Running and recording: claude-sonnet-4-5, low effort/);
});

test('Z1-3: helpers on another provider are offered its own list, whatever its rename rule: the strongest model thinks', () => {
  const plan = leadPlan('max', { helpers: { provider: 'helps' } });
  assert.equal(plan.can, true);
  assert.equal(plan.agents['hoprig-thinker'].model, 'claude-fable-5-2');
  assert.match(plan.line, /Hard thinking: claude-fable-5-2, high effort$/m);
});

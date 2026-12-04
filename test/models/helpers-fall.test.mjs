// Where helpers may go on at their provider's limit (src/models/helpers.mjs routeFor, src/chat/run.mjs): the start asks
// the model list of every provider of the order that may take them, so a fall provider whose list nobody asked yet is in
// the route (seen in the real chat run, tools/multiprov-chat-run.mjs: the fall was empty). And helpers never fall to a
// subscription, the chat's own sign-in neither: a subscription's limit is spent only by the owner's choice.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('helpers-fall');
const { claudeSse } = await import('../standin/claude-sse.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { modelsFor } = await import('../../src/models/catalog.mjs');
const { leadPlan } = await import('../../src/models/lead.mjs');
const { routeFor, routesDir } = await import('../../src/models/helpers.mjs');
const { setAutoSwitch } = await import('../../src/autoswitch.mjs');
const { start } = await import('../../src/chat/run.mjs');

const B = await claudeSse({ name: 'B', models: ['kr/claude-sonnet-4.5', 'claude-opus-5-5'] });
const C = await claudeSse({ name: 'C', models: ['claude-sonnet-4-5', 'claude-opus-4-6'] });
test.after(async () => {
  await Promise.all([B.close(), C.close()]);
  box.cleanup();
});
writeProfile('lead', { label: 'Lead key', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'standin-lead-key-0123' } });
writeProfile('kimi', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: B.url, ANTHROPIC_AUTH_TOKEN: 'standin-b-key-0123456' } });
writeProfile('glm', { label: 'Glm', env: { ANTHROPIC_BASE_URL: C.url, ANTHROPIC_AUTH_TOKEN: 'standin-c-key-0123456' } });
// A sign-in whose own variables name real ids for each family: it would fit every kind, so only the rule keeps it out.
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-4-5', ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-4-6' } });
const routeOf = (env) => JSON.parse(fs.readFileSync(path.join(routesDir(), `${/\/via\/([0-9a-f]{32})\//.exec(env.ANTHROPIC_BASE_URL)[1]}.json`), 'utf8'));

function chatOf(profile, env) {
  const id = crypto.randomUUID();
  const opened = [];
  const chat = { id, conversationId: id, gen: 1, closed: false, session: null, starting: null, ending: null, cwd: box.workspace, profile, lead: true, others: [], helpers: { provider: 'kimi' }, grants: new Set(), usage: {}, pending: new Map(), queue: { items: [], clear() {} },
    push() {}, changed() {}, knowSize() {},
    engine: { id: 'claude', exists: async () => false, open: (x) => (opened.push(x), { close: async () => {}, kill() {} }) },
    o: { resolveEnv: async () => ({ ...env }), routerUrl: async () => 'http://127.0.0.1:9/key' } };
  return { chat, opened };
}

test('helpers-fall: the start asks the list of a fall provider nobody asked yet, so it is in the route', async () => {
  setAutoSwitch({ enabled: true, order: ['lead', 'glm'] });
  try {
    const s = chatOf('lead', { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'standin-lead-key-0123' });
    assert.equal(await start(s.chat), true);
    assert.ok(C.log.some((r) => r.path === '/v1/models'), 'C\'s list was asked at the start');
    assert.deepEqual(routeOf(s.opened[0].env).fall, [{ provider: 'glm', models: { 'kr/claude-sonnet-4.5': 'claude-sonnet-4-5', 'claude-opus-5-5': 'claude-opus-4-6' } }]);
  } finally {
    setAutoSwitch({ enabled: false, order: [] });
  }
});

test('helpers-fall: helpers never fall to a subscription, the chat\'s own sign-in neither', async () => {
  setAutoSwitch({ enabled: true, order: ['max', 'glm'] });
  try {
    await modelsFor('glm');
    const plan = leadPlan('max', { helpers: { provider: 'kimi' } });
    const r = routeFor({ id: crypto.randomUUID(), profile: 'max' }, plan, { identity: 'max' });
    fs.rmSync(r.file, { force: true });
    assert.deepEqual(r.route.fall.map((f) => f.provider), ['glm'], 'the identity, a subscription, is left out');
  } finally {
    setAutoSwitch({ enabled: false, order: [] });
  }
});

test('helpers-fall: the move line reads the reason the router writes (rate_limit, the limit mark\'s word) as a limit', async () => {
  const { helpersMoveLine } = await import('../../src/models/helpers.mjs');
  // Seen in the real chat run: { from: 'b', to: 'c', why: 'rate_limit' } was said as "could not take them".
  assert.equal(helpersMoveLine({ from: 'kimi', to: 'glm', why: 'rate_limit', until: null }), 'Helpers go on under Glm: Kimi reached its limit.');
  const until = new Date(2026, 11, 4, 14, 20).getTime();
  assert.equal(helpersMoveLine({ from: 'kimi', to: null, why: 'rate_limit', until }, { carryOn: false }), 'Helpers stopped: Kimi reached its limit until 14:20, and Carry on with the next provider is off.');
  assert.equal(helpersMoveLine({ from: 'kimi', to: 'glm', why: 'busy', until: null }), 'Helpers go on under Glm: Kimi could not take them.');
});

// M3 of helpers on another provider: the start. With "Helpers run on" a key or gateway provider, Lead's helpers get the
// model ids of THAT provider (never a bare family name), the start writes a route file of names only (600, a new id at
// each start, gone when the process ends) and the process talks to the router under /via/<id>/as/<identity>. Without a
// helpers' provider the start is today's, byte for byte; CLAUDE_CODE_SUBAGENT_MODEL and a provider with no list say why
// the helpers stay on the chat's provider.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('helpers-start');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { modelsFor } = await import('../../src/models/catalog.mjs');
const { leadPlan } = await import('../../src/models/lead.mjs');
const { SUBAGENT_MODEL_LINE, routeFor, routesDir, viaAddress } = await import('../../src/models/helpers.mjs');
const { setAutoSwitch } = await import('../../src/autoswitch.mjs');
const { start } = await import('../../src/chat/run.mjs');

writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
writeProfile('kimi', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8261', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'kimi-test-0123456789' } });
writeProfile('glm', { label: 'Glm', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8262', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'glm-test-0123456789' } });
writeProfile('dark', { label: 'Dark', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8263', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'dark-test-0123456789' } });
const list = (ids) => ({ fetchImpl: async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id })) })) });
await modelsFor('kimi', list(['sonnet', 'opus', 'kr/claude-sonnet-4.5', 'claude-opus-5-5', 'glm-4.6']));
await modelsFor('glm', list(['claude-sonnet-4-5', 'claude-opus-4-6']));
await modelsFor('dark', list(['glm-4.6']));

const routes = () => (fs.existsSync(routesDir()) ? fs.readdirSync(routesDir()) : []);

test('M3: the helpers\' models come from their provider\'s list, never a bare family name; the line names both providers', () => {
  const plan = leadPlan('max', { helpers: { provider: 'kimi' } });
  assert.equal(plan.can, true);
  assert.deepEqual(Object.entries(plan.agents).map(([n, a]) => [n, a.model]), [['hoprig-runner', 'kr/claude-sonnet-4.5'], ['hoprig-coder', 'claude-opus-5-5'], ['hoprig-thinker', 'claude-opus-5-5']]);
  assert.deepEqual(plan.helpers, { provider: 'kimi', label: 'Kimi', paid: false });
  assert.equal(plan.line.split('\n')[0], 'The lead stays on Max. Helpers run on Kimi:');
  assert.match(plan.line, /Writing and reviewing code: claude-opus-5-5, medium effort/);
  // A kind's model the person named stands in its place, and only there.
  const named = leadPlan('max', { helpers: { provider: 'kimi', models: { runner: 'glm-4.6' } } });
  assert.deepEqual(Object.values(named.agents).map((a) => a.model), ['glm-4.6', 'claude-opus-5-5', 'claude-opus-5-5']);
  // Without helpers, or on the chat's own provider: Lead as today.
  assert.deepEqual(leadPlan('max', { helpers: { provider: 'max' } }), leadPlan('max'));
  assert.equal(leadPlan('max').helpers, undefined);
  // A provider whose list names no family: the chat leads on its own provider and says why.
  const dark = leadPlan('max', { helpers: { provider: 'dark' } });
  assert.deepEqual([dark.can, dark.helpers, dark.helpersWhy], [true, undefined, 'Helpers stay on this chat\'s provider: Dark\'s list names no Haiku, Sonnet or Opus model.']);
  assert.deepEqual(dark.agents, leadPlan('max').agents);
});

test('M3: the route file: names only, 600, a new id each time; fall only with Carry on, at the kind\'s tier or above', () => {
  const plan = leadPlan('max', { helpers: { provider: 'kimi' } });
  const chat = { id: crypto.randomUUID(), profile: 'max' };
  const a = routeFor(chat, plan);
  const b = routeFor(chat, plan);
  assert.notEqual(a.id, b.id);
  assert.match(a.id, /^[0-9a-f]{32}$/);
  assert.equal(fs.statSync(a.file).mode & 0o777, 0o600);
  const r = JSON.parse(fs.readFileSync(a.file, 'utf8'));
  assert.deepEqual(r, { v: 1, chat: chat.id, lead: 'max', pinned: true, helpers: { provider: 'kimi', models: { 'kr/claude-sonnet-4.5': 'runner', 'claude-opus-5-5': 'thinker' } }, fall: [] }, 'Carry on is off: no fall');
  const text = fs.readFileSync(a.file, 'utf8');
  for (const bit of ['sk-', '127.0.0.1', '8261']) assert.ok(!text.includes(bit), bit);
  setAutoSwitch({ enabled: true, order: ['max', 'glm', 'dark', 'kimi'] });
  try {
    const third = routeFor(chat, plan);
    const c = JSON.parse(fs.readFileSync(third.file, 'utf8'));
    fs.rmSync(third.file, { force: true });
    assert.deepEqual(c.fall, [{ provider: 'glm', models: { 'kr/claude-sonnet-4.5': 'claude-sonnet-4-5', 'claude-opus-5-5': 'claude-opus-4-6' } }], 'a subscription that is not the identity, and one with no model of the tier, are left out');
  } finally {
    setAutoSwitch({ enabled: false });
  }
  for (const f of [a, b]) fs.rmSync(f.file, { force: true });
  assert.equal(viaAddress('http://127.0.0.1:1/k', a.id, 'max'), `http://127.0.0.1:1/k/via/${a.id}/as/max`);
  assert.equal(viaAddress('http://127.0.0.1:1/k', a.id, 'glm', 'http://127.0.0.1:1/k/as/glm'), `http://127.0.0.1:1/k/via/${a.id}/as/glm`, 'an Auto chat keeps its /as/');
});

function chatOf(o = {}) {
  const id = crypto.randomUUID();
  const opened = [];
  const notices = [];
  let emit = null;
  const chat = { id, conversationId: id, gen: 1, closed: false, session: null, starting: null, ending: null, cwd: box.workspace, profile: 'max', lead: true, others: [], helpers: null, grants: new Set(), usage: {}, pending: new Map(), queue: { items: [], clear() {} },
    push: (e) => notices.push(e.text), changed() {}, knowSize() {},
    engine: { id: 'claude', exists: async () => false, open: (x) => (opened.push(x), (emit = x.emit), { close: async () => {}, kill() {} }) },
    o: { resolveEnv: async () => ({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' }), routerUrl: async () => 'http://127.0.0.1:9/key', ...o.o }, ...o.chat };
  // The process ends: its exit event, with the chat already let go of it (what hear.mjs does then is not this test's).
  const exit = () => {
    chat.session = null;
    if (emit) emit({ kind: 'exit' });
  };
  return { chat, opened, notices, exit };
}

test('M3: a start with helpers on another provider talks to the router under its route; the route goes when the process ends', async () => {
  const before = routes().length;
  const s = chatOf({ chat: { helpers: { provider: 'kimi' } } });
  assert.equal(await start(s.chat), true);
  const o = s.opened[0];
  const m = /^http:\/\/127\.0\.0\.1:9\/key\/via\/([0-9a-f]{32})\/as\/max$/.exec(o.env.ANTHROPIC_BASE_URL);
  assert.ok(m, o.env.ANTHROPIC_BASE_URL);
  assert.equal(o.env.CLAUDE_CODE_OAUTH_TOKEN, 'sk-' + 'ant-oat-test-abcdefghij', 'the sign-in stays the process\'s own');
  assert.equal(o.lead.agents['hoprig-coder'].model, 'claude-opus-5-5', 'the helpers\' provider\'s own id');
  assert.ok(routes().includes(`${m[1]}.json`), 'the route is there while the process runs');
  assert.deepEqual(s.notices, []);
  s.exit();
  assert.ok(!routes().includes(`${m[1]}.json`), 'gone with the process');
  assert.equal(routes().length, before);
});

test('M3: without a helpers\' provider the start is today\'s: no router, the same environment and helpers', async () => {
  let asked = 0;
  const plain = chatOf({ o: { routerUrl: async () => (asked++, 'http://127.0.0.1:9/key') } });
  assert.equal(await start(plain.chat), true);
  assert.deepEqual(plain.opened[0].env, { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' });
  assert.deepEqual(plain.opened[0].lead.agents, leadPlan('max').agents);
  assert.equal(asked, 0, 'the router is not asked for');
  const off = chatOf({ chat: { lead: false, helpers: { provider: 'kimi' } }, o: { routerUrl: async () => (asked++, 'x') } });
  assert.equal(await start(off.chat), true);
  assert.deepEqual([off.opened[0].lead, off.opened[0].env.ANTHROPIC_BASE_URL, asked], [undefined, undefined, 0], 'Lead off: helpers mean nothing');
  plain.exit();
  off.exit();
});

test('M3: CLAUDE_CODE_SUBAGENT_MODEL, and a provider with no fitting list, keep the helpers on the chat\'s provider and say so', async () => {
  const one = chatOf({ chat: { helpers: { provider: 'kimi' } }, o: { resolveEnv: async () => ({ CLAUDE_CODE_SUBAGENT_MODEL: 'x-model' }) } });
  assert.equal(await start(one.chat), true);
  assert.equal(one.opened[0].env.ANTHROPIC_BASE_URL, undefined, 'no route');
  assert.deepEqual(one.notices, [SUBAGENT_MODEL_LINE]);
  const dark = chatOf({ chat: { helpers: { provider: 'dark' } } });
  assert.equal(await start(dark.chat), true);
  assert.equal(dark.opened[0].env.ANTHROPIC_BASE_URL, undefined);
  assert.deepEqual(dark.notices, ['Helpers stay on this chat\'s provider: Dark\'s list names no Haiku, Sonnet or Opus model.']);
  one.exit();
  dark.exit();
  assert.equal(routes().length, 0, 'no route left behind');
});

test('z2-5: a lead whose key is a pasted Claude sign-in gets no route: it runs straight, the helpers stay, and one line says why', async () => {
  const { leadRouteProblem } = await import('../../src/models/helpers.mjs');
  writeProfile('pasted', { label: 'Pasted', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8264', ANTHROPIC_API_KEY: 'sk-' + 'ant-oat-test-pasted-0123' } });
  await modelsFor('pasted', list(['claude-sonnet-4-5', 'claude-opus-4-6']));
  const s = chatOf({ chat: { profile: 'pasted', helpers: { provider: 'kimi' } }, o: { resolveEnv: async () => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:8264', ANTHROPIC_API_KEY: 'sk-' + 'ant-oat-test-pasted-0123' }) } });
  assert.equal(await start(s.chat), true);
  assert.equal(s.opened[0].env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8264', 'straight to its provider, as before helpers ran elsewhere');
  assert.deepEqual(s.notices, [leadRouteProblem('pasted')]);
  assert.equal(s.notices[0], 'Helpers stay on this chat\'s provider: the key of Pasted is a Claude sign-in, and Hoprig never passes one on, so this chat runs straight to Pasted.');
  assert.equal(leadRouteProblem('kimi'), '', 'a real key or a gateway leads through the router');
  assert.equal(leadRouteProblem('max'), '', 'a subscription sends its own sign-in');
  s.exit();
  assert.equal(routes().length, 0, 'no route left behind');
});

test('z2-6: CLAUDE_CODE_SUBAGENT_MODEL set only in Claude Code settings files keeps the helpers on the chat provider, with the same line', async () => {
  const own = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json');
  const local = path.join(box.workspace, '.claude', 'settings.local.json');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_MODEL: 'x-model' } }));
  try {
    const a = chatOf({ chat: { helpers: { provider: 'kimi' } } });
    assert.equal(await start(a.chat), true);
    assert.equal(a.opened[0].env.ANTHROPIC_BASE_URL, undefined, 'no route');
    assert.deepEqual(a.notices, [SUBAGENT_MODEL_LINE]);
    a.exit();
    fs.rmSync(own);
    // The folder own file (.claude/settings.local.json): the same.
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_MODEL: 'x-model' } }));
    const b = chatOf({ chat: { helpers: { provider: 'kimi' } } });
    assert.equal(await start(b.chat), true);
    assert.equal(b.opened[0].env.ANTHROPIC_BASE_URL, undefined, 'no route');
    assert.deepEqual(b.notices, [SUBAGENT_MODEL_LINE]);
    b.exit();
  } finally {
    fs.rmSync(own, { force: true });
    fs.rmSync(path.dirname(local), { recursive: true, force: true });
  }
  // Nothing set anywhere: the route, as before.
  const c = chatOf({ chat: { helpers: { provider: 'kimi' } } });
  assert.equal(await start(c.chat), true);
  assert.match(c.opened[0].env.ANTHROPIC_BASE_URL, /\/via\/[0-9a-f]{32}\/as\/max$/);
  c.exit();
  assert.equal(routes().length, 0);
});

test('Z1-1: before the start, helpers on a provider whose list was never asked say what the start will do, not that they stay', async () => {
  writeProfile('fresh', { label: 'Fresh', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8265', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'fresh-test-0123456789' } });
  const before = leadPlan('max', { helpers: { provider: 'fresh' } });
  assert.equal(before.helpersWhy, undefined, 'nothing says the helpers stay: the start asks the list first');
  assert.equal(before.helpersNext, 'The lead stays on Max. Helpers run on Fresh: its models are asked for at the chat\'s next start.');
  // The start asks the list (run.mjs), and the line after it names the helpers' models.
  await modelsFor('fresh', list(['claude-sonnet-4-5', 'claude-opus-5-5']));
  const after = leadPlan('max', { helpers: { provider: 'fresh' } });
  assert.deepEqual([after.can, after.helpersNext, after.helpers && after.helpers.provider], [true, undefined, 'fresh']);
  assert.equal(after.line.split('\n')[0], 'The lead stays on Max. Helpers run on Fresh:');
});

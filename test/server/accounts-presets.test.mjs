// A ready provider added in three presses (src/server/accounts.mjs + src/providers/presets.json), against a stand-in
// fetch (nothing reaches a real service): the address is the row's, never the page's; the model comes from the
// provider's own list by the row's preference; BILLING is written; a row billed per use stays out of Auto mode until
// the person allows pay-per-use; a refused key and a silent address get the plain sentences.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('accounts-presets');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { readProfile, writeProfile } = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const { accountsFeature } = await import('../../src/server/accounts.mjs');

const KEY = 'made-up-key-0123456789';
const calls = [];
let mode = 'ok'; // ok | refused | silent
const fetchImpl = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {} });
  if (mode === 'silent') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  const json = (status, body) => ({ status, body: null, text: async () => JSON.stringify(body) });
  if (mode === 'refused') return json(401, { error: { message: 'bad key' } });
  if (String(url).includes('/v1/models')) return json(200, { data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }, { id: 'glm-4.5-air' }, { id: 'glm-4.7' }] });
  return json(200, { id: 'm', content: [] });
};
// a body-less Response is not needed: the code reads through response.body when it is there, else text()
const feature = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, { gateways: [], fetch: async (u, i) => {
  const r = await fetchImpl(u, i);
  return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } });
} });
const route = (method, url) => {
  const r = feature.routes.find(([m, re]) => m === method && re.test(url));
  return (body) => r[2]({ body }, url.match(r[1]));
};
const three = async (preset, body = {}) => {
  const probe = await route('POST', '/api/accounts/probe')({ preset, key: KEY });
  const test_ = await route('POST', '/api/accounts/test')({ probe: probe.probe, model: probe.pick.model });
  return { probe, test: test_, save: () => route('POST', '/api/accounts/save')({ probe: probe.probe, preset, model: probe.pick.model, smallModel: probe.pick.smallModel, ...body }) };
};

writeProfile('sub1', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: ['sk-ant', 'oat-test', 'abcdefghij'].join('-') } });

test('the accounts answer carries the ready rows and each provider says how it is billed', async () => {
  const r = await route('GET', '/api/accounts')();
  assert.deepEqual(r.presets.map((p) => p.id), ['kimi', 'glm', 'deepseek', 'minimax', 'openai']);
  assert.ok(r.accounts.every((a) => 'billing' in a));
});

test('the probe goes to the row address whatever the page sends, and picks the model by the preference list', async () => {
  calls.length = 0;
  mode = 'ok';
  const p = await route('POST', '/api/accounts/probe')({ preset: 'deepseek', key: KEY, baseUrl: 'https://elsewhere.example.org' });
  assert.ok(calls.length > 0 && calls.every((c) => c.url.startsWith('https://api.deepseek.com/anthropic/')), calls.map((c) => c.url).join(' '));
  assert.equal(p.pick.model, 'deepseek-chat');
  assert.equal(JSON.stringify(p).includes(KEY), false);
  const g = await route('POST', '/api/accounts/probe')({ preset: 'glm', key: KEY });
  assert.deepEqual(g.pick, { model: 'glm-4.7', smallModel: 'glm-4.5-air' });
  await assert.rejects(route('POST', '/api/accounts/probe')({ preset: 'openai', key: KEY }), (e) => e.status === 400, 'OpenAI has no address here: its press is the gateway job');
  await assert.rejects(route('POST', '/api/accounts/probe')({ preset: 'nothing', key: KEY }), (e) => e.status === 400);
});

test('DeepSeek is billed per use: saved with BILLING=metered, and it stays out of Auto mode while pay-per-use is off', async () => {
  mode = 'ok';
  saveConfig({ autoSwitch: { enabled: true, order: ['sub1'], payPerUse: false } });
  const s = await three('deepseek');
  assert.equal(s.test.ok, true);
  const r = await s.save();
  assert.equal(r.ok, true);
  assert.equal(r.billing, 'metered');
  assert.equal(r.autoOn, false, 'not in the order: pay-per-use is off');
  assert.equal(r.needsAllow, true);
  const p = readProfile(r.name);
  assert.equal(p.billing, 'metered');
  assert.equal(p.paid, true, 'the address is not Anthropic, yet it counts as billed per use');
  assert.equal(p.env.ANTHROPIC_BASE_URL, 'https://api.deepseek.com/anthropic');
  assert.equal(p.models, '*=deepseek-chat');
  assert.deepEqual(A.getAutoSwitch().order, ['sub1']);
  assert.equal(A.getAutoSwitch().payPerUse, false, 'adding it turned nothing on');
  assert.equal((await route('GET', '/api/accounts')()).accounts.find((a) => a.name === r.name).paid, true);
});

test('with pay-per-use on, a per-use row joins the order after the others; a plan row takes its rank place', async () => {
  mode = 'ok';
  saveConfig({ autoSwitch: { enabled: true, order: ['sub1'], payPerUse: true } });
  writeProfile('gate', { label: 'Gateway', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20999', ANTHROPIC_AUTH_TOKEN: 'made-up-gateway-key' } });
  A.setAutoSwitch({ order: ['sub1', 'gate'] });
  const d = await (await three('deepseek')).save();
  assert.equal(d.autoOn, true);
  assert.deepEqual(A.getAutoSwitch().order, ['sub1', 'gate', d.name]);
  // GLM on a coding plan: before the gateway, after the subscription
  const g = await (await three('glm', { billing: 'plan' })).save();
  assert.equal(readProfile(g.name).billing, 'plan');
  assert.equal(readProfile(g.name).paid, false);
  assert.equal(g.autoOn, true);
  assert.deepEqual(A.getAutoSwitch().order, ['sub1', g.name, 'gate', d.name]);
});

test('GLM and MiniMax need the person\'s word on billing, nothing is saved without it', async () => {
  mode = 'ok';
  const s = await three('minimax');
  const before = A.getAutoSwitch().order.join();
  await assert.rejects(s.save(), (e) => e.status === 400 && /coding plan or billed per use/i.test(e.message));
  assert.equal(A.getAutoSwitch().order.join(), before);
  const done = await route('POST', '/api/accounts/save')({ probe: s.probe.probe, preset: 'minimax', model: s.probe.pick.model, billing: 'metered' });
  assert.equal(readProfile(done.name).billing, 'metered', 'the same check is still good after the refusal');
});

test('a page cannot turn a row billed per use into a plan', async () => {
  mode = 'ok';
  const r = await (await three('deepseek', { billing: 'plan' })).save();
  assert.equal(r.billing, 'metered');
});

test('a refused key and a silent address get the plain sentences', async () => {
  mode = 'refused';
  await assert.rejects(route('POST', '/api/accounts/probe')({ preset: 'kimi', key: KEY }), (e) => e.message === 'Kimi refused the key. Check it at kimi.com and paste it again.');
  mode = 'silent';
  await assert.rejects(route('POST', '/api/accounts/probe')({ preset: 'kimi', key: KEY }), (e) => e.message === 'Kimi does not answer from here.');
  mode = 'ok';
  const probe = await route('POST', '/api/accounts/probe')({ preset: 'kimi', key: KEY });
  mode = 'refused';
  const t = await route('POST', '/api/accounts/test')({ probe: probe.probe, model: probe.pick.model });
  assert.deepEqual(t, { ok: false, error: 'Kimi refused the key. Check it at kimi.com and paste it again.' });
  mode = 'silent';
  const u = await route('POST', '/api/accounts/test')({ probe: probe.probe, model: probe.pick.model });
  assert.equal(u.error, 'Kimi does not answer from here.');
});

test('a provider file written before BILLING keeps its behaviour in the list', async () => {
  writeProfile('before', { label: 'Before', env: { ANTHROPIC_BASE_URL: 'https://api.example.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'made-up-key-abcdefghij' } });
  const a = (await route('GET', '/api/accounts')()).accounts.find((x) => x.name === 'before');
  assert.equal(a.paid, false);
  assert.equal(a.billing, '');
});

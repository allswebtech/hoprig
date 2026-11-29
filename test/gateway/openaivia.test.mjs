// OpenAI for Claude Code through the gateway (src/gateway/trouteai.mjs addGatewayKey, the route POST
// /api/gatewayhost/<id>/preset of src/addons/gatewaymanage.mjs): the key becomes an account of the gateway, the combo
// "hoprig" is kept in step (never a Claude sign-in account), a provider billed per use maps every name Claude Code sends
// to it, and Undo takes all of it away again. Against a stand-in of the gateway; no real OpenAI key is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { CLI_TOKEN, REFUSED_KEY, fakeManage } from './fakemanage.mjs';

const box = sandbox('gw-openai');
test.after(() => box.cleanup?.());
const { gatewayManageFeature } = await import('../../src/addons/gatewaymanage.mjs');
const { readProfile, writeProfile } = await import('../../src/profiles.mjs');
const { comboModels } = await import('../../src/gateway/trouteai.mjs');
const { sessionMap } = await import('../../src/providers/sessionmap.mjs');
const { mapModel } = await import('../../src/router.mjs');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-openai-'));
fs.writeFileSync(path.join(folder, 'cli-token'), `${CLI_TOKEN}\n`, { mode: 0o600 });
const PASTED = 'made-up-openai-key-for-tests';
const T = '/api/gatewayhost/trouteai';

async function setup({ payPerUse = false, ...fakeOpts } = {}) {
  for (const f of fs.readdirSync(box.profiles)) fs.rmSync(path.join(box.profiles, f), { force: true }); // each test from no provider
  const gw = await fakeManage({ openaiModels: ['gpt-4o', 'gpt-5.5', 'gpt-5.4-mini', 'gpt-5.4'], ...fakeOpts });
  // A Claude subscription account in the gateway, even under a name like Hoprig's own: it must never reach the combo.
  gw.state.providers.push({ id: 'pc', provider: 'claude', name: 'Hoprig claude (box2)', isActive: true, authType: 'oauth' });
  const sw = { order: ['max'], payPerUse };
  const auto = { getAutoSwitch: () => ({ ...sw, order: [...sw.order] }), setAutoSwitch: (p) => Object.assign(sw, p), clearLimited: () => {} };
  const addon = { id: 'trouteai', title: 'TRouteAI', gateway: { port: () => gw.port }, profile: () => ({ name: 'trouteai', label: 'TRouteAI', prerun: 'hoprig addons start trouteai', tokenVar: 'ANTHROPIC_AUTH_TOKEN', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gw.port}` } }) };
  const feature = gatewayManageFeature({ HttpError, readJson: async (req) => req.body, caller: (req) => req.caller || 'page' }, { addons: () => [addon], computer: () => 'box2', folder: () => folder, deps: { sameUser: async () => 'own' }, auto });
  const post = (p, body, caller) => {
    for (const [m, re, fn] of feature.routes) {
      const hit = re.exec(p);
      if (hit && m === 'POST') return fn({ body: { confirm: 'box2', ...body }, caller }, hit, new URLSearchParams());
    }
    throw new Error(`no route ${p}`);
  };
  return { gw, sw, post, close: () => gw.close() };
}

test('Add: the account, the combo "hoprig" without the Claude sign-in, a provider billed per use that maps to it', async () => {
  const s = await setup();
  try {
    const r = await s.post(`${T}/preset`, { preset: 'openai', apiKey: PASTED });
    assert.deepEqual(r, { ok: true, name: 'openai', label: 'OpenAI', paid: true, autoOn: false, needsAllow: true });
    assert.equal(JSON.stringify(r).includes(PASTED), false, 'the key is never answered');
    // the account, named for the provider and this computer, with the key in the body of a call to 127.0.0.1
    const acc = s.gw.state.providers.find((p) => p.name === 'Hoprig openai (box2)');
    assert.ok(acc && acc.provider === 'openai' && acc.apiKey === PASTED);
    const sent = s.gw.state.calls.filter((c) => JSON.stringify(c).includes(PASTED));
    assert.deepEqual(sent.map((c) => `${c.method} ${c.url}`), ['POST /api/providers'], 'the key went once, in a body');
    // the combo: the preferred model the gateway lists, never the Claude sign-in
    const combo = s.gw.state.combos.find((c) => c.name === 'hoprig');
    assert.deepEqual(combo.models, ['openai/gpt-5.5']);
    assert.equal(JSON.stringify(s.gw.state.combos).includes('claude/'), false);
    // the provider
    const p = readProfile('openai');
    assert.equal(p.label, 'OpenAI');
    assert.equal(p.billing, 'metered');
    assert.equal(p.paid, true, 'billed per use');
    assert.equal(p.mapSessions, true);
    assert.equal(p.prerun, 'hoprig addons start trouteai');
    assert.equal(p.env.ANTHROPIC_BASE_URL, `http://127.0.0.1:${s.gw.port}`);
    assert.equal(p.env.ANTHROPIC_MODEL, 'hoprig');
    assert.equal(p.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'openai/gpt-5.4-mini');
    assert.notEqual(p.env.ANTHROPIC_AUTH_TOKEN, PASTED, 'the provider holds a gateway key, never the OpenAI key');
    assert.ok(s.gw.state.keys.some((k) => k.name === 'Hoprig openai (box2)'), 'a gateway key of its own');
    // every name Claude Code sends, also one it falls back to, goes to the combo; the small one to the small model
    for (const n of ['claude-opus-5-5', 'claude-sonnet-4-5', 'claude-opus-4-8']) assert.equal(mapModel(n, p), 'hoprig', n);
    assert.equal(mapModel('claude-haiku-4-5', p), 'openai/gpt-5.4-mini');
    const m = sessionMap(p, { own: {} });
    assert.equal(m.overrides['claude-opus-5-5'], 'hoprig', 'sessions get the map too, although it is billed per use');
    // billed per use: out of Auto mode while pay-per-use is off
    assert.deepEqual(s.sw.order, ['max']);
  } finally {
    await s.close();
  }
});

test('with pay-per-use on it joins the order; a second key keeps one combo row; Undo takes all of it away', async () => {
  const s = await setup({ payPerUse: true });
  try {
    const one = await s.post(`${T}/preset`, { preset: 'openai', apiKey: PASTED });
    assert.equal(one.autoOn, true);
    assert.deepEqual(s.sw.order, ['max', 'openai']);
    const two = await s.post(`${T}/preset`, { preset: 'openai', apiKey: `${PASTED}-2` });
    assert.equal(two.name, 'openai2');
    assert.deepEqual(s.gw.state.combos.filter((c) => c.name === 'hoprig').map((c) => c.models), [['openai/gpt-5.5']], 'one row, changed in place');
    await s.post(`${T}/preset/openai2/remove`, {});
    assert.equal(readProfile('openai2'), null);
    assert.equal(s.gw.state.providers.some((p) => p.name === 'Hoprig openai2 (box2)'), false);
    assert.equal(s.gw.state.keys.some((k) => k.name === 'Hoprig openai2 (box2)'), false);
    assert.deepEqual(s.gw.state.combos.find((c) => c.name === 'hoprig').models, ['openai/gpt-5.5'], 'the first account still carries it');
    await s.post(`${T}/preset/openai/remove`, {});
    assert.equal(readProfile('openai'), null);
    assert.equal(s.gw.state.combos.some((c) => c.name === 'hoprig'), false, 'the empty combo goes');
    assert.equal(s.gw.state.providers.some((p) => /^Hoprig openai/.test(p.name)), false);
    assert.equal(s.gw.state.keys.some((k) => /^Hoprig openai/.test(k.name)), false);
    assert.ok(s.gw.state.providers.some((p) => p.id === 'pc'), 'the Claude sign-in account is left as it was');
    assert.deepEqual(s.sw.order, ['max']);
  } finally {
    await s.close();
  }
});

test('a refused key: one sentence, nothing left behind in the gateway or among the providers', async () => {
  const s = await setup();
  try {
    await assert.rejects(s.post(`${T}/preset`, { preset: 'openai', apiKey: REFUSED_KEY }), (e) => e.status === 409 && /^OpenAI refused the key\. Check it at platform\.openai\.com and paste it again\.$/.test(e.message));
    assert.equal(s.gw.state.providers.some((p) => /^Hoprig openai/.test(p.name)), false);
    assert.equal(s.gw.state.combos.some((c) => c.name === 'hoprig'), false);
    assert.equal(readProfile('openai'), null);
  } finally {
    await s.close();
  }
});

test('a refused key whose clean-up fails too: the sentence says the account is still in the gateway', async () => {
  const s = await setup({ failDelete: true });
  try {
    await assert.rejects(s.post(`${T}/preset`, { preset: 'openai', apiKey: REFUSED_KEY }), (e) => e.status === 409 && /^OpenAI refused the key\. Check it at platform\.openai\.com and paste it again\. Hoprig could not take back the account "Hoprig openai \(box2\)" in TRouteAI: remove it under Providers → TRouteAI\.$/.test(e.message));
    assert.equal(s.gw.state.providers.filter((p) => p.name === 'Hoprig openai (box2)').length, 1);
  } finally {
    await s.close();
  }
});

test('refusals: only the owner, a row the gateway carries, a provider Hoprig made that way', async () => {
  const s = await setup();
  try {
    await assert.rejects(s.post(`${T}/preset`, { preset: 'openai', apiKey: PASTED }, 'self'), (e) => e.status === 403);
    await assert.rejects(s.post(`${T}/preset`, { preset: 'kimi', apiKey: PASTED }), (e) => e.status === 400);
    await assert.rejects(s.post(`${T}/preset`, { preset: 'openai', apiKey: 'two words' }), (e) => e.status === 400);
    await assert.rejects(s.post(`${T}/preset`, { preset: 'openai', apiKey: PASTED, confirm: 'other' }), (e) => e.status === 400);
    writeProfile('kept', { label: 'Mine', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${s.gw.port}`, ANTHROPIC_AUTH_TOKEN: 'made-up-token-of-mine' } });
    await assert.rejects(s.post(`${T}/preset/kept/remove`, {}), (e) => e.status === 409);
    assert.ok(readProfile('kept'), 'a provider of his own is never taken away');
  } finally {
    await s.close();
  }
});

test('the combo takes only accounts Hoprig added by key, of a row the gateway carries', async () => {
  const options = { providers: [{ id: 'openai', models: [{ id: 'gpt-5.6' }] }, { id: 'claude', models: [{ id: 'claude-opus-5-5' }] }] };
  const models = await comboModels([
    { name: 'My OpenAI', provider: 'openai', authType: 'apikey' },
    { name: 'Hoprig claude (box2)', provider: 'claude', authType: 'apikey' },
    { name: 'Hoprig openai (box2)', provider: 'openai', authType: 'oauth' },
    { name: 'Hoprig openai2 (box2)', provider: 'openai', authType: 'apikey' },
  ], options);
  assert.deepEqual(models, ['openai/gpt-5.6']);
});

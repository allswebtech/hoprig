// Free models (src/gateway/freecombo.mjs, the routes GET /api/gatewayhost/<id>/free and POST …/free/use of
// src/addons/gatewaymanage.mjs): TRouteAI 1.3.0's Free combo is offered as a provider, with the gateway's own figure and
// its date; a free tier that may use prompts is named and needs one consent tick, kept in the settings; an older gateway,
// or one that does not run, gives no offer and no error. Against a stand-in that answers as 1.3.0 and as 1.2.2.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { CLI_TOKEN, FREE_HEADLINE, FREE_STEPS, fakeManage } from './fakemanage.mjs';

const box = sandbox('gw-free');
test.after(() => box.cleanup?.());
const { gatewayManageFeature } = await import('../../src/addons/gatewaymanage.mjs');
const { readProfile, writeProfile } = await import('../../src/profiles.mjs');
const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { freeOffer, FREE_COMBO, freeKeyName } = await import('../../src/gateway/freecombo.mjs');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-free-'));
fs.writeFileSync(path.join(folder, 'cli-token'), `${CLI_TOKEN}\n`, { mode: 0o600 });
const T = '/api/gatewayhost/trouteai';

async function setup(fakeOpts = {}, { sameUser = 'own', status = null } = {}) {
  for (const f of fs.readdirSync(box.profiles)) fs.rmSync(path.join(box.profiles, f), { force: true }); // each test from no provider
  saveConfig({ freeModels: undefined }); // and no consent (the sandbox's own settings stay)
  const gw = await fakeManage(fakeOpts);
  const addon = { id: 'trouteai', title: 'TRouteAI', ...(status ? { status } : {}), gateway: { port: () => gw.port }, profile: () => ({ name: 'trouteai', label: 'TRouteAI', prerun: 'hoprig addons start trouteai', tokenVar: 'ANTHROPIC_AUTH_TOKEN', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gw.port}` } }) };
  const feature = gatewayManageFeature({ HttpError, readJson: async (req) => req.body, caller: (req) => req.caller || 'page' }, { addons: () => [addon], computer: () => 'box2', folder: () => folder, deps: { sameUser: async () => sameUser } });
  const route = (method, p) => {
    for (const [m, re, fn] of feature.routes) {
      const hit = re.exec(p);
      if (hit && m === method) return (body = {}, caller) => fn({ body: method === 'POST' ? { confirm: 'box2', ...body } : body, caller }, hit, new URLSearchParams());
    }
    throw new Error(`no route ${method} ${p}`);
  };
  return { gw, get: (p, caller) => route('GET', p)({}, caller), post: (p, body, caller) => route('POST', p)(body, caller), close: () => gw.close() };
}

test('the offer is read from the combos answer and the summary of 1.3.0; 1.2.2 or no summary gives none', () => {
  const combo = { id: 'cf1', name: FREE_COMBO, models: FREE_STEPS };
  const summary = { headline: FREE_HEADLINE, asOf: '2026-12-20', trains: [{ provider: 'gemini', modelId: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }, { provider: 'nvidia', modelId: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B' }] };
  const o = freeOffer({ combos: [{ id: 'c1', name: 'claude-sonnet', models: ['openai/gpt-5'] }, combo] }, summary);
  assert.deepEqual(o, { state: 'ready', comboId: 'cf1', steps: 4, figure: { line: FREE_HEADLINE, asOf: '2026-12-20' }, trains: ['Gemini 3.8 Flash'] });
  // No Free combo yet: TRouteAI makes it in its own page; an empty one waits for a free key there.
  assert.equal(freeOffer({ combos: [] }, summary).state, 'make');
  assert.equal(freeOffer({ combos: [{ ...combo, models: [] }] }, summary).state, 'empty');
  assert.deepEqual(freeOffer({ combos: [{ ...combo, models: ['ovh/gpt-oss-120b'] }] }, summary).trains, []);
  // An older gateway (no headline or no date), or a figure whose date the sentence does not carry: no offer at all.
  assert.equal(freeOffer({ combos: [combo] }, { headline: null, asOf: null, trains: [] }), null);
  assert.equal(freeOffer({ combos: [combo] }, { headline: FREE_HEADLINE, asOf: null, trains: [] }), null);
  assert.equal(freeOffer({ combos: [combo] }, { headline: FREE_HEADLINE, asOf: '2027-01-01', trains: [] }), null);
  assert.equal(freeOffer({ combos: [combo] }, null), null);
});

test('1.3.0 with its Free combo: offered, with the gateway\'s own sentence and date and the free tier that may use prompts', async () => {
  const s = await setup({ free: '1.3.0' });
  try {
    const r = await s.get(`${T}/free`);
    assert.deepEqual(r.offer, { state: 'ready', comboId: 'cf1', steps: 4, figure: { line: FREE_HEADLINE, asOf: '2026-12-20' }, trains: ['Gemini 3.8 Flash'], consented: false, provider: null, port: s.gw.port });
    // The summary is a public route of the gateway: asked with no token and no key.
    const sum = s.gw.state.calls.find((c) => c.url === '/api/free-tier/summary');
    assert.ok(sum && !sum.headers['x-trouteai-cli-token'] && !sum.headers.authorization);
    // Tia's door gets nothing, and nothing reaches the gateway for it.
    const n = s.gw.state.calls.length;
    await assert.rejects(s.get(`${T}/free`, 'self'), (e) => e.status === 403);
    await assert.rejects(s.post(`${T}/free/use`, { consent: true }, 'self'), (e) => e.status === 403);
    assert.equal(s.gw.state.calls.length, n);
  } finally {
    await s.close();
  }
});

test('1.3.0 without the combo yet: offered as a step in TRouteAI\'s own page; 1.2.2, no summary, or not running: no offer, no error', async () => {
  const make = await setup({ free: '1.3.0', freeSteps: null });
  try {
    assert.equal((await make.get(`${T}/free`)).offer.state, 'make');
  } finally {
    await make.close();
  }
  for (const [opts, who] of [[{ free: '1.2.2' }, 'own'], [{ free: null }, 'own'], [{ free: '1.3.0' }, 'none'], [{ free: '1.3.0' }, 'other']]) {
    const s = await setup(opts, { sameUser: who });
    try {
      assert.deepEqual(await s.get(`${T}/free`), { offer: null }, JSON.stringify([opts, who]));
      await assert.rejects(s.post(`${T}/free/use`, { consent: true }), (e) => e.status === 409, 'Use is refused where nothing is offered');
      assert.equal(readProfile('free'), null);
    } finally {
      await s.close();
    }
  }
});

test('Use: one consent tick for a free tier that may use prompts, kept in the settings; then a key and a provider for the combo', async () => {
  const s = await setup({ free: '1.3.0' });
  try {
    await assert.rejects(s.post(`${T}/free/use`, {}), (e) => e.status === 409 && e.details.code === 'consent' && /Gemini 3\.8 Flash/.test(e.message));
    assert.equal(readProfile('free'), null, 'nothing is made before the tick');
    assert.equal(s.gw.state.keys.some((k) => k.name === freeKeyName('box2')), false);
    const r = await s.post(`${T}/free/use`, { consent: true });
    assert.deepEqual(r, { ok: true, name: 'free', label: 'Free models' });
    assert.equal(JSON.stringify(r).includes('sk-made'), false, 'the key is never answered');
    const consent = loadConfig().freeModels;
    assert.ok(consent && typeof consent.promptsOk === 'string' && !Number.isNaN(Date.parse(consent.promptsOk)), JSON.stringify(consent));
    const p = readProfile('free');
    assert.equal(p.label, 'Free models');
    assert.equal(p.models, `claude-*=${FREE_COMBO}`);
    assert.equal(p.mapSessions, true);
    assert.equal(p.paid, false, 'free of charge: Auto mode\'s pay-per-use switch does not hold it back');
    assert.equal(p.env.ANTHROPIC_BASE_URL, `http://127.0.0.1:${s.gw.port}`);
    assert.equal(p.env.ANTHROPIC_MODEL, FREE_COMBO);
    assert.match(p.env.ANTHROPIC_AUTH_TOKEN, /^sk-made-/);
    assert.deepEqual(s.gw.state.keys.filter((k) => k.name === freeKeyName('box2')).length, 1);
    // The page now says it is there; the consent is not asked again; a second Use leaves one key, not two.
    const again = await s.get(`${T}/free`);
    assert.equal(again.offer.provider, 'free');
    assert.equal(again.offer.consented, true);
    await s.post(`${T}/free/use`, {});
    assert.equal(s.gw.state.keys.filter((k) => k.name === freeKeyName('box2')).length, 1);
    assert.equal(readProfile('free2'), null, 'its own provider is used again, not a second one');
  } finally {
    await s.close();
  }
});

test('Use: no tick where no free tier of the combo may use prompts; a provider of that name that is not ours stays', async () => {
  const s = await setup({ free: '1.3.0', freeSteps: ['ovh/gpt-oss-120b', 'groq/openai/gpt-oss-120b'] });
  try {
    writeProfile('free', { label: 'Mine', env: { ANTHROPIC_BASE_URL: 'https://example.com', ANTHROPIC_API_KEY: ['my', 'own-made-up-value'].join('-') } });
    const r = await s.post(`${T}/free/use`, {});
    assert.equal(r.name, 'free2');
    assert.equal(readProfile('free').label, 'Mine');
    assert.equal(loadConfig().freeModels, undefined, 'no consent was asked, none is kept');
    // An empty Free combo cannot be used yet.
    s.gw.state.combos.find((c) => c.name === 'free').models = [];
    await assert.rejects(s.post(`${T}/free/use`, {}), (e) => e.status === 409 && /TRouteAI/.test(e.message));
  } finally {
    await s.close();
  }
});

// HG17 (H6-21): a computer without TRouteAI was offered nothing. It is offered TRouteAI's set-up from the same Free
// models card; one that is installed but older or stopped still gets no offer, and Use is refused until it is set up.
test('no TRouteAI on this computer: the offer is its set-up; installed but stopped or older: still no offer', async () => {
  const none = await setup({ free: null }, { sameUser: 'none', status: async () => ({ installed: false, running: false }) });
  try {
    const r = await none.get(`${T}/free`);
    assert.deepEqual(r, { offer: { state: 'install', comboId: null, steps: 0, figure: null, trains: [], consented: false, provider: null, port: none.gw.port } });
    await assert.rejects(none.post(`${T}/free/use`, {}), (e) => e.status === 409 && /not set up on this computer/.test(e.message) && e.details.code === 'install');
    assert.equal(readProfile('free'), null);
  } finally {
    await none.close();
  }
  for (const opts of [{ free: '1.2.2' }, { free: null }]) {
    const s = await setup(opts, { sameUser: 'none', status: async () => ({ installed: true, running: false }) });
    try {
      assert.deepEqual(await s.get(`${T}/free`), { offer: null }, JSON.stringify(opts));
    } finally {
      await s.close();
    }
  }
});

// Last review of 0.5.0, should-fix 4: the provider was found by the gateway's address too, so after the address changed
// Use deleted the key the provider held and made a second provider "free2".
test('Use after the gateway\'s address changed: its own provider is found and rewritten in place, with a live key', async () => {
  const s = await setup({ free: '1.3.0' });
  try {
    await s.post(`${T}/free/use`, { consent: true });
    const old = readProfile('free');
    writeProfile('free', { ...old, env: { ...old.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' } }); // the address it had before
    assert.equal((await s.get(`${T}/free`)).offer.provider, 'free', 'the sheet knows its provider');
    const r = await s.post(`${T}/free/use`, {});
    assert.equal(r.name, 'free');
    assert.equal(readProfile('free2'), null, 'no second provider');
    const p = readProfile('free');
    assert.equal(p.env.ANTHROPIC_BASE_URL, `http://127.0.0.1:${s.gw.port}`, 'the gateway\'s address now');
    const keys = s.gw.state.keys.filter((k) => k.name === freeKeyName('box2'));
    assert.equal(keys.length, 1);
    // The stand-in keeps a key masked: key k<n+10> was made as sk-made-<n>.
    assert.equal(p.env.ANTHROPIC_AUTH_TOKEN.split('-')[2], String(Number(keys[0].id.slice(1)) - 10), 'the key it holds is the one the gateway has');
  } finally {
    await s.close();
  }
});

// Last review of 0.5.0, should-fix 9: the tick was kept as a time only, so a free tier that may use prompts and came
// into the combo later was used without a question.
test('the tick is kept with the free tiers it was given for; a tier not among them asks again', async () => {
  const s = await setup({ free: '1.3.0' });
  try {
    await s.post(`${T}/free/use`, { consent: true });
    assert.deepEqual(loadConfig().freeModels.promptsFor, ['Gemini 3.8 Flash']);
    s.gw.state.combos.find((c) => c.name === 'free').models.push({ id: 'free-step-9', kind: 'model', model: 'nvidia/meta/llama-3.3-70b-instruct', providerId: null, weight: 0 });
    const o = (await s.get(`${T}/free`)).offer;
    assert.deepEqual([o.trains, o.consented], [['Gemini 3.8 Flash', 'Llama 3.3 70B'], false]);
    await assert.rejects(s.post(`${T}/free/use`, {}), (e) => e.status === 409 && e.details.code === 'consent');
    await s.post(`${T}/free/use`, { consent: true });
    assert.deepEqual(loadConfig().freeModels.promptsFor, ['Gemini 3.8 Flash', 'Llama 3.3 70B']);
    assert.equal((await s.get(`${T}/free`)).offer.consented, true);
    // A tick kept with no names (an earlier build of 0.5.0) is asked again.
    saveConfig({ freeModels: { promptsOk: new Date().toISOString() } });
    assert.equal((await s.get(`${T}/free`)).offer.consented, false);
  } finally {
    await s.close();
  }
});

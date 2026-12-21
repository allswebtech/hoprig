// Free models on the page (web/freewords.js, web/freemodels.js, the first-run card web/firstrun.js): offered only when
// this computer's TRouteAI has the Free combo (GET ~/api/gatewayhost/trouteai/free), labelled free, slower, for trying;
// the figure is the gateway's own sentence with its date, never a number of Hoprig's own; a free tier that may use
// prompts is named, and Use waits for the one consent tick; an older gateway shows nothing and no error.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.window.dispatchEvent ||= () => true;

const HEADLINE = 'A figure of the stand-in gateway, counted from the providers\' own pages as of 2026-12-20.';
const READY = { state: 'ready', comboId: 'cf1', steps: 4, figure: { line: HEADLINE, asOf: '2026-12-20' }, trains: ['Gemini 3.8 Flash'], consented: false, provider: null, port: 8411 };
let answers = {};
const sent = [];
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).replace(/^.*?(\/api\/)/, '/api/');
  sent.push({ p, method: o.method, body: o.body ? JSON.parse(o.body) : undefined });
  const a = answers[p];
  if (!a) return { ok: false, status: 404, json: async () => ({ error: 'no route' }) };
  return { ok: a.status ? a.status < 300 : true, status: a.status || 200, json: async () => a.body };
};

const { FREE_LINK, FREE_WORDS, freeStep, loadFreeOffer, offered } = await import('../../web/freewords.js');
const { freeSheet } = await import('../../web/freemodels.js');
const { firstRunCard } = await import('../../web/firstrun.js');
const read = (f) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', f), 'utf8');
const words = (n) => texts(n).join(' | ');
const settle = () => new Promise((r) => setTimeout(r, 0));
const find = (n, pred) => (!n || !n.children ? null : pred(n) ? n : n.children.map((c) => find(c, pred)).find(Boolean) || null);

test('the words: labelled free, slower, for trying; no number of Hoprig\'s own anywhere in them', () => {
  assert.equal(FREE_WORDS.tag, 'Free, slower, for trying');
  assert.match(FREE_WORDS.first, /Free models: free, slower, for trying$/);
  for (const [k, v] of Object.entries(FREE_WORDS)) {
    const text = typeof v === 'function' ? v(['X'], 'x') : v;
    assert.doesNotMatch(text, /\d/, `${k}: the figure is the gateway's, never one of Hoprig's`);
  }
  // Hoprig never asks for a provider key itself: the free keys are added in TRouteAI's own page.
  assert.doesNotMatch(read('web/freemodels.js'), /type: 'password'|apiKey/);
});

test('which offer is shown, and what its step offers', () => {
  assert.equal(offered({ offer: null }), false);
  assert.equal(offered(null), false);
  assert.equal(offered({ offer: READY }), true);
  assert.deepEqual(freeStep(READY), { text: FREE_WORDS.more, use: true, tick: true });
  assert.equal(freeStep({ ...READY, consented: true }).tick, false, 'the tick is asked once, then kept');
  assert.equal(freeStep({ ...READY, trains: [] }).tick, false, 'no step that may use prompts: no tick');
  assert.deepEqual(freeStep({ ...READY, state: 'make' }), { text: FREE_WORDS.make, use: false, tick: false });
  assert.deepEqual(freeStep({ ...READY, state: 'empty' }), { text: FREE_WORDS.empty, use: false, tick: false });
  assert.equal(freeStep({ ...READY, provider: 'free' }).use, false);
});

test('an older gateway, or one that does not answer: no offer and no error', async () => {
  answers = { '/api/gatewayhost/trouteai/free': { body: { offer: null } } };
  assert.equal(await loadFreeOffer(), null);
  answers = {};
  assert.equal(await loadFreeOffer(), null);
  answers = { '/api/gatewayhost/trouteai/free': { status: 502, body: { error: 'TRouteAI answered with an error' } } };
  assert.equal(await loadFreeOffer(), null);
});

const signedOut = { steps: [{ id: 'claude', done: false, action: { kind: 'claude-login', label: 'Sign in to Claude' } }, { id: 'tools', done: false }] };

test('the first-run card offers it under step 1 only while the gateway has it and no provider uses it yet', async () => {
  const link = (card) => find(card, (n) => n.tag === 'a' && texts(n).join('') === FREE_WORDS.first);
  answers = { '/api/gatewayhost/trouteai/free': { body: { offer: READY } } };
  let card = firstRunCard(signedOut, {});
  document.body.append(card);
  await settle();
  const a = link(card);
  assert.ok(a, words(card));
  const href = a.href || a.attrs.href || '';
  assert.ok(href.endsWith(FREE_LINK), href);
  card.remove();
  for (const offer of [null, { ...READY, provider: 'free' }]) {
    answers = { '/api/gatewayhost/trouteai/free': { body: { offer } } };
    card = firstRunCard(signedOut, {});
    document.body.append(card);
    await settle();
    assert.equal(link(card), null, JSON.stringify(offer));
    card.remove();
  }
});

test('the step: the gateway\'s sentence as it is, the free tier that may use prompts named, Use only after the tick', async () => {
  answers = { '/api/gatewayhost': { body: { computer: 'box2', signedIn: [] } }, '/api/gatewayhost/trouteai/free/use': { body: { ok: true, name: 'free', label: 'Free models' } }, '/api/accounts/free/test': { body: { ok: true } } };
  const panel = document.createElement('div');
  document.body.append(panel);
  let finished = null;
  await freeSheet(READY, { panel, back: () => null, finish: (t) => (finished = t) });
  const text = words(panel);
  assert.ok(text.includes(`${FREE_WORDS.figure} ${HEADLINE}`), text);
  assert.ok(text.includes(FREE_WORDS.trains(['Gemini 3.8 Flash'])), text);
  assert.ok(text.includes(FREE_WORDS.consent) && text.includes(FREE_WORDS.tag));
  const use = find(panel, (n) => n.tag === 'button' && texts(n).join('') === FREE_WORDS.use);
  const tick = find(panel, (n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  assert.ok(use && tick);
  assert.equal(use.disabled, true, 'Use waits for the tick');
  tick.checked = true;
  tick.listeners.change();
  assert.equal(use.disabled, false);
  await use.listeners.click({ currentTarget: use, preventDefault() {} });
  for (let i = 0; i < 5 && finished === null; i++) await settle();
  const call = sent.find((c) => c.p === '/api/gatewayhost/trouteai/free/use');
  assert.deepEqual(call.body, { confirm: 'box2', consent: true });
  assert.equal(finished, FREE_WORDS.added('free'));
  panel.remove();
  // No Free combo yet: the way to make it in TRouteAI, and no Use.
  const p2 = document.createElement('div');
  document.body.append(p2);
  await freeSheet({ ...READY, state: 'make', trains: [] }, { panel: p2, back: () => null, finish() {} });
  assert.ok(words(p2).includes(FREE_WORDS.make));
  assert.equal(find(p2, (n) => n.tag === 'button' && texts(n).join('') === FREE_WORDS.use), null);
  assert.ok(find(p2, (n) => n.tag === 'button' && texts(n).join('') === FREE_WORDS.open));
  assert.equal(byClass(p2, 'free-tick').length, 0);
  p2.remove();
});

// HG17 (H6-21): no TRouteAI on this computer. The first-run card still offers Free models, and its step sets TRouteAI up
// on its own page (the one place it is set up): no figure, no Use, no Open TRouteAI.
const INSTALL = { state: 'install', comboId: null, steps: 0, figure: null, trains: [], consented: false, provider: null, port: 8411 };

test('no TRouteAI: offered, and the step leads to its set-up page', async () => {
  assert.equal(offered({ offer: INSTALL }), true);
  assert.deepEqual(freeStep(INSTALL), { text: FREE_WORDS.install, use: false, tick: false, setup: true });
  answers = { '/api/gatewayhost/trouteai/free': { body: { offer: INSTALL } }, '/api/gatewayhost': { body: { computer: 'box2', signedIn: [] } } };
  const card = firstRunCard(signedOut, {});
  document.body.append(card);
  await settle();
  assert.ok(find(card, (n) => n.tag === 'a' && texts(n).join('') === FREE_WORDS.first), words(card));
  card.remove();
  const panel = document.createElement('div');
  document.body.append(panel);
  let closed = 0;
  await freeSheet(INSTALL, { panel, back: () => null, finish() {}, close: () => closed++ });
  const text = words(panel);
  assert.ok(text.includes(FREE_WORDS.install), text);
  assert.ok(!text.includes(FREE_WORDS.figure), 'no figure without a gateway');
  assert.equal(find(panel, (n) => n.tag === 'button' && texts(n).join('') === FREE_WORDS.use), null);
  assert.equal(find(panel, (n) => n.tag === 'button' && texts(n).join('') === FREE_WORDS.open), null);
  const set = find(panel, (n) => n.tag === 'button' && texts(n).join('') === FREE_WORDS.setUp);
  assert.ok(set, text);
  set.listeners.click({ currentTarget: set, preventDefault() {} });
  assert.equal(closed, 1);
  assert.equal(location.hash, '#/providers/trouteai');
  panel.remove();
});

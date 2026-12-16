// WORKREST-10, WORKREST-11: Give Tia a goal while she is off has a way to turn her on (not "under Work → Team" on
// Team itself) and a Cancel, and Tia's switches name a provider as every other page does (web/providerword.js), not
// by its file name (web/mission.js). With a small stand-in for the browser DOM and the server's answers.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location ||= { hash: '#/work/team', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { FakeElement, texts } = await import('../chat/fakedom.mjs');
globalThis.window ||= {};
window.addEventListener ||= () => {};
// textContent set as the browser does: the words replace the children (the shared stand-in has no such setter).
Object.defineProperty(FakeElement.prototype, 'textContent', {
  configurable: true,
  get() { return texts(this).join(''); },
  set(v) { this.replaceChildren(String(v)); },
});
// A sheet is a <dialog>: open and close as the browser does, with its close event.
FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.close = function close() {
  if (!this.open) return;
  this.open = false;
  if (this.listeners.close) this.listeners.close({ target: this });
};

const R = await import('../../src/mission/report.mjs');
const SET = await import('../../src/mission/settings.mjs');
const OFF = SET.missionSettings({ missions: { on: false, projects: { shop: { on: false } }, capUsd: 0, providers: [] } });
const answer = (s) => ({
  settings: s, providers: [{ name: 'plana', kind: 'subscription' }], slots: 1, projects: ['shop'], missions: [], broken: [],
  team: R.teamView([], s.rolesOff), brief: R.morningBrief([], { from: '2026-12-03' }), today: '2026-12-04', steps: SET.stepsOf(s),
});
let served = OFF; // what /api/work/missions answers
let sessionsAsked = 0;
globalThis.fetch = async (u) => {
  if (u === '/api/machines/sessions') {
    // The first look gives the providers' names; a later one never answers, so the store's poll does not go on.
    if (sessionsAsked++) return new Promise(() => {});
    return { ok: true, status: 200, json: async () => ({ machines: [{ machine: null, sessions: [], profiles: [{ name: 'plana', label: 'Plan A', kind: 'subscription' }] }] }) };
  }
  if (u === '/api/work/missions') return { ok: true, status: 200, json: async () => answer(served) };
  return { ok: false, status: 404, json: async () => ({ error: 'not here' }) };
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const { goalSheet, paintTeam } = await import('../../web/mission.js');
const { store } = await import('../../web/store.js');
await store.refresh(); // once: the providers' names, as the page has them from its first look
const sheet = () => document.body.children.find((c) => c.tag === 'dialog');
const buttons = (n) => n.querySelectorAll('button').map((b) => [b, texts(b).join('').trim()]);

test('WORKREST-10: with Tia OFF the goal sheet offers "Turn her on", which opens her switches, and a Cancel', async () => {
  const asked = [];
  const done = goalSheet(['shop'], { turnOn: (step) => asked.push(step) });
  await settle();
  const said = texts(sheet()).join(' ');
  assert.match(said, /Tia is OFF: the plan's tasks will be yours to start, as with Plan with AI\./);
  assert.doesNotMatch(said, /under Work → Team|below/, 'no place named that the sheet does not lead to');
  const on = buttons(sheet()).find(([, w]) => w === 'Turn her on');
  assert.ok(on, `a button to turn her on: ${JSON.stringify(buttons(sheet()).map(([, w]) => w))}`);
  on[0].listeners.click({ currentTarget: on[0], preventDefault() {} });
  assert.equal(await done, null, 'the sheet closes');
  assert.deepEqual(asked, ['on'], 'her switches open at the first step still to be set');
});

test('WORKREST-10: the goal sheet has a Cancel that closes it with nothing given', async () => {
  const done = goalSheet(['shop'], { turnOn: () => {} });
  await settle();
  const cancel = buttons(sheet()).find(([, w]) => w === 'Cancel');
  assert.ok(cancel, 'a Cancel, as every other Work sheet has');
  cancel[0].listeners.click({ currentTarget: cancel[0], preventDefault() {} });
  assert.equal(await done, null);
});

test('WORKREST-10, K6: the empty Missions line points at the head\'s button, not at "below"; while Tia is OFF the bar says it alone', async () => {
  const content = new FakeElement('div');
  const p = paintTeam(content);
  await settle();
  assert.equal(content.querySelector('.wk-start'), null, 'off and no mission: no empty list under the bar');
  assert.doesNotMatch(texts(content.querySelector('.ms-offbar')).join(' '), /below/);
  p.stop();
  served = SET.missionSettings({ missions: { on: true, projects: { shop: { on: true } }, capUsd: 5, providers: ['plana'] } });
  const on = new FakeElement('div');
  const q = paintTeam(on);
  await settle();
  const empty = texts(on.querySelector('.wk-start')).join(' ');
  assert.doesNotMatch(empty, /below/);
  assert.match(empty, /No missions yet\. Press Give Tia a goal at the top: she plans it with Plan with AI/);
  assert.ok(!on.querySelector('.wk-start').querySelectorAll('button').length, 'no second Give Tia a goal: the head has it');
  q.stop();
  served = OFF;
});

test('WORKREST-11: Tia\'s switches name a provider by the name the owner gave it, not its file name', async () => {
  const content = new FakeElement('div');
  const p = paintTeam(content, { onGoal: () => {} });
  await settle();
  const prov = content.querySelectorAll('.ms-prov').map((n) => texts(n).join(' '));
  assert.equal(prov.length, 1);
  assert.match(prov[0], /Plan A/);
  assert.doesNotMatch(prov[0], /plana/);
  p.stop();
});

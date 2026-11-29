// The ready providers in Add provider (web/addsheet.js), driven in a small stand-in for the browser's document: a
// heading and one chip per row; a chip, the key and Add are the three presses; GLM and MiniMax ask coding plan or
// billed per use first and Add waits for it; the key is sent once and cleared; the toast says what Auto mode does now.
// The 393 px look is in the pictures of the round; here the structure that look rests on is pinned.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    const cls = new Set();
    Object.assign(this, { tag, dataset: {}, style: {}, attrs: {}, children: [], listeners: {}, open: false, value: '', parent: null });
    this.classList = { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c), add: (c) => cls.add(c), remove: (c) => cls.delete(c) };
    Object.defineProperty(this, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); } });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  addEventListener(k, fn) {
    (this.listeners[k] ||= []).push(fn);
  }
  fire(k, e = {}) {
    for (const fn of this.listeners[k] || []) fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...e });
  }
  append(...n) {
    for (const c of n) if (c instanceof FakeElement) c.parent = this;
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = [];
    this.append(...n);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  focus() {
    globalThis.document.activeElement = this;
  }
  querySelectorAll(sel) {
    const m = /^\[([\w-]+)\]$/.exec(sel);
    if (!m) throw new Error(`selector not known to the stand-in: ${sel}`);
    return all(this).slice(1).filter((el) => el instanceof FakeElement && m[1] in el.attrs);
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.fire('close');
  }
  get textContent() {
    return all(this).map((x) => x.text || '').join('');
  }
  set textContent(t) {
    this.children = [{ text: t }];
  }
}
globalThis.Node = FakeNode;
const body = new FakeElement('body');
globalThis.document = {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => ({ text: t }),
  getElementById: () => null,
  addEventListener: () => {},
  querySelector: () => null,
  visibilityState: 'visible',
  body,
  documentElement: new FakeElement('html'),
  activeElement: null,
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const events = [];
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent: (e) => events.push(e.type), scrollTo() {} };
globalThis.location = { hash: '#/providers', pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost' };
globalThis.history = { replaceState() {} };
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => {
  const t = realTimeout(fn, ms, ...a);
  t.unref?.();
  return t;
};

// The computer: `answers[path]` is a value or a function of the request's body; { __status, error, ... } is a refusal.
const answers = {};
const calls = [];
globalThis.fetch = async (u, o = {}) => {
  const b = o.body ? JSON.parse(o.body) : null;
  calls.push([u, b]);
  let data = answers[u.split('?')[0]];
  if (typeof data === 'function') data = data(b);
  if (data && data.__status) {
    const { __status, ...rest } = data;
    return { ok: false, status: __status, json: async () => rest };
  }
  return { ok: data !== undefined, status: data === undefined ? 404 : 200, json: async () => data || {} };
};


const { presetChips, presetSheet, readyRows, addedToast, gatewayToast } = await import('../../web/addsheet.js');
const { fill, h } = await import('../../web/lib.js');
function all(n, out = []) {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
}
const text = (n) => all(n).map((x) => x.text || '').join(' ').replace(/\s+/g, ' ').trim();
const find = (n, pred) => all(n).find((x) => x instanceof FakeElement && pred(x));
const off = (el) => (el.disabled === undefined ? 'disabled' in el.attrs : el.disabled === true);
const settle = () => new Promise((r) => realTimeout(r, 20));
const sheet = () => body.children.find((c) => c.tag === 'dialog');
const hidden = (el) => (el.hidden !== undefined ? el.hidden === true : 'hidden' in el.attrs);
const shown = (el) => { for (let p = el; p; p = p.parent) if (hidden(p)) return false; return true; };
const button = (root, label) => find(root, (x) => x.tag === 'button' && text(x) === label && shown(x));
const inputOf = (root, label) => {
  const row = find(root, (x) => x.classList.contains('fieldrow') && text(find(x, (y) => y.classList.contains('field-label'))) === label);
  return find(row, (x) => x.tag === 'input');
};
const toasts = () => all(body).filter((x) => x instanceof FakeElement && x.classList.contains('toast')).map(text);


const ROWS = [
  { id: 'kimi', label: 'Kimi', address: 'https://api.kimi.com/coding', keyPage: 'https://www.kimi.com/code', billing: 'plan', line: 'Kimi Code plan.', provenLive: false },
  { id: 'glm', label: 'GLM', address: 'https://api.z.ai/api/anthropic', keyPage: 'https://z.ai/keys', billing: 'choose', line: 'GLM from Z.ai.', provenLive: false },
  { id: 'deepseek', label: 'DeepSeek', address: 'https://api.deepseek.com/anthropic', keyPage: 'https://platform.deepseek.com/api_keys', billing: 'metered', line: 'Billed for every use.', provenLive: false },
  { id: 'minimax', label: 'MiniMax', address: 'https://api.minimax.io/anthropic', keyPage: 'https://platform.minimax.io/keys', billing: 'choose', line: 'MiniMax.', provenLive: false },
  { id: 'openai', label: 'OpenAI', via: 'gateway', keyPage: 'https://platform.openai.com/api-keys', billing: 'metered', line: 'GPT models for Claude Code, through the gateway. Billed for every use.', provenLive: false },
];

const KEY = 'made-up-key-0123456789';
const setup = (row, extra = {}) => {
  const panel = new FakeElement('div');
  let finished = 0;
  let closed = 0;
  const ctx = { panel, back: () => null, finish: () => { finished++; }, close: () => { closed++; }, openai: () => 'openai-called', ...extra };
  presetSheet(row, ctx);
  return { panel, ctx, done: () => ({ finished, closed }) };
};

test('one heading and one chip per row; OpenAI only where a gateway is there; nothing on a computer that sends no rows', () => {
  const none = presetChips({ presets: ROWS, gateways: [] }, () => {});
  assert.deepEqual(all(none).filter((x) => x.tag === 'button').map(text), ['Kimi', 'GLM', 'DeepSeek', 'MiniMax']);
  assert.equal(text(find(none, (x) => x.tag === 'h3')), 'Other AI companies');
  const withGw = presetChips({ presets: ROWS, gateways: [{ id: 'g' }] }, () => {});
  assert.deepEqual(all(withGw).filter((x) => x.tag === 'button').map(text), ['Kimi', 'GLM', 'DeepSeek', 'MiniMax', 'OpenAI']);
  assert.equal(presetChips({ gateways: [] }, () => {}), null);
  assert.deepEqual(readyRows({}), []);
  const picked = [];
  const chips = presetChips({ presets: ROWS, gateways: [] }, (p) => picked.push(p.id));
  find(chips, (x) => x.tag === 'button' && text(x) === 'GLM').fire('click');
  assert.deepEqual(picked, ['glm']);
});

test('three presses: the chip opens the sheet, the key is typed, Add; the key goes once and is cleared', async () => {
  answers['/api/accounts/probe'] = { probe: 'p1', models: [{ id: 'kimi-for-coding' }], pick: { model: 'kimi-for-coding', smallModel: '' } };
  answers['/api/accounts/test'] = { ok: true };
  answers['/api/accounts/save'] = { ok: true, name: 'kimi', label: 'Kimi', billing: 'plan', paid: false, autoOn: true, needsAllow: false };
  answers['/api/accounts/kimi/test'] = { ok: true };
  calls.length = 0;
  const { panel, done } = setup(ROWS[0]);
  assert.match(text(panel), /Kimi Code plan\. Get the key at kimi\.com \./);
  assert.match(find(panel, (x) => x.tag === 'a').attrs.href, /^https:\/\/www\.kimi\.com/);
  const add = find(panel, (x) => x.tag === 'button' && text(x) === 'Add');
  assert.equal(off(add), true, 'Add waits for a key');
  assert.equal(find(panel, (x) => x.classList.contains('radiocards')), undefined, 'a plan row asks nothing about billing');
  const key = find(panel, (x) => x.tag === 'input');
  assert.equal(key.attrs.type, 'password');
  key.value = KEY;
  key.fire('input');
  assert.equal(off(add), false);
  add.fire('click');
  await settle();
  assert.deepEqual(calls.map(([u]) => u), ['/api/accounts/probe', '/api/accounts/test', '/api/accounts/save', '/api/accounts/kimi/test']);
  assert.deepEqual(calls[0][1], { preset: 'kimi', key: KEY });
  assert.equal(JSON.stringify(calls.slice(1)).includes(KEY), false, 'the key was sent once');
  assert.equal(key.value, '', 'and cleared on the page');
  assert.deepEqual(calls[2][1], { probe: 'p1', preset: 'kimi', model: 'kimi-for-coding', smallModel: '' });
  assert.deepEqual(done(), { finished: 1, closed: 0 });
  assert.match(toasts().slice(-1)[0], /^Kimi works\. It takes over when Claude is at its limit\. Undo$/);
});

test('GLM and MiniMax: none chosen at first, Add waits for the choice, and the word is sent', async () => {
  answers['/api/accounts/probe'] = { probe: 'p2', models: [], pick: { model: 'glm-4.7', smallModel: 'glm-4.5-air' } };
  answers['/api/accounts/save'] = { ok: true, name: 'glm', label: 'GLM', billing: 'metered', paid: true, autoOn: false, needsAllow: true };
  answers['/api/accounts/glm/test'] = { ok: true };
  calls.length = 0;
  const { panel } = setup(ROWS[1]);
  const radios = all(panel).filter((x) => x.tag === 'input' && x.attrs.type === 'radio');
  assert.equal(radios.length, 2);
  assert.deepEqual(all(panel).filter((x) => x.classList && x.classList.contains('radiocard-title')).map(text), ['Coding plan', 'Billed per use']);
  assert.ok(radios.every((r) => !r.checked), 'none chosen');
  const add = find(panel, (x) => x.tag === 'button' && text(x) === 'Add');
  const key = find(panel, (x) => x.attrs.type === 'password');
  key.value = KEY;
  key.fire('input');
  assert.equal(off(add), true, 'a key alone is not enough');
  radios[1].fire('change');
  assert.equal(off(add), false);
  add.fire('click');
  await settle();
  const save = calls.find(([u]) => u === '/api/accounts/save')[1];
  assert.equal(save.billing, 'metered');
  assert.equal(save.smallModel, 'glm-4.5-air');
  assert.match(toasts().slice(-1)[0], /^GLM works\. Auto mode uses it once you allow pay-per-use providers\. Allow$/);
});

test('a refused key shows its sentence and Add can be pressed again; a failed test offers Save anyway', async () => {
  answers['/api/accounts/probe'] = { __status: 400, error: 'Kimi refused the key. Check it at kimi.com and paste it again.' };
  const a = setup(ROWS[0]);
  const key = find(a.panel, (x) => x.attrs.type === 'password');
  const add = find(a.panel, (x) => x.tag === 'button' && text(x) === 'Add');
  key.value = KEY;
  key.fire('input');
  add.fire('click');
  await settle();
  assert.match(text(a.panel), /Kimi refused the key\. Check it at kimi\.com and paste it again\./);
  assert.equal(off(add), false);
  assert.equal(a.done().finished, 0);
  answers['/api/accounts/probe'] = { probe: 'p3', models: [], pick: { model: 'kimi-for-coding', smallModel: '' } };
  answers['/api/accounts/test'] = { ok: false, error: 'Kimi does not answer from here.' };
  answers['/api/accounts/save'] = { ok: true, name: 'kimi', label: 'Kimi', billing: 'plan', autoOn: true };
  key.value = KEY;
  key.fire('input');
  add.fire('click');
  await settle();
  const anyway = find(a.panel, (x) => x.tag === 'button' && text(x) === 'Save anyway');
  assert.ok(anyway, 'Save anyway, as for a key today');
  anyway.fire('click');
  await settle();
  assert.equal(a.done().finished, 1);
});

test('OpenAI has no key here: its chip hands over to the gateway seam', () => {
  const { ctx } = setup(ROWS[4], { openai: (p) => { assert.equal(p.id, 'openai'); } });
  assert.ok(ctx);
});

test('the toast of each case: what Auto mode does now, and its one button', () => {
  assert.equal(addedToast(ROWS[0], { name: 'kimi', label: 'Kimi', autoOn: true }).action.label, 'Undo');
  assert.equal(addedToast(ROWS[2], { name: 'deepseek', label: 'DeepSeek', autoOn: false }).text, 'DeepSeek works. Auto mode uses it once you allow pay-per-use providers.');
  assert.equal(addedToast(ROWS[2], { name: 'deepseek', label: 'DeepSeek', autoOn: false }).action.label, 'Allow');
});

test('the sheet lists, in this order: the subscription, the chips, one Key or address row, the gateway; the two old key rows are gone', () => {
  const src = fs.readFileSync('web/accounts.js', 'utf8');
  const at = (s) => src.indexOf(s);
  const order = [at("choice('user', 'Claude subscription'"), at('presetChips(data'), at("choice('key', 'Key or address'"), at('otherProviders()),')];
  assert.ok(order.every((n) => n > 0) && order.every((n, i) => !i || order[i - 1] < n), order.join());
  assert.doesNotMatch(src, /'Claude API key'|'OpenAI API key'/);
  const css = fs.readFileSync('web/page-providers.css', 'utf8');
  assert.match(css, /\.add-chip\s*\{[^}]*min-height:\s*44px/, 'a chip is a 44 px press');
  assert.match(css, /\.add-chips\s*\{[^}]*flex-wrap:\s*wrap/, 'the chips wrap on a phone');
});

// The OpenAI chip on a computer with the gateway Hoprig sets up itself: the set-up first (kept when it is there), then
// the key to the gateway once, the provider's Test, the toast with Undo, and Undo takes it away.
const GW = { id: 'trouteai', title: 'TRouteAI', setup: true };
const openaiThrough = () => {
  let picked = null;
  const chips = presetChips({ presets: ROWS, gateways: [{ id: 'mine', title: 'Mine', setup: false }, GW] }, (p) => (picked = p));
  find(chips, (x) => x.tag === 'button' && text(x) === 'OpenAI').fire('click');
  return picked;
};

test('OpenAI: the chip carries the gateway Hoprig sets up itself; without one it hands over to the gateway steps', () => {
  assert.deepEqual(openaiThrough().gateway, { id: 'trouteai', title: 'TRouteAI' });
  let picked = null;
  const chips = presetChips({ presets: ROWS, gateways: [{ id: 'mine', title: 'Mine', setup: false }] }, (p) => (picked = p));
  find(chips, (x) => x.tag === 'button' && text(x) === 'OpenAI').fire('click');
  assert.equal(picked.gateway, undefined);
  let handed = 0;
  setup(picked, { openai: () => { handed++; } });
  assert.equal(handed, 1);
});

test('OpenAI: three presses; the gateway is set up first, the key goes once to it, the toast has Undo, Undo takes it away', async () => {
  answers['/api/gatewayhost'] = { computer: 'box2' };
  answers['/api/gatewayhost/trouteai/setup'] = { ok: true };
  answers['/api/gatewayhost/trouteai/setup/job'] = { running: false, lines: ['TRouteAI is set up.'], next: 1, result: { ok: true } };
  answers['/api/gatewayhost/trouteai/preset'] = { ok: true, name: 'openai', label: 'OpenAI', paid: true, autoOn: false, needsAllow: true };
  answers['/api/accounts/openai/test'] = { ok: true };
  answers['/api/gatewayhost/trouteai/preset/openai/remove'] = { ok: true };
  calls.length = 0;
  const { panel, done } = setup(openaiThrough());
  assert.match(text(panel), /GPT models for Claude Code/);
  assert.equal(find(panel, (x) => x.classList.contains('radiocards')), undefined, 'billed per use: nothing to choose');
  const add = button(panel, 'Add');
  assert.equal(off(add), true);
  const key = find(panel, (x) => x.attrs.type === 'password');
  key.value = KEY;
  key.fire('input');
  add.fire('click');
  await settle();
  assert.deepEqual(calls.map(([u]) => u.split('?')[0]), ['/api/gatewayhost', '/api/gatewayhost/trouteai/setup', '/api/gatewayhost/trouteai/setup/job', '/api/gatewayhost/trouteai/preset', '/api/accounts/openai/test']);
  assert.deepEqual(calls[3][1], { confirm: 'box2', preset: 'openai', apiKey: KEY });
  assert.equal(JSON.stringify(calls.filter((c, i) => i !== 3)).includes(KEY), false, 'the key was sent once');
  assert.equal(key.value, '');
  assert.equal(done().finished, 1);
  assert.equal(toasts().slice(-1)[0], 'OpenAI works through TRouteAI. Auto mode uses it once you allow pay-per-use providers. Undo');
  const t = all(body).filter((x) => x instanceof FakeElement && x.classList.contains('toast')).pop();
  find(t, (x) => x.tag === 'button' && text(x) === 'Undo').fire('click');
  await settle();
  assert.deepEqual(calls.slice(-1)[0], ['/api/gatewayhost/trouteai/preset/openai/remove', { confirm: 'box2' }]);
  assert.equal(toasts().slice(-1)[0], 'OpenAI is taken away again.');
  assert.equal(done().finished, 2, 'the page is drawn again without it');
  assert.equal(gatewayToast({ label: 'OpenAI', gateway: GW }, { autoOn: true }, () => {}).text, 'OpenAI works through TRouteAI. It takes over when Claude is at its limit.');
});

test('OpenAI: a set-up that fails says its sentence and the key is not sent', async () => {
  answers['/api/gatewayhost/trouteai/setup/job'] = { running: false, lines: [], next: 0, result: { ok: false, error: 'TRouteAI could not be installed. Next step: try again.' } };
  calls.length = 0;
  const { panel, done } = setup(openaiThrough());
  const key = find(panel, (x) => x.attrs.type === 'password');
  key.value = KEY;
  key.fire('input');
  button(panel, 'Add').fire('click');
  await settle();
  assert.match(text(panel), /TRouteAI could not be installed\. Next step: try again\./);
  assert.equal(calls.some(([u]) => u.includes('/preset')), false);
  assert.equal(off(button(panel, 'Add')), false, 'Add can be pressed again');
  assert.equal(done().finished, 0);
});

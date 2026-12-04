// The Claude subscription sign-in of Add provider (web/subsignin.js, used by web/accounts.js addWizard), driven in a
// small stand-in for the browser's document: what the sheet says and offers after each answer of the computer. The
// 393 px look is in the pictures of the round; here the behaviour that look rests on is pinned.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    const cls = new Set();
    Object.assign(this, { tag, dataset: {}, style: {}, attrs: {}, children: [], listeners: {}, value: '', parent: null });
    this.classList = { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c), add: (c) => cls.add(c), remove: (c) => cls.delete(c) };
    Object.defineProperty(this, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); } });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(k, fn) { (this.listeners[k] ||= []).push(fn); }
  fire(k, e = {}) { for (const fn of this.listeners[k] || []) fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...e }); }
  append(...n) {
    for (const c of n) if (c instanceof FakeElement) c.parent = this;
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = [];
    this.append(...n);
  }
  contains(x) { return all(this).includes(x); }
  focus() { globalThis.document.activeElement = this; }
  select() { this.selected = true; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
}
globalThis.Node = FakeNode;
globalThis.document = {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => ({ text: t }),
  getElementById: () => null,
  addEventListener: () => {},
  querySelector: () => null,
  visibilityState: 'visible',
  body: new FakeElement('body'),
  documentElement: new FakeElement('html'),
  activeElement: null,
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, scrollTo() {} };
globalThis.location = { hash: '#/providers', pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost' };
globalThis.history = { replaceState() {} };

// The computer: `answers[path]` is a value or a function of the request's body; { __status, ...rest } is a refusal.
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

const S = await import('../../web/subsignin.js');
const { api, fill } = await import('../../web/lib.js');
const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
function all(n, out = []) {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
}
const text = (n) => all(n).map((x) => x.text || '').join(' ').replace(/\s+/g, ' ').trim();
const find = (n, pred) => all(n).find((x) => x instanceof FakeElement && pred(x));
const button = (root, label) => find(root, (x) => x.tag === 'button' && text(x) === label);
const settle = () => new Promise((r) => setTimeout(r, 30));
const P = (p) => `~/api/accounts${p}`;
const R = { url: 'https://claude.com/cai/oauth/authorize?code=true', id: 'aaaaaaaaaaa1', boot: 'bbbbbbbbbbb1', name: 'sub', label: 'Claude subscription' };
// CHK-S1: the server's sentences (src/server/accounts.mjs SIGNIN_WORDS), read from its file, never copied here: the
// stand-in answers carry what the server says now.
const W = Object.fromEntries([...read('src/server/accounts.mjs').slice(read('src/server/accounts.mjs').indexOf('export const SIGNIN_WORDS')).split('});')[0].matchAll(/\n {2}([a-z]+): '([^']*)',/g)].map((m) => [m[1], m[2]]));
const NOT_WHOLE = W.partial;

function step({ again = () => {}, close = () => {}, done = () => {}, every = 60_000 } = {}) {
  const panel = new FakeElement('div');
  const stop = S.linkStep({ r: R, path: P, panel, first: 'Open this link and sign in with the account you want to add.', label: 'Add provider', done, again, close, every });
  const field = find(panel, (x) => x.tag === 'input');
  const send = async (code) => {
    field.value = code;
    button(panel, 'Add provider').fire('click');
    await settle();
  };
  return { panel, stop, field, send };
}

test('PROVIDERS-7: after a code that is not whole the field is ready again, Add provider works, and closing still ends the sign-in', async () => {
  calls.length = 0;
  answers['/api/accounts/subscription/code'] = { __status: 400, error: NOT_WHOLE };
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot };
  answers['/api/accounts/subscription/cancel'] = { ok: true };
  const { panel, stop, field, send } = step();
  await send('short');
  assert.match(text(panel), /That is not the whole code\./);
  const add = button(panel, 'Add provider');
  assert.equal(add.disabled, false, 'Add provider can be pressed again');
  assert.equal(document.activeElement, field, 'the field has the focus');
  assert.equal(field.selected, true, 'a paste replaces what is there');
  assert.equal(button(panel, S.NEW_LINK), undefined, 'no Start again: the same sign-in still waits');
  assert.match(text(panel), new RegExp(S.OPEN_WORDS.replace('.', '\\.')), 'it is still open, and says so');
  await send('abcDEF123456#stateXYZ');
  assert.equal(calls.filter(([u]) => u === '/api/accounts/subscription/code').length, 2, 'the second code is sent');
  await stop();
  assert.ok(calls.some(([u]) => u === '/api/accounts/subscription/cancel'), 'closing the sheet still ends the sign-in');
});

test('PROVIDERS-7: a sign-in that ended after the code offers a new link at once, and nothing says it is open', async () => {
  answers['/api/accounts/subscription/code'] = { __status: 400, error: W.refused };
  answers['/api/accounts/subscription'] = { state: 'error', error: W.refused, boot: R.boot };
  let again = 0;
  const { panel, send } = step({ again: () => again++ });
  await send('expired#codeXYZ123');
  assert.match(text(panel), /Claude did not accept the code\./);
  assert.doesNotMatch(text(panel), /stays open for 10 minutes/);
  assert.equal(button(panel, 'Add provider'), undefined, 'no greyed Add provider');
  button(panel, S.NEW_LINK).fire('click');
  assert.equal(again, 1, 'a new link at once');
});

test('PROVIDERS-7: web/accounts.js draws the code step of the sign-in with web/subsignin.js', () => {
  const src = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('    function linkStep(r'), src.indexOf('    // ---------- an API key'));
  assert.match(body, /cleanup = subLinkStep\(\{/);
  assert.doesNotMatch(body, /cleanup = null/, 'the page never forgets a sign-in that still waits');
  assert.match(src, /import \{[^}]*linkStep as subLinkStep[^}]*\} from '\.\/subsignin\.js';/);
});

test('PROVIDERS-5: a sign-in left open is said as that, with the one press that ends it and starts this one', async () => {
  const refused = async (answer) => {
    answers['/api/accounts/subscription/start'] = answer;
    try {
      await api('~/api/accounts/subscription/start', {});
    } catch (e) {
      return e;
    }
    return null;
  };
  calls.length = 0;
  answers['/api/accounts/subscription/cancel'] = { ok: true };
  let retried = 0;
  const box = new FakeElement('div');
  const open = await refused({ __status: 409, error: W.open, code: 'signin-open' });
  fill(box, S.startRefused(open, { path: P, retry: () => retried++ }));
  assert.match(text(box), /still in progress/);
  const press = button(box, S.CANCEL_OPEN);
  assert.ok(press, 'Cancel that sign-in and start again');
  press.fire('click');
  await settle();
  assert.ok(calls.some(([u]) => u === '/api/accounts/subscription/cancel'), 'the open one is ended');
  assert.equal(retried, 1, 'and this one starts');
  // Decided by the code, not by the words.
  for (const other of [{ __status: 409, error: 'Something else is in progress' }, { __status: 502, error: 'Claude Code showed no sign-in link. Use the terminal instead.' }]) {
    fill(box, S.startRefused(await refused(other), { path: P, retry: () => retried++ }));
    assert.equal(button(box, S.CANCEL_OPEN), undefined, other.error);
  }
});

test('PROVIDERS-5: Add provider shows a refused start with its one press', () => {
  const src = read('web/accounts.js');
  const sub = src.slice(src.indexOf('    function subscription('), src.indexOf('    // The link and the code'));
  assert.match(sub, /fill\(out, startRefused\(e, \{/);
});

test('PROVIDERS-8: the wait says up to a minute; an ended code is one plain sentence, Claude Code\'s line under Details', async () => {
  calls.length = 0;
  const said = "OAuth error: Couldn't get an answer from the sign-in service (ECONNREFUSED).";
  const why = W.offline;
  answers['/api/accounts/subscription/code'] = { __status: 400, error: why, said };
  answers['/api/accounts/subscription'] = { state: 'error', error: why, boot: R.boot };
  const { panel, field } = step();
  field.value = 'offline#codeXYZ123';
  button(panel, 'Add provider').fire('click');
  assert.match(text(panel), /Checking the code with Claude \(up to a minute\)/);
  await settle();
  assert.equal(calls.find(([u]) => u === '/api/accounts/subscription/code')[1].id, R.id, 'the code goes with the id of its sign-in');
  const banner = find(panel, (x) => x.classList.contains('banner'));
  assert.match(text(banner), /^This computer could not reach the sign-in service of Claude\./);
  assert.doesNotMatch(text(banner), /OAuth|ECONNREFUSED/, 'no line of the terminal in the sentence');
  assert.match(text(find(panel, (x) => x.tag === 'details')), /Details OAuth error: Couldn't get an answer/);
  assert.doesNotMatch(text(panel), /stays open for 10 minutes/);
  assert.equal(button(panel, 'Add provider'), undefined);
  assert.ok(button(panel, S.NEW_LINK));
});

test('PROVIDERS-32: a restart of the dashboard is said while the sheet waits, and after a code; cancel names its sign-in', async () => {
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot };
  const a = step({ every: 10 });
  await settle();
  assert.match(text(a.panel), /stays open for 10 minutes/, 'open while it is');
  answers['/api/accounts/subscription'] = { state: 'none', boot: 'ccccccccccc2' };
  await settle();
  await settle();
  assert.match(text(a.panel), /The dashboard restarted, so this sign-in ended\. Get a new link\./);
  assert.doesNotMatch(text(a.panel), /stays open/);
  assert.equal(button(a.panel, 'Add provider'), undefined, 'no greyed Add provider');
  assert.ok(button(a.panel, S.NEW_LINK));
  // Ended elsewhere on the same run (cancelled in another tab): ended, not restarted.
  answers['/api/accounts/subscription'] = { state: 'none', boot: R.boot };
  const b = step({ every: 10 });
  await settle();
  await settle();
  assert.match(text(b.panel), /This sign-in has ended\. Get a new link\./);
  // The code's answer from a dashboard that restarted.
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot };
  const c = step();
  answers['/api/accounts/subscription/code'] = { __status: 409, error: W.ended, code: 'signin-ended', boot: 'ccccccccccc2' };
  await c.send('abcDEF123456#stateXYZ');
  assert.match(text(c.panel), /The dashboard restarted, so this sign-in ended/);
  calls.length = 0;
  const d = step();
  await d.stop();
  assert.deepEqual(calls.find(([u]) => u === '/api/accounts/subscription/cancel')[1], { id: R.id }, 'a late close never ends a newer sign-in');
});

test('PROVIDERS-2: "Another" only where a Claude sign-in exists already', () => {
  assert.match(S.choiceWords([]), /^A Claude Pro or Max account\./);
  assert.match(S.choiceWords([{ kind: 'api' }]), /^A Claude Pro or Max account\./);
  assert.match(S.choiceWords([{ kind: 'subscription' }]), /^Another Claude Pro or Max account\./);
  assert.match(S.choiceWords([{ kind: 'login' }]), /^Another Claude Pro or Max account\./);
});

test('PROVIDERS-2: Add provider says Another only where a Claude sign-in exists', () => {
  const src = read('web/accounts.js');
  assert.match(src, /choice\('user', 'Claude subscription', choiceWords\(data\.accounts\),/);
  assert.doesNotMatch(src, /'Another Claude Pro or Max account/);
});

test('PROVIDERS-6: the names of a new subscription are a fold called optional, and the first is called sub', () => {
  const src = read('web/accounts.js');
  const sub = src.slice(src.indexOf('    function subscription('), src.indexOf('    // The link and the code'));
  assert.match(sub, /h\('summary', 'Name it \(optional\)'\)/);
  assert.doesNotMatch(sub, /sub2/);
});

test('the words of the sign-in name the page that shows them', () => {
  const named = /What the sign-in says to a person[^\n]*\((web\/[a-z]+\.js)\)/.exec(read('src/server/accounts.mjs'))[1];
  assert.match(read(named), /SIGNIN_WORDS/, named);
});

test('CHK-S1: the page shows the server\'s sentences as they come and keeps no copy of its own but ENDED, which is the same', () => {
  assert.deepEqual(Object.keys(W).sort(), ['cancelled', 'ended', 'late', 'offline', 'open', 'partial', 'refused', 'silent']);
  const page = read('web/subsignin.js');
  for (const [k, v] of Object.entries(W)) {
    if (k === 'ended') assert.equal(S.ENDED, v);
    else assert.equal(page.includes(v), false, `web/subsignin.js holds a copy of SIGNIN_WORDS.${k}`);
  }
  // Each sentence the server sends reaches the sheet whole (errorBox of the error), whichever it is.
  for (const v of Object.values(W)) assert.match(text(fill(new FakeElement('div'), S.startRefused(Object.assign(new Error(v), { status: 400, data: {} }), { path: P, retry() {} }))), new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('CHK-S3: a sign-in cancelled in another tab is said as cancelled while the sheet waits, and after a code', async () => {
  const CANCELLED = W.cancelled;
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot };
  const a = step({ every: 10 });
  await settle();
  answers['/api/accounts/subscription'] = { state: 'none', boot: R.boot, cancelled: { id: R.id, error: CANCELLED } };
  await settle();
  await settle();
  assert.match(text(a.panel), /This sign-in was cancelled in another tab\. Get a new link\./);
  assert.doesNotMatch(text(a.panel), /within a minute|has ended|stays open/);
  assert.ok(button(a.panel, S.NEW_LINK));
  // The code was being checked when the other tab cancelled: the answer says cancelled.
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot };
  const b = step();
  answers['/api/accounts/subscription/code'] = { __status: 409, error: CANCELLED, code: 'signin-cancelled', boot: R.boot };
  answers['/api/accounts/subscription'] = { state: 'none', boot: R.boot, cancelled: { id: R.id, error: CANCELLED } };
  await b.send('abcDEF123456#stateXYZ');
  assert.match(text(b.panel), /This sign-in was cancelled in another tab\./);
  assert.doesNotMatch(text(b.panel), /within a minute/);
  // Another sign-in's cancel says nothing about this one.
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot, cancelled: { id: 'zzzzzzzzzzz9', error: CANCELLED } };
  const c = step({ every: 10 });
  await settle();
  await settle();
  assert.match(text(c.panel), /stays open for 10 minutes/);
  await c.stop();
});

test('CHK-S2: an ended sign-in has one sentence: the page says the server\'s words', () => {
  const server = /\n {2}ended: '([^']*)',/.exec(read('src/server/accounts.mjs'))[1];
  assert.equal(S.ENDED, server);
});

test('CHK-S4: Cancel pressed while the code is checked, and the token was saved: the sheet still says it was added', async () => {
  calls.length = 0;
  let answer;
  answers['/api/accounts/subscription/code'] = () => new Promise((r) => { answer = r; });
  answers['/api/accounts/subscription'] = { state: 'link', id: R.id, boot: R.boot };
  answers['/api/accounts/subscription/cancel'] = { ok: true };
  let added = null;
  const { field, panel, stop } = step({ done: (res) => { added = res; } });
  field.value = 'abcDEF123456#stateXYZ';
  button(panel, 'Add provider').fire('click');
  await settle();
  await stop(); // the sheet closed: Cancel
  assert.ok(calls.some(([u]) => u === '/api/accounts/subscription/cancel'));
  answer({ state: 'done', name: 'sub', label: 'Claude subscription', mode: 'add' });
  await settle();
  assert.deepEqual(added, { state: 'done', name: 'sub', label: 'Claude subscription', mode: 'add' }, 'done runs: the toast says added and the list is read again');
});

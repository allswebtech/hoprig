// Review 3, must-fix 2 (mended in lane rd3c): New session's one line under the projects says what a tap uses ("Claude Code · Claude Max ·
// This computer · App", README: "One line under the projects says what a tap uses"). The provider in it is the
// computer's default (`recommended`); a tap on a project whose last session ran on another provider sends no provider,
// and the server starts it on that folder's own one (server.mjs recommendedIn, src/defaultprovider.mjs). With Auto
// mode off the line then names a provider the tap does not use. The harness below is the one of
// web-newsession-popup.test.mjs (its first 185 lines, copied as they are).
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    const cls = new Set();
    Object.assign(this, { tag, dataset: {}, style: {}, attrs: {}, children: [], listeners: {}, open: false });
    this.classList = { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c), add: (c) => cls.add(c), remove: (c) => cls.delete(c) };
    Object.defineProperty(this, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); } });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  addEventListener(k, fn) {
    (this.listeners[k] ||= []).push(fn);
  }
  fire(k, e = {}) {
    for (const fn of this.listeners[k] || []) fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...e });
  }
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
  }
  focus() {
    globalThis.document.activeElement = this;
  }
  // Enough of CSS for the page's own lookups: tag, .class, [attr], [attr="value"], joined, and lists with commas.
  querySelectorAll(sel) {
    const parts = sel.split(',').map((x) => x.trim());
    const ok = (el, one) => {
      const m = /^([a-z]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/.exec(one);
      if (!m) throw new Error(`selector not known to the stand-in: ${one}`);
      if (m[1] && el.tag !== m[1]) return false;
      for (const c of m[2].split('.').filter(Boolean)) if (!el.classList.contains(c)) return false;
      for (const [, k, v] of m[3].matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) if (!(k in el.attrs) || (v !== undefined && String(el.attrs[k]) !== v)) return false;
      return true;
    };
    return all(this).slice(1).filter((el) => el instanceof FakeElement && parts.some((one) => ok(el, one)));
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  contains(n) {
    return all(this).includes(n);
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
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, scrollTo() {} };
globalThis.location = { hash: '#/', pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost' };
globalThis.history = { replaceState() {} };
globalThis.location.replace = (h) => { globalThis.location.hash = h; };
// The page's poller keeps a timer: it must not keep this test's process alive.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => {
  const t = realTimeout(fn, ms, ...a);
  t.unref?.();
  return t;
};

// The computer: Claude Code ready, OpenCode as each test says; the project's earlier conversations.
const answers = {};
const calls = []; // [method, path, body] of every request
globalThis.fetch = async (u, o = {}) => {
  calls.push([o.method || 'GET', u.split('?')[0], o.body ? JSON.parse(o.body) : null]);
  const pathOnly = u.split('?')[0];
  const q = new URLSearchParams(u.split('?')[1] || '');
  let data = answers[pathOnly];
  if (typeof data === 'function') data = data(q);
  if (data && data.__status) return { ok: false, status: data.__status, json: async () => ({ error: 'no answer' }) };
  return { ok: data !== undefined, status: data === undefined ? 404 : 200, json: async () => data || {} };
};
const tools = (opencode) => ({ tools: [
  { id: 'claude', name: 'Claude Code', on: true, managed: false, installed: null, providers: ['max'] },
  { id: 'opencode', name: 'OpenCode', on: true, managed: true, installed: '2.3.0', providers: ['key'], ...opencode },
] });
Object.assign(answers, {
  '/api/machines/sessions': { machines: [{ machine: null, label: 'This computer', status: 'online', recommended: 'max', profiles: [{ name: 'max', label: 'Claude Max', kind: 'login', tools: ['claude'] }, { name: 'key', label: 'Key', kind: 'api', tools: ['claude', 'opencode'] }], sessions: [{ name: 'api', kind: 'claude', cwd: '/w/api' }] },
    // A second computer whose OpenCode has no App engine yet, and a third that cannot be reached.
    { machine: 'box2', label: 'Box 2', status: 'online', recommended: 'k2', profiles: [{ name: 'k2', label: 'K2', kind: 'api', tools: ['claude', 'opencode'] }], sessions: [] },
    { machine: 'box3', label: 'Box 3', status: 'offline', profiles: [], sessions: [] }] },
  '/m/box2/api/codetools': tools({}),
  '/m/box2/api/chats/tools': { tools: [{ id: 'claude', name: 'Claude Code' }] },
  '/m/box2/api/folders/recent': { folders: [{ path: '/b/site', name: 'site', short: '~/site' }], roots: [] },
  '/m/box2/api/folders/sessions': { sessions: [] },
  '/m/box2/api/sessions': { name: 'site' },
  '/m/box3/api/codetools': { __status: 502 },
  '/api/machines': { self: { claude: '2.1.0' }, machines: [] },
  '/api/chats/tools': { tools: [{ id: 'claude', name: 'Claude Code' }, { id: 'opencode', name: 'OpenCode', modes: ['manual', 'acceptEdits'] }] },
  '/api/codetools': tools({}),
  '/api/folders/recent': { folders: [{ path: '/w/shop', name: 'shop', short: '~/shop' }, { path: '/w/api', name: 'api', short: '~/api', live: true, session: 'api' }], roots: [{ path: '/w', short: '~' }] },
  '/api/chats': { id: 'new-chat' },
  '/api/sessions': { name: 'term-1' },
  '/api/folders/browse': { path: '/w/other', short: '~/other', parent: null, dirs: [] },
  '/api/settings': {},
  // OpenCode's conversation in /w/shop is newer than Claude Code's: the project used OpenCode last.
  '/api/folders/sessions': (q) => ({ sessions: q.get('tool') === 'opencode' ? [{ id: 'o1', at: 2000, title: 'x' }] : [{ id: 'c1', at: 1000, title: 'y' }] }),
});

const C = await import('../../web/newsession-choice.js');
const P = await import('../../web/newsession-popup.js');

function all(n, out = []) {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
}
const text = (n) => all(n).map((x) => x.text || '').join(' ').replace(/\s+/g, ' ');
const find = (n, pred) => all(n).find((x) => x instanceof FakeElement && pred(x));
const findAll = (n, pred) => all(n).filter((x) => x instanceof FakeElement && pred(x));
const choice = (n, id) => find(n, (x) => x.attrs['data-choice'] === id);
const key = (n, k) => find(n, (x) => x.attrs['data-key'] === k);
const moreBtn = (n) => key(n, 'more');
const opened = async (sheet) => {
  moreBtn(sheet).fire('click');
  await settle();
};
const bodyText = (sheet) => text(sheet);
// Off: the property where the page set it, else the attribute the element was made with (the stand-in has no
// property of its own for it).
const off = (el) => el.disabled === true || (el.disabled === undefined && 'disabled' in el.attrs);
const settle = () => new Promise((r) => realTimeout(r, 30));

const S = await import('../../web/newsession-start.js');
const O = await import('../../web/newsession-options.js');
const { store: pageStore } = await import('../../web/store.js');

const dialog = () => body.children.filter((x) => x.tag === 'dialog').at(-1);
const openOn = async (m, project = null) => {
  const done = P.openNewSession({ m, ...(project ? { project } : {}) });
  await settle();
  return { sheet: dialog(), done };
};
// The computers the page knows: the three of the fixture, or just this one.
async function computers(only) {
  const keep = answers['/api/machines/sessions'];
  if (only) answers['/api/machines/sessions'] = { machines: [keep.machines[0]] };
  await pageStore.refresh();
  return async () => {
    answers['/api/machines/sessions'] = keep;
    await pageStore.refresh();
  };
}
const pcHere = { machine: null, recommended: 'max', recommendedIn: {}, toolDefaults: {}, profiles: [{ name: 'max', tools: ['claude'] }, { name: 'key', tools: ['claude', 'opencode'] }] };
const startButtons = (sheet) => sheet.querySelectorAll('[data-startctl]');

test('the line names the provider a tap on a project starts on', async () => {
  const keep = answers['/api/machines/sessions'];
  // This computer, Auto mode off: its default is Claude Max, and shop's last session ran on Key (the folder's own).
  answers['/api/machines/sessions'] = { machines: [{ ...keep.machines[0], recommendedIn: { '/w/shop': 'key' } }] };
  await pageStore.refresh();
  try {
    localStorage.removeItem('pref:new.openAs');
    localStorage.removeItem('pref:new.tool');
    location.hash = '#/';
    const { sheet, done } = await openOn(null);
    const line = text(moreBtn(sheet)).trim();
    calls.length = 0;
    sheet.querySelector('button.row[data-name="shop"]').fire('click');
    await settle();
    const post = calls.find(([m, p]) => m === 'POST' && p === '/api/chats');
    assert.ok(post, 'the tap started a session');
    // No provider sent: the server takes the folder's own one (recommendedIn), else the computer's default.
    const m = answers['/api/machines/sessions'].machines[0];
    const startsOn = post[2].profile || m.recommendedIn[post[2].dir] || m.recommended;
    const label = m.profiles.find((p) => p.name === startsOn).label;
    const named = m.profiles.map((p) => p.label).filter((l) => line.split(' · ').includes(l));
    assert.ok(!named.length || named.includes(label), `the line says "${line}", and the tap on shop starts on ${label}`);
    sheet.close();
    await done;
  } finally {
    answers['/api/machines/sessions'] = keep;
    await pageStore.refresh();
  }
});

test('the row whose folder has a provider of its own says it, pay per use said before the tap; the line names none then', async () => {
  const keep = answers['/api/machines/sessions'];
  answers['/api/machines/sessions'] = { machines: [{ ...keep.machines[0], recommendedIn: { '/w/shop': 'key' } }] };
  await pageStore.refresh();
  try {
    localStorage.removeItem('pref:new.openAs');
    localStorage.removeItem('pref:new.tool');
    location.hash = '#/';
    const { sheet, done } = await openOn(null);
    const own = sheet.querySelector('button.row[data-name="shop"]').querySelector('.ns-own');
    assert.equal(text(own).trim(), 'Starts on Key (pay per use)', 'the row says where a tap starts, and that it costs');
    assert.equal(text(moreBtn(sheet)).trim(), 'Claude Code · This computer · App', 'no provider in the line while rows differ');
    sheet.close();
    await done;
    // Opened from shop, whose last conversation was Claude Code's: the line names shop's own provider, the one Start uses.
    const was = answers['/api/folders/sessions'];
    answers['/api/folders/sessions'] = { sessions: [{ id: 'c1', at: 1000, title: 'y' }] };
    try {
      const preset = await openOn(null, { path: '/w/shop', name: 'shop', short: '~/shop' });
      assert.equal(text(moreBtn(preset.sheet)).trim(), 'Claude Code · Key (pay per use) · This computer · App');
      preset.sheet.close();
      await preset.done;
    } finally {
      answers['/api/folders/sessions'] = was;
    }
  } finally {
    answers['/api/machines/sessions'] = keep;
    await pageStore.refresh();
  }
  // No folder of its own: the line names the computer's default, the one every tap uses.
  const { sheet, done } = await openOn(null);
  assert.equal(text(moreBtn(sheet)).trim(), 'Claude Code · Claude Max · This computer · App');
  assert.doesNotMatch(text(sheet), /Starts on/);
  sheet.close();
  await done;
});

test('README says it as the page does', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(page.includes('A project whose last session ran on another provider starts on that one again, and its row says so ("Starts on Key (pay per use)"); while such a row is shown, the line names no provider.'));
});

test('the own provider line wraps, so its pay per use is never cut on a phone', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../../web/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.ns-own \{ white-space: normal; overflow-wrap: anywhere; \}/);
});

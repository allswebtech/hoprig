// The App chat's Send as Claude Code's apps have it: at the press the box empties and Stop takes Send's place, a
// second press sends nothing; a message that does not arrive comes back into the box with its files, and Send with it.
// POST /send answers only once the coding tool has started (seconds), so nothing may wait for its answer to show it.
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: { setProperty() {} }, attrs: {}, children: [], listeners: {}, value: '', disabled: false, scrollHeight: 20 });
    // A class list that holds its classes: which of Send and Stop shows, and whether Send turned busy, are read here.
    const has = (c) => this.className.split(' ').includes(c);
    const add = (c) => !has(c) && (this.className = `${this.className} ${c}`.trim());
    const remove = (c) => (this.className = this.className.split(' ').filter((x) => x && x !== c).join(' '));
    this.classList = { add, remove, contains: has, toggle: (c, on = !has(c)) => ((on ? add(c) : remove(c)), !!on) };
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  addEventListener(k, fn) {
    (this.listeners[k] ||= []).push(fn);
  }
  fire(k, e = {}) {
    for (const fn of this.listeners[k] || []) fn({ preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, currentTarget: this, ...e });
  }
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n)));
  }
  before() {}
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {}
  focus() {}
  setSelectionRange() {}
  querySelector() {
    return new FakeElement('span');
  }
  querySelectorAll() {
    return [];
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
}
globalThis.Node = FakeNode;
const pageKeys = new Set(); // the page's own keys (keys.js installKeys listens on the document)
globalThis.innerHeight = 844;
globalThis.innerWidth = 1440;
const kept = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) } });
globalThis.document = {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t),
  getElementById: () => null,
  addEventListener: (t, fn) => t === 'keydown' && pageKeys.add(fn),
  removeEventListener: (t, fn) => pageKeys.delete(fn),
  querySelector: () => null,
  body: new FakeElement('body'),
  activeElement: null,
  visibilityState: 'visible',
};
// An upload that is done at once, as the server's upload route answers.
globalThis.XMLHttpRequest = class {
  upload = {};
  open() {}
  setRequestHeader() {}
  send() {
    Object.assign(this, { status: 200, responseText: JSON.stringify({ path: '.uploads/notes.txt' }) });
    setTimeout(() => this.onload());
  }
};
const byClass = (n, c) => (n instanceof FakeText ? [] : [...(n.className.split(' ').includes(c) ? [n] : []), ...n.children.flatMap((x) => byClass(x, c))]);
const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
const tick = () => new Promise((r) => setTimeout(r, 0));

// POST /send: counted, its answer held until the test lets it go (ok, or a refusal).
const posts = [];
const unqueued = [];
let answer = () => {};
globalThis.fetch = async (u, o) => {
  if (String(u).endsWith('/unqueue')) return unqueued.push(JSON.parse(o.body).id), { ok: true, status: 200, json: async () => ({ ok: true }) };
  if (String(u).endsWith('/shell') && o && o.method === 'POST') return { ok: true, status: 200, json: async () => ({ code: 0, output: 'ok\n', cut: false, timedOut: false }) };
  if (!String(u).endsWith('/send')) return { ok: true, status: 200, json: async () => ({}) };
  posts.push(JSON.parse(o.body));
  const r = await new Promise((res) => (answer = res));
  if (r === 'refused') return { ok: false, status: 503, json: async () => ({ error: 'the provider does not answer' }) };
  return { ok: true, status: 200, json: async () => ({ ok: true, id: 'm1', queued: r === 'queued' }) };
};

const { createComposer } = await import('../../web/chat/composer.js');
const idle = { id: 'c1', tool: 'claude', queue: [], choices: { models: [], efforts: [], modes: ['default'] }, usage: {} };
const shows = (b) => !b.classList.contains('hidden');
const make = (o = {}) => {
  const c = createComposer({ A: '/api/chats/c1', id: `c${Math.random()}`, stop() {}, compact() {}, own: () => [], ...o });
  c.paint(idle);
  return { c, send: byClass(c.el, 'chat-send')[0], stop: byClass(c.el, 'chat-stop')[0] };
};
const type = (c, t) => {
  c.textarea.value = t;
  c.textarea.fire('input');
};

for (const screen of ['a mouse (Enter sends)', 'a touch screen (phone width: its Send button sends)']) {
  test(`with ${screen}: at the press the box is empty and Stop shows; a quick second press sends nothing; after the answer Stop stays until the state says the turn`, async () => {
    const keep = globalThis.matchMedia;
    const touch = screen.startsWith('a touch');
    globalThis.matchMedia = () => ({ matches: touch });
    try {
      posts.length = 0;
      const { c, send, stop } = make();
      type(c, 'add a test for the cart total');
      assert.ok(shows(send) && !shows(stop), 'before: Send');
      if (touch) send.fire('click');
      else c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
      assert.equal(c.textarea.value, '', 'the box is empty at once, not when the server answers');
      assert.ok(shows(stop) && !shows(send), 'Stop in Send\'s place at once');
      assert.equal(send.classList.contains('busy'), false, 'Send never turns into a spinner');
      send.fire('click');
      c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
      await tick();
      assert.equal(posts.length, 1, 'a second tap or Enter sends nothing');
      c.paint({ ...idle, turn: true, working: true, status: 'working' }); // the state stream says the turn runs
      assert.ok(shows(stop) && !shows(send));

      // The coding tool started: the answer comes; the state said the turn already, so the state decides from here.
      answer('ok');
      await tick();
      await tick();
      assert.ok(shows(stop), 'the turn runs: Stop');
      assert.equal(c.textarea.value, '');
      c.paint(idle); // the turn ended
      assert.ok(shows(send) && !shows(stop), 'the turn ended: Send');
      assert.deepEqual(posts, [{ text: 'add a test for the cart total' }]);

      // The answer before any state with the turn: Stop stays until the next state, never a moment of Send.
      type(c, 'and one for the discount');
      send.fire('click');
      await tick();
      assert.equal(posts.length, 2);
      answer('ok');
      await tick();
      await tick();
      assert.ok(shows(stop) && !shows(send), 'answered, no state yet: still Stop');
      c.paint({ ...idle, turn: true, working: true, status: 'working' });
      assert.ok(shows(stop));
      c.paint(idle);
      assert.ok(shows(send) && !shows(stop));
      c.destroy();
    } finally {
      globalThis.matchMedia = keep;
    }
  });
}

test('a message that does not arrive: its words and its file come back into the box, Send is back, the note says why; Retry sends them', async () => {
  posts.length = 0;
  const { c, send, stop } = make();
  c.addFiles([{ name: 'notes.txt', size: 5, type: 'text/plain' }]);
  await tick();
  type(c, 'fix the cart total');
  send.fire('click');
  assert.equal(c.textarea.value, '');
  assert.equal(byClass(c.el, 'chat-file').length, 0, 'its file left the box with it');
  assert.ok(shows(stop));
  await tick();
  type(c, 'also'); // typed while it was on its way
  answer('refused');
  await tick();
  await tick();
  assert.equal(c.textarea.value, 'fix the cart total\n\nalso', 'its words are back, before what was typed since');
  assert.equal(byClass(c.el, 'chat-file').length, 1, 'and its file');
  assert.ok(shows(send) && !shows(stop), 'Send is back');
  const note = byClass(c.el, 'chat-unsent')[0];
  assert.match(said(note).join(' '), /Not sent: The provider does not answer/);
  byClass(note, 'btn').find((b) => said(b).includes('Retry')).fire('click');
  await tick();
  answer('ok');
  await tick();
  await tick();
  assert.deepEqual(posts.map((p) => p.attachments), [[{ path: '.uploads/notes.txt' }], [{ path: '.uploads/notes.txt' }]]);
  assert.equal(c.textarea.value, '');
  c.destroy();
});

test('Stop pressed while the message is on its way stops the turn it starts; once a state says the turn runs, Stop stops at once', async () => {
  let stops = 0;
  const { c, send, stop } = make({ stop: () => stops++ });
  type(c, 'run the nightly report');
  send.fire('click');
  stop.fire('click');
  assert.equal(stops, 0, 'nothing to stop yet: the server has no turn');
  await tick();
  answer('ok');
  await tick();
  await tick();
  assert.equal(stops, 1, 'the turn the message started is stopped');
  c.paint(idle);
  type(c, 'again');
  send.fire('click');
  c.paint({ ...idle, turn: true, working: true, status: 'working' });
  stop.fire('click');
  assert.equal(stops, 2, 'the turn runs: stopped at once');
  await tick();
  answer('ok');
  await tick();
  await tick();
  assert.equal(stops, 2, 'and only once');
  c.destroy();
});

test('a "!" run that goes with the message is on its way with it: Stop shows, not a Send that cannot be pressed', async () => {
  posts.length = 0;
  const { c, send, stop } = make();
  type(c, '!npm test');
  c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
  await tick();
  await tick();
  type(c, 'why does it fail');
  send.fire('click');
  assert.equal(c.textarea.value, '');
  assert.ok(shows(stop) && !shows(send), 'Stop at once');
  await tick();
  answer('ok');
  await tick();
  await tick();
  assert.match(posts[0].text, /^I ran this command in the session's folder:\n\$ npm test\n[\s\S]*\n\nwhy does it fail$/);
  c.paint(idle);
  assert.ok(shows(send) && !shows(stop), 'the run went with it: nothing waits in the box');
  c.destroy();
});

test('the saved draft keeps the words while the message is on its way (a reload, a tab the phone dropped), with what is typed since; arrived it is the box; not arrived the words', async () => {
  const draft = (id) => JSON.parse(kept.get(`pref:chat.draft.${id}`));
  const c = createComposer({ A: '/api/chats/d1', id: 'd1', stop() {}, compact() {}, own: () => [] });
  c.paint(idle);
  type(c, 'look at this photo');
  byClass(c.el, 'chat-send')[0].fire('click');
  assert.equal(c.textarea.value, '', 'the box is empty at the press');
  assert.equal(draft('d1'), 'look at this photo', 'the saved draft still holds the words');
  type(c, 'and this');
  assert.equal(draft('d1'), 'look at this photo\n\nand this', 'typed since: after them');
  await tick();
  answer('ok');
  await tick();
  await tick();
  assert.equal(draft('d1'), 'and this', 'arrived: the draft is the box');
  c.paint(idle);
  type(c, '');
  type(c, 'second try');
  byClass(c.el, 'chat-send')[0].fire('click');
  assert.equal(draft('d1'), 'second try');
  await tick();
  answer('refused');
  await tick();
  await tick();
  assert.equal(c.textarea.value, 'second try');
  assert.equal(draft('d1'), 'second try', 'not arrived: the words are the draft');
  c.destroy();
});

test('Esc follows the button: while the message is on its way Esc stops (as Stop does), and Esc twice in the emptied box opens no rewind', async () => {
  const K = await import('../../web/chat/keys.js');
  let stops = 0;
  let rewinds = 0;
  const { c } = make({ stop: () => stops++ });
  // Before this rule the page gave its keys turnRuns(v) (no turn yet while the message is on its way) and its own Stop.
  const unkeys = K.installKeys({ working: () => (c.working ? c.working() : false), stop: () => (c.stop ? c.stop() : stops++), stopShell: () => false, box: c.textarea, rewind: () => rewinds++, clearDraft: () => c.clearDraft(), openAsk: () => null, nextMode() {} });
  const esc = () => {
    for (const fn of pageKeys) fn({ key: 'Escape', defaultPrevented: false, preventDefault() {}, stopPropagation() {} });
  };
  try {
    type(c, 'run the nightly report');
    byClass(c.el, 'chat-send')[0].fire('click');
    assert.equal(!!c.working && c.working(), true, 'a message on its way is a turn already: Stop shows, Esc stops');
    esc();
    esc();
    assert.equal(rewinds, 0, 'no rewind while Stop shows');
    assert.equal(stops, 0, 'nothing to stop on the server yet');
    await tick();
    answer('ok');
    await tick();
    await tick();
    assert.equal(stops, 1, 'Esc stopped the turn the message started, once');
  } finally {
    unkeys();
    c.destroy();
  }
  // The page hands the composer's rule to its keys (page.js installKeys).
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  assert.match(page, /installKeys\(\{\n\s*working: \(\) => composer\.working\(\), stop: \(\) => composer\.stop\(\),/);
});

test('Stop pressed while the message is on its way, and the server queued it behind a turn the page had not shown: that turn goes on; the message is taken out of the queue and back in the box', async () => {
  let stops = 0;
  unqueued.length = 0;
  const { c, send, stop } = make({ stop: () => stops++ });
  type(c, 'and the tax too');
  send.fire('click');
  stop.fire('click');
  await tick();
  answer('queued');
  await tick();
  await tick();
  await tick();
  assert.equal(stops, 0, 'the turn the owner did not see is not stopped');
  assert.deepEqual(unqueued, ['m1'], 'only this message is taken out of the queue');
  assert.equal(c.textarea.value, 'and the tax too', 'its words are back in the box');
  c.destroy();
});

test('a command line sent from the + menu list with words put aside: not arrived, the box is exactly as at the press, and Retry sends the command alone', async () => {
  globalThis.window ||= {};
  globalThis.window.addEventListener ||= () => {};
  globalThis.window.removeEventListener ||= () => {};
  posts.length = 0;
  const { c } = make();
  type(c, 'fix the cart total');
  c.plusMenu();
  byClass(document.body, 'chat-menu-item').filter((b) => said(b).includes('Slash commands')).at(-1).fire('click');
  await tick();
  assert.equal(c.textarea.value, '/', 'the list is open, the words put aside');
  type(c, '/review');
  assert.equal(c.textarea.getAttribute('aria-expanded'), 'true', 'the list is still open on the command');
  byClass(c.el, 'chat-send')[0].fire('click');
  assert.equal(c.textarea.value, '', 'the box is empty at the press: the words put aside do not come back yet');
  await tick();
  answer('refused');
  await tick();
  await tick();
  assert.equal(c.textarea.value, '/review', 'not arrived: the command line as it was, alone');
  byClass(byClass(c.el, 'chat-unsent')[0], 'btn').find((b) => said(b).includes('Retry')).fire('click');
  await tick();
  answer('ok');
  await tick();
  await tick();
  assert.deepEqual(posts.map((p) => p.text), ['/review', '/review'], 'Retry sends the command unchanged');
  assert.equal(c.textarea.value, 'fix the cart total', 'arrived: the words put aside are back in the box');
  c.destroy();
});

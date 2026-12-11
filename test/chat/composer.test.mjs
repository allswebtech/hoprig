// The composer's Send, without a browser: a message on its way is sent once. The page itself is proven in a real
// browser; here the part that decides whether a second tap or Enter sends the same message again.
import assert from 'node:assert/strict';
import test from 'node:test';

// A small stand-in for the browser DOM: what lib.js's h/fill and the composer use.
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
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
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
    for (const fn of this.listeners[k] || []) fn({ preventDefault() {}, stopPropagation() {}, currentTarget: this, ...e });
  }
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n)));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {}
  focus() {}
  click() {}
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
  scrollIntoView() {}
  dispatchEvent(e) {
    this.fire(e.type);
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
}
globalThis.Node = FakeNode;
globalThis.innerHeight = 844;
globalThis.innerWidth = 1440;
const kept = new Map(); // the draft and the sent list (prefs); defined, so newer Node's own localStorage is not asked
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) } });
globalThis.document = {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t),
  getElementById: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
  body: new FakeElement('body'),
  activeElement: null,
  visibilityState: 'visible',
};
const byClass = (n, c) => (n instanceof FakeText ? [] : [...(n.className.split(' ').includes(c) ? [n] : []), ...n.children.flatMap((x) => byClass(x, c))]);

// POST /send is held until the test lets it go; every call is counted.
const posts = [];
let release = () => {};
globalThis.fetch = async (u, o) => {
  if (String(u).endsWith('/send')) {
    posts.push(JSON.parse(o.body));
    await new Promise((r) => (release = r));
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

const { createComposer, pillParts } = await import('../../web/chat/composer.js');
const idle = { id: 'c1', tool: 'opencode', queue: [], choices: { models: [], efforts: [], modes: ['default'] }, usage: {} };

test('Send: a message on its way is sent once, even when a state update of the chat comes in meanwhile', async () => {
  const c = createComposer({ A: '/api/chats/c1', id: 'c1', stop() {}, compact() {}, own: () => [] });
  const send = byClass(c.el, 'chat-send')[0];
  c.paint(idle);
  c.textarea.value = 'hello once';
  c.textarea.fire('input');
  assert.equal(send.disabled, false);

  send.fire('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 1);
  assert.equal(send.disabled, true, 'disabled while the message is on its way');

  c.paint({ ...idle, effort: 'high' }); // the chat's state changes (a setting, a turn's progress)
  assert.equal(send.disabled, true, 'a state update keeps it disabled: the box still holds the same text');
  send.fire('click');
  c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 1, 'neither a second tap nor Enter sends it again');

  release();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(send.disabled, false, 'Send is back once the POST returned');
  assert.equal(c.textarea.value, '', 'the box is emptied');
  assert.deepEqual(posts, [{ text: 'hello once' }]);

  c.paint({ ...idle, toolOff: true });
  assert.equal(send.disabled, true, 'read only still disables Send');
  c.paint({ ...idle, terminal: { id: 't1' } });
  assert.equal(send.disabled, true, 'a terminal that runs the conversation disables Send too');
  c.paint(idle);
  assert.equal(send.disabled, false);
});

test('a queued message is a faded bubble: its words and files, "Not read yet", Edit and Remove; never a raw "@.uploads/…" path', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    if (String(u).endsWith('/unqueue')) calls.push([String(u), init.body]);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try {
    const c = createComposer({ A: '/api/chats/c1', id: 'c1', stop() {}, compact() {}, own: () => [] });
    const q = { id: 'q1', state: 'waiting', text: 'look at this\n\n@.uploads/20301117-164344-753d-notes.txt', attachments: [{ type: 'image', name: '20301117-164344-a1b2-screen.png', mime: 'image/png' }] };
    c.paint({ ...idle, queue: [q] });
    const row = byClass(c.queueEl, 'chat-queued')[0];
    assert.ok(row, 'the queued row');
    const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
    assert.equal(said(byClass(row, 'chat-queued-text')[0]).join('|'), 'look at this', 'its words');
    assert.equal(byClass(row, 'chat-thumb').length + byClass(row, 'chip').length, 2, 'its two files, as the sent bubble draws them');
    assert.equal(said(byClass(row, 'chat-queued-state')[0]).join(''), 'Queued · read after this step');
    const label = byClass(row, 'chat-unqueue')[0].attrs['aria-label'];
    assert.equal(label, 'Take back the message: look at this (screen.png, notes.txt)');
    assert.equal(byClass(row, 'chat-edit-queued')[0].attrs['aria-label'], 'Edit the message: look at this (screen.png, notes.txt)');
    assert.doesNotMatch(`${said(row).join(' ')} ${label}`, /\.uploads|@|sent: read|sent next/, 'no upload path, no "sent"');
    // The same queue painted again (every state update) draws nothing again: a focused button stays.
    c.paint({ ...idle, queue: [{ ...q }] });
    assert.equal(byClass(c.queueEl, 'chat-queued')[0], row);
    // Edit: taken back with /unqueue, its words in the box, its files said (they are attached again).
    byClass(row, 'chat-edit-queued')[0].fire('click');
    await new Promise((r) => setTimeout(r));
    assert.deepEqual(calls.map((x) => [x[0], JSON.parse(x[1])]), [['/api/chats/c1/unqueue', { id: 'q1' }]]);
    assert.equal(c.textarea.value, 'look at this');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('Up in an empty box edits the last queued message; with words in the box it does not', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    calls.push(JSON.parse(init.body).id);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try {
    const c = createComposer({ A: '/api/chats/c1', id: 'c1', stop() {}, compact() {}, own: () => [] });
    c.paint({ ...idle, queue: [{ id: 'a', state: 'waiting', text: 'first' }, { id: 'b', state: 'waiting', text: 'second' }] });
    const ta = c.textarea;
    ta.value = 'typing';
    ta.fire('keydown', { key: 'ArrowUp', selectionStart: 0 });
    assert.deepEqual(calls, [], 'words in the box: Up is the history');
    ta.value = '';
    ta.fire('keydown', { key: 'ArrowUp' });
    await new Promise((r) => setTimeout(r));
    assert.deepEqual(calls, ['b'], 'the last one comes back');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the page is left while the microphone listens: the composer\'s destroy stops it, so no word reaches the box or its draft', () => {
  let rec = null;
  globalThis.window ||= {};
  globalThis.window.webkitSpeechRecognition = class {
    constructor() {
      rec = this;
    }
    start() {
      this.on = true;
    }
    abort() {
      this.on = false;
      this.onerror?.({ error: 'aborted' });
      this.onend?.();
    }
  };
  try {
    const c = createComposer({ A: '/api/chats/c2', id: 'c2', stop() {}, compact() {}, own: () => [] });
    c.paint(idle);
    byClass(c.el, 'voice-btn')[0].fire('click');
    assert.equal(rec.on, true, 'listening');
    c.destroy();
    assert.equal(rec.on, false, 'the recognition is aborted with the page');
    assert.equal(rec.onresult, null, 'and nothing it hears later reaches the box');
  } finally {
    delete globalThis.window.webkitSpeechRecognition;
  }
});

test('the page is left while a menu of the box is open: it closes with the page and picks nothing for the chat left', async () => {
  globalThis.window ||= {};
  globalThis.window.addEventListener ||= () => {};
  globalThis.window.removeEventListener ||= () => {};
  const M = await import('../../web/chat/menu.js');
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (u, init) => (sent.push(String(u)), { ok: true, status: 200, json: async () => ({}) });
  try {
    const c = createComposer({ A: '/api/chats/c13', id: 'c13', stop() {}, compact() {}, own: () => [] });
    c.paint({ ...idle, choices: { models: [], efforts: [], modes: ['default', 'plan'] } });
    const picked = c.chooseMode(); // the mode chip pressed (or its key): the small menu at the chip
    assert.ok(M.menuOpen(), 'the menu is open');
    c.destroy(); // the next session by its key, the browser's Back: the page goes
    assert.ok(!M.menuOpen(), 'the menu goes with the page: its keys no longer take the next page\'s typing');
    await picked;
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(sent.filter((u) => u.endsWith('/mode')), [], 'no mode is set on the chat that was left');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('"!" lines: a second one while one runs stays in the box; a slash command goes alone and the runs wait for the next message', async () => {
  const before = globalThis.fetch;
  const sends = [];
  let shellDone = () => {};
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.endsWith('/shell') && o && o.method === 'POST') {
      await new Promise((r) => (shellDone = r));
      return { ok: true, status: 200, json: async () => ({ code: 0, output: 'ok\n', cut: false, timedOut: false }) };
    }
    if (url.endsWith('/send')) sends.push(JSON.parse(o.body).text);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  try {
    const c = createComposer({ A: '/api/chats/c2', id: 'c2', stop() {}, compact() {}, own: () => [] });
    c.paint(idle);
    const enter = () => c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    c.textarea.value = '!sleep 3';
    enter();
    await tick();
    c.textarea.value = '!echo second';
    enter();
    await tick();
    assert.equal(c.textarea.value, '!echo second', 'not wiped: it runs once the first has ended');
    shellDone();
    await tick();
    await tick();
    c.textarea.value = '/compact keep the tests';
    enter();
    await tick();
    await tick();
    assert.deepEqual(sends, ['/compact keep the tests'], 'the slash command stays a command');
    c.textarea.value = 'and now';
    enter();
    await tick();
    await tick();
    assert.match(sends[1], /^I ran this command in the session's folder:\n\$ sleep 3\n[\s\S]*\n\nand now$/, 'the run goes with the next plain message');
  } finally {
    globalThis.fetch = before;
  }
});

test('Claude Code\'s argument forms of the page\'s commands: /model sonnet, /effort high, /branch name, /fork prompt are done by the page, never sent as text', async () => {
  const { ownSlash } = await import('../../web/chat/popovers.js');
  const own = [{ name: 'model', run() {}, arg() {} }, { name: 'fork', run() {}, arg() {} }, { name: 'compact', run() {} }];
  assert.deepEqual([ownSlash('/model sonnet', own).cmd.name, ownSlash('/model sonnet', own).arg], ['model', 'sonnet']);
  assert.equal(ownSlash('/fork  write the tests  ', own).arg, 'write the tests');
  assert.equal(ownSlash('/fork', own).arg, '');
  assert.equal(ownSlash('/compact keep the tests', own), null, '/compact is Claude Code\'s own and a message: sent');
  assert.equal(ownSlash('/review this', own), null, 'a coding tool\'s command: sent');
  assert.equal(ownSlash('say /model', own), null);
  const before = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, o) => {
    calls.push([String(u).replace(/^.*\/api\/chats\/c3/, ''), o && o.body ? JSON.parse(o.body) : null]);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  try {
    const did = [];
    let c = null;
    c = createComposer({ A: '/api/chats/c3', id: 'c3', stop() {}, compact() {}, own: () => [
      { name: 'model', run: () => did.push('model menu'), arg: (t) => c.setChoice('model', t) },
      { name: 'effort', run: () => did.push('effort menu'), arg: (t) => c.setChoice('effort', t) },
      { name: 'fork', run: () => did.push('fork'), arg: (t) => did.push(`fork: ${t}`) },
    ] });
    c.paint({ ...idle, choices: { models: ['opus', 'sonnet'], efforts: ['low', 'high'], modes: ['default'] } });
    const type = async (t) => {
      c.textarea.value = t;
      c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    };
    await type('/model sonnet');
    await type('/effort High');
    await type('/effort auto');
    await type('/fork write the tests');
    // A name the chat does not offer is refused, and the line stays in the box (also a sentence that starts with /model).
    for (const t of ['/model gpt-9', '/model is wrong in config.js, please fix', '/effort max please']) {
      await type(t);
      assert.equal(c.textarea.value, t, `refused, kept in the box: ${t}`);
    }
    await type('/model');
    assert.deepEqual(calls.filter(([u]) => u === '/settings').map(([, b]) => b), [{ model: 'sonnet' }, { effort: 'high' }, { effort: null }], 'the chips\' own route; an unknown name is refused');
    assert.deepEqual(did, ['fork: write the tests', 'model menu']);
    assert.equal(calls.filter(([u]) => u === '/send').length, 0, 'nothing went to the coding tool as text');
    assert.equal(c.textarea.value, '', 'a command done empties the box');
  } finally {
    globalThis.fetch = before;
  }
});

test('a "!" line or one of the page\'s own / commands sent while the microphone listens stops it, as a message does', async () => {
  let rec = null;
  globalThis.window ||= {};
  globalThis.window.webkitSpeechRecognition = class {
    constructor() {
      rec = this;
    }
    start() {
      this.on = true;
    }
    abort() {
      this.on = false;
      this.onerror?.({ error: 'aborted' });
      this.onend?.();
    }
  };
  const before = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ code: 0, output: '', cut: false, timedOut: false }) });
  try {
    const c = createComposer({ A: '/api/chats/c4', id: 'c4', stop() {}, compact() {}, own: () => [{ name: 'model', run: () => true }] });
    c.paint(idle);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    for (const line of ['!echo hi', '/model']) {
      byClass(c.el, 'voice-btn')[0].fire('click');
      assert.equal(rec.on, true, `listening before ${line}`);
      c.textarea.value = line;
      c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
      await tick();
      await tick();
      assert.equal(rec.on, false, `${line}: the microphone stopped`);
      assert.equal(rec.onresult, null, `${line}: nothing heard later reaches the box`);
    }
  } finally {
    globalThis.fetch = before;
    delete globalThis.window.webkitSpeechRecognition;
  }
});

test('a message that did not arrive stays in the box with Retry beside it; Retry sends it again, once it arrives the note goes', async () => {
  const before = globalThis.fetch;
  const sent = [];
  let down = true;
  globalThis.fetch = async (u, o) => {
    if (String(u).endsWith('/send')) {
      sent.push(JSON.parse(o.body).text);
      if (down) return { ok: false, status: 503, json: async () => ({ error: 'the provider does not answer' }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  try {
    const c = createComposer({ A: '/api/chats/c5', id: 'c5', stop() {}, compact() {}, own: () => [] });
    c.paint(idle);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    c.textarea.value = 'fix the cart total';
    c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
    await tick();
    await tick();
    const note = byClass(c.el, 'chat-unsent')[0];
    const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
    assert.match(said(note).join(' '), /Not sent: The provider does not answer/);
    assert.equal(c.textarea.value, 'fix the cart total', 'the words stay in the box');
    const retry = byClass(note, 'btn').find((b) => said(b).includes('Retry'));
    assert.ok(retry, 'Retry on the note, not only a toast');
    down = false;
    retry.fire('click');
    await tick();
    await tick();
    assert.deepEqual(sent, ['fix the cart total', 'fix the cart total']);
    assert.equal(c.textarea.value, '', 'arrived: the box is emptied');
    assert.equal(note.children.length, 0, 'and the note is gone');
  } finally {
    globalThis.fetch = before;
  }
});

test('the + menu\'s Slash commands with words in the box: the list opens, and neither Enter on a command nor Escape loses or changes the words', async () => {
  globalThis.window ||= {};
  globalThis.window.addEventListener ||= () => {};
  globalThis.window.removeEventListener ||= () => {};
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const ran = [];
  const c = createComposer({ A: '/api/chats/c6', id: 'c6', stop() {}, compact() {}, own: () => [{ name: 'branch', description: 'A copy of the conversation', run: () => ran.push('branch') }] });
  c.paint(idle);
  const slash = async () => {
    c.plusMenu();
    const item = byClass(document.body, 'chat-menu-item').filter((b) => said(b).includes('Slash commands')).at(-1);
    item.fire('click');
    await tick();
  };
  c.textarea.value = 'fix the cart total';
  c.textarea.fire('input');
  await slash();
  assert.equal(c.textarea.value, '/', 'the box shows / alone while the commands are listed');
  assert.equal(c.textarea.getAttribute('aria-expanded'), 'true', 'the command list is open');
  c.textarea.fire('keydown', { key: 'Escape' });
  assert.equal(c.textarea.value, 'fix the cart total', 'Escape: the words are back as they were, no / in front');
  await slash();
  c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
  await tick();
  assert.deepEqual(ran, ['branch'], 'Enter runs the command picked');
  assert.equal(c.textarea.value, 'fix the cart total', 'and the words are still in the box');
  c.textarea.value = '';
  c.textarea.fire('input');
  await slash();
  c.textarea.fire('keydown', { key: 'Escape' });
  assert.equal(c.textarea.value, '/', 'an empty box gets the / as before');
});

test('Slash commands from the + menu, a filter typed, then Escape: the words put aside come back, and new words are the saved draft', async () => {
  globalThis.window ||= {};
  globalThis.window.addEventListener ||= () => {};
  globalThis.window.removeEventListener ||= () => {};
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const draft = () => JSON.parse(kept.get('pref:chat.draft.c10'));
  const c = createComposer({ A: '/api/chats/c10', id: 'c10', stop() {}, compact() {}, own: () => [{ name: 'branch', description: 'A copy of the conversation', run() {} }] });
  c.paint(idle);
  const type = (t) => {
    c.textarea.value = t;
    c.textarea.fire('input');
  };
  const slash = async () => {
    c.plusMenu();
    byClass(document.body, 'chat-menu-item').filter((b) => said(b).includes('Slash commands')).at(-1).fire('click');
    await tick();
  };
  type('fix the cart total');
  await slash();
  type('/br');
  assert.equal(c.textarea.getAttribute('aria-expanded'), 'true', 'the list is open on the filter');
  c.textarea.fire('keydown', { key: 'Escape' });
  assert.equal(c.textarea.value, 'fix the cart total', 'Escape on a filter typed: the words are back in its place');
  type('');
  type('a new question');
  assert.equal(draft(), 'a new question', 'the saved draft is what the box shows, so a reload keeps the new words');
  // The / line taken away by hand (the list open): the words are back before what is typed now.
  type('fix the cart total');
  await slash();
  type('');
  assert.equal(c.textarea.value, 'fix the cart total', 'the / gone: the words are back');
  type('fix the cart total and the tax');
  assert.equal(draft(), 'fix the cart total and the tax');
  // A command line written out keeps them aside, and the saved draft holds both until it is sent.
  type('');
  type('keep this');
  await slash();
  type('/review the tax ');
  assert.equal(draft(), 'keep this\n\n/review the tax ', 'a reload loses neither');
});

test('the chip row in the desktop app\'s order: the mode at the left; Ultracode, Lead, the model picker and the ring at the right', () => {
  const c = createComposer({ A: '/api/chats/c7', id: 'c7', stop() {}, compact() {}, own: () => [] });
  c.paint(idle);
  const row = byClass(c.el, 'chat-chips')[0];
  const kind = (n) => ['chat-modechip', 'chat-chips-gap', 'chat-ultra', 'chat-lead', 'chat-modelchip', 'chat-ring'].find((k) => n.className.split(' ').includes(k));
  // Ultracode and Lead model are Hoprig's own chips: they sit just left of the model chip, the desktop app's order otherwise.
  assert.deepEqual(row.children.map(kind), ['chat-modechip', 'chat-chips-gap', 'chat-ultra', 'chat-lead', 'chat-modelchip', 'chat-ring'], 'the gap after the mode, none between the rest');
});

test('Esc Esc with words in the box (the composer\'s clearDraft) clears them, and Up brings them back, as in the terminal', () => {
  const c = createComposer({ A: '/api/chats/c8', id: 'c8', stop() {}, compact() {}, own: () => [] });
  c.paint(idle);
  c.textarea.value = 'half a message';
  c.textarea.fire('input');
  c.clearDraft();
  assert.equal(c.textarea.value, '', 'cleared');
  c.textarea.selectionStart = 0;
  c.textarea.selectionEnd = 0;
  c.textarea.fire('keydown', { key: 'ArrowUp', shiftKey: false });
  assert.equal(c.textarea.value, 'half a message', 'Up brings the words back');
});

test('Esc Esc on a "!" line clears it and the box leaves the shell look; Up brings the line back with it', () => {
  const c = createComposer({ A: '/api/chats/c11', id: 'c11', stop() {}, compact() {}, own: () => [] });
  const on = new Set();
  c.el.classList = { add: (k) => on.add(k), remove: (k) => on.delete(k), toggle: (k, f) => (f ? on.add(k) : on.delete(k)), contains: (k) => on.has(k) };
  c.paint(idle);
  c.textarea.value = '!ls -la';
  c.textarea.fire('input');
  assert.ok(on.has('chat-shell-mode'), 'a "!" line: the shell look');
  c.clearDraft();
  assert.equal(c.textarea.value, '');
  assert.ok(!on.has('chat-shell-mode'), 'the empty box is a message box again');
  c.textarea.selectionStart = 0;
  c.textarea.selectionEnd = 0;
  c.textarea.fire('keydown', { key: 'ArrowUp', shiftKey: false });
  assert.equal(c.textarea.value, '!ls -la');
  assert.ok(on.has('chat-shell-mode'), 'the line brought back by Up has the shell look again');
});

test('the usage ring pressed on a subscription asks the running tool for the plan\'s usage, and its sheet shows the plan; a gateway is asked for the context only', async () => {
  const before = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (u) => {
    asked.push(String(u));
    return { ok: true, status: 200, json: async () => ({ usage: { contextPercent: 3 }, limits: { five_hour: { percent: 42, resetsAt: Date.now() + 3_600_000 } } }) };
  };
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const sub = { ...idle, tool: 'claude', running: true, engine: { id: 'claude', capabilities: { usage: true } }, profile: { kind: 'subscription' }, limits: {}, usage: { contextPercent: 3 } };
    const c = createComposer({ A: '/api/chats/c9', id: 'c9', stop() {}, compact() {}, own: () => [] });
    c.paint(sub);
    byClass(c.el, 'chat-ring')[0].fire('click');
    await tick();
    await tick();
    assert.deepEqual(asked.filter((u) => u.endsWith('/usage')), ['/api/chats/c9/usage'], 'asked once, on the press');
    const sheet = byClass(document.body, 'sheet').at(-1);
    assert.match(said(sheet).join(' '), /Plan usage[\s\S]*5-hour limit[\s\S]*42% used/, 'the sheet shows the plan, not Context');
    asked.length = 0;
    c.paint({ ...sub, profile: { kind: 'api' } });
    byClass(c.el, 'chat-ring')[0].fire('click');
    await tick();
    await tick();
    assert.deepEqual(asked, ['/api/chats/c9/usage'], 'a key billed by use has no plan: asked for the context, as the panel asks');
    assert.doesNotMatch(said(byClass(document.body, 'sheet').at(-1)).join(' '), /Plan usage|plan is used/, 'its sheet is Context, with no plan words');
    asked.length = 0;
    c.paint({ ...sub, profile: { kind: 'api' }, running: false });
    byClass(c.el, 'chat-ring')[0].fire('click');
    await tick();
    assert.deepEqual(asked, [], 'nothing runs: nothing asked, what is known is shown');
  } finally {
    globalThis.fetch = before;
  }
});

// After a dashboard restart and the next reply the chat's state has the used part and the model's window, but not the
// auto-compact window: only the running tool's /context answer gives that (src/chat/controls.mjs usageNow). The panel's
// Context row asks it when opened; the ring's sheet asks it too, so both show the same lines from the same answer,
// whichever is opened first.
test('after a restart and a reply, the ring\'s sheet and the panel show the same auto-compact line from the same answer', async () => {
  const before = globalThis.fetch;
  const answer = { contextUsed: 32000, contextWindow: 1000000, compactWindow: 700000, compactSource: 'env', compactOn: true };
  const asked = [];
  globalThis.fetch = async (u) => {
    if (!String(u).endsWith('/usage')) return { ok: true, status: 200, json: async () => ({}) };
    asked.push(String(u));
    return { ok: true, status: 200, json: async () => ({ usage: answer, limits: {} }) };
  };
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const afterRestart = { ...idle, id: 'c21', tool: 'claude', running: true, engine: { id: 'claude', capabilities: { usage: true } }, profile: { kind: 'api' }, limits: {}, usage: { contextUsed: 32000, contextWindow: 1000000 } };
    const c = createComposer({ A: '/api/chats/c21', id: 'c21', stop() {}, compact() {}, own: () => [] });
    c.paint(afterRestart);
    byClass(c.el, 'chat-ring')[0].fire('click');
    await tick();
    await tick();
    assert.deepEqual(asked, ['/api/chats/c21/usage'], 'the press asks the running tool, as opening the panel does');
    const sheet = said(byClass(document.body, 'sheet').at(-1)).join(' ');
    assert.match(sheet, /3% used · 32k of 1\.0M tokens\./);
    assert.match(sheet, /Auto-compact window: 700k tokens\./, 'the sheet has the auto-compact line');
    const { contextBody } = await import('../../web/chat/contextview.js');
    const panel = contextBody(answer).filter(Boolean).flatMap(said).join(' ');
    assert.match(panel, /3% used/);
    assert.match(panel, /Auto-compact window: 700k tokens\./, 'the panel, from the same answer, has the same line');
  } finally {
    globalThis.fetch = before;
  }
});

test('the usage ring pressed while the tool is slow to answer: the sheet opens at once and says it asks; a second press asks nothing more', async () => {
  const before = globalThis.fetch;
  const asked = [];
  let answer = () => {};
  globalThis.fetch = async (u) => {
    if (!String(u).endsWith('/usage')) return { ok: true, status: 200, json: async () => ({}) }; // the composer's own look for a "!" run
    asked.push(String(u));
    await new Promise((r) => (answer = r));
    return { ok: true, status: 200, json: async () => ({ usage: { contextPercent: 3 }, limits: { seven_day: { percent: 17, resetsAt: Date.now() + 86_400_000 } } }) };
  };
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const sub = { ...idle, tool: 'claude', running: true, engine: { id: 'claude', capabilities: { usage: true } }, profile: { kind: 'subscription' }, limits: {}, usage: { contextPercent: 3 } };
    const c = createComposer({ A: '/api/chats/c12', id: 'c12', stop() {}, compact() {}, own: () => [] });
    c.paint(sub);
    const ring = byClass(c.el, 'chat-ring')[0];
    ring.fire('click');
    await tick();
    const sheet = byClass(document.body, 'sheet').at(-1);
    assert.equal(sheet.open, true, 'open before the answer');
    assert.match(said(sheet).join(' '), /Plan usage[\s\S]*Asking Claude how much of your plan is used/, 'it says it asks');
    ring.fire('click');
    await tick();
    assert.deepEqual(asked, ['/api/chats/c12/usage'], 'a second press while it asks starts no second ask');
    answer();
    await tick();
    await tick();
    assert.match(said(sheet).join(' '), /Weekly limit\s+17% used/, 'the answer fills the open sheet');
    assert.doesNotMatch(said(sheet).join(' '), /Asking/);
  } finally {
    globalThis.fetch = before;
  }
});

test('the usage ring pressed again after its sheet was closed during the ask: it opens at once, and the one ask fills it', async () => {
  const before = globalThis.fetch;
  const asked = [];
  let answer = () => {};
  globalThis.fetch = async (u) => {
    if (!String(u).endsWith('/usage')) return { ok: true, status: 200, json: async () => ({}) };
    asked.push(String(u));
    await new Promise((r) => (answer = r));
    return { ok: true, status: 200, json: async () => ({ usage: { contextPercent: 3 }, limits: { seven_day: { percent: 17, resetsAt: Date.now() + 86_400_000 } } }) };
  };
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const sub = { ...idle, tool: 'claude', running: true, engine: { id: 'claude', capabilities: { usage: true } }, profile: { kind: 'subscription' }, limits: {}, usage: { contextPercent: 3 } };
    const c = createComposer({ A: '/api/chats/c13', id: 'c13', stop() {}, compact() {}, own: () => [] });
    c.paint(sub);
    const ring = byClass(c.el, 'chat-ring')[0];
    ring.fire('click');
    await tick();
    const sheet = byClass(document.body, 'sheet').at(-1);
    assert.equal(sheet.open, true);
    sheet.close(); // closed while the tool has not answered
    ring.fire('click');
    await tick();
    assert.equal(sheet.open, true, 'the second press opens the sheet at once');
    assert.match(said(sheet).join(' '), /Asking Claude how much of your plan is used/);
    assert.deepEqual(asked, ['/api/chats/c13/usage'], 'and asks nothing more');
    answer();
    await tick();
    await tick();
    assert.match(said(sheet).join(' '), /Weekly limit\s+17% used/, 'the first ask\'s answer fills the sheet that is open');
  } finally {
    globalThis.fetch = before;
  }
});

test('Esc Esc on a command line written out after Slash commands: the words put aside come back in the box, not only in the saved draft', async () => {
  globalThis.window ||= {};
  globalThis.window.addEventListener ||= () => {};
  globalThis.window.removeEventListener ||= () => {};
  const said = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(said));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const draft = () => JSON.parse(kept.get('pref:chat.draft.c14'));
  const c = createComposer({ A: '/api/chats/c14', id: 'c14', stop() {}, compact() {}, own: () => [{ name: 'branch', description: 'A copy of the conversation', run() {} }] });
  c.paint(idle);
  const type = (t) => {
    c.textarea.value = t;
    c.textarea.fire('input');
  };
  type('keep this');
  c.plusMenu();
  byClass(document.body, 'chat-menu-item').filter((b) => said(b).includes('Slash commands')).at(-1).fire('click');
  await tick();
  type('/review the tax '); // the space closes the / list; the words stay aside
  c.clearDraft();
  assert.equal(c.textarea.value, 'keep this', 'the words put aside are in the box again');
  assert.equal(draft(), 'keep this', 'and the saved draft is what the box shows');
});

test('a start the server refuses after the message arrived (POST /send answers OK, the turn ends "could not start"): the box empties and Up brings the words back', async () => {
  const before = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ id: 'm1', queued: false }) });
  try {
    const c = createComposer({ A: '/api/chats/c9', id: 'c9', stop() {}, compact() {}, own: () => [] });
    c.paint(idle);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    c.textarea.value = 'run the nightly report';
    c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
    await tick();
    await tick();
    assert.equal(c.textarea.value, '', 'the message arrived (it is in the timeline, the refusal under it): the box is emptied');
    c.textarea.selectionStart = 0;
    c.textarea.selectionEnd = 0;
    c.textarea.fire('keydown', { key: 'ArrowUp', shiftKey: false });
    assert.equal(c.textarea.value, 'run the nightly report', 'the words are not lost: Up brings them back to send again');
  } finally {
    globalThis.fetch = before;
  }
});

test('"Attach as context" (the chat-attach-path event) puts @path in the box, and the listener goes when the page is left', () => {
  const on = new Map();
  const [add, remove] = [document.addEventListener, document.removeEventListener];
  document.addEventListener = (t, fn) => on.set(t, fn);
  document.removeEventListener = (t, fn) => on.get(t) === fn && on.delete(t);
  try {
    const c = createComposer({ A: '/api/chats/c9', id: 'c9', stop() {}, compact() {}, own: () => [] });
    c.paint(idle);
    c.textarea.value = 'look at';
    on.get('chat-attach-path')({ detail: { path: 'src/cart.js' } });
    assert.equal(c.textarea.value, 'look at @src/cart.js ');
    on.get('chat-attach-path')({ detail: {} });
    assert.equal(c.textarea.value, 'look at @src/cart.js ', 'no path: nothing added');
    c.destroy();
    assert.equal(on.has('chat-attach-path'), false);
  } finally {
    [document.addEventListener, document.removeEventListener] = [add, remove];
  }
});

// ---------- the foot: one rounded box, one pill on a phone, the settings sheet ----------
const saidOf = (n) => (n instanceof FakeText ? [n.text] : n.children.flatMap(saidOf));
const classes = (n) => n.className.split(' ');
const claudeChat = { ...idle, tool: 'claude', engine: { id: 'claude', capabilities: { ultracode: true } }, model: 'fable', permissionMode: 'bypassPermissions', ultracode: true, lead: false, choices: { models: ['fable', 'opus'], efforts: ['low', 'high'], modes: ['manual', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] }, usage: { contextPercent: 61 } };

test('the foot is ONE box: the field, then one row with plus, the pill, the chips, the microphone and one Send and one Stop; the queue is its own element outside it', () => {
  const c = createComposer({ A: '/api/chats/f1', id: 'f1', stop() {}, compact() {}, own: () => [] });
  c.paint(claudeChat);
  const box = byClass(c.el, 'chat-box')[0];
  assert.ok(box && classes(box).includes('chat-composer'), 'one box that keeps its old name too');
  assert.equal(byClass(c.el, 'chat-composer').length, 1);
  assert.equal(box.children[0].tag, 'textarea', 'the field on top');
  const row = box.children[1];
  assert.ok(classes(row).includes('chat-box-row'), 'then the row');
  assert.equal(box.children.length, 2, 'nothing else in the box');
  const has = (cls) => byClass(row, cls).length;
  assert.deepEqual([has('chat-plus'), has('chat-setpill'), has('chat-chips'), has('voice-btn'), has('chat-send'), has('chat-stop')], [1, 1, 1, 1, 1, 1]);
  assert.equal(byClass(c.el, 'chat-status').length, 0, 'no status line under the chips');
  assert.ok(c.queueEl && classes(c.queueEl).includes('chat-queue'), 'the queue is exported for the conversation to place');
  assert.equal(byClass(c.el, 'chat-queue').length, 0, 'and not inside the foot');
  assert.equal(byClass(c.el, 'chat-queued').length, 0);
});

test('every control in the row is a real button: the buttons that are round have a true circle (no btn danger on Stop)', () => {
  const c = createComposer({ A: '/api/chats/f2', id: 'f2', stop() {}, compact() {}, own: () => [] });
  c.paint(idle);
  const stop = byClass(c.el, 'chat-stop')[0];
  assert.ok(!classes(stop).includes('danger'), 'Stop is a neutral circle, not the red button');
  assert.ok(classes(stop).includes('icon') && classes(byClass(c.el, 'chat-send')[0]).includes('icon'));
});

test('the pill says what matters in words: the mode always, then the model, then Ultracode and Lead only when on', () => {
  const parts = (v) => pillParts(v).map((p) => p.text).join(' · ');
  assert.equal(parts(claudeChat), 'Bypass · Fable · Ultracode');
  assert.equal(parts({ ...claudeChat, permissionMode: 'manual', ultracode: false, model: 'opus' }), 'Manual · Opus', 'Manual is named too (CHATS-4)');
  assert.equal(parts({ ...claudeChat, permissionMode: 'plan', ultracode: false }), 'Plan · Fable');
  assert.equal(parts({ ...claudeChat, permissionMode: 'acceptEdits', lead: true }), 'Accept edits · Fable · Ultracode · Lead');
  assert.equal(parts({ ...claudeChat, permissionMode: 'manual', ultracode: false, model: null }), 'Manual · Auto model');
  const tone = (v) => pillParts(v)[0].tone;
  assert.deepEqual(['bypassPermissions', 'acceptEdits', 'auto', 'plan'].map((m) => tone({ ...claudeChat, permissionMode: m })), ['danger', 'warn', 'warn', 'plan']);
  // A mode this page does not know (a newer server's) is drawn with the word the server gave, never lost.
  assert.equal(pillParts({ ...claudeChat, permissionMode: 'fortress', ultracode: false })[0].text, 'fortress');
});

test('the pill is painted from the state: its words, its colour, one label for a screen reader', () => {
  const c = createComposer({ A: '/api/chats/f3', id: 'f3', stop() {}, compact() {}, own: () => [] });
  c.paint(claudeChat);
  const pill = byClass(c.el, 'chat-setpill')[0];
  assert.equal(saidOf(pill).join('').replace(/\s+/g, ' ').trim(), 'Bypass · Fable · Ultracode');
  assert.equal(pill.getAttribute('data-tone'), 'danger');
  assert.match(pill.getAttribute('aria-label'), /^This session: Bypass, Fable, Ultracode/);
  c.paint({ ...claudeChat, permissionMode: 'manual', ultracode: false });
  assert.equal(pill.getAttribute('data-tone'), '');
  assert.equal(saidOf(pill).join('').replace(/\s+/g, ' ').trim(), 'Manual · Fable');
});

test('the pill opens the sheet This session: rows of Permission mode, Model, Effort, Ultracode, Lead model and Context with Compact now; a change acts at once', async () => {
  const before = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, o) => {
    calls.push([String(u), o && o.body ? JSON.parse(o.body) : null]);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    let compacted = 0;
    const c = createComposer({ A: '/api/chats/f4', id: 'f4', stop() {}, compact: () => compacted++, own: () => [] });
    c.paint(claudeChat);
    byClass(c.el, 'chat-setpill')[0].fire('click');
    await tick();
    const sheet = byClass(document.body, 'sheet').at(-1);
    const rows = byClass(sheet, 'chat-set-row');
    const label = (r) => saidOf(byClass(r, 'choice-label')[0]).join('');
    assert.match(saidOf(sheet).join(' '), /This session/);
    assert.deepEqual(rows.map(label), ['Permission mode', 'Model', 'Effort', 'Ultracode', 'Lead model', 'Context', 'Compact now']);
    const value = (r) => saidOf(byClass(r, 'chat-set-value')[0] || r).join('');
    assert.equal(value(rows[0]), 'Bypass permissions');
    assert.equal(value(rows[1]), 'Fable');
    assert.equal(value(rows[3]), 'On');
    assert.equal(value(rows[4]), 'Off');
    assert.equal(value(rows[5]), '61% used');
    assert.equal(rows[3].getAttribute('role'), 'switch');
    assert.equal(rows[3].getAttribute('aria-checked'), 'true');
    // Lead model: on at once, with its toast; the row shows the state the chat then reports.
    rows[4].fire('click');
    await tick();
    assert.deepEqual(calls.filter((x) => x[0].endsWith('/settings')).at(-1), ['/api/chats/f4/settings', { lead: true }]);
    c.paint({ ...claudeChat, lead: true });
    assert.equal(value(byClass(sheet, 'chat-set-row')[4]), 'On', 'the open sheet follows the state');
    // Compact now closes the sheet and compacts.
    byClass(sheet, 'chat-set-row')[6].fire('click');
    assert.equal(compacted, 1);
  } finally {
    globalThis.fetch = before;
  }
});

test('the Context sheet: the used part of the model\'s window, and where Claude Code compacts as its own /context says it', async () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // A 1M model on a gateway (no plan to ask): his line of 700000, nothing set, auto-compact off.
  const at = { ...claudeChat, profile: { kind: 'api' }, running: false, usage: { contextUsed: 195300, contextWindow: 1000000, compactWindow: 700000, compactSource: 'env', compactOn: true } };
  const words = async (v) => {
    const c = createComposer({ A: '/api/chats/f5', id: 'f5', stop() {}, compact() {}, own: () => [] });
    c.paint(v);
    byClass(c.el, 'chat-ring')[0].fire('click');
    await tick();
    return byClass(byClass(document.body, 'sheet').at(-1), 'sheet-text').map((n) => saidOf(n).join(''));
  };
  assert.deepEqual(await words(at), ['20% used · 195k of 1.0M tokens.', 'Auto-compact window: 700k tokens. When the context nears the auto-compact window, Claude compacts by itself: it goes on from a summary of the conversation. Compact now to do that at a moment you choose.']);
  assert.equal((await words({ ...at, usage: { ...at.usage, compactWindow: 400000, compactSource: 'experiment' } }))[1].split('. ')[0], 'Auto-compact window: auto (400k tokens)');
  assert.deepEqual(await words({ ...at, usage: { ...at.usage, compactOn: false } }), ['20% used · 195k of 1.0M tokens.', 'Auto-compact window: 700k tokens. Auto-compact is off. Compact now to go on from a summary of the conversation.']);
  assert.equal((await words({ ...at, usage: { contextUsed: 195300, contextWindow: 1000000 } }))[1], 'When the context nears the auto-compact window, Claude compacts by itself: it goes on from a summary of the conversation. Compact now to do that at a moment you choose.', 'not asked yet: no row');
});

test('a phone: /effort opens the model sheet at its Effort step, with Back, the note, the levels and the switches; Back shows the models and the row Effort', async () => {
  const before = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, o) => {
    calls.push([String(u), o && o.body ? JSON.parse(o.body) : null]);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const c = createComposer({ A: '/api/chats/f6', id: 'f6', stop() {}, compact() {}, own: () => [] });
    c.paint({ ...claudeChat, effort: 'high' });
    c.choose('effort', { sheet: true });
    await tick();
    const sheet = byClass(document.body, 'sheet').at(-1);
    const labels = () => byClass(sheet, 'choice').map((r) => saidOf(byClass(r, 'choice-label')[0]).join(''));
    assert.match(saidOf(sheet).join(' '), /Model and effort/);
    assert.equal(saidOf(byClass(sheet, 'chat-menu-back')[0]).join(''), 'Back');
    assert.match(saidOf(byClass(sheet, 'chat-menu-note')[0]).join(''), /^Higher effort gives more thorough answers/);
    assert.deepEqual(labels(), ['Auto', 'Low', 'High', 'Ultracode', 'Lead model']);
    const ultra = byClass(sheet, 'choice')[3];
    assert.deepEqual([ultra.getAttribute('role'), ultra.getAttribute('aria-checked')], ['switch', 'true']);
    ultra.fire('click');
    await tick();
    assert.deepEqual(calls.filter((x) => x[0].endsWith('/settings')).at(-1), ['/api/chats/f6/settings', { ultracode: false }], 'a switch acts at once');
    assert.equal(ultra.getAttribute('aria-checked'), 'false');
    byClass(sheet, 'chat-menu-back')[0].fire('click');
    assert.deepEqual(labels(), ['Auto', 'Fable', 'Opus', 'Effort']);
    const effort = byClass(sheet, 'choice')[3];
    assert.equal(saidOf(byClass(effort, 'chat-set-value')[0]).join(''), 'High', 'the level now at its right');
    effort.fire('click');
    assert.deepEqual(labels(), ['Auto', 'Low', 'High', 'Ultracode', 'Lead model'], 'and the step again');
  } finally {
    globalThis.fetch = before;
  }
});

test('CHATREST-7: under Lead model the sheet shows Use other providers with the chat\'s own ticks, changed there for the next start', async () => {
  const before = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, o) => {
    calls.push([String(u), o && o.body ? JSON.parse(o.body) : null]);
    const body = /\/api\/models\/others/.test(String(u)) ? { providers: [{ name: 'planb', label: 'Plan B', tools: ['claude'], paid: false, limited: null }] } : String(u).endsWith('/settings') ? { restart: true } : {};
    return { ok: true, status: 200, json: async () => body };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  try {
    const c = createComposer({ A: '/api/chats/f7', id: 'f7', stop() {}, compact() {}, own: () => [] });
    c.paint({ ...claudeChat, lead: false, profile: { name: 'plana', label: 'Plan A' }, others: ['planb'] });
    byClass(c.el, 'chat-setpill')[0].fire('click');
    await settle();
    let sheet = byClass(document.body, 'sheet').at(-1);
    assert.doesNotMatch(saidOf(sheet).join(' '), /Use other providers/, 'not while Lead is off');
    c.paint({ ...claudeChat, lead: true, profile: { name: 'plana', label: 'Plan A' }, others: ['planb'] });
    await settle();
    sheet = byClass(document.body, 'sheet').at(-1);
    const all = saidOf(sheet).join(' ');
    assert.match(all, /Use other providers/);
    assert.match(all, /Plan B/);
    assert.ok(calls.some(([u]) => u === '/api/models/others?provider=plana'), 'the providers other than the chat\'s own');
    const find = (n, k) => (n instanceof FakeText ? [] : [...(n.getAttribute('data-key') === k ? [n] : []), ...n.children.flatMap((x) => find(x, k))]);
    const tick = find(sheet, 'tick-planb')[0];
    assert.ok(tick && tick.getAttribute('checked') !== null, 'the chat\'s own tick is shown ticked');
    tick.fire('change', { target: { checked: false } });
    await settle();
    assert.deepEqual(calls.filter((x) => x[0].endsWith('/settings')).at(-1), ['/api/chats/f7/settings', { others: [] }], 'a change is the chat\'s own');
  } finally {
    globalThis.fetch = before;
  }
});

test('CHATREST-7 on a wide screen: with Lead on, + offers Use other providers (opening This session) and the Lead chip names the ticks', async () => {
  const before = globalThis.fetch;
  globalThis.fetch = async (u) => ({ ok: true, status: 200, json: async () => (/\/api\/models\/others/.test(String(u)) ? { providers: [{ name: 'planb', label: 'Plan B', tools: ['claude'], paid: false, limited: null }] } : {}) });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  try {
    const c = createComposer({ A: '/api/chats/f8', id: 'f8', stop() {}, compact() {}, own: () => [] });
    c.paint({ ...claudeChat, lead: true, leadLine: 'Running and recording: Sonnet, low effort', profile: { name: 'plana', label: 'Plan A' }, others: ['planb'] });
    const chip = byClass(c.el, 'chat-lead')[0];
    assert.match(chip.title, /may also hand parts to 1 other provider you ticked/);
    c.plusMenu();
    const item = byClass(document.body, 'chat-menu-item').filter((b) => saidOf(b).join('').includes('Use other providers')).at(-1);
    assert.ok(item, 'the + menu has it while Lead is on');
    assert.match(saidOf(item).join(''), /1 provider ticked/);
    item.fire('click');
    await settle();
    const sheet = byClass(document.body, 'sheet').at(-1);
    assert.match(saidOf(sheet).join(' '), /This session.*Use other providers.*Plan B/);
    c.paint({ ...claudeChat, lead: false, profile: { name: 'plana', label: 'Plan A' }, others: ['planb'] });
    c.plusMenu();
    await settle();
    const menus = byClass(document.body, 'chat-menu');
    assert.ok(!saidOf(menus.at(-1) || document.body).join('').includes('Use other providers') || !menus.length, 'not while Lead is off');
  } finally {
    globalThis.fetch = before;
  }
});

test('the sheet leaves out what the chat cannot do: another tool has no Lead model and no Compact', async () => {
  const c = createComposer({ A: '/api/chats/f5', id: 'f5', stop() {}, compact() {}, own: () => [] });
  c.paint({ ...idle, tool: 'opencode', engine: { id: 'opencode', label: 'OpenCode', capabilities: { compact: false } }, model: 'a/b', usage: { contextPercent: 5 } });
  byClass(c.el, 'chat-setpill')[0].fire('click');
  await new Promise((r) => setTimeout(r, 0));
  const sheet = byClass(document.body, 'sheet').at(-1);
  const labels = byClass(sheet, 'chat-set-row').map((r) => saidOf(byClass(r, 'choice-label')[0]).join(''));
  assert.deepEqual(labels, ['Permission mode', 'Model', 'Effort', 'Context']);
});

test('on a touch screen no word is about a key: Stop and Send say no Esc; with a mouse they do', () => {
  const keep = globalThis.matchMedia;
  try {
    const make = () => {
      const c = createComposer({ A: '/api/chats/f6', id: 'f6', stop() {}, compact() {}, own: () => [] });
      c.paint({ ...claudeChat, running: true, turn: { busy: true }, status: 'working' });
      return [byClass(c.el, 'chat-stop')[0], byClass(c.el, 'chat-send')[0], c.textarea];
    };
    globalThis.matchMedia = () => ({ matches: false });
    let [stop, send, box] = make();
    assert.match(stop.title, /Esc/);
    assert.match(send.title + box.placeholder, /Esc/);
    globalThis.matchMedia = () => ({ matches: true });
    [stop, send, box] = make();
    assert.doesNotMatch(`${stop.title}|${send.title}|${box.placeholder}|${stop.getAttribute('aria-label')}`, /Esc/);
  } finally {
    globalThis.matchMedia = keep;
  }
});

test('a message that went out takes the conversation to its end, a message that failed does not', async () => {
  const before = globalThis.fetch;
  let fail = false;
  globalThis.fetch = async (u) => {
    if (String(u).endsWith('/send') && fail) return { ok: false, status: 500, json: async () => ({ error: 'no' }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  try {
    let ends = 0;
    const c = createComposer({ A: '/api/chats/c8', id: 'c8', stop() {}, compact() {}, own: () => [], sent: () => ends++ });
    c.paint(idle);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    c.textarea.value = 'hello there';
    c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
    await tick();
    await tick();
    assert.equal(ends, 1, 'sent: the page jumps to the end, where the message and the living line are');
    fail = true;
    c.textarea.value = 'again';
    c.textarea.fire('keydown', { key: 'Enter', shiftKey: false });
    await tick();
    await tick();
    assert.equal(ends, 1, 'a failed send moves nothing');
  } finally {
    globalThis.fetch = before;
  }
});

test('CHATDESK2-3 M1: on a narrow phone the pill is never cut: what does not fit folds into +N, all of it in the label and the sheet', () => {
  // The browser's measure, stood in: the pill's words take 6 px a character, the room is `room` px.
  let room = 0;
  const words = (n) => saidOf(n).join('');
  Object.defineProperty(FakeElement.prototype, 'scrollWidth', { configurable: true, get() { return this.className.includes('chat-pill-text') ? words(this).length * 6 : 0; } });
  Object.defineProperty(FakeElement.prototype, 'clientWidth', { configurable: true, get() { return this.className.includes('chat-pill-text') ? Math.min(room, words(this).length * 6) : 0; } });
  try {
    const c = createComposer({ A: '/api/chats/m1', id: 'm1', stop() {}, compact() {}, own: () => [] });
    const pill = byClass(c.el, 'chat-setpill')[0];
    const both = { ...claudeChat, permissionMode: 'manual', model: null, ultracode: true, lead: true };
    const text = () => byClass(pill, 'chat-pill-text')[0];
    for (const [px, said] of [[400, 'Manual · Auto model · Ultracode · Lead'], [220, 'Manual · Auto model · Ultracode · +1'], [161, 'Manual · Auto model · +2'], [100, 'Manual · +3']]) {
      room = px;
      c.paint(both);
      assert.equal(words(text()).replace(/\s+/g, ' ').trim(), said, `${px} px`);
      assert.ok(text().scrollWidth <= text().clientWidth, `${px} px: nothing cut`);
      assert.equal(pill.getAttribute('aria-label'), 'This session: Manual, Auto model, Ultracode, Lead. Change settings', 'all of it for a screen reader');
    }
    room = 0; // the pill not drawn (a wide screen): its words as they are
    c.paint(both);
    assert.equal(words(text()).replace(/\s+/g, ' ').trim(), 'Manual · Auto model · Ultracode · Lead');
  } finally {
    delete FakeElement.prototype.scrollWidth;
    delete FakeElement.prototype.clientWidth;
  }
});

test('helpers in This session: under Lead model, Helpers run on comes above Use other providers with the chat\'s own choice; a change is saved to the chat', async () => {
  const before = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, o) => {
    calls.push([String(u), o && o.body ? JSON.parse(o.body) : null]);
    const body = /\/api\/models\/others/.test(String(u))
      ? { providers: [{ name: 'kimi', label: 'Kimi', tools: ['claude'], paid: false, limited: null }], helpers: [{ name: 'kimi', label: 'Kimi', paid: false, limited: null, can: true, why: null }] }
      : /\/api\/models\/lead/.test(String(u)) ? { can: true, line: 'The lead stays on Plan A. Helpers run on Kimi:\nWriting and reviewing code: claude-opus-5-5, medium effort' }
        : String(u).endsWith('/settings') ? { restart: true } : {};
    return { ok: true, status: 200, json: async () => body };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  try {
    const c = createComposer({ A: '/api/chats/f9', id: 'f9', stop() {}, compact() {}, own: () => [] });
    c.paint({ ...claudeChat, lead: true, profile: { name: 'plana', label: 'Plan A' }, others: [], helpers: { provider: 'kimi' } });
    byClass(c.el, 'chat-setpill')[0].fire('click');
    await settle();
    const sheet = byClass(document.body, 'sheet').at(-1);
    const all = saidOf(sheet).join(' ');
    assert.ok(all.indexOf('Helpers run on') >= 0 && all.indexOf('Helpers run on') < all.indexOf('Use other providers'), all);
    assert.match(all, /The lead stays on Plan A\. Helpers run on Kimi:/, 'the line for the chat\'s own choice');
    const find = (n, k) => (n instanceof FakeText ? [] : [...(n.getAttribute('data-key') === k ? [n] : []), ...n.children.flatMap((x) => find(x, k))]);
    const sel = find(sheet, 'lead-helpers')[0];
    assert.ok(sel, 'the choice');
    sel.fire('change', { target: { value: '' } });
    await settle();
    assert.deepEqual(calls.filter((x) => x[0].endsWith('/settings')).at(-1), ['/api/chats/f9/settings', { helpers: null }], 'a change is the chat\'s own');
  } finally {
    globalThis.fetch = before;
  }
});

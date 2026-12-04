// btnfeel: a press on a button that starts work on the server shows at once that it was taken (pressed and busy), the
// button takes no second press while it works, a wait of more than about 8 seconds says that it still works, and at
// the end the person sees what happened beside the button: the page's own change, a short line, or the failure in one
// sentence (never only in the console). One shared way, in web/lib.js: every listener built with h() follows it.
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

class FakeNode {
  get nextSibling() {
    const p = this.parentNode;
    return p ? p.children[p.children.indexOf(this) + 1] || null : null;
  }
  get previousSibling() {
    const p = this.parentNode;
    return p ? p.children[p.children.indexOf(this) - 1] || null : null;
  }
  before(...nodes) {
    const p = this.parentNode;
    for (const n of nodes) {
      n.remove();
      p.children.splice(p.children.indexOf(this), 0, n);
      n.parentNode = p;
    }
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === ROOT;
  }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  after(...nodes) {
    const p = this.parentNode;
    for (const n of nodes.reverse()) {
      n.remove();
      p.children.splice(p.children.indexOf(this) + 1, 0, n);
      n.parentNode = p;
    }
  }
}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
    this.parentNode = null;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {}, parentNode: null });
    const el = this;
    this.classList = {
      add: (...c) => (el.className = [...new Set([...el.className.split(' ').filter(Boolean), ...c])].join(' ')),
      remove: (...c) => (el.className = el.className.split(' ').filter((x) => x && !c.includes(x)).join(' ')),
      contains: (c) => el.className.split(' ').includes(c),
      toggle: (c, on) => (on ? el.classList.add(c) : el.classList.remove(c)),
    };
  }
  showModal() { this.open = true; }
  close() {
    this.open = false;
    this.listeners.close?.();
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(k, fn) { this.listeners[k] = fn; }
  append(...nodes) {
    for (const n0 of nodes) {
      const n = n0 instanceof FakeNode ? n0 : new FakeText(String(n0));
      n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  replaceChildren(...nodes) {
    for (const c of [...this.children]) c.remove();
    this.append(...nodes);
  }
  set textContent(t) { this.replaceChildren(t); }
  get textContent() { return this.children.map((c) => (c instanceof FakeText ? c.text : c.textContent)).join(''); }
  querySelectorAll(sel) {
    const cls = sel.split(',').map((s) => s.trim());
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c instanceof FakeElement) {
          if (cls.some((s) => (s.startsWith('.') ? c.classList.contains(s.slice(1)) : s === 'button[type=submit]' ? c.tag === 'button' && c.attrs.type === 'submit' : false))) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  contains(n) {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
}
const ROOT = new FakeElement('body');
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), body: ROOT, addEventListener: () => {}, getElementById: () => null, activeElement: null };

globalThis.location = { hash: '', search: '', pathname: '/', protocol: 'http:', host: 'localhost' };
const { h, btn, press, api, STILL_WORKING } = await import('../../web/lib.js');

// The server's answers wait until the test gives them: `later()` is a press's request; ok() and no(err) answer it.
const answers = [];
globalThis.fetch = () => new Promise((give) => answers.push(give));
const later = () => {
  let ok;
  let no;
  const box = new Promise((a, b) => ((ok = a), (no = b)));
  const run = () => {
    const p = api('/api/x', {});
    const give = answers.at(-1);
    box.then(() => give({ ok: true, status: 200, json: async () => ({}) }), (e) => give({ ok: false, status: e.status || 500, json: async () => ({ error: e.message }) }));
    return p;
  };
  const w = { ok, no, run };
  Object.defineProperty(w, 'p', { get: () => run() });
  return w;
};
const settle = () => new Promise((r) => setImmediate(r));
const ev = () => ({ preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } });
// The line stands right before its button, as a Save bar's message does: in a row that wraps it stays with it.
const line = (b) => (b.previousSibling && b.previousSibling.classList && b.previousSibling.classList.contains('press-line') ? b.previousSibling : null);
const placed = (...kids) => {
  const row = h('div.savebar', ...kids);
  ROOT.append(row);
  return row;
};

test('btnfeel: a press is busy at once and takes no second press while it works', async () => {
  const w = later();
  let calls = 0;
  const b = btn('primary', { label: 'Save', onclick: () => (calls++, w.p) });
  placed(b);
  b.listeners.click(ev());
  assert.equal(calls, 1);
  assert.ok(b.classList.contains('busy'), 'busy at once');
  assert.equal(b.getAttribute('aria-busy'), 'true');
  const second = ev();
  b.listeners.click(second);
  assert.equal(calls, 1, 'the second press does nothing');
  assert.ok(second.prevented, 'a second press is taken, not passed on (a form is not sent twice)');
  w.ok();
  await settle();
  assert.ok(!b.classList.contains('busy'), 'not busy at the end');
  assert.equal(b.getAttribute('aria-busy'), null);
  b.listeners.click(ev());
  assert.equal(calls, 2, 'pressed again once it is done');
});

test('btnfeel: a quiet press (no work that lasts) shows nothing', () => {
  const b = btn('secondary', { label: 'Open', onclick: () => 1 });
  placed(b);
  b.listeners.click(ev());
  assert.ok(!b.classList.contains('busy'));
  assert.equal(line(b), null);
});

test('btnfeel: the line at the end says what happened, beside the button', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const w = later();
    const b = btn('primary', { label: 'Save', press: { done: 'Saved.' }, onclick: () => w.p });
    placed(b);
    b.listeners.click(ev());
    w.ok();
    await settle();
    assert.equal(line(b).textContent, 'Saved.');
    assert.equal(line(b).getAttribute('role'), 'status');
    mock.timers.tick(4000);
    assert.equal(line(b), null, 'a done line goes after a moment');
  } finally {
    mock.timers.reset();
  }
});

test('btnfeel: a failure is one sentence beside the button, and goes at the next press', async () => {
  const w = later();
  let n = 0;
  const b = btn('primary', { label: 'Start', onclick: () => (n++ ? Promise.resolve() : w.p.catch((x) => Promise.reject(x))) });
  placed(b);
  b.listeners.click(ev());
  const err = Object.assign(new Error('The computer did not answer.'), { status: 502 });
  w.no(err);
  await settle();
  assert.equal(line(b).textContent, 'The computer did not answer.');
  assert.equal(line(b).getAttribute('role'), 'alert');
  assert.ok(line(b).classList.contains('error'));
  assert.ok(!b.classList.contains('busy'));
  b.listeners.click(ev());
  assert.equal(line(b), null, 'the old failure goes when he tries again');
});

test('btnfeel: a wait of more than 8 seconds says that it still works', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const w = later();
    const b = btn('primary', { label: 'Update', onclick: () => w.p });
    placed(b);
    b.listeners.click(ev());
    mock.timers.tick(7000);
    assert.equal(line(b), null, 'nothing extra for a short wait');
    mock.timers.tick(1500);
    assert.equal(line(b).textContent, STILL_WORKING);
    w.ok();
    await settle();
    assert.equal(line(b), null, 'the still-working line goes at the end');
  } finally {
    mock.timers.reset();
  }
});

test('btnfeel: busy words show after a moment; a form marks its submit button', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const w = later();
    const go = h('button.btn.primary', { type: 'submit' }, 'Add');
    const form = h('form', { press: { busy: 'Adding…' }, onsubmit: (e) => (e.preventDefault(), w.p) }, go);
    ROOT.append(form);
    form.listeners.submit(ev());
    assert.ok(go.classList.contains('busy'), 'the submit button is the busy one');
    mock.timers.tick(1200);
    assert.equal(line(go).textContent, 'Adding…');
    const again = ev();
    form.listeners.submit(again);
    assert.ok(again.prevented, 'a second submit is stopped');
    w.ok();
    await settle();
    assert.ok(!go.classList.contains('busy'));
  } finally {
    mock.timers.reset();
  }
});

test('btnfeel: a button that opens a menu and press: false stay quiet', () => {
  const w = later();
  const menu = h('button.btn', { type: 'button', 'aria-haspopup': 'menu', onclick: () => w.p }, 'Mode');
  const off = btn('secondary', { label: 'Stop', press: false, onclick: () => w.p });
  placed(menu, off);
  for (const b of [menu, off]) {
    b.listeners.click(ev());
    assert.ok(!b.classList.contains('busy'));
    assert.equal(b.getAttribute('press'), null, 'press is not an attribute');
  }
  let n = 0;
  const again = h('button.btn', { type: 'button', 'aria-haspopup': 'menu', onclick: () => (n++, w.p) }, 'Mode');
  again.listeners.click(ev());
  again.listeners.click(ev());
  assert.equal(n, 2, 'a second press of a menu button still closes its menu');
});

test('btnfeel: press() is the same way for a listener added by hand', async () => {
  const w = later();
  const b = h('button.btn.primary', { type: 'button' }, 'Test and save');
  placed(b);
  b.addEventListener('click', press(b, () => w.p));
  b.listeners.click(ev());
  assert.ok(b.classList.contains('busy'));
  w.ok();
  await settle();
  assert.ok(!b.classList.contains('busy'));
});

test('btnfeel: a press that waits for the person (an edit in place) is not busy and takes the next press', async () => {
  let typed;
  let n = 0;
  const b = btn('secondary', { label: 'Rename', onclick: () => (n++, new Promise((r) => (typed = r))) });
  placed(b);
  b.listeners.click(ev());
  assert.ok(!b.classList.contains('busy'), 'nothing is asked of the server yet');
  b.listeners.click(ev());
  assert.equal(n, 2, 'a second press still works');
  typed();
  await settle();
});

test('btnfeel: a press whose request starts later shows busy from that moment', async () => {
  const w = later();
  let go;
  const b = btn('primary', { label: 'Send', onclick: async () => {
    await new Promise((r) => (go = r));
    await w.run();
  } });
  placed(b);
  b.listeners.click(ev());
  assert.ok(!b.classList.contains('busy'));
  go();
  await settle();
  assert.ok(b.classList.contains('busy'), 'busy once its request runs');
  w.ok();
  await settle();
  assert.ok(!b.classList.contains('busy'));
});

test('btnfeel: a read the page makes beside a waiting press (a poll) does not make that button busy', async () => {
  let typed;
  const b = btn('secondary', { label: 'Rename', onclick: () => new Promise((r) => (typed = r)) });
  placed(b);
  b.listeners.click(ev());
  const poll = api('/api/sessions');
  assert.ok(!b.classList.contains('busy'));
  answers.at(-1)({ ok: true, status: 200, json: async () => ({}) });
  await poll;
  typed();
  await settle();
});

test('btnfeel: the line stands right before its own button, not after it next to the next one', async () => {
  const w = later();
  const a = btn('secondary', { label: 'Send a test', onclick: () => w.p });
  const b = btn('primary', { label: 'Save', onclick: () => 1 });
  const row = placed(a, b);
  a.listeners.click(ev());
  w.no(Object.assign(new Error('No phone is set up.'), { status: 400 }));
  await settle();
  assert.equal(row.children.indexOf(line(a)), row.children.indexOf(a) - 1);
  assert.equal(line(b), null);
});

test('btnfeel: a page that catches the failure and says it in an error toast has it beside the button instead', async () => {
  const { toast } = await import('../../web/lib.js');
  const w = later();
  const b = btn('secondary', { label: 'Send a test', press: { done: 'Sent.' }, onclick: async () => {
    try {
      await w.run();
    } catch (e) {
      toast(e, { kind: 'error' });
    }
  } });
  placed(b);
  b.listeners.click(ev());
  w.no(Object.assign(new Error('No phone is set up yet.'), { status: 400 }));
  await settle();
  assert.equal(line(b).textContent, 'No phone is set up yet.');
  assert.ok(line(b).classList.contains('error'), 'the failure, not the done line');
  const toasts = ROOT.children.filter((n) => n.className === 'toasts');
  assert.ok(!toasts.length || !toasts[0].children.length, 'no second copy at the bottom');
});

test('btnfeel: a press that opens a sheet whose own content asks the server leaves the button quiet', async () => {
  const { openSheet, closeSheet } = await import('../../web/lib.js');
  const b = btn('primary', { label: 'Update the map', onclick: () => {
    openSheet({ title: 'Update the map' }, () => {
      api('/api/workspace/map', { dryRun: true }).catch(() => {});
      return h('p', 'Looking at every repository…');
    });
  } });
  placed(b);
  b.listeners.click(ev());
  assert.ok(!b.classList.contains('busy'), 'the sheet shows its own progress');
  answers.at(-1)({ ok: true, status: 200, json: async () => ({}) });
  await settle();
  closeSheet();
});

test('btnfeel: an error toast during a press whose button has no place for a line is still shown', async () => {
  const { toast } = await import('../../web/lib.js');
  const w = later();
  const b = btn('secondary', { label: 'Check', onclick: async () => {
    try {
      await w.run();
    } catch (e) {
      toast(e, { kind: 'error' });
    }
  } });
  b.before = undefined; // a host without before(): no line can stand there
  placed(b);
  b.listeners.click(ev());
  w.no(Object.assign(new Error('Nothing answered.'), { status: 502 }));
  await settle();
  const said = ROOT.children.filter((n) => n.className === 'toasts').flatMap((t) => t.children).map((t) => t.textContent);
  assert.ok(said.includes('Nothing answered.'), `said: ${JSON.stringify(said)}`);
});

test('btnfeel: a press whose page says its own steps (lines: false) is busy and single, with none of the rule\'s lines', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const w = later();
    let job;
    let n = 0;
    const b = btn('primary', { label: 'Check and add', press: { lines: false }, onclick: async () => {
      n++;
      await w.run();
      await new Promise((r) => (job = r)); // the page follows its job after the request: its own steps
    } });
    placed(b);
    b.listeners.click(ev());
    assert.ok(b.classList.contains('busy'), 'busy at once');
    mock.timers.tick(9000);
    assert.equal(line(b), null, 'no "Still working" line beside the page\'s own words');
    w.ok();
    mock.timers.reset();
    await settle();
    assert.ok(b.classList.contains('busy'), 'still busy while the page follows its job');
    b.listeners.click(ev());
    assert.equal(n, 1, 'no second press while the job goes on');
    job();
    await settle();
    assert.ok(!b.classList.contains('busy'));
    assert.equal(line(b), null, 'no done line: the page says the end');
  } finally {
    mock.timers.reset();
  }
});

test('btnfeel: with lines: false a failure the page says in a toast stays its toast, not a line', async () => {
  const { toast } = await import('../../web/lib.js');
  const w = later();
  const b = btn('primary', { label: 'Add gateway', press: { lines: false }, onclick: async () => {
    try {
      await w.run();
    } catch (e) {
      toast(e, { kind: 'error' });
    }
  } });
  placed(b);
  b.listeners.click(ev());
  w.no(Object.assign(new Error('It did not start on the computer.'), { status: 400 }));
  await settle();
  assert.equal(line(b), null);
  const said = ROOT.children.filter((n) => n.className === 'toasts').flatMap((t) => t.children).map((t) => t.textContent);
  assert.ok(said.includes('It did not start on the computer.'), `said: ${JSON.stringify(said)}`);
});

test('btnfeel: a button the page marks during the press as showing its own steps (ownSteps) gets no line', async () => {
  const { ownSteps } = await import('../../web/lib.js');
  mock.timers.enable({ apis: ['setTimeout'] });
  let b;
  try {
    const w = later();
    b = btn('secondary', { label: 'Update', onclick: async () => {
      ownSteps(b); // the gateway page's steps go beside it (web/gatewayacts.js placeBeside)
      await w.run();
    } });
    placed(b);
    b.listeners.click(ev());
    assert.ok(b.classList.contains('busy'));
    mock.timers.tick(9000);
    assert.equal(line(b), null);
    w.ok();
  } finally {
    mock.timers.reset();
  }
  await settle();
  assert.ok(!b.classList.contains('busy'));
});

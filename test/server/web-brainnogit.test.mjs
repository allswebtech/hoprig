// The AI brain without GitHub, in the page: the brain row has a way without a GitHub sign-in (PROJECTS-31), set-up's
// sheet says in one sentence what gives the brain its history and opens the name-and-e-mail form, and never says
// "These will be created" over what was made (PROJECTS-3); that form shows each fault under its field and clears the
// old one on every press (PROJECTS-30); Git and GitHub says nothing more while another computer does not answer
// (COMPUTERS-5, COMPUTERS-29: its Setup tab says it once).
import assert from 'node:assert/strict';
import test from 'node:test';

// A small stand-in for the browser DOM: what the page modules touch.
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
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {}, isConnected: true });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(k, fn) {
    this.listeners[k] = fn;
  }
  append(...nodes) {
    for (const n of nodes) {
      const c = n instanceof FakeNode ? n : new FakeText(String(n));
      c.parentElement = this;
      this.children.push(c);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  get classList() {
    return { add() {}, remove() {}, toggle() {} };
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    if (this.listeners.close) this.listeners.close();
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  remove() {}
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
document.body = document.createElement('body');

const answers = [];
const sent = [];
globalThis.fetch = async (u, o = {}) => {
  sent.push([u, o.body ? JSON.parse(o.body) : undefined]);
  const a = answers.shift() || { status: 200, body: {} };
  return { ok: a.status < 400, status: a.status, json: async () => a.body };
};
const texts = (n) => (n instanceof FakeText ? [n.text] : (n.children || []).flatMap(texts));
const all = (n) => [n, ...(n.children || []).flatMap(all)];
const tick = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const sheetOpen = () => document.body.children.find((n) => n.tag === 'dialog' && n.open);
const errorsUnder = (label) => label.children.filter((c) => /form-error/.test(c.className)).map((c) => c.textContent || '');

const gs = await import('../../web/gitsetup.js');
const brainPage = await import('../../web/brain.js');
const setUp = { git: true, identity: { set: true, name: 'Sam', email: 'sam@example.invalid' }, gh: { installed: true, signedIn: false, account: null }, brain: { exists: true, git: true, remote: null } };

test('PROJECTS-31: without GitHub the brain row has its own button: Put it in git, then the address of any git server', () => {
  const notInGit = { ...setUp, brain: { exists: true, git: false, remote: null } };
  assert.deepEqual(gs.rowAction(gs.gitRows(notInGit)[2], notInGit), { kind: 'history', label: 'Put it in git' });
  assert.match(gs.gitRows(notInGit)[2].text, /no git server needed/);
  assert.deepEqual(gs.rowAction(gs.gitRows(setUp)[2], setUp), { kind: 'server', label: 'Give its address' });
  assert.match(gs.gitRows(setUp)[2].text, /or give the address of your own git server/);
  // Signed in to GitHub: Keep on GitHub, as before.
  const signed = { ...notInGit, gh: { installed: true, signedIn: true, account: 'sam' } };
  assert.deepEqual(gs.rowAction(gs.gitRows(signed)[2], signed), { kind: 'keep', label: 'Keep on GitHub' });
  // No name and e-mail yet: saving them puts the brain in git by itself, so that is what the row says.
  const noName = { ...notInGit, identity: { set: false, name: '', email: '' } };
  assert.equal(gs.rowAction(gs.gitRows(noName)[2], noName), null);
  assert.equal(gs.gitRows(noName)[2].text, 'The AI brain is not in git yet: it goes there by itself once your name and e-mail are set');
  // The name and e-mail saved: the toast says what became of the brain.
  assert.equal(gs.savedWords({ name: 'Sam', email: 'sam@example.invalid' }), 'Saved');
  assert.equal(gs.savedWords({ name: 'Sam', email: 'sam@example.invalid', brain: { done: true } }), 'Saved. The AI brain is in git now, with its first save.');
});

test('PROJECTS-31: the address sheet sends only the address, and says a wrong one under its field', async () => {
  answers.push({ status: 400, body: { error: 'that is not a git address: give one such as https://git.example.com/you/ai_brain.git', field: 'url' } });
  const p = gs.serverSheet();
  const sheet = sheetOpen();
  const form = all(sheet).find((n) => n.tag === 'form');
  all(form).find((n) => n.tag === 'input').value = 'not an address';
  await form.listeners.submit({ preventDefault() {} });
  assert.deepEqual(sent.at(-1), ['/api/workspace/git/brain', { url: 'not an address' }]);
  const label = form.children.find((n) => n.tag === 'label');
  assert.deepEqual(errorsUnder(label), ['That is not a git address: give one such as https://git.example.com/you/ai_brain.git.']);
  sheet.close();
  assert.equal(await p, false);
});

test('PROJECTS-30: the name-and-e-mail form says each fault under its field and clears the old one on every press', async () => {
  answers.push({ status: 400, body: { error: 'type your name', field: 'name' } }, { status: 400, body: { error: 'that is not an e-mail address: type one such as you@example.com', field: 'email' } });
  const p = gs.identitySheet({});
  const sheet = sheetOpen();
  const form = all(sheet).find((n) => n.tag === 'form');
  assert.ok('novalidate' in form.attrs, 'the browser\'s own bubble never stops the press and leaves an old line standing');
  const [nameRow, emailRow] = form.children.filter((n) => n.tag === 'label');
  await form.listeners.submit({ preventDefault() {} });
  assert.deepEqual([errorsUnder(nameRow), errorsUnder(emailRow)], [['Type your name.'], ['']]);
  await form.listeners.submit({ preventDefault() {} });
  assert.deepEqual([errorsUnder(nameRow), errorsUnder(emailRow)], [[''], ['That is not an e-mail address: type one such as you@example.com.']]);
  sheet.close();
  assert.equal(await p, false);
});

test('PROJECTS-3: set-up without a name and e-mail: one sentence and the button to the form, no terminal command; the list says it was made', async () => {
  const did = [{ path: '~/Workspace', what: 'the workspace folder' }, { path: '~/Workspace/ai_brain', what: 'the AI brain' }];
  const why = 'git does not know your name and e-mail yet: set them (git config --global user.name / user.email), then: git -C /home/sam/Workspace/ai_brain init -b main';
  answers.push({ status: 200, body: { dir: '/home/sam/Workspace', dryRun: true, did, left: [], status: { short: '~/Workspace' }, git: null } },
    { status: 200, body: { dir: '/home/sam/Workspace', dryRun: false, did, left: [], git: { done: false, needsIdentity: true, steps: 'git -C /home/sam/Workspace/ai_brain init -b main', why } } });
  const p = brainPage.setUpWorkspace();
  await tick();
  const sheet = sheetOpen();
  assert.match(texts(sheet).join('|'), /These will be created:/, 'before the press it says what will be');
  all(sheet).find((n) => n.tag === 'button' && texts(n).includes('Create them')).listeners.click();
  await tick();
  const words = texts(sheet).join('|');
  assert.doesNotMatch(words, /These will be created/);
  assert.match(words, /Created 2 things:/);
  assert.doesNotMatch(words, /git -C|git config|\/home\//, 'no terminal command and no full path in the page');
  assert.match(words, /The AI brain gets its history \(git\) once git knows your name and e-mail/);
  assert.ok(all(sheet).some((n) => n.tag === 'button' && texts(n).includes('Set your name and e-mail')), 'the button to the form');
  sheet.close();
  await p;
});

test('COMPUTERS-5, COMPUTERS-29: Git and GitHub says nothing more while another computer does not answer', async () => {
  for (const code of ['offline', 'computer-not-allowed']) {
    answers.push({ status: code === 'offline' ? 502 : 403, body: { error: 'Pc-b is offline or its dashboard is not running.', code, machine: 'Pc-b' } });
    const el = gs.gitPanel();
    await tick();
    assert.equal(el.style.display, 'none', code);
    assert.doesNotMatch(texts(el).join('|'), /Could not look/, code);
  }
  // Any other fault of this computer's own answer is still said in the part.
  answers.push({ status: 500, body: { error: 'git could not be read' } });
  const el = gs.gitPanel();
  await tick();
  assert.notEqual(el.style.display, 'none');
  assert.match(texts(el).join('|'), /Could not look: git could not be read/);
});

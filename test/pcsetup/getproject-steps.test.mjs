// Get an existing project and New project as steps a person can trust (web/projects.js), on the page's stand-in DOM:
// a folder path is refused at step Name with the way that works (PROJECTS-9); a project that is here already is said
// at step Check, with Open the project and no download (PROJECTS-12); an address from the map opens on step Check
// (PROJECTS-44); each step is an entry of the browser's history and a reload keeps it, with what was typed (PROJECTS-32).
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/get-project', search: '', pathname: '/', protocol: 'http:', host: 'localhost', origin: 'http://localhost', href: '' };
globalThis.window.dispatchEvent ||= () => true;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
// The browser's history: each pushState is a step a person can go Back to; state is what that entry keeps.
globalThis.history = {
  state: null, pushed: [],
  pushState(s, _t, u) {
    this.state = s;
    this.pushed.push(u);
    location.hash = u;
  },
  replaceState(s, _t, u) {
    this.state = s;
    if (u) location.hash = u;
  },
  back() {},
};
const PROJECTS = { projectsDir: '/h/p', home: '/h', places: [{ id: '', dir: '/h/p' }], workspaces: [], repos: [{ id: 'tools', rel: 'tools', place: '', dir: '/h/p/tools', ok: true, branch: 'main', changes: 0, ahead: 0, behind: 0, upstream: true, installs: [] }] };
const PREVIEW = { dir: '/h/p/shop', home: '/h', template: 'built-in', files: ['AGENTS.md'], github: { signedIn: false }, exists: false };
const sent = [];
globalThis.fetch = async (u, o = {}) => {
  const s = String(u);
  if (o.method === 'POST') sent.push(s);
  const data = s.includes('/api/pcsetup/github') ? { signedIn: false, repos: [] } : s.includes('/project/preview') ? PREVIEW : s.includes('/api/pcsetup/projects') ? PROJECTS : {};
  return { status: 200, ok: true, json: async () => data };
};
await import('../../web/projects.js');
const { pageById } = await import('../../web/registry.js');
const all = (n, ok) => (n.children ? [...(ok(n) ? [n] : []), ...n.children.flatMap((c) => all(c, ok))] : []);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};
const open = async (id, { sub = '', query = new URLSearchParams() } = {}) => {
  let body = null;
  pageById(id).render({ frame: (o) => (body = o.body[o.body.length - 1]), sub, query });
  await settle();
  return body;
};
// The page sets a field's error as textContent (no child nodes in the stand-in DOM): both are read.
const words = (n) => `${texts(n).join(' ')} ${all(n, (x) => typeof x.textContent === 'string').map((x) => x.textContent).join(' ')}`;
const buttons = (n) => all(n, (x) => x.tag === 'button' || (x.tag === 'a' && /btn/.test(x.className)));
const named = (n, re) => buttons(n).filter((b) => re.test(texts(b).join('').trim()));
const field = (n) => all(n, (x) => x.tag === 'input')[0];
const submit = async (n) => {
  all(n, (x) => x.tag === 'form')[0].listeners.submit({ preventDefault() {} });
  await settle();
};

test('PROJECTS-9: a folder path is refused at step Name, with the way that works for it', async () => {
  for (const v of ['/home/me/remotes/nothere.git', '~/code/blog', './blog', 'C:\\code\\blog']) {
    history.state = null;
    const box = await open('get-project');
    field(box).value = v;
    await submit(box);
    assert.equal(named(box, /^Get it$/).length, 0, `${v}: no step Check`);
    assert.match(words(box), /A folder on this computer cannot be got: use its address on GitHub or another git server\./, v);
    assert.match(words(box), /Projects found on this computer/, v);
  }
});

test('PROJECTS-12: a project that is here already is said at step Check, with Open the project and no download', async () => {
  history.state = null;
  const box = await open('get-project');
  field(box).value = 'https://git.example.test/demo/tools.git';
  await submit(box);
  const t = words(box);
  assert.doesNotMatch(t, /It downloads/);
  assert.match(t, /A project called tools is on this computer already, in\s+~\/p\/tools\./);
  const openIt = named(box, /^Open the project$/);
  assert.equal(openIt.length, 1);
  assert.equal(openIt[0].attrs.href, '#/workspace/project/tools');
  assert.match(openIt[0].className, /primary/, 'the main button');
  assert.equal(named(box, /^Get it$/).length, 0, 'no download step');
});

test('PROJECTS-44: an address from the map opens on step Check at once', async () => {
  history.state = null;
  const box = await open('get-project', { sub: encodeURIComponent('https://git.example.test/demo/shop.git') });
  assert.equal(named(box, /^Get it$/).length, 1, 'one press: Get it');
  assert.equal(named(box, /^Next$/).length, 0, 'no typing step');
  assert.match(words(box), /It downloads\s+https:\/\/git\.example\.test\/demo\/shop\.git/);
});

test('PROJECTS-32: Get step Check is an entry of the history, and step Name keeps what was typed', async () => {
  history.state = null;
  history.pushed = [];
  location.hash = '#/get-project';
  const box = await open('get-project');
  field(box).value = 'me/shop';
  await submit(box);
  assert.deepEqual(history.pushed, [`#/get-project/${encodeURIComponent('me/shop')}`], 'Next is a step of the history: Back comes to step Name');
  // The browser's Back: step Name's entry is drawn again, with what was typed there.
  history.state = { get: 'me/shop' };
  const again = await open('get-project');
  assert.equal(field(again).value, 'me/shop');
});

test('PROJECTS-32: New project step Check is an entry of the history, and a reload of it keeps the step and the name', async () => {
  history.state = null;
  history.pushed = [];
  location.hash = '#/new-project';
  const box = await open('new-project');
  field(box).value = 'shop';
  await submit(box);
  assert.match(words(box), /What it creates/);
  assert.deepEqual(history.pushed, ['#/new-project?step=check']);
  assert.equal(history.state.np.name, 'shop', 'the entry keeps what was typed');
  // A reload on step Check: the same step, with the name.
  const reloaded = await open('new-project', { query: new URLSearchParams('step=check') });
  assert.match(words(reloaded), /What it creates/);
  assert.match(words(reloaded), /A folder shop with/);
  // Back on step Name (the browser's Back changes the address to step Name's): the name typed is in the field.
  location.hash = '#/new-project';
  history.state = { np: { name: 'shop', brief: '' } };
  const back = await open('new-project');
  assert.equal(field(back).value, 'shop');
});

test('PROJECTS-5: a name or e-mail for git left empty or wrong is said under its field, the step kept, nothing sent', async () => {
  history.state = null;
  PREVIEW.askIdentity = true;
  try {
    const box = await open('new-project');
    field(box).value = 'shop';
    await submit(box);
    const [name, email] = all(box, (x) => x.tag === 'input' && /name|email/.test(x.attrs.autocomplete || ''));
    const create = () => named(box, /^Create project$/)[0];
    sent.length = 0;
    create().listeners.click({});
    await settle();
    assert.deepEqual(sent, [], 'nothing is sent');
    assert.match(words(box), /What it creates/, 'the step stays');
    assert.match(words(box), /Type your name for commits \(one line\)\./);
    assert.equal(name.attrs['aria-invalid'], 'true');
    name.value = 'Alex Doe';
    name.listeners.input({ target: name });
    email.value = 'not-an-address';
    email.listeners.input({ target: email });
    create().listeners.click({});
    await settle();
    assert.deepEqual(sent, []);
    assert.match(words(box), /Type an e-mail address such as you@example\.com\./);
    assert.equal(email.attrs['aria-invalid'], 'true');
    assert.equal(name.value, 'Alex Doe', 'what was typed stays');
  } finally {
    delete PREVIEW.askIdentity;
  }
});

test('PROJECTS-5: the page checks the name and e-mail by the server\'s own rule', async () => {
  const { identityProblems } = await import('../../web/projects.js');
  const { pageIdentity } = await import('../../src/pcsetup/project.mjs');
  const cases = [['', ''], ['Alex Doe', ''], ['Alex Doe', 'alex@example.com'], ['  Alex  ', ' a@b '], ['two\nlines', 'a@b'], ['Alex', 'no-at-sign'], ['Alex', 'a b@c'], ['x'.repeat(201), 'a@b'], ['Alex', '<a@b>']];
  for (const [n, e] of cases) {
    const page = identityProblems(n, e);
    const server = pageIdentity(n, e);
    assert.equal(page.name || page.email || '', server.error || '', JSON.stringify([n, e]));
  }
});

// The forms of Computers → Add a computer (web/computers.js, web/sshkey.js, web/joinlink.js) driven in the page
// tests' stand-in DOM (test/chat/fakedom.mjs) against a stand-in dashboard: each test is named by the finding of the
// walk of 2 Dec 2026 it pins. The 393 px look is in the pictures of the round; here the behaviour it rests on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FakeElement, texts } from '../chat/fakedom.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const src = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');

// A sheet is a <dialog>: opened and closed as a browser does, its close reported to its listener.
FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.close = function close() {
  this.open = false;
  if (this.listeners.close) this.listeners.close({ target: this });
};
const store = new Map();
globalThis.sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/computers/add', search: '', pathname: '/', protocol: 'http:', hostname: 'localhost', host: 'localhost', origin: 'http://localhost', replace() {} };
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => {
  const t = realTimeout(fn, ms, ...a);
  t.unref?.();
  return t;
};

// The dashboard: answers[`METHOD /path`] is a value or a function of the body; { __status, ...} is a refusal.
let answers = {};
let calls = [];
globalThis.fetch = async (u, o = {}) => {
  const method = o.method || 'GET';
  const body = o.body ? JSON.parse(o.body) : undefined;
  calls.push({ method, u, body });
  let a = answers[`${method} ${u}`] ?? answers[`${method} ${u.split('?')[0]}`];
  if (typeof a === 'function') a = await a(body, u);
  if (a === undefined) return { ok: false, status: 404, json: async () => ({ error: 'not here' }) };
  if (a.__status) {
    const { __status, ...rest } = a;
    return { ok: false, status: __status, json: async () => rest };
  }
  return { ok: true, status: 200, json: async () => a };
};

const { pageById } = await import('../../web/registry.js');
const { computerRow, MAIN_MAY } = await import('../../web/computers.js');
const { byKey } = await import('../../web/sshkey.js');
const { byCode, joinOther, mainLinkCard } = await import('../../web/joinlink.js');
const { fill, h } = await import('../../web/lib.js');

const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const text = (n) => texts(n).join('').replace(/\s+/g, ' ');
const settle = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
const button = (root, label) => all(root).find((e) => e.tag === 'button' && text(e).trim() === label) || null;
const press = (el) => el.listeners.click({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} });
const submit = (form) => form.listeners.submit({ preventDefault() {} });
const sheet = () => document.body.children.find((c) => c.tag === 'dialog' && c.open) || null;
const posts = (p) => calls.filter((c) => c.method === 'POST' && c.u.split('?')[0] === p);

/** Add a computer, drawn into the page; `way` picks its first question's answer. */
function openAdd(way = null) {
  let parts = null;
  const stop = pageById('computers').render({ frame: (f) => { parts = f; }, sub: 'add', query: new URLSearchParams() });
  const root = h('main');
  fill(root, parts.body);
  document.body.append(root);
  if (way) all(root).find((e) => e.tag === 'input' && e.attrs.type === 'radio' && e.value === way).listeners.change();
  return { root, stop };
}
/** Add by SSH name: types `target` and presses Add. */
async function addBySsh(target) {
  const page = openAdd('ssh');
  const input = all(page.root).find((e) => e.attrs['aria-label'] === 'SSH address');
  input.value = target;
  submit(input.parentNode);
  await settle();
  return page;
}
const NOT_INSTALLED = { __status: 422, error: 'nohop has no Hoprig (or the hoprig command is not on its PATH).', code: 'not-installed', installCommand: 'curl -fsSL https://example.com/install.sh | sh', canInstall: true };
const reset = (a = {}) => {
  answers = { 'GET /api/joins': { joined: [] }, 'GET /api/tokens': { tokens: [] }, ...a };
  calls = [];
  store.clear();
  for (const c of [...document.body.children]) if (c.tag === 'dialog' && c.open) c.close();
};

test('a pairing by its address that worked says the computer is added, not an error', async () => {
  reset({ 'POST /api/machines/url': { machine: { name: 'alpha', label: 'alpha' }, hint: null } });
  const { root, stop } = openAdd('url');
  const inputs = all(root).filter((e) => e.tag === 'input');
  inputs.find((e) => e.attrs.type === 'url').value = 'http://alpha.example:8080';
  inputs.find((e) => e.attrs.placeholder === 'K7QM-4XP2').value = 'K7QM-4XP2';
  submit(all(root).find((e) => e.tag === 'form'));
  await settle();
  assert.equal(posts('/api/machines/url').length, 1, 'it asked to pair once');
  assert.match(text(root), /alpha is added/);
  assert.doesNotMatch(text(root), /not defined/);
  stop();
});

test('COMPUTERS-32: Install it there for me asks first, naming the computer, and only Install on it runs it', async () => {
  reset({ 'POST /api/machines/ssh': NOT_INSTALLED, 'POST /api/machines/install': { ok: true }, 'GET /api/machines/install': { running: false, lines: [], next: 0, result: { ok: false, code: 3 } } });
  const { root, stop } = await addBySsh('nohop');
  press(button(root, 'Install it there for me'));
  await settle();
  assert.ok(sheet(), 'a sheet asks first');
  assert.match(text(sheet()), /Install Hoprig on nohop\?/);
  assert.equal(posts('/api/machines/install').length, 0, 'nothing runs there before the answer');
  press(button(sheet(), 'Cancel'));
  await settle();
  assert.equal(posts('/api/machines/install').length, 0, 'Cancel runs nothing');
  press(button(root, 'Install it there for me'));
  await settle();
  press(button(sheet(), 'Install on nohop'));
  await settle();
  assert.deepEqual(posts('/api/machines/install').map((c) => c.body), [{ target: 'nohop', confirm: 'nohop' }]);
  stop();
});

test('MACHINESREST-8: after Install it there for me, the to-do list stays in sight and the output folds under Show what it did', async () => {
  const LINES = [
    'Hoprig: setting up this computer. It takes a few minutes.',
    '  ✓ Node.js 26.14.0',
    '  Hoprig is ready.',
    '  Password, if asked: in ~/.config/hoprig/dashboard-password.txt',
    '',
    '  Still yours to do:',
    '    · Your name and e-mail for commits: On the dashboard: Home → Get started → Set up git and GitHub. Or only here, on this computer: git config --global user.name "Your Name"',
    '    · Sign in to Claude Code: On the dashboard: Home → Get started → Sign in to Claude. Or only here, on this computer: run claude, then type /login',
  ];
  reset({
    'POST /api/machines/ssh': (b) => (posts('/api/machines/install').length ? { machine: { name: 'pcc', label: 'pcc' } } : NOT_INSTALLED),
    'POST /api/machines/install': { started: true, target: 'pcc' },
    'GET /api/machines/install': { running: false, lines: LINES, next: LINES.length, result: { ok: true, code: 0 } },
  });
  const { root, stop } = await addBySsh('pcc');
  press(button(root, 'Install it there for me'));
  await settle();
  press(button(sheet(), 'Install on pcc'));
  await settle(30);
  const said = text(root);
  assert.match(said, /pcc is added\./);
  assert.match(said, /Still yours to do on pcc:/);
  const todo = all(root).find((e) => e.tag === 'ul' && e.className.split(' ').includes('cp-todo'));
  assert.deepEqual(todo.children.map(text), ['Your name and e-mail for commits', 'Sign in to Claude Code']);
  assert.match(said, /A session on pcc needs Claude Code signed in there first: its Health shows how\./);
  const health = all(root).find((e) => e.tag === 'a' && e.attrs.href === '#/m/pcc/computer/health');
  assert.ok(health && text(health) === 'Health of pcc', 'a way to its Health');
  const shown = all(root).find((e) => e.tag === 'details' && /Show what it did/.test(text(e.children[0])));
  assert.ok(shown, 'the output, folded');
  assert.match(text(shown), /Hoprig is ready\./);
  stop();
});

test('LBL-26: Who may control this computer has its id, and the address #/computers/add?show=who-may-control opens it', async () => {
  reset();
  const { root, stop } = openAdd();
  const part = all(root).find((e) => e.tag === 'section' && (e.id ?? e.attrs.id) === 'who-may-control');
  assert.ok(part && /Who may control this computer/.test(text(part)), 'the panel has the id');
  const js = src('computers.js');
  assert.match(js, /if \(sub === 'add'\) return viewAdd\(frame, query\);/);
  assert.match(js, /const shown = partOf\(query\);\n\s*if \(shown\) setTimeout\(\(\) => alive && showPart\(shown, \{ alive: isAlive \}\), 0\);/);
  stop();
});

test('COMPUTERS-38: the install hints say the installer brings Node.js, never that it is needed first', async () => {
  reset({ 'POST /api/machines/ssh': NOT_INSTALLED });
  const { root, stop } = await addBySsh('nohop');
  const words = text(root);
  assert.match(words, /The installer brings Node\.js \(24\.13\.1 or newer\) itself when it is missing or older there\./);
  assert.doesNotMatch(words, /needs Node\.js/);
  stop();
  for (const f of ['computers.js', 'sshkey.js']) assert.doesNotMatch(src(f), /[Ii]t needs Node\.js/, f);
  // install.sh puts Node.js in itself when it is missing or older (docs/INSTALL.md says the same).
  assert.match(fs.readFileSync(path.join(WEB, '..', 'install.sh'), 'utf8'), /Node\.js 24\.13\.1\+ for you only/);
});

test('COMPUTERS-34: when the installer ends, the busy line goes and its output and the error stay', async () => {
  reset({ 'POST /api/machines/ssh': NOT_INSTALLED, 'POST /api/machines/install': { ok: true }, 'GET /api/machines/install': { running: false, lines: ['stopped on purpose'], next: 1, result: { ok: false, code: 3 } } });
  const { root, stop } = await addBySsh('nohop');
  press(button(root, 'Install it there for me'));
  await settle();
  press(button(sheet(), 'Install on nohop'));
  await settle(30);
  const words = text(root);
  assert.match(words, /The installer did not finish/);
  assert.match(words, /stopped on purpose/, 'its output stays');
  assert.equal(all(root).filter((e) => e.className.split(' ').includes('spinner')).length, 0, 'no spinner once it ended');
  assert.doesNotMatch(words, /this can take a few minutes/);
  stop();
});

test('COMPUTERS-3: the hint about passwords and key files only under a refused login', async () => {
  reset({ 'POST /api/machines/ssh': { __status: 400, error: 'type the SSH target as user@host, a host name, or a name from ~/.ssh/config' } });
  let page = await addBySsh('not a host;rm');
  assert.match(text(page.root), /Type the SSH target as user@host/);
  assert.doesNotMatch(text(page.root), /if it asks for a password/, 'no login hint under a wrong address');
  page.stop();
  reset({ 'POST /api/machines/ssh': { __status: 422, error: 'SSH could not log in to nohop without a password.', code: 'ssh-auth' } });
  page = await addBySsh('nohop');
  assert.match(text(page.root), /Next: if it asks for a password, choose "I have a key file for it" above/);
  page.stop();
});

test('COMPUTERS-2: an unknown host key shows its print and It matches; the add then carries the print', async () => {
  reset({ 'POST /api/machines/ssh': (b) => (b.print ? { machine: { name: 'nohop', label: 'nohop' } } : { __status: 422, error: 'nohop\'s host key is not known yet (or changed).', code: 'ssh-hostkey', print: 'SHA256:abcDEF123' }) });
  const { root, stop } = await addBySsh('nohop');
  const words = text(root);
  assert.match(words, /This is the host key of nohop:/);
  assert.match(words, /SHA256:abcDEF123/);
  assert.doesNotMatch(words, /Connect once by hand|if it asks for a password/, 'no terminal step, no login hint');
  assert.ok(button(root, 'It does not match'));
  press(button(root, 'It matches: add nohop'));
  await settle();
  assert.deepEqual(posts('/api/machines/ssh').map((c) => c.body), [{ target: 'nohop' }, { target: 'nohop', print: 'SHA256:abcDEF123' }]);
  assert.match(text(root), /nohop is added/);
  stop();
});

test('COMPUTERS-6: the key stays in its field after a refusal, and is emptied once the computer is added', async () => {
  reset({ 'POST /api/machines/ssh/key': { __status: 422, error: '127.0.0.1 did not show a host key on port 8499.' } });
  const form = byKey(() => true, (m) => h('p', `${m.label} is added`));
  const field = (label) => all(form).find((e) => e.attrs['aria-label'] === label);
  field('Address').value = '127.0.0.1';
  field('User').value = 'alex';
  field('SSH port').value = '8499';
  const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nmade-up\n-----END OPENSSH PRIVATE KEY-----\n';
  field('Private key').value = KEY;
  submit(form);
  await settle();
  assert.match(text(form), /did not show a host key on port 8499/);
  assert.equal(field('Private key').value, KEY, 'the key is still there to press Next again');
  answers['POST /api/machines/ssh/key'] = { pending: 'p1', name: 'server', target: '127.0.0.1', print: 'SHA256:xyz' };
  answers['POST /api/machines/ssh/key/confirm'] = { machine: { name: 'server', label: '127.0.0.1' } };
  field('SSH port').value = '22';
  submit(form);
  await settle();
  assert.equal(posts('/api/machines/ssh/key').at(-1).body.key, KEY, 'sent as it was');
  press(button(form, 'It matches: add 127.0.0.1'));
  await settle();
  assert.match(text(form), /127\.0\.0\.1 is added/);
  assert.equal(field('Private key').value, '', 'emptied once added');
  assert.doesNotMatch(src('sshkey.js'), /localStorage|sessionStorage|console\.(log|error)/, 'never kept or logged by the page');
});

test('COMPUTERS-26: Connect by SSH instead is greyed while it connects: two quick submits make one request', async () => {
  let open = null;
  reset({ 'POST /api/joins': () => new Promise((r) => { open = () => r({ joined: { hub: 'hubpc' } }); }) });
  const parts = joinOther({ isAlive: () => true });
  const root = h('div');
  fill(root, parts);
  const input = all(root).find((e) => e.attrs['aria-label'] === 'SSH address of the other dashboard\'s computer');
  input.value = 'me@hubpc';
  submit(input.parentNode);
  submit(input.parentNode);
  await settle();
  assert.equal(posts('/api/joins').length, 1, 'one request');
  assert.equal(button(root, 'Connect').disabled, true, 'greyed while it connects');
  open();
  await settle();
  assert.equal(button(root, 'Connect').disabled, false, 'back once it answered');
});

test('COMPUTERS-1: the row of this computer wraps its name, so its label This computer is never cut away', () => {
  const row = computerRow({ machine: null, machineLabel: 'instance-20261118-103654', status: 'online', sessions: [] }, null);
  const main = all(row).find((e) => e.className.split(' ').includes('row-main'));
  assert.ok(main.className.split(' ').includes('cp-wrap'), 'the row\'s text wraps (page-computers.css .cp-wrap)');
  assert.match(text(main), /instance-20261118-103654This computer/);
  assert.match(src('page-computers.css'), /\.cp-wrap \.row-title, \.cp-wrap \.row-sub \{ white-space: normal; overflow-wrap: anywhere; \}/);
});

test('COMPUTERS-15: the line under Before you format this computer wraps', () => {
  assert.match(src('computers.js'), /h\('span\.row-main\.cp-wrap', h\('span\.row-title', 'Before you format this computer'\)/);
});

test('COMPUTERS-18: Linked to your main Hoprig wraps the name and the line with its name there', () => {
  const card = mainLinkCard([{ id: 'a1', hub: 'a-very-long-main-computer-name', via: 'link', state: 'up', upSince: 0, name: 'instance-20261118-103654' }], () => {});
  const main = all(card).find((e) => e.className.split(' ').includes('row-main'));
  assert.ok(main.className.split(' ').includes('cp-wrap'));
  assert.match(text(main), /shown there as "instance-20261118-103654"/);
  // The state and Leave go under the text, never beside it: beside it they squeezed it to a word a line.
  const cls = (e, c) => e.className.split(' ').includes(c);
  const row = all(card).find((e) => cls(e, 'row') && cls(e, 'static'));
  assert.ok(cls(row, 'col') && cls(row, 'mrow'), 'a row of two lines (style.css .mrow)');
  const actions = all(row).find((e) => cls(e, 'mrow-actions'));
  assert.ok(actions && button(actions, 'Leave') && all(actions).some((e) => cls(e, 'pill')), 'the state and Leave are in the row under the text');
  assert.ok(!all(main).some((e) => cls(e, 'pill') || e.tag === 'button'));
});

test('COMPUTERS-21: what the main computer may do here is said in plain words, not the Workspace page\'s own', async () => {
  reset({ 'GET /api/tokens': { tokens: [{ id: 'aaaaaaaaaaaa', name: 'hubpc', created: Date.now(), lastUsed: null, hub: true }] } });
  const { root, stop } = openAdd();
  await settle();
  const words = text(root);
  assert.match(words, /your main computer: its Workspace page may also take a project off this computer, send its work to its git server, and change your folders of projects here/);
  assert.doesNotMatch(words, /\b(drop|push|groups)\b/);
  assert.doesNotMatch(MAIN_MAY, /\b(drop|push|groups?)\b/);
  stop();
});

test('COMPUTERS-36: a reload while it waits comes back to the waiting state, and the code itself is not kept', async () => {
  const expires = Date.now() + 10 * 60_000;
  reset({ 'POST /api/links/code': { id: 'c1', code: 'K7QM-4XP2', expires, line: 'https://pc.example.com#join=K7QM-4XP2', command: 'hoprig join https://pc.example.com K7QM-4XP2' }, 'GET /api/links/code': { status: 'pending' } });
  let alive = true;
  const first = byCode(() => alive);
  press(button(first, 'Show the line to paste'));
  await settle();
  assert.match(text(first), /Waiting for the other computer/);
  assert.doesNotMatch([...store.values()].join(' '), /K7QM/, 'the code is not kept');
  alive = false;
  // The reload: Add a computer opens the same way again, waiting, without a second code.
  alive = true;
  const { root, stop } = openAdd();
  await settle();
  assert.match(text(root), /Waiting for the other computer… The line shown before works until/);
  assert.equal(posts('/api/links/code').length, 1, 'no second code');
  assert.ok(button(root, 'Show a new line instead'));
  stop();
  alive = false;
});

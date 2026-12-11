// The Workspace page's sync, the map's save, "Bring my workspace from git" and "Not in step", as a new person meets
// them (the walk of 2 Dec 2026): each test is named by its finding. The page runs on a small stand-in for the browser
// and the server's answers are made up here; the sync engine's brain row runs on a temporary workspace.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

FakeElement.prototype.showModal = function () {
  this.open = true;
};
FakeElement.prototype.close = function () {
  this.open = false;
  this.listeners.close?.();
};
globalThis.location = { hash: '#/workspace', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

// The server: a route → its answer (a function of the body), every POST kept.
let routes = {};
let posts = [];
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).replace(/^https?:\/\/[^/]+/, '');
  const body = o.body ? JSON.parse(o.body) : undefined;
  if (o.method === 'POST') posts.push({ p, body });
  const key = `${o.method || 'GET'} ${p.replace(/\?.*$/, '')}`;
  const r = routes[key];
  const [status, data] = r ? await r(body, p) : [404, { error: `no such route ${key}` }];
  return { status, ok: status < 400, json: async () => data };
};
const ok = (data) => () => [200, data];
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const sheet = () => document.body.querySelector('dialog');
const said = (n = sheet()) => texts(n).join(' ').replace(/\s+/g, ' ');
const buttons = (n = sheet()) => n.querySelectorAll('button');
const button = (label, n = sheet()) => buttons(n).find((b) => texts(b).join('').trim() === label);
const press = async (b) => {
  await b.listeners.click({ currentTarget: b, preventDefault() {} });
  await settle();
};
const reset = (r = {}) => {
  routes = r;
  posts = [];
  if (sheet() && sheet().open) sheet().close();
};

const W = await import('../../web/workspace.js');

// ---------------------------------------------------------------- the sync engine

test('PROJECTS-25: a brain folder that is here but no git repository: no history yet, never "restore"', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-wssync-')));
  try {
    const ws = path.join(root, 'Workspace');
    fs.mkdirSync(path.join(ws, 'ai_brain'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'projects'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'ai_brain', 'BRAIN.md'), '# brain\n');
    const { syncAll } = await import('../../src/workspace/sync.mjs');
    const r = await syncAll({ dir: ws, projects: path.join(ws, 'projects') });
    const brain = r.repos.find((x) => x.label === 'ai_brain');
    assert.deepEqual(brain.todo.map((t) => t.kind), ['no-history']);
    assert.equal(brain.todo[0].why, 'The AI brain has no history yet. Put it in git, then it can be kept on a git server.');
    assert.doesNotMatch(JSON.stringify(brain), /restore|not on this computer/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the sync sheet and the strip

const syncResult = {
  repos: [
    { label: 'ai_brain', did: ['pushed 1'], todo: [] },
    { label: 'tools', did: [], todo: [{ kind: 'uncommitted', why: '1 uncommitted change', command: 'git -C ~/Workspace/projects/tools status' }] },
    { label: 'blog', did: [], todo: [{ kind: 'not-online', why: 'main has no upstream', command: 'git -C ~/Workspace/projects/blog push -u origin main' }] },
    { label: 'shop', did: [], todo: [{ kind: 'not-online', why: 'main has no upstream', command: 'git -C ~/Workspace/projects/shop push -u origin main' }] },
  ],
  tools: [], notHere: [], done: 1, todo: 3,
};
const syncRoutes = (data) => ({
  'POST /api/workspace/sync': ok({ ok: true }),
  'GET /api/workspace/job': ok({ kind: 'sync', running: false, lines: ['✓ ai_brain  pushed 1', '! tools', '    1 uncommitted change  →  git -C ~/Workspace/projects/tools status'], next: 3, result: { ok: false, data } }),
  'POST /api/workspace/git/brain': ok({ done: true }),
});

test('PROJECTS-26 and PROJECTS-34: the sync sheet shows the rows, the log folded; one count; plain words for pushed 1', async () => {
  reset(syncRoutes(syncResult));
  W.syncSheet({ exists: true, entries: [] });
  await settle();
  await press(button('Sync'));
  await settle(100);
  const words = said();
  const log = sheet().querySelector('pre.output');
  assert.ok(log.closest('details'), 'the git lines are under a fold');
  assert.ok(!log.closest('details').open, 'the fold is closed');
  assert.match(words, /1 repository needs you\. /, 'only what a person can act on is counted, and the rest is not called in step');
  assert.match(words, /2 repositories are only on this computer, with no git server yet: blog, shop\./, 'the ones with no git server, apart and quiet');
  assert.match(words, /ai_brain Uploaded 1 saved change\./);
  assert.doesNotMatch(words.replace(log.closest('details') ? said(log.closest('details')) : '', ''), /pushed 1/);
  const line = W.workspaceLine({ exists: true, entries: [] }, { kind: 'sync', result: { data: syncResult } });
  assert.equal(line.text, '1 repository has changes to look at · 2 only on this computer', 'the same count on the page');
  assert.equal(line.warn, true);
  const quiet = W.workspaceLine({ exists: true, entries: [] }, { kind: 'sync', result: { data: { ...syncResult, repos: syncResult.repos.filter((x) => x.label !== 'tools') } } });
  assert.equal(quiet.text, 'In step with git · 2 only on this computer', 'no git server is no warning');
  assert.equal(quiet.warn, false);
});

test('PROJECTS-25: the brain row without history says so and puts it in git with one press', async () => {
  reset(syncRoutes({ repos: [{ label: 'ai_brain', did: [], todo: [{ kind: 'no-history', why: 'The AI brain has no history yet. Put it in git, then it can be kept on a git server.', command: '' }] }], tools: [], notHere: [], done: 0, todo: 1 }));
  W.syncSheet({ exists: true, entries: [] });
  await settle();
  await press(button('Sync'));
  await settle(100);
  assert.match(said(), /The AI brain has no history yet\. Put it in git, then it can be kept on a git server\./);
  assert.doesNotMatch(said(), /Not on this computer yet|restore/);
  await press(button('Put it in git'));
  assert.deepEqual(posts.at(-1), { p: '/api/workspace/git/brain', body: { history: true } });
});

// ---------------------------------------------------------------- the strip's Get N projects

test('PROJECTS-49: Get N projects counts only the ones with an address and opens the restore plan for them', async () => {
  const p = (label, url) => ({ kind: 'project', label, state: 'notHere', url });
  const map = { exists: true, map: { brain: { url: 'https://git.example.test/team/brain.git' } }, entries: [p('p1', 'https://git.example.test/team/p1.git'), p('p2', 'https://git.example.test/team/p2.git'), p('p5', null)] };
  reset({
    'GET /api/workspace/git': ok({ gh: { signedIn: false } }),
    'POST /api/workspace/restore': ok({ plan: [{ kind: 'brain', label: 'ai_brain', dest: '/w/ai_brain', action: 'here' }, { kind: 'project', label: 'p1', dest: '/w/projects/p1', action: 'clone' }, { kind: 'project', label: 'p2', dest: '/w/projects/p2', action: 'clone' }], notHere: [] }),
  });
  const a = W.stripActions(map, W.workspaceLine(map, null));
  assert.deepEqual(texts(a), ['Get 2 projects', 'Sync']);
  await press(button('Get 2 projects', a));
  await settle(80);
  assert.deepEqual(posts.at(-1), { p: '/api/workspace/restore', body: { url: 'https://git.example.test/team/brain.git', dryRun: true, withProjects: true } });
  assert.match(said(), /2 repositories will be cloned/);
  assert.ok(button('Get these 2'), 'the plan, then the press that gets them');
  const none = { ...map, entries: [p('p5', null), p('p6', null)] };
  assert.deepEqual(texts(W.stripActions(none, W.workspaceLine(none, null))), ['Sync'], 'nothing can be got: no button');
});

// ---------------------------------------------------------------- Bring my workspace from git

const plan1 = { plan: [{ kind: 'brain', label: 'ai_brain', dest: '/w/ai_brain', action: 'clone' }], notHere: [] };
test('PROJECTS-47: a double press of Get starts one restore, and its result is shown', async () => {
  let started = 0;
  reset({
    'GET /api/workspace/computers': ok({ label: 'box' }),
    'POST /api/workspace/restore': (b) => (b.dryRun ? [200, plan1] : ++started > 1 ? [409, { error: 'restore is still running; wait until it finishes' }] : [200, { ok: true }]),
    'GET /api/workspace/job': ok({ kind: 'restore', running: false, lines: ['  git clone …'], next: 1, result: { ok: true, data: { plan: [{ kind: 'brain', label: 'ai_brain', result: 'cloned' }], notHere: [] } } }),
  });
  W.restoreSheet({ gh: { signedIn: false } });
  await settle();
  sheet().querySelector('input').value = 'https://git.example.test/team/brain.git';
  await press(button('Look at the plan'));
  const get = button('Get it');
  get.listeners.click({ currentTarget: get });
  get.listeners.click({ currentTarget: get });
  await settle(120);
  assert.equal(started, 1, 'one restore');
  assert.match(said(), /Done: the AI brain is here\./);
  assert.doesNotMatch(said(), /still running/);
});

test('PROJECTS-48: nothing at the address, in plain words, git\'s own words under Details', async () => {
  reset({ 'POST /api/workspace/restore': () => [502, { error: 'the brain could not be cloned: \'/srv/x/remotes/nobrain.git\' does not appear to be a git repository' }] });
  W.restoreSheet({ gh: { signedIn: false } });
  await settle();
  sheet().querySelector('input').value = 'https://git.example.test/team/nobrain.git';
  await press(button('Look at the plan'));
  const err = sheet().querySelector('p.form-error');
  assert.equal(texts(err).join('').trim(), 'Nothing was found at that address. Check it, and sign in to GitHub first when the brain is private.');
  const d = sheet().querySelector('details');
  assert.ok(d, 'a Details fold');
  assert.match(said(d), /Details .*does not appear to be a git repository/);
});

test('PROJECTS-48: Settings → Workspace without a map offers Bring my workspace from git too', async () => {
  reset({ 'GET /api/workspace/git': ok({ gh: { signedIn: false } }), 'GET /api/workspace/git/brains': ok({ signedIn: false, brains: [] }) });
  const el = W.mapPanel({ exists: false, entries: [], counts: {} }, () => {});
  await settle();
  const b = button('Bring my workspace from git', el);
  assert.ok(b, 'the button is there');
  await press(b);
  await settle();
  assert.match(said(), /The address of your AI brain/);
});

// ---------------------------------------------------------------- a fresh computer

test('PROJECTS-2: a fresh computer: one Get an existing project, and no map line before there is a brain', async () => {
  reset({ 'GET /api/workspace/git': ok({ gh: { signedIn: false } }), 'GET /api/workspace/git/brains': ok({ signedIn: false, brains: [] }) });
  const fork = W.freshFork(() => {});
  await settle();
  assert.doesNotMatch(said(fork), /Get an existing project/, 'the page head has it already');
  const none = W.workspaceLine({ exists: false, entries: [] }, null);
  assert.equal(none.hidden, true, 'no workspace at all: no strip');
  const brain = W.workspaceLine({ exists: false, entries: [{ kind: 'brain', label: 'ai_brain', state: 'unmapped' }] }, null);
  assert.equal(brain.hidden, undefined);
  assert.equal(brain.noMap, true, 'a brain without a map: the line to make one');
});

// ---------------------------------------------------------------- the map's save

test('PROJECTS-33: Save it now also uploads where the brain has a git server, and says where it stays when not', async () => {
  const seen = 'a'.repeat(64);
  reset({
    'POST /api/workspace/map/commit': ok({ done: true }),
    'GET /api/workspace/git/brain': ok({ count: 0, ahead: 1, behind: 0, upstream: 'origin/main', repo: 'team/brain on git.example.test', seen }),
    'POST /api/workspace/git/brain': ok({ ok: true }),
    'GET /api/workspace/job': ok({ kind: 'brain-save', running: false, lines: [], next: 0, result: { ok: true, data: { ok: true, saved: 0, uploaded: true } } }),
  });
  const up = await W.saveMapNow();
  assert.deepEqual(posts.map((x) => x.p), ['/api/workspace/map/commit', '/api/workspace/git/brain']);
  assert.deepEqual(posts[1].body, { save: true, seen });
  assert.equal(W.savedWords(up), 'Saved and uploaded: your other computers get it.');
  // Other changes of the brain wait for the person's own look: only the map's save, said as it is.
  routes['GET /api/workspace/git/brain'] = ok({ count: 2, ahead: 1, behind: 0, upstream: 'origin/main', repo: 'team/brain on git.example.test', seen });
  posts = [];
  const here = await W.saveMapNow();
  assert.deepEqual(posts.map((x) => x.p), ['/api/workspace/map/commit']);
  assert.equal(W.savedWords(here), 'Saved on this computer. Your other computers get it once the AI brain is uploaded.');
  routes['GET /api/workspace/git/brain'] = () => [409, { error: 'the AI brain is not on a git server yet' }];
  assert.equal(W.savedWords(await W.saveMapNow()), 'Saved on this computer. Give the AI brain a git server (below) so your other computers get it.');
});

// ---------------------------------------------------------------- the brain's git server (PROJECTS-31's field)

test('PROJECTS-31: Settings → Workspace puts the brain in git and takes the address of any git server', async () => {
  reset({
    'GET /api/workspace/git': ok({ identity: { set: true }, gh: { signedIn: false }, brain: { exists: true, git: false, remote: null } }),
    'POST /api/workspace/git/brain': ok({ ok: true }),
    'GET /api/workspace/job': ok({ kind: 'brain', running: false, lines: ['✓ the AI brain is in git'], next: 1, result: { ok: true, data: { ok: true } } }),
  });
  const el = W.brainServerPanel(() => {});
  await settle();
  assert.match(said(el), /The AI brain has no history yet/);
  await press(button('Put it in git', el));
  assert.deepEqual(posts.at(-1).body, { history: true });
  const input = el.querySelector('input');
  assert.ok(input, 'an address field');
  input.value = 'git@git.example.test:team/brain.git';
  await press(button('Upload it', el));
  await settle(80);
  assert.deepEqual(posts.at(-1), { p: '/api/workspace/git/brain', body: { url: 'git@git.example.test:team/brain.git' } });
  assert.match(said(el), /Done: the AI brain is on your git server\. On your next computer: Bring my workspace from git, with this address\./);
  assert.match(said(document.body.querySelector('.toasts')), /Done: the AI brain is on your git server/, 'said in a toast too: the page is drawn again at once');
  routes['GET /api/workspace/git'] = ok({ identity: { set: true }, gh: { signedIn: false }, brain: { exists: true, git: true, remote: 'git@git.example.test:team/brain.git' } });
  const done = W.brainServerPanel(() => {});
  await settle();
  assert.equal(texts(done).join('').trim(), '', 'on a git server already: nothing shown');
});

// ---------------------------------------------------------------- Not in step

test('PROJECTS-46: Get it in Not in step says in one toast what was done', async () => {
  const { instepBlock } = await import('../../web/instep.js');
  reset({
    'POST /api/pcsetup/project/sync': ok({ ok: true }),
    'GET /api/pcsetup/job': ok({ kind: 'sync', running: false, result: { ok: false, data: { repos: [{ rel: '.', did: [{ kind: 'other', text: 'pulled 1 (your 1 uncommitted change stays)' }], todo: [{ kind: 'uncommitted', why: '1 uncommitted change' }] }] } } }),
    'POST /api/workspace/instep/look': ok({ at: 1, items: [] }),
  });
  const el = instepBlock({ items: [{ id: 'acme-web', label: 'acme-web', project: 'acme-web', state: 'behind', why: '1 commit newer on the git server', button: 'Get it' }] });
  await press(button('Get it', el));
  await settle(900);
  assert.match(said(document.body), /acme-web: 1 new change brought in\. Your own changes stay as they were\./);
  assert.doesNotMatch(said(document.body), /Something is left/, 'his own change is not something left');
  const { pressWords } = await import('../../web/instep.js');
  assert.equal(pressWords('shop', { data: { repos: [{ did: [{ kind: 'pulled', count: 2 }], todo: [{ kind: 'kept-back' }] }] } }), 'shop: 2 new changes brought in. Something is left: open the project to see it.');
  assert.equal(pressWords('shop', { data: { repos: [{ did: [], todo: [{ kind: 'pull-blocked' }] }] } }), 'shop: nothing was brought in: open the project to see why.');
});

test('Cancel in the Upload question of Not in step leaves the Upload button usable', async () => {
  const { instepBlock } = await import('../../web/instep.js');
  reset({});
  const el = instepBlock({ items: [{ id: 'acme-web', label: 'acme-web', project: 'acme-web', state: 'unpushed', why: '2 commits only here', button: 'Upload', dir: '/w/acme-web', branch: 'main', ahead: 2 }] });
  const up = button('Upload', el);
  const pressed = up.listeners.click({ currentTarget: up, preventDefault() {} });
  await settle();
  assert.match(said(), /Upload acme-web\?/, 'it asks first');
  await press(button('Cancel'));
  await pressed;
  assert.equal(posts.length, 0, 'nothing was sent');
  assert.notEqual(up.disabled, true, 'Upload can be pressed again');
});

// ---------------------------------------------------------------- the Settings list

test('SETTINGS-5: the Settings list says the workspace folder in its short form', async () => {
  const st = (short) => ok({ short, projects: [{ name: 'shop' }, { name: 'tools' }] });
  reset({ 'GET /api/workspace': st('/srv/data/team/Workspace'), 'GET /api/workspace/map': ok({ exists: true, entries: [] }), 'GET /api/workspace/job': ok({ kind: null }) });
  assert.equal(await W.settingsSummary(), 'Workspace · 2 projects · mapped');
  routes['GET /api/workspace'] = st('~/Workspace');
  assert.equal(await W.settingsSummary(), '~/Workspace · 2 projects · mapped');
});

test('SETTINGS-5: the Settings list counts what the doctor counts, in its words; a project only elsewhere is not counted', async () => {
  const entries = [
    ...['a', 'b', 'c'].map((n) => ({ kind: 'project', label: n, url: `https://example.invalid/${n}.git`, state: 'notHere' })),
    { kind: 'other', label: 'tools/one', url: 'https://example.invalid/one.git', state: 'missing' },
    { kind: 'other', label: 'tools/two', url: 'https://example.invalid/two.git', state: 'missing' },
  ];
  const counts = { notHere: 3, missing: 2 };
  reset({ 'GET /api/workspace': ok({ short: '~/Workspace', projects: [] }), 'GET /api/workspace/map': ok({ exists: true, entries, counts }), 'GET /api/workspace/job': ok({ kind: null }) });
  assert.equal(await W.settingsSummary(), '~/Workspace · 0 projects · 2 not on this computer', 'the doctor: "2 not on this computer"');
  routes['GET /api/workspace/map'] = ok({ exists: true, entries: entries.slice(0, 3), counts: { notHere: 3 } });
  assert.equal(await W.settingsSummary(), '~/Workspace · 0 projects · mapped', 'projects that lie on another computer: the normal state');
});

// ---------------------------------------------------------------- the restore's result (the walk of 2 Dec 2026)

const restored = (plan, lines = []) => ({
  'GET /api/workspace/computers': ok({ label: 'box' }),
  'POST /api/workspace/restore': (b) => (b.dryRun ? [200, { plan: plan.map(({ result, ...e }) => e), notHere: [] }] : [200, { ok: true }]),
  'GET /api/workspace/job': ok({ kind: 'restore', running: false, lines, next: lines.length, result: { ok: true, data: { plan, projectsDir: '/w/projects' } } }),
});
const fromWalk = [
  { kind: 'brain', label: 'ai_brain', dest: '/w/ai_brain', action: 'clone', result: 'cloned' },
  ...['app1', 'both', 'dropme'].map((n) => ({ kind: 'project', label: n, dest: `/w/projects/${n}`, action: 'clone', result: 'cloned' })),
  ...['proj-a', 'proj-c'].flatMap((n) => [
    { kind: 'project', label: n, dest: `/w/projects/${n}`, action: 'no-address', why: 'not on a git server yet: copy it from the computer that has it', result: 'skipped: not on a git server yet: copy it from the computer that has it' },
    { kind: 'repo', project: n, label: `${n}/code/${n}`, dest: `/w/projects/${n}/code/${n}`, action: 'no-address', why: 'not on a git server yet: copy it from the computer that has it', result: 'skipped: its project was not cloned' },
  ]),
];

test('PROJECTSREST-11: projects with no git server are one quiet line, never failures; the result is green', async () => {
  reset(restored(fromWalk));
  W.restoreSheet({ gh: { signedIn: false } }, () => {}, { url: 'https://git.example.test/demo/ai_brain.git', withProjects: true });
  await settle(80);
  await press(button('Get these 4'));
  await settle(120);
  assert.ok(sheet().querySelector('.ok-box'), 'a green result');
  assert.equal(sheet().querySelector('.banner.warn'), null, 'no warning box');
  assert.match(said(), /Done: the AI brain and 3 projects are here\./);
  assert.match(said(), /2 projects are only on your other computer \(not on a git server yet\): proj-a, proj-c\./);
  assert.doesNotMatch(said(), /could not be|proj-a\/code|repositories cloned/);
});

test('PROJECTSREST-11: a clone that failed is still said, and counted once', async () => {
  const plan = [fromWalk[0], fromWalk[1], { kind: 'project', label: 'gone', dest: '/w/projects/gone', action: 'clone', result: 'failed: repository not found' }];
  reset(restored(plan));
  W.restoreSheet({ gh: { signedIn: false } }, () => {}, { url: 'https://git.example.test/demo/ai_brain.git', withProjects: true });
  await settle(80);
  await press(button('Get these 3'));
  await settle(120);
  assert.match(said(), /The AI brain and 1 project are here; 1 could not be got:/);
  assert.match(said(), /gone failed: repository not found/);
});

test('PROJECTSREST-12: the plan has one row per project, the ones with no git server in one quiet line that says what to do', async () => {
  reset(restored(fromWalk));
  W.restoreSheet({ gh: { signedIn: false } }, () => {}, { url: 'https://git.example.test/demo/ai_brain.git', withProjects: true });
  await settle(80);
  const rows = sheet().querySelectorAll('.row-title').map((n) => texts(n).join(''));
  assert.deepEqual(rows, ['ai_brain', 'app1', 'both', 'dropme']);
  assert.equal(sheet().querySelectorAll('.pj-mark.warn').length, 0, 'no warning for a plan with nothing wrong');
  assert.match(said(), /2 projects are only on your other computer \(not on a git server yet\): proj-a, proj-c\. To get them here, put each on a git server on that computer first \(your coding tool can do it: ask in a session there\)\./);
  assert.doesNotMatch(said(), /copy it from the computer that has it/);
});

test('PROJECTSREST-12: the strip says a project with no address is only on another computer', () => {
  const p = (label, url) => ({ kind: 'project', label, state: 'notHere', url });
  const map = { exists: true, map: { brain: { url: 'https://git.example.test/demo/ai_brain.git' } }, entries: [{ kind: 'brain', label: 'ai_brain', state: 'here' }, p('proj-a', null), p('proj-c', null)] };
  assert.equal(W.workspaceLine(map, null).text, 'Not synced from here yet · 2 projects of your map are only on another computer');
  const mixed = { ...map, entries: [...map.entries, p('app1', 'https://git.example.test/demo/app1.git')] };
  assert.equal(W.workspaceLine(mixed, null).text, 'Not synced from here yet · 1 more project in your map, not on this computer · 2 projects of your map are only on another computer');
});

test('PROJECTSREST-14: dependencies not installed are said once, with what to press; the log goes under Details', async () => {
  const deps = ['app1', 'both', 'dropme'].map((n) => `  · ${n}: its dependencies are not installed yet (npm install). The project's page offers to install them; in a terminal: hoprig project setup ${n}`);
  reset(restored(fromWalk, ['  git clone https://git.example.test/demo/ai_brain.git ~/Workspace/ai_brain', '  ✓ ai_brain: cloned', ...deps]));
  W.restoreSheet({ gh: { signedIn: false } }, () => {}, { url: 'https://git.example.test/demo/ai_brain.git', withProjects: true });
  await settle(80);
  await press(button('Get these 4'));
  await settle(120);
  assert.match(said(), /Dependencies are not installed yet in app1, both and dropme: open a project and press Install what it needs\./);
  const d = sheet().querySelector('details');
  assert.ok(d && texts(d).join(' ').includes('hoprig project setup app1'), 'the lines of the run are kept under Details');
  assert.equal(texts(sheet()).join(' ').split('hoprig project setup app1').length, 2, 'said once, inside the fold');
});

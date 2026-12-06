// What Files says to a person (web/desktop/files.js, files-parts.js, files-ops.js): each test is named by the finding
// of the walk that showed the gap (DESKTOP-n), and holds the page to what it should say now.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

// What the stand-in DOM lacks for a mounted Files window: a sheet that opens and closes, data-* in selectors, a
// field's selection, an anchor's click, the size observer and the window's size.
FakeElement.prototype.showModal = function () {
  this.open = true;
};
FakeElement.prototype.close = function () {
  this.open = false;
  this.listeners.close?.();
};
FakeElement.prototype.setSelectionRange = function (a, b) {
  this.picked = [a, b];
};
const clicked = [];
FakeElement.prototype.click = function () {
  clicked.push(this);
};
const matchesOne = FakeElement.prototype.matchesOne;
FakeElement.prototype.matchesOne = function (sel) {
  for (const [k, v] of Object.entries(this.dataset || {})) this.attrs[`data-${k}`] = v;
  return matchesOne.call(this, sel);
};
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.innerWidth = 393;
globalThis.innerHeight = 852;

globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const parts = await import('../../web/desktop/files-parts.js');
const { fileOps } = await import('../../web/desktop/files-ops.js');
const filesMod = await import('../../web/desktop/files.js');
const { mount } = filesMod;
const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('DESKTOP-3: a text file too large for the editor is said to be too large, with its size and the limit; a binary one is another kind', () => {
  const { openKind, openText, EDITOR_MAX } = parts;
  const big = { name: 'big.log', kind: 'file', size: 18000000 };
  assert.equal(openKind(big), 'too-large');
  assert.equal(openKind({ name: 'small.log', kind: 'file', size: 10 }), 'editor');
  assert.equal(openKind({ name: 'blob.bin', kind: 'file', size: 10 }), 'download');
  assert.equal(openKind({ name: 'big.bin', kind: 'file', size: EDITOR_MAX + 1 }), 'download', 'a binary file is not text whatever its size');
  assert.equal(openText(big), 'This file is too large to open in the editor (17 MB; the editor opens files up to 5 MB). It can be downloaded.');
  assert.equal(openText({ name: 'blob.bin', kind: 'file', size: 10 }), 'This kind of file is not shown here. It can be downloaded.');
  assert.match(read('web/desktop/files.js'), /if \(how === 'download' \|\| how === 'too-large'\) \{\n\s+const ok = await promptOpen\(e, openText\(e\)/);
});

// ---------- a Files window on a made-up computer ----------

const HOME = '/home/dev';
const folder = (p, entries) => ({ path: p, parent: p === HOME ? null : HOME, top: HOME, project: null, truncated: false, reach: { kind: 'home', tops: [HOME] },
  entries: entries.map((e) => ({ kind: 'file', size: 3, mtime: 1, ...e })) });
const HOME_LIST = folder(HOME, [{ name: 'src', kind: 'dir', size: null }, { name: 'notes.txt', size: 6 }, { name: 'README.md' }]);
let asked = [];
let answer = () => [404, { error: 'not here' }];
globalThis.fetch = async (u, o = {}) => {
  const body = o.body ? JSON.parse(o.body) : undefined;
  asked.push({ method: o.method || 'GET', u, body });
  const [status, data] = await answer(u, body);
  return { ok: status < 400, status, json: async () => data };
};
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const said = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const toasts = () => document.body.querySelectorAll('.toast').map(said);
const sheet = () => document.body.querySelector('dialog');
const listAnswer = (u) => {
  const q = new URL(u, 'http://x').searchParams;
  const p = q.get('path');
  if (!p || p === HOME) return [200, HOME_LIST];
  if (p === `${HOME}/src`) return [200, folder(`${HOME}/src`, [])];
  return [403, { error: 'that folder is not one the dashboard may show' }];
};
async function files(query = '') {
  asked = [];
  const root = document.createElement('div');
  document.body.append(root);
  const stop = mount(root, { machine: null, query: new URLSearchParams(query) });
  await tick();
  return { root, stop: () => (stop(), root.remove()) };
}
const rowOf = (root, name) => root.querySelectorAll('.dfiles-name').find((b) => b.dataset.key === name);
const ops = (over = {}) => fileOps({ machine: null, busy: {}, cur: () => HOME_LIST, chosen: () => [], isFind: () => false, clear() {}, after: async () => {}, load: async () => {}, ...over });

test('DESKTOP-1: on a phone, what is chosen gets a line of its own when the bar of tools cannot hold it: every act in sight', async () => {
  answer = listAnswer;
  const { root, stop } = await files();
  const bar = root.querySelector('.dfiles-tools');
  Object.assign(bar, { scrollWidth: 728, clientWidth: 361 });
  root.querySelector('.dfiles-table').listeners.click({ target: rowOf(root, 'notes.txt'), pointerType: 'mouse' });
  const acts = root.querySelector('.dfiles-selacts');
  assert.ok(acts.parentNode !== bar, 'not cut at the end of the bar of tools');
  assert.ok(acts.parentNode === root.querySelector('.dapp-view'), 'a line of its own under the bar');
  assert.match(acts.className, /\bdapp-bar\b/, 'a bar that wraps');
  assert.deepEqual(acts.querySelectorAll('button').map((b) => b.attrs['aria-label'] || b.attrs.title), ['Open', 'Download', 'Rename', 'Copy to…', 'Move to…', 'Pack into an archive', 'Move to the trash', 'Choose none']);
  Object.assign(bar, { scrollWidth: 900, clientWidth: 900 });
  root.querySelector('.dfiles-table').listeners.click({ target: rowOf(root, 'README.md'), pointerType: 'mouse' });
  assert.ok(root.querySelector('.dfiles-selacts').parentNode === bar, 'where there is room: in the bar, as before');
  stop();
});

test('DESKTOP-4: a folder asked for that cannot be shown is named with the reason, above the top folder shown instead', async () => {
  answer = listAnswer;
  const { root, stop } = await files('path=%2Fetc');
  assert.match(said(root), /Could not open \/etc: that folder is not one the dashboard may show\. Showing dev instead\./);
  stop();
});

test('DESKTOP-8: Find by name finds as one types, and an emptied field (its cross) goes back to the folder', async () => {
  answer = (u) => (u.includes('/api/files/find') ? [200, { path: HOME, matches: [{ path: `${HOME}/README.md`, kind: 'file', size: 3, mtime: 1 }], truncated: false, timedOut: false }] : listAnswer(u));
  const { root, stop } = await files();
  const field = root.querySelector('input');
  field.value = 'READ';
  field.listeners.input({ target: field });
  await tick(700);
  assert.ok(asked.some((a) => a.u.includes('/api/files/find') && a.u.includes('q=READ')), 'found without Enter');
  assert.match(root.querySelector('.dfiles-count').textContent, /^1 found/);
  field.value = '';
  field.listeners.input({ target: field });
  await tick();
  assert.match(root.querySelector('.dfiles-count').textContent, /^3 items/, 'back in the folder');
  stop();
});

test('DESKTOP-9: what Find found shows its size, the folder only when it is another one (from here), and a line when nothing is found', async () => {
  const { filesRoutes } = await import('../../src/desktop/files.mjs');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'findsize-')));
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'abc.txt'), '12345');
  fs.writeFileSync(path.join(dir, 'sub', 'abcd.txt'), '12');
  const route = filesRoutes({ config: () => ({ server: { roots: [dir] } }), readJson: async () => ({}) }).find(([, re]) => re.test('/api/files/find'))[2];
  const r = await route({ headers: {} }, null, new URLSearchParams({ path: dir, q: 'abc' }), null);
  assert.deepEqual(r.matches.map((m) => [path.relative(dir, m.path), m.size]).sort(), [['abc.txt', 5], [path.join('sub', 'abcd.txt'), 2]]);
  assert.ok(r.matches.every((m) => Number.isFinite(m.mtime)));
  fs.rmSync(dir, { recursive: true, force: true });

  let matches = [{ path: `${HOME}/README.md`, kind: 'file', size: 3, mtime: 1 }, { path: `${HOME}/src/deep/a.txt`, kind: 'file', size: 2048, mtime: 1 }];
  answer = (u) => (u.includes('/api/files/find') ? [200, { path: HOME, matches, truncated: false, timedOut: false }] : listAnswer(u));
  const { root, stop } = await files();
  const field = root.querySelector('input');
  field.value = 'a';
  field.listeners.keydown({ key: 'Enter', target: field });
  await tick();
  const where = root.querySelectorAll('.dfiles-where').map(said);
  assert.deepEqual(where, ['src/deep'], 'the folder from here, only for another folder');
  assert.match(said(root), /2\.0 KB/);
  matches = [];
  field.value = 'zzz';
  field.listeners.keydown({ key: 'Enter', target: field });
  await tick();
  assert.match(said(root), /Nothing with "zzz" in its name in dev or its folders\./);
  stop();
});

test('DESKTOP-2 and DESKTOP-6: a name that is taken is said under the field and the sheet stays open; Rename chooses the name without its ending', async () => {
  answer = () => [200, {}];
  asked = [];
  const o = ops();
  o.renameIt({ name: 'notes.txt', path: `${HOME}/notes.txt`, kind: 'file' });
  await tick();
  let input = sheet().querySelector('input');
  assert.deepEqual(input.picked, [0, 5], 'notes chosen, .txt kept');
  input.value = 'README.md';
  sheet().querySelector('form').listeners.submit({ preventDefault() {} });
  assert.equal(sheet().querySelector('.form-error').textContent, 'README.md is already in this folder.');
  assert.equal(sheet().open, true);
  assert.equal(asked.length, 0, 'nothing asked of the computer');
  for (const kind of ['dir', 'file']) {
    o.make(kind);
    await tick();
    input = sheet().querySelector('input');
    input.value = 'src';
    sheet().querySelector('form').listeners.submit({ preventDefault() {} });
    assert.equal(sheet().querySelector('.form-error').textContent, 'src is already in this folder.', kind);
    assert.equal(sheet().open, true);
  }
  sheet().close();
});

test('DESKTOP-5: the trash says in whole sentences what it holds, and "it" for one thing', async () => {
  answer = () => [200, { items: [{ id: 'a', name: 'old.txt', from: `${HOME}/old.txt`, at: 1, kind: 'file', size: 1 }] }];
  const box = document.createElement('div');
  const stop = parts.trashView(box, null, { done() {}, changed() {} });
  await tick();
  assert.match(said(box), /Things deleted in Files on this computer stay here until they are put back or the trash is emptied\./);
  box.querySelectorAll('button').find((b) => /Empty the trash/.test(said(b))).listeners.click();
  await tick();
  assert.match(said(sheet()), /1 thing goes for good: it cannot be put back\./);
  sheet().close();
  stop();
});

test('DESKTOP-7: an upload past the limit says what to do with a larger file', async () => {
  globalThis.XMLHttpRequest = class {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() {
      Object.assign(this, { status: 413, responseText: JSON.stringify({ error: 'the file is larger than 25 MB' }) });
      setTimeout(() => this.onload(), 0);
    }
  };
  await ops().uploadAll([{ name: 'big60.bin', size: 60e6 }]);
  assert.ok(toasts().some((t) => t === 'big60.bin was not uploaded: the file is larger than 25 MB, the upload limit. Send a larger file another way, such as scp, or raise the limit (server.uploadMaxMB in config.json).'), toasts().join(' | '));
});

test('DESKTOP-19: the folder picker shows the path as crumbs, and says "it" for one thing', async () => {
  answer = listAnswer;
  const to = parts.pickFolder(null, `${HOME}/src`, { title: 'Move notes.txt to…', ok: 'Move here', count: 1 });
  await tick();
  assert.match(said(sheet()), /Open the folder to put it in, then choose it\./);
  assert.deepEqual(sheet().querySelectorAll('.dfiles-crumb').map(said), ['dev', 'src']);
  assert.ok(!sheet().querySelector('.dfiles-pickpath'), 'no full path in code letters');
  assert.ok(sheet().querySelectorAll('button').some((b) => b.attrs['aria-label'] === 'Up one folder'), 'Up as an icon, as in Files');
  assert.match(read('web/desktop/files-parts.js'), /fill\(where, crumbsOf\(cur, go\)\);\n\s+where\.scrollLeft = where\.scrollWidth;/, 'the folder one is in stays in sight');
  sheet().close();
  assert.equal(await to, null);
});

test('DESKTOP-20: a move says Undo, which moves it back', async () => {
  answer = (u, b) => (u.includes('/api/files/move') ? [200, { done: b.paths.map((p) => ({ from: p, to: p.replace(HOME, `${HOME}/src`) })), failed: [] }] : listAnswer(u));
  const moved = ops({ chosen: () => [{ name: 'notes.txt', path: `${HOME}/notes.txt`, kind: 'file' }] }).transfer(false);
  await tick();
  sheet().querySelectorAll('button').find((b) => said(b) === 'Move here').listeners.click();
  await moved;
  const undo = document.body.querySelectorAll('.toast').filter((t) => /^Moved notes\.txt to dev/.test(said(t))).pop().querySelector('.toast-action');
  assert.equal(said(undo), 'Undo');
  asked = [];
  undo.listeners.click();
  await tick();
  assert.deepEqual(asked.find((a) => a.u.includes('/api/files/move')).body, { paths: [`${HOME}/src/notes.txt`], to: HOME });
});

test('DESKTOP-24: a second press of Move to the trash while the first runs is not sent again', async () => {
  answer = async (u, b) => {
    await tick(40);
    return [200, { done: b.paths.map((p, i) => ({ id: String(i), path: p })), failed: [] }];
  };
  asked = [];
  const o = ops({ chosen: () => [{ name: 'dbl.txt', path: `${HOME}/dbl.txt`, kind: 'file' }] });
  await Promise.all([o.trashIt(), o.trashIt()]);
  assert.equal(asked.filter((a) => a.u.endsWith('/api/files/trash')).length, 1);
});

test('DESKTOP-26: a folder downloads too, packed on the way into an archive that stays beside it', async () => {
  answer = (u, b) => (u.includes('/api/files/pack') ? [200, { path: `${b.paths[0]}.tar.gz` }] : listAnswer(u));
  const { root, stop } = await files();
  const more = root.querySelectorAll('.dfiles-more').find((b) => b.dataset.key === 'src');
  root.querySelector('.dfiles-table').listeners.click({ target: more, pointerType: 'mouse' });
  const item = document.body.querySelectorAll('.desk-menu-item').find((b) => said(b) === 'Download as .tar.gz');
  assert.ok(item, document.body.querySelectorAll('.desk-menu-item').map(said).join(', '));
  item.listeners.click();
  await tick();
  assert.deepEqual(asked.find((a) => a.u.includes('/api/files/pack')).body, { paths: [`${HOME}/src`] });
  assert.ok(clicked.some((a) => a.tag === 'a' && /raw\?path=%2Fhome%2Fdev%2Fsrc\.tar\.gz&download=1/.test(a.attrs.href)));
  assert.ok(toasts().some((t) => t === 'src.tar.gz is downloading. It stays next to src until you delete it.'), toasts().join(' | '));
  stop();
});

test('MACHINESREST-6: the folder Files reaches is written under ~ (that computer\'s home), and on a phone the line wraps', () => {
  const { reachWords } = filesMod;
  assert.equal(reachWords({ kind: 'home', tops: ['/home/dev/hb'] }, '/home/dev/hb'), 'Files reaches one folder: ~.');
  assert.equal(reachWords({ kind: 'home', tops: ['/home/dev/hb/Projects', '/srv/data'] }, '/home/dev/hb'), 'Files reaches 2 folders: ~/Projects, /srv/data.');
  assert.equal(reachWords({ kind: 'home', tops: ['/home/dev'] }, ''), 'Files reaches one folder: /home/dev.', 'no home known: the path as it is');
  assert.equal(reachWords({ kind: 'everything', tops: [] }, '/home/dev'), 'Files reaches everything your user can open on this computer.');
  // The home is the one of the computer Files shows (each computer's entry carries its own).
  assert.match(read('web/desktop/files.js'), /reachWords\(cur\.reach, homeOf\(machine\)\)/);
  const css = read('web/desktop/desktop.css');
  assert.match(css, /@media \(max-width: 599px\) \{\n\s*\.dfiles-foot \{ flex-wrap: wrap; white-space: normal; \}\n\s*\.dfiles-reach \{ flex: 1 1 100%; flex-wrap: wrap; \}\n\s*\.dfiles-reach-text \{ overflow: visible; overflow-wrap: anywhere; \}\n\}/);
});

test('the trash names what went there: of two chosen, the first refused, the toast names the one that was moved', async () => {
  answer = (u, b) => (u.endsWith('/api/files/trash') ? [200, { done: [{ id: '1', path: b.paths[1] }], failed: [{ path: b.paths[0], error: 'that folder holds a private folder' }] }] : listAnswer(u));
  await ops({ chosen: () => [{ name: 'kept.txt', path: `${HOME}/kept.txt`, kind: 'file' }, { name: 'gone.txt', path: `${HOME}/gone.txt`, kind: 'file' }] }).trashIt();
  assert.ok(toasts().some((t) => /^Moved gone\.txt to the trash\./.test(t)), toasts().join(' | '));
  assert.ok(!toasts().some((t) => /^Moved kept\.txt/.test(t)), 'the refused one is not said to be in the trash');
});

test('an upload of several files counts only the ones that were uploaded', async () => {
  globalThis.XMLHttpRequest = class {
    upload = {};
    open(m, u) {
      this.u = u;
    }
    setRequestHeader() {}
    send() {
      const big = this.u.includes('name=big.bin');
      Object.assign(this, big ? { status: 413, responseText: JSON.stringify({ error: 'the file is larger than 25 MB' }) } : { status: 200, responseText: JSON.stringify({ name: 'small.txt' }) });
      setTimeout(() => this.onload(), 0);
    }
  };
  const words = [];
  await ops({ after: async (msg) => words.push(msg) }).uploadAll([{ name: 'small.txt', size: 5 }, { name: 'big.bin', size: 60e6 }]);
  assert.deepEqual(words, ['Uploaded small.txt']);
});

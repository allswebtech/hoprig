// CHATPLUS-1: one file put back from the chat. The diff pane (web/chat/diffpane.js) has "Undo this file" above a
// file's diff: it asks the editor's own question (web/editor/scm.js discardWords) and uses the editor's own discard
// route; then the chat says "You put <file> back." in one quiet line, and the coding tool learns it with the person's
// next message (a marked note after the words, src/chat/events.mjs withNotes), never as a message of its own.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FakeElement, texts } from './fakedom.mjs';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('chatplus1');
test.after(() => box.cleanup());

// The sheet is a <dialog>: the fake page opens and closes it as a browser does.
FakeElement.prototype.showModal ||= function showModal() {
  this.open = true;
};
FakeElement.prototype.close ||= function close() {
  this.open = false;
  this.listeners.close?.({});
};
globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const D = await import('../../web/chat/diffpane.js');
const { discardWords } = await import('../../web/editor/scm.js');
const tick = () => new Promise((r) => setTimeout(r, 10));

function fakeServer() {
  const calls = [];
  let changed = [{ path: 'src/app.js', added: 1, removed: 1, new: false }, { path: 'hello.txt', added: 2, removed: 0, new: true }];
  globalThis.fetch = async (u, init = {}) => {
    const url = String(u);
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (init.method === 'POST') calls.push([url, body]);
    let json;
    if (url.includes('/changes')) json = { git: true, files: changed.length, added: 3, removed: 1, list: changed };
    else if (url.includes('/diff?')) {
      const p = decodeURIComponent(url.split('path=')[1]);
      json = { path: p, new: false, binary: false, hunks: [{ oldStart: 1, newStart: 1, lines: ['-a', '+b'] }], cut: false };
    } else if (url.endsWith('/api/code/git/discard')) {
      changed = changed.filter((f) => !body.paths.includes(f.path));
      json = { restored: body.paths, deleted: [] };
    } else json = { ok: true };
    return { ok: true, status: 200, json: async () => json };
  };
  return calls;
}
const sheetButton = (label) => document.body.querySelectorAll('button').find((b) => texts(b).join('') === label);
const sheetTitle = () => texts(document.body.querySelectorAll('h2.sheet-title').at(-1)).join('');

test('CHATPLUS-1 pane: Undo this file asks the editor\'s question and puts back that one file with the editor\'s route', async () => {
  const calls = fakeServer();
  const pane = D.createDiffPane({ A: '/api/chats/x', send: async () => ({}), editor() {}, cwd: () => '/w/shop' });
  document.body.append(pane.el);
  await pane.open('src/app.js');
  const undo = pane.el.querySelectorAll('button.dp-undo');
  assert.equal(undo.length, 1, 'one Undo, above the file shown');
  assert.equal(undo[0].getAttribute('aria-label'), 'Undo this file: src/app.js');
  assert.match(texts(undo[0]).join(''), /^Undo this file$/);

  // Cancel: nothing is put back.
  undo[0].listeners.click({});
  await tick();
  assert.equal(sheetTitle(), discardWords([{ path: 'src/app.js', x: 'M' }]).title, 'the editor\'s own question');
  sheetButton('Cancel').listeners.click({});
  await tick();
  assert.deepEqual(calls, []);

  // Discard: the editor's route for that one file, then the chat is told.
  pane.el.querySelector('button.dp-undo').listeners.click({});
  await tick();
  sheetButton('Discard').listeners.click({});
  await tick();
  await tick();
  assert.deepEqual(calls, [
    ['/api/code/git/discard', { root: '/w/shop', paths: ['src/app.js'], confirm: true }],
    ['/api/chats/x/undone', { path: 'src/app.js' }],
  ]);
  // The view reads the folder again: the file is gone from the list, the next one is shown.
  const names = pane.el.querySelectorAll('.dp-file-name').map((n) => texts(n).join(''));
  assert.deepEqual(names, ['hello.txt']);
  assert.equal(pane.el.querySelector('button.dp-undo').getAttribute('aria-label'), 'Undo this file: hello.txt');
});

test('CHATPLUS-1 pane: a new file is asked about as the editor asks (it is deleted)', async () => {
  fakeServer();
  const pane = D.createDiffPane({ A: '/api/chats/x', send: async () => ({}), editor() {}, cwd: () => '/w/shop' });
  document.body.append(pane.el);
  await pane.open('hello.txt');
  pane.el.querySelector('button.dp-undo').listeners.click({});
  await tick();
  assert.equal(sheetTitle(), 'Discard the changes to hello.txt?');
  assert.ok(texts(document.body).join(' ').includes('hello.txt is a new file, not in git: it is deleted.'));
  sheetButton('Cancel').listeners.click({});
  await tick();
});

test('CHATPLUS-1 chat: one quiet line now; the coding tool hears it with the next message, which the person sees as written', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 30_000 }, async (t) => {
  const { Chat } = await import('../../src/chat/chat.mjs');
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const c = new Chat({ id: crypto.randomUUID(), cwd, profile: 'p', command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }) });
  t.after(() => c.stopAndWait());
  c.undone('src/app.js');
  assert.deepEqual(c.events.map((e) => [e.kind, e.text]), [['notice', 'You put src/app.js back.']], 'a line, no turn');
  assert.equal(c.status(), 'waiting', 'nothing started');
  assert.deepEqual(c.record().notes, ['You put src/app.js back.'], 'kept until the next message, also over a restart');
  assert.deepEqual(new Chat({ ...c.record(), command: c.o.command }).notes, ['You put src/app.js back.']);

  let done = new Promise((r) => c.once('turn', r));
  await c.send('carry on');
  await done;
  const said = c.events.filter((e) => e.kind === 'user').map((e) => e.text);
  assert.deepEqual(said, ['carry on'], 'the person sees their own words');
  const heard = c.events.filter((e) => e.kind === 'text').at(-1).text;
  assert.equal(heard, 'echo: carry on\n\n<hoprig-note>You put src/app.js back.</hoprig-note>', 'the coding tool got the note after the words');
  assert.equal(c.record().notes, undefined, 'said once');

  done = new Promise((r) => c.once('turn', r));
  await c.send('and now?');
  await done;
  assert.equal(c.events.filter((e) => e.kind === 'text').at(-1).text, 'echo: and now?', 'not said again');
});

test('CHATPLUS-1 read back: the note is never the person\'s words, in the transcript or as the first words of a title', async () => {
  const { ownMessage } = await import('../../src/chat/engines/claude-content.mjs');
  const { withNotes } = await import('../../src/chat/events.mjs');
  const text = withNotes('carry on', ['You put a.js back.', 'You put b.js back.']);
  assert.equal(text, 'carry on\n\n<hoprig-note>You put a.js back. You put b.js back.</hoprig-note>');
  assert.equal(ownMessage([{ type: 'text', text }]).text, 'carry on');
  const { conversationTitle } = await import('../../src/titles.mjs');
  const f = path.join(box.root, 'conv.jsonl');
  fs.writeFileSync(f, `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`);
  assert.equal(conversationTitle(f).first, 'carry on');
});

test('CHATPLUS-1 route: POST /api/chats/<id>/undone takes a file of the folder only', async () => {
  const { liveRoutes } = await import('../../src/chat/live.mjs');
  const said = [];
  const chat = { id: 'c', undone: (p) => said.push(p) };
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  const { routes } = liveRoutes({ readJson: async (req) => req.body, HttpError: Error, onTick: () => () => {} }, { chatOr404: () => chat, bad, save() {}, remember() {}, choices: () => ({}), folderOf: () => box.root });
  const id = crypto.randomUUID();
  const url = `/api/chats/${id}/undone`;
  const r = routes.find(([m, re]) => m === 'POST' && re.test(url));
  assert.ok(r, 'the route');
  assert.deepEqual(await r[2]({ body: { path: 'src/app.js' } }, r[1].exec(url)), { ok: true });
  for (const p of ['../x', '/etc/passwd', '.git/config', '', 5]) await assert.rejects(r[2]({ body: { path: p } }, r[1].exec(url)), /name a file of the folder/);
  assert.deepEqual(said, ['src/app.js']);
});

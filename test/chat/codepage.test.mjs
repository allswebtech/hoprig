// C1 · Code in the menu opens the coding chat (web/chat/codepage.js, the door at #/chat): the chat last opened on this
// device, else the App chat with the latest activity, else the page Code with one sentence and one button. Without a
// browser: the store, the settings and the address are given in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

const C = await import('../../web/chat/codepage.js');
const T = await import('../../web/trail.js');
const T0 = Date.now() - 1000;

// The machines of page-sidebar.test.mjs: a chat and two terminals here, a chat on the laptop, a computer offline.
const machines = () => [
  { machine: null, machineLabel: 'Workstation', status: 'online', sessions: [
    { name: 'chat:a', kind: 'chat', chatId: 'a', display: 'Fix the cart', cwd: '/w/shop', short: '~/w/shop', status: 'waiting', statusAt: T0 + 100 },
    { name: 'shop', kind: 'claude', cwd: '/w/shop', short: '~/w/shop', status: 'attention', statusAt: T0 + 50 },
    { name: 'api', kind: 'claude', cwd: '/w/api', short: '~/w/api', status: 'working', statusAt: T0 + 300 },
  ] },
  { machine: 'laptop', machineLabel: 'Laptop', status: 'online', sessions: [
    { name: 'chat:b', kind: 'chat', chatId: 'b', display: 'Blog post', cwd: '/w/shop', short: '~/w/shop', status: 'waiting', statusAt: T0 + 200 },
  ] },
  { machine: 'old', machineLabel: 'Old box', status: 'offline', sessions: [{ name: 'chat:c', kind: 'chat', chatId: 'c', cwd: '/w/x', status: 'waiting', statusAt: T0 + 900 }] },
];

/** The page drawn with the parts given in: what frame got, where the address went, how often New session opened. */
function open({ all, last = null, left = null }) {
  const subs = new Set();
  const st = { all, subscribe(fn) { subs.add(fn); if (this.all.length) fn(); return () => subs.delete(fn); } };
  const out = { drawn: null, went: [], news: 0, subs, st };
  const frame = (o) => {
    out.drawn = o;
    T.named(o.title); // as shell.js frame does
  };
  out.stop = C.viewCode({ frame }, { store: st, prefs: { get: (k, d) => (k === 'chat.last' ? last : d) }, replace: (to) => out.went.push(to), newSession: () => out.news++, left });
  out.answer = (list) => {
    st.all = list;
    for (const fn of [...subs]) fn();
  };
  return out;
}
const bodyOf = (o) => ({ className: '', children: o.drawn.body });

test('C1 the chat last opened on this device opens, here and on another computer (its address carries the computer)', () => {
  assert.deepEqual(C.codeTarget(machines(), { id: 'a', machine: null }), { chatId: 'a', machine: null });
  assert.deepEqual(C.codeTarget(machines(), { id: 'b', machine: 'laptop' }), { chatId: 'b', machine: 'laptop' });
  assert.deepEqual(open({ all: machines(), last: { id: 'a', machine: null } }).went, ['#/chat/a']);
  const o = open({ all: machines(), last: { id: 'b', machine: 'laptop' } });
  assert.deepEqual(o.went, ['#/m/laptop/chat/b']);
  assert.equal(o.drawn, null, 'a chat to open: no page drawn before it');
  assert.equal(o.subs.size, 0, 'nothing left listening');
});

test('C1 the remembered chat gone: the newest App chat, a newer terminal session passed over', () => {
  assert.deepEqual(C.codeTarget(machines(), { id: 'gone', machine: null }), { chatId: 'b', machine: 'laptop' }, 'api (a terminal) is newer');
  assert.deepEqual(C.codeTarget(machines(), null), { chatId: 'b', machine: 'laptop' }, 'none remembered');
  assert.deepEqual(C.codeTarget(machines(), { id: 'a', machine: 'laptop' }), { chatId: 'b', machine: 'laptop' }, 'the same id on another computer is another chat');
  assert.deepEqual(C.codeTarget(machines(), { id: 'c', machine: 'old' }), { chatId: 'b', machine: 'laptop' }, 'a computer offline lists nothing');
});

test('C1 the remembered chat on a computer that stopped answering: the newest chat elsewhere', () => {
  const m = machines();
  m[1].status = 'offline';
  assert.deepEqual(C.codeTarget(m, { id: 'b', machine: 'laptop' }), { chatId: 'a', machine: null });
});

test('C1 no App chat: null, and the page Code with its words and one button', () => {
  const terms = machines().slice(0, 1).map((m) => ({ ...m, sessions: m.sessions.filter((s) => s.kind !== 'chat') }));
  assert.equal(C.codeTarget(terms, { id: 'a', machine: null }), null);
  const o = open({ all: terms });
  assert.deepEqual(o.went, []);
  assert.equal(o.drawn.title, 'Code');
  assert.equal(o.drawn.page, 'chat');
  assert.equal(o.drawn.intro, 'Code in a chat, on any of your computers.');
  assert.equal(o.drawn.primary, undefined, 'no button in the page head');
  const body = bodyOf(o);
  assert.deepEqual(texts(body), ['No chat yet. New session starts one in a project; it keeps running when you close this page.', 'New session']);
  const buttons = byClass(body, 'btn');
  assert.equal(buttons.length, 1);
  buttons[0].listeners.click();
  assert.equal(o.news, 1, 'New session opens');
  assert.equal(byClass(body, 'empty').length, 1, 'inside the empty state');
});

test('C1 a computer that does not answer: the second sentence, the same button', () => {
  const m = machines().map((x) => ({ ...x, sessions: x.sessions.filter((s) => s.kind !== 'chat') }));
  const o = open({ all: m });
  assert.deepEqual(texts(bodyOf(o)), ['No chat on the computers that answer. Home says which one cannot be reached.', 'New session']);
  assert.equal(byClass(bodyOf(o), 'btn').length, 1);
});

test('C1 the computers not answered yet: rows while loading, then the chat when the store answers', () => {
  const o = open({ all: [], last: { id: 'a', machine: null } });
  assert.equal(o.drawn.title, 'Code');
  assert.equal(o.drawn.body[0].children[0].attrs['aria-busy'], 'true', 'the skeleton rows');
  assert.deepEqual(o.went, []);
  o.answer(machines());
  assert.deepEqual(o.went, ['#/chat/a']);
  assert.equal(o.subs.size, 0);
  o.stop();
});

test('C1 after the page is drawn the trail holds no name for it: a chat started from it never says Back to Code', () => {
  T.resetTrail();
  T.arrive('#/chat');
  open({ all: [{ machine: null, machineLabel: 'W', status: 'online', sessions: [] }] });
  T.arrive('#/m/laptop/chat/x', '#/chat');
  assert.equal(T.cameFrom(), null);
  T.resetTrail();
  T.arrive('#/chat');
  T.named('Code'); // without forgetHere the trail would name it
  T.arrive('#/m/laptop/chat/x', '#/chat');
  assert.deepEqual(T.cameFrom(), { hash: '#/chat', label: 'Code' }, 'the test sees the difference');
  T.resetTrail();
});

test('C1 the browser Back from a chat to the door never lands in the same chat again: it goes Home', () => {
  const o = open({ all: machines(), last: { id: 'a', machine: null }, left: '#/chat/0f0e0d0c-0b0a-4908-8706-050403020100' });
  assert.deepEqual(o.went, ['#/']);
  assert.equal(o.drawn, null);
  assert.deepEqual(open({ all: machines(), last: { id: 'a', machine: null }, left: '#/m/laptop/chat/0f0e0d0c-0b0a-4908-8706-050403020100' }).went, ['#/']);
  assert.deepEqual(open({ all: machines(), last: { id: 'a', machine: null }, left: '#/work' }).went, ['#/chat/a'], 'from any other page: the chat');
});

test('C1 rememberChat keeps the chat of this device under chat.last', () => {
  const kept = {};
  C.rememberChat('a', null, { set: (k, v) => (kept[k] = v) });
  assert.deepEqual(kept, { 'chat.last': { id: 'a', machine: null } });
  C.rememberChat('b', 'laptop', { set: (k, v) => (kept[k] = v) });
  assert.deepEqual(kept['chat.last'], { id: 'b', machine: 'laptop' });
});

test('C1 page.js: an empty sub is the door, a wrong id goes Home as before, each chat opened is remembered', () => {
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  assert.match(page, /import \{ archiveSession, createSidebar, deletableHere, nameOf, sideFits \} from '\.\/sidebar\.js';\nimport \{ rememberChat, viewCode \} from '\.\/codepage\.js';\n/);
  assert.match(page, /function viewChat\(ctx\) \{\n {2}const id = String\(ctx\.sub \|\| ''\);\n {2}if \(!id\) return viewCode\(ctx\);\n {2}if \(!ID_RE\.test\(id\)\) \{\n {4}location\.replace\(link\('#\/'\)\);/);
  assert.match(page, /named\('App'\);\n {2}rememberChat\(id, machine\.current \?\? null\);\n/);
});

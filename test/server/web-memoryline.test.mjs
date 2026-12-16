// oomkeep 2 and 3 on the page (web/memoryline.js): the session whose program the computer ended for lack of memory
// says so, Home says it with Open, and while memory is short Home names the largest program of the sessions. Home,
// a terminal session and a chat each show it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { memoryWords, noticeWords, oomNotice, paintMemory } = await import('../../web/memoryline.js');
const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

const GB = 1024 ** 3;
const AT = new Date(2026, 11, 5, 0, 28).getTime();
const time = ((d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)(new Date(AT)); // A9: 24 hours
const sessions = [{ name: 'build', kind: 'shell', display: 'android build' }, { name: 'chat:a1', kind: 'chat', chatId: 'a1', display: 'Shop app' }];

test('oomkeep 2: the session says what the computer ended, its name and its size, in plain words', () => {
  const n = { name: 'java', size: 5.4 * GB, at: AT };
  assert.equal(noticeWords(n), `A program of this session was ended by the computer: it ran out of memory. java, 5.4 GB, at ${time}.`);
  assert.deepEqual(texts(oomNotice({ oom: n })), [noticeWords(n)]);
  assert.equal(oomNotice({}), null);
  assert.equal(oomNotice({ oom: { name: null, size: null, at: AT } }), null, 'a session is never told without its program');
});

test('oomkeep 2: Home says the end, with the session by its name, and Open leads to it', () => {
  const w = memoryWords({ machine: null, sessions, memory: { short: false, ended: [{ name: 'java', size: 5.4 * GB, at: AT, session: 'chat:a1' }] } });
  assert.deepEqual(w.lines, [`The computer ran out of memory and ended java (5.4 GB) of the session Shop app at ${time}. Hoprig kept running.`]);
  assert.equal(w.open, '#/chat/a1');
  const blind = memoryWords({ machine: null, sessions, memory: { short: false, ended: [{ name: null, size: null, at: AT, session: null }] } });
  assert.deepEqual(blind.lines, [`The computer ran out of memory and ended a program at ${time}. Hoprig kept running.`], 'only what is known');
  assert.equal(blind.open, null);
});

test('oomkeep 3: memory short: Home names the largest program of the sessions and its session, with Open', () => {
  const w = memoryWords({ machine: 'pc-b', machineLabel: 'Work PC', sessions, memory: { short: true, available: 2 * GB, total: 64 * GB, largest: { name: 'java', size: 5 * GB, session: 'build' }, ended: [] } }, true);
  assert.deepEqual(w.lines, ['Work PC: Memory is short: 2.0 GB free of 64 GB. The largest program of your sessions is java (5.0 GB), in android build.']);
  assert.equal(w.open, '#/m/pc-b/s/build');
  assert.equal(memoryWords({ machine: null, sessions, memory: null }), null);
  const row = document.createElement('div');
  paintMemory(row, [{ machine: null, sessions, memory: { short: true, available: 2 * GB, total: 64 * GB, largest: null, ended: [] } }]);
  assert.equal(byClass(row, 'memoryline').length, 1);
  assert.deepEqual(texts(row), ['Memory is short: 2.0 GB free of 64 GB.'], 'no Open when no program of a session is known');
  paintMemory(row, [{ machine: null, sessions, memory: null }]);
  assert.equal(row.children.length, 0, 'memory back: the line goes');
});

test('oomkeep 2 and 3: Home, a terminal session and a chat each show it', () => {
  assert.match(read('web/home.js'), /paintMemory\(memoryRow, /);
  assert.match(read('web/session.js'), /oomNotice\(s\)/);
  assert.match(read('web/chat/page.js'), /oomNotice\(/);
});

test('a kill at a limit of Hoprig: the session says whose limit it was', () => {
  const n = { name: 'java', size: 5.4 * GB, at: AT };
  assert.equal(noticeWords({ ...n, limit: 'session' }), `A program of this session was ended: this session used all the memory Hoprig lets one session use, so that the others keep theirs. java, 5.4 GB, at ${time}.`);
  assert.equal(noticeWords({ ...n, limit: 'all' }), `A program of this session was ended: the sessions together used all the memory Hoprig gives them, so that the dashboard and the gateway keep theirs. java, 5.4 GB, at ${time}.`);
  assert.equal(noticeWords({ ...n, limit: 'other' }), noticeWords(n));
});

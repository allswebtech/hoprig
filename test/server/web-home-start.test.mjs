// Home after the walk of 2 Dec 2026 (web/home.js, web/sessionitem.js, web/getstarted.js): a chat nobody wrote to and one
// that ended in an error are not filed as Finished, the card's folder line names the project, the empty Home has one New
// session, a closed first-run card says where it comes back, and Later has one number.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { GROUPS, groupOf, homeGroupOf } = await import('../../web/home.js');
const { folderLine, folderWorthShowing } = await import('../../web/sessionitem.js');
const { getStartedCard } = await import('../../web/getstarted.js');
const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('CHATS-3: a chat nobody wrote to is Ready, one that ended in an error stands apart; neither is Finished', () => {
  assert.deepEqual(GROUPS.map((g) => g[1]), ['Needs you', 'Working', 'Stopped with an error', 'Waits for your message', 'Ready', 'Terminals']);
  assert.equal(homeGroupOf({ kind: 'chat', status: 'waiting' }), 'ready', 'never written to');
  assert.equal(homeGroupOf({ kind: 'chat', status: 'waiting', lastMessage: 'Done.' }), 'waiting', 'a turn that is over');
  assert.equal(homeGroupOf({ kind: 'chat', status: 'waiting', lastMessage: 'x', endedInError: true }), 'error', 'ended in an error');
  assert.equal(homeGroupOf({ kind: 'chat', status: 'waiting', endedInError: true }), 'error');
  assert.equal(homeGroupOf({ status: 'ended' }), 'waiting', 'an ended one stays with the finished');
  assert.equal(groupOf({ kind: 'chat', status: 'waiting', endedInError: true }), 'waiting', 'Workspace ranks by the coarse group, as before');
});

test('CHATS-3: the folder line names the project, not the whole path', () => {
  const s = { name: 'chat:a', display: 'New session', cwd: '/home/x/workspace/projects/app', short: '/home/x/workspace/projects/app' };
  assert.equal(folderWorthShowing(s), true);
  assert.equal(folderLine(s), 'app');
  assert.equal(folderLine({ ...s, short: '~/Workspace/projects/app' }), 'app');
  assert.equal(folderLine({ ...s, cwd: '/w/shop', short: '~/w/shop' }), 'shop', 'outside the projects: its own name (TIAACTS-11)');
});

test('SETTINGS-4: the empty Home has one New session; the closed first-run card says where it comes back', () => {
  const home = read('home.js');
  assert.doesNotMatch(home, /h\('span', 'New session'\)\)\)\)/, 'no second New session under the empty line');
  assert.match(home, /'No sessions yet\. New session starts one in a project; it keeps running when you close this page\.'/);
  const gs = read('getstarted.js');
  const first = gs.slice(gs.indexOf('fill(el, firstRunCard('), gs.indexOf('return onChange();'));
  assert.match(first, /toast\('Closed\. At the foot of the Settings list, Show Get started again brings it back\.'/);
});

test('SETTINGS-21: the card has one count, N of M done; the later steps sit under Not needed now with no number of their own', () => {
  const steps = [
    { id: 'claude', title: 'Claude Code', done: true, optional: false, detail: '', action: null },
    ...['a', 'b', 'c'].map((id, i) => ({ id, title: `Step ${id}`, done: i === 0, optional: true, detail: '', action: { kind: 'page', target: 'pc/setup' } })),
  ];
  const onb = { steps, done: 1, total: 1 };
  const line = texts(getStartedCard(onb, {})).join(' ');
  // H4: the one list holds the required steps and every step done (Step a), so the count is 2 of 2, closed and open.
  assert.match(line, /Get started\s+· 2 of 2 done/, 'one name and one count (F2, F18)');
  assert.match(line, /Not needed now/);
  assert.doesNotMatch(line, /Set up|more step|Later/, 'the old second name and second count are gone');
  const open = texts(getStartedCard(onb, { expanded: true })).join(' ');
  assert.match(open, /Get started\s+· 2 of 2 done/);
  assert.match(open, /Not needed now/);
  assert.doesNotMatch(open, /Later ·|to do/);
  assert.doesNotMatch(open, /optional/);
});

test('TIAACTS-11: the folder line shows the folder\'s own name for any path, the whole path in its title', () => {
  const s = { name: 'shop-2', display: 'shop-2', cwd: '/home/x/work/notes/2026/older/shop', short: '~/work/notes/2026/older/shop' };
  assert.equal(folderWorthShowing(s), true);
  assert.equal(folderLine(s), 'shop');
  assert.equal(folderLine({ ...s, short: '/' }), '/', 'the root has no name of its own');
  assert.equal(folderLine({ ...s, short: '~' }), '~');
});

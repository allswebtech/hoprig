// One set of words for what a session does, on Home, in the App's session list, in the notifications, in Settings and on
// Tia's cards (web/lib.js stateOf). The inner keys stay (status waiting and ended, the event keys, the prefs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const { stateOf, bgCommandNote, BG_COMMAND_LINE } = await import('../../web/lib.js');
const { GROUPS } = await import('../../web/home.js');
const { foldLine } = await import('../../web/homefold.js');
const { sideGroups } = await import('../../web/chat/sidebar.js');
const src = (p) => fs.readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');

test('W1-8: a chat whose turn is over says what it waits for, on Home, in its group, in the chat and in the list', async () => {
  const W8 = 'Waits for your message';
  assert.equal(stateOf({ kind: 'chat', status: 'waiting', lastMessage: 'Hello! I am ready. Tell me what to build.' }).text, W8, 'nothing was made: the tool waits');
  assert.equal(GROUPS.find((x) => x[0] === 'waiting')[1], W8, 'Home\'s group');
  const W = await import('../../web/chat/words.js');
  assert.equal(W.chatState({ status: 'waiting', lastEnd: 'ok', hasMessage: true }).text, W8, 'the chat says the same');
  assert.equal(W.chatState({ status: 'waiting', lastEnd: 'stopped', hasMessage: true }).text, W8, 'after your Stop too');
  assert.equal(foldLine(3), 'Waiting more than 6 hours: 3');
  for (const f of ['lib.js', 'home.js', 'chat/sidebar.js', 'chat/words.js', 'tiacards.js', 'settings.js', 'homefold.js']) assert.doesNotMatch(src(f), /'Finished'|`Finished /, f);
});

test('a turn that is over is Finished (green), a session nobody has written to yet is Ready, an ended one is Ended', () => {
  assert.deepEqual(stateOf({ kind: 'chat', status: 'waiting', lastMessage: 'Done: the cart is a list now.' }), { key: 'waiting', text: 'Waits for your message', rank: 2 });
  assert.deepEqual(stateOf({ kind: 'chat', status: 'waiting', lastMessage: '' }), { key: 'waiting', text: 'Ready', rank: 2 }, 'no message of Claude yet: it has not finished anything');
  assert.equal(stateOf({ kind: 'claude', status: 'waiting' }).text, 'Ready');
  assert.equal(stateOf({ kind: 'claude', status: 'ended' }).text, 'Ended');
  assert.equal(stateOf({ kind: 'claude', status: 'ended' }).key, 'ended', 'the key stays');
  assert.equal(stateOf({ kind: 'chat', status: 'working', background: true }).text, 'Working in the background');
  assert.equal(stateOf({ kind: 'chat', status: 'working' }).text, 'Working');
  assert.equal(stateOf({ kind: 'shell', status: 'waiting' }).text, 'Terminal');
  assert.equal(stateOf({ kind: 'chat', status: 'waiting', limit: { text: 'x' }, lastMessage: 'a' }).text, 'Limit reached', 'a limit is still a limit');
  // xchat LBL-21: a provider that refused the sign-in is no limit; Home and the list say what the chat says.
  assert.deepEqual(stateOf({ kind: 'chat', status: 'waiting', limit: { error: 'auth', text: 'x' }, lastMessage: 'a' }), { key: 'limit', text: 'Sign-in refused', rank: 1 }, 'still under Needs you');
  assert.equal(stateOf({ kind: 'claude', status: 'waiting', limit: { error: 'auth' } }).text, 'Sign-in refused');
  assert.equal(stateOf({ kind: 'claude', status: 'waiting', limit: { error: 'rate' } }).text, 'Limit reached');
});

test('a chat whose last turn ended in an error does not read Finished in the list', () => {
  assert.equal(stateOf({ kind: 'chat', status: 'waiting', lastMessage: 'x', endedInError: true }).text, 'Stopped with an error');
  assert.equal(stateOf({ kind: 'chat', status: 'waiting', lastMessage: '', endedInError: true }).text, 'Stopped with an error');
  assert.equal(stateOf({ kind: 'chat', status: 'waiting', lastMessage: 'x', endedInError: false }).text, 'Waits for your message');
});

test('a terminal with a command still running in the background stays Finished, with its note', () => {
  const s = { kind: 'claude', status: 'waiting', lastMessage: 'Started the dev server.', bgCommands: 1 };
  assert.equal(stateOf(s).text, 'Waits for your message');
  assert.equal(bgCommandNote(s), BG_COMMAND_LINE);
});

test('Home\'s group is Finished (waiting and ended), its fold line says so, the list says the same', () => {
  const g = GROUPS.find((x) => x[0] === 'waiting');
  assert.equal(g[1], 'Waits for your message');
  assert.deepEqual(g[2], ['waiting', 'ended'], 'the keys stay');
  assert.equal(foldLine(12), 'Waiting more than 6 hours: 12');
  assert.equal(foldLine(1), 'Waiting more than 6 hours: 1');
  const machines = [{ machine: null, machineLabel: 'W', status: 'online', sessions: [{ name: 'a', kind: 'chat', chatId: 'a', status: 'waiting', cwd: '/w/a' }] }];
  assert.deepEqual(sideGroups(machines, { group: 'state' }).map((x) => x.label), ['Waits for your message']);
});

test('Settings, the notifications and Tia\'s cards use the same words', () => {
  assert.match(src('settings.js'), /EVENT_LABELS = \{ waiting: 'Waits for your message', attention: 'Needs your OK', limit: 'Limit reached', ended: 'Ended',/);
  assert.match(src('store.js'), /waiting: 'has finished',/);
  assert.match(src('store.js'), /ended: 'has ended',/);
  assert.match(src('tiacards.js'), /waiting: 'Waits for your message',/);
  assert.match(src('tiacards.js'), /ended: 'Ended',/);
  assert.doesNotMatch(src('tiacards.js'), /Waiting for your next message/);
});

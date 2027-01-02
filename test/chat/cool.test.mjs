// A session nobody reads keeps its events packed (src/chat/timeline.mjs): they come back as they were, with their numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chat } from '../../src/chat/chat.mjs';
import { Timeline } from '../../src/chat/timeline.mjs';
import { searchChats } from '../../src/chat/search.mjs';
import { todoEvents } from '../../src/chat/engines/claude-content.mjs';
import { todosOf } from '../../src/chat/engines/claude-pieces.mjs';

const filled = () => {
  const t = new Timeline();
  t.reset([{ kind: 'user', text: 'find the red door', messageId: 'm1', at: 1, agent: null }, { kind: 'tool', id: 'a', name: 'Read', input: { p: 'x' }, agent: null }, { kind: 'text', text: 'a blue door in an agent', agent: 'a' }], 5000);
  t.push({ kind: 'text', text: 'The red door is here.' });
  return t;
};
const chatOf = (t) => Object.assign(t, { id: 'c', cwd: '/w/p', statusAt: 1, currentTitle: () => 'T' });

test('a packed list comes back as it was, numbered as before, and the next number never moves', () => {
  const t = filled();
  const before = structuredClone(t.events);
  const { epoch, next } = t;
  assert.equal(t.cool(), true);
  assert.equal(t.cool(), false);
  assert.equal(t.next, next);
  assert.deepEqual(t.events, before);
  assert.equal(t.epoch, epoch);
  assert.deepEqual(t.window(5001, epoch), { reset: false, events: before.slice(1) });
});

test('a push and an earlier part go on a packed list as on a read one', () => {
  const t = filled();
  t.cool();
  assert.equal(t.push({ kind: 'notice', level: 'info', text: 'later' }).i, 5004);
  t.cool();
  t.prepend([{ kind: 'user', text: 'first', agent: null }]);
  assert.deepEqual(t.events.map((e) => e.i), [4999, 5000, 5001, 5002, 5003, 5004]);
});

test('the search finds the same in a packed session, and leaves it packed', () => {
  const t = chatOf(filled());
  const open = searchChats([t], ['red', 'door']);
  t.cool();
  const used = t.usedAt;
  assert.deepEqual(searchChats([t], ['red', 'door']), open);
  assert.equal(open.hits[0].messageId, 'm1');
  assert.equal(searchChats([t], ['blue']).hits.length, 0);
  assert.equal(t.usedAt, used);
});

test('what is kept for the to-do list gives the same list', () => {
  const events = [
    { kind: 'tool', id: '1', name: 'TaskCreate', full: { subject: 'one' }, agent: null },
    { kind: 'tool-result', id: '1', ok: true, text: 'Task #1 created', agent: null },
    { kind: 'tool', id: '2', name: 'Bash', input: {}, agent: null },
    { kind: 'tool-result', id: '2', ok: true, text: 'x', agent: null },
    { kind: 'tool', id: '3', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' }, agent: null },
    { kind: 'tool', id: '4', name: 'TodoWrite', input: { todos: [] }, agent: 'a' },
  ];
  assert.equal(todoEvents(events).length, 3);
  assert.deepEqual(todosOf(todoEvents(events)), todosOf(events));
});

test('a session is packed only while nobody follows it, and soon after the start when nobody looked', () => {
  const chat = new Chat({ id: '00000000-0000-4000-8000-000000000001', engine: 'claude', cwd: process.cwd(), profile: 'auto' });
  chat.push({ kind: 'text', text: 'hello', agent: null });
  const page = () => {};
  chat.on('change', page);
  assert.equal(chat.coolIfIdle(0), false, 'a page follows it');
  chat.off('change', page);
  chat.looked = true;
  assert.equal(chat.events.length, 1);
  assert.equal(chat.coolIfIdle(60_000), false, 'read just now');
  assert.equal(chat.coolIfIdle(60_000, Date.now() + 61_000), true);
  chat.push({ kind: 'text', text: 'again', agent: null });
  chat.looked = false;
  assert.equal(chat.coolIfIdle(60_000), true, 'never looked at');
});

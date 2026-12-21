// The posts skill's one card (skills/posts/SKILL.md: AskUserQuestion with header Publish, neither option marked) is
// the owner's alone: "Allow everything" with Questions on Answer by itself never answers it (src/chat/asks.mjs
// allAnswers), and never allows a posting tool's held call either (allAllows, src/posthold.mjs). Any other question is
// still answered as before.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('allpublish');
test.after(() => box.cleanup());

const { allAnswers, allAllows } = await import('../../src/chat/asks.mjs');
const { ALL } = await import('../../src/bypassgate.mjs');

function chatOf() {
  const said = [];
  const chat = {
    permissionMode: ALL, bypass: true, liveMode: null, engine: { id: 'claude', label: 'Claude Code' }, cwd: box.root,
    o: { allEverything: () => true }, pending: new Map(), grants: new Set(),
    session: { answer: (request, a) => said.push({ request, a }) }, push: () => {}, changed: () => {}, emit: () => {},
  };
  return { chat, said };
}
const question = (header, labels = ['Publish', 'Do not publish']) => ({
  type: 'question', tool: 'AskUserQuestion', request: 'q1',
  full: { questions: [{ question: 'Publish on X (zernio) now?\n\nHoprig 0.6.0 is out', header, options: labels.map((label) => ({ label, description: '' })), multiSelect: false }] },
});

test('allAnswers for an AskUserQuestion with header Publish and no marked option returns false', () => {
  const { chat, said } = chatOf();
  const ev = question('Publish');
  chat.pending.set(ev.request, ev);
  assert.equal(allAnswers(chat, ev), false);
  assert.equal(said.length, 0, 'nothing answered');
  assert.ok(chat.pending.has(ev.request), 'the card stays for the owner');
});

test('a Publish header is the owner\'s also with a marked option, and in any case of letters', () => {
  for (const header of ['Publish', 'publish', ' PUBLISH ']) {
    const { chat, said } = chatOf();
    const ev = question(header, ['Publish (Recommended)', 'Do not publish']);
    chat.pending.set(ev.request, ev);
    assert.equal(allAnswers(chat, ev), false, header);
    assert.equal(said.length, 0, header);
  }
});

test('another question is still answered by itself', () => {
  const { chat } = chatOf();
  const ev = question('Color', ['Blue (Recommended)', 'Red']);
  chat.pending.set(ev.request, ev);
  let answered = null;
  chat.session.answer = (request, a) => {
    answered = a;
  };
  assert.equal(allAnswers(chat, ev), true);
  assert.ok(answered);
});

test('Allow everything never allows a posting tool\'s held call; another MCP tool is allowed as before', () => {
  const { chat } = chatOf();
  const ask = (tool) => ({ type: 'permission', tool, full: { content: 'hi' }, reasonType: 'hook', owner: 'hook' });
  assert.equal(allAllows(chat, ask('mcp__zernio__create_post'), 'bypassPermissions'), null);
  assert.equal(allAllows(chat, ask('mcp__buffer-2__delete_post'), 'bypassPermissions'), null);
  assert.deepEqual(allAllows(chat, ask('mcp__zernio__list_posts'), 'bypassPermissions'), { ok: true });
});

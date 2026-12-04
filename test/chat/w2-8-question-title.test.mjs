// W2-8: with a question waiting, a screen reader heard "Claude needs your answer: AskUserQuestion": the ask's title was
// the tool's name (src/chat/engines/claude-parse.mjs #ask). A question's title is now its first question's words.
import assert from 'node:assert/strict';
import test from 'node:test';

const P = await import('./protocol.mjs');
const ask = (tool, input, more = {}) => P.parseLine({ type: 'control_request', request_id: 'R', request: { subtype: 'can_use_tool', tool_name: tool, input, tool_use_id: 't', ...more } })[0];

test('W2-8: a question is titled by its first question, never by the tool name', () => {
  const q = ask('AskUserQuestion', { questions: [{ question: 'Which colour for the button?', header: 'Colour', options: [{ label: 'Blue' }, { label: 'Red' }] }, { question: 'And the size?', options: [] }] });
  assert.equal(q.type, 'question');
  assert.equal(q.title, 'Which colour for the button?');
  assert.doesNotMatch(q.title, /AskUserQuestion/);
  // No words to take: a plain name, not the tool's.
  assert.equal(ask('AskUserQuestion', { questions: [] }).title, 'a question');
  assert.equal(ask('AskUserQuestion', {}).title, 'a question');
  // A long question is cut.
  assert.equal(ask('AskUserQuestion', { questions: [{ question: `Pick\n  ${'x'.repeat(400)}` }] }).title.length <= 200, true);
  // Other tools keep their title as before.
  assert.equal(ask('Bash', { command: 'ls' }).title, 'Bash');
  assert.equal(ask('Bash', { command: 'ls' }, { title: 'Run ls' }).title, 'Run ls');
});

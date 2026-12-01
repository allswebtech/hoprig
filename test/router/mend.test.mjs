// The mend ladder's own pieces (src/router/mend.mjs): which mend a refusal asks for, what each one takes away, what is
// remembered for an hour, and the words of a conversation that is too long. No network, no files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyStep, createMendMemory, MEND_ROWS, mendsFor, tooLongWords } from '../../src/router/mend.mjs';

const think = (text = 'a', signature = 'sig') => ({ type: 'thinking', thinking: text, signature });
const convo = () => ({
  model: 'm',
  thinking: { type: 'enabled', budget_tokens: 1000 },
  messages: [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: [think(), { type: 'redacted_thinking', data: 'x' }, { type: 'text', text: 'one' }] },
    { role: 'user', content: [{ type: 'text', text: 'again' }] },
    { role: 'assistant', content: [think('b'), { type: 'tool_use', id: 't1', name: 'x', input: {} }] },
  ],
});

test('a refusal asks for the mends whose words it holds, the too-long one first', () => {
  assert.deepEqual(mendsFor('messages.1.content.0: Invalid `signature` in `thinking` block'), ['signature']);
  assert.deepEqual(mendsFor('Unsupported value for anthropic-beta header'), ['beta']);
  assert.deepEqual(mendsFor('cache_control.ttl: not allowed'), ['cachettl']);
  assert.deepEqual(mendsFor('prompt is too long: 250000 tokens > 200000 maximum'), ['toolong']);
  assert.deepEqual(mendsFor("This model's maximum context length is 131072 tokens"), ['toolong']);
  assert.deepEqual(mendsFor('something else entirely'), []);
  assert.deepEqual(MEND_ROWS.map((r) => r.name), ['toolong', 'signature', 'beta', 'cachettl']);
});

test('signature, first step: the signature fields and the redacted blocks go, the thinking text stays', () => {
  const ctx = { json: convo(), headers: {}, profileIsAnthropic: false };
  assert.equal(applyStep('signature:1', ctx), true);
  const [, a1, , a2] = ctx.json.messages;
  assert.deepEqual(a1.content.map((b) => b.type), ['thinking', 'text']);
  assert.equal('signature' in a1.content[0], false);
  assert.equal('signature' in a2.content[0], false);
  assert.equal(ctx.json.thinking.type, 'enabled', 'the request still thinks');
  assert.equal(applyStep('signature:1', ctx), false, 'nothing left to take away');
});

test('signature, second step: the thinking blocks and the thinking field go; an emptied message goes', () => {
  const ctx = { json: convo(), headers: {}, profileIsAnthropic: false };
  ctx.json.messages.push({ role: 'user', content: 'x' }, { role: 'assistant', content: [think('only')] });
  assert.equal(applyStep('signature:2', ctx), true);
  assert.equal('thinking' in ctx.json, false);
  assert.deepEqual(ctx.json.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  assert.deepEqual(ctx.json.messages[1].content.map((b) => b.type), ['text']);
});

test('toward Anthropic only the messages made elsewhere lose their thinking, and the latest one of Anthropic stays', () => {
  const ctx = { json: convo(), headers: {}, profileIsAnthropic: true, elsewhere: new Set([1]) };
  assert.equal(applyStep('signature:1', ctx), true);
  assert.deepEqual(ctx.json.messages[1].content.map((b) => b.type), ['text']);
  assert.deepEqual(ctx.json.messages[3].content.map((b) => b.type), ['thinking', 'tool_use'], 'Anthropic made it: untouched');
  assert.equal(ctx.json.thinking.type, 'enabled');
  const none = { json: convo(), headers: {}, profileIsAnthropic: true, elsewhere: new Set() };
  assert.equal(applyStep('signature:1', none), false, 'nothing is known to be foreign: nothing is removed');
  assert.equal(applyStep('signature:2', none), false);
});

test('beta: the value the refusal names goes, else every value outside the keep list', () => {
  const h = () => ({ 'anthropic-beta': 'claude-code-20250219,context-management-2025-06-27,interleaved-thinking-2025-05-14' });
  let ctx = { json: {}, headers: h(), text: 'Unsupported value: context-management-2025-06-27' };
  assert.equal(applyStep('beta', ctx), true);
  assert.equal(ctx.headers['anthropic-beta'], 'claude-code-20250219,interleaved-thinking-2025-05-14');
  ctx = { json: {}, headers: h(), text: 'unsupported header' };
  assert.equal(applyStep('beta', ctx), true);
  assert.equal(ctx.headers['anthropic-beta'], 'claude-code-20250219,interleaved-thinking-2025-05-14');
  ctx = { json: {}, headers: {}, text: '' };
  assert.equal(applyStep('beta', ctx), false);
});

test('cache marks: the ttl goes first, then the marks', () => {
  const mk = () => ({ system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: [{ role: 'user', content: [{ type: 'text', text: 'u', cache_control: { type: 'ephemeral', ttl: '5m' } }] }], tools: [{ name: 't', cache_control: { type: 'ephemeral' } }] });
  const ctx = { json: mk(), headers: {} };
  assert.equal(applyStep('cachettl:1', ctx), true);
  assert.deepEqual(ctx.json.system[0].cache_control, { type: 'ephemeral' });
  assert.equal(applyStep('cachettl:1', ctx), false);
  assert.equal(applyStep('cachettl:2', ctx), true);
  assert.equal(JSON.stringify(ctx.json).includes('cache_control'), false);
});

test('a mend that worked is kept for an hour for that provider (and that session toward Anthropic)', () => {
  let t = 1000;
  const mem = createMendMemory(() => t);
  assert.deepEqual(mem.get('kimi', ''), []);
  mem.note('kimi', '', ['signature:1', 'beta']);
  assert.deepEqual(mem.get('kimi', ''), ['signature:1', 'beta']);
  assert.deepEqual(mem.get('kimi', 's1'), [], 'another session of a provider that is not Anthropic: kept per provider, so key it by session only when asked');
  t += 59 * 60_000;
  assert.deepEqual(mem.get('kimi', ''), ['signature:1', 'beta']);
  t += 2 * 60_000;
  assert.deepEqual(mem.get('kimi', ''), [], 'an hour is over');
  mem.note('kimi', '', ['beta']);
  mem.forget('kimi', '');
  assert.deepEqual(mem.get('kimi', ''), []);
});

test('the messages served elsewhere: positions only, cleared when the list gets shorter', () => {
  const mem = createMendMemory(() => 5);
  mem.noteElsewhere('s1', 4);
  mem.noteElsewhere('s1', 8);
  assert.deepEqual([...mem.elsewhere('s1', 10)], [4, 8]);
  assert.deepEqual([...mem.elsewhere('s1', 6)], [], 'Claude Code compacted');
  assert.deepEqual([...mem.elsewhere('s1', 10)], [], 'and they are gone');
  assert.deepEqual([...mem.elsewhere('nobody', 10)], []);
});

test('too long: the figures come from the provider when it names them, else they are made so that Claude Code compacts', () => {
  assert.match(tooLongWords('prompt is too long: 250000 tokens > 200000 maximum', 1000).error.message, /^prompt is too long: 250000 tokens > 200000 maximum$/);
  assert.match(tooLongWords("This model's maximum context length is 131072 tokens. However, you requested 140000 tokens", 1000).error.message, /^prompt is too long: 140000 tokens > 131072 maximum$/);
  const guess = tooLongWords('input length and `max_tokens` exceed context limit', 400000);
  assert.equal(guess.type, 'error');
  assert.equal(guess.error.type, 'invalid_request_error');
  const m = /^prompt is too long: (\d+) tokens > (\d+) maximum$/.exec(guess.error.message);
  assert.ok(m && Number(m[1]) > Number(m[2]), guess.error.message);
});

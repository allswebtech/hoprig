// The block of JSON in a planning session's answer (src/work/proposal.mjs jsonBlock): an answer of fences that never
// close is read in one pass, not with one search to the end per fence (an answer of 200,000 characters of them held the
// dashboard's thread for seconds when the session ended), and every answer reads as the one pattern read it before.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ANSWER_MAX, jsonBlock, parseAnswer } from '../../src/work/proposal.mjs';

const ctx = { projects: ['shop'], project: 'shop', also: [] };

// The reading as one pattern, as it was: the reference every answer below is compared with.
function byPattern(answer) {
  let last = null;
  for (const m of String(answer).matchAll(/^[ \t]*(`{3,}|~{3,})[ \t]*json\b[^\n]*\n([\s\S]*?)\n[ \t]*\1[ \t]*$/gim)) last = m[2];
  return last;
}

test('an answer of fences that never close is refused at once', () => {
  const answer = '```json\n'.repeat(Math.floor(ANSWER_MAX / 8));
  const t0 = Date.now();
  assert.throws(() => parseAnswer(answer, ctx), (e) => e.details.code === 'no-block');
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `it took ${ms} ms`);
});

test('the blocks of an answer read as before', () => {
  assert.equal(jsonBlock('Here.\n```json\n{"a":1}\n```\nAnd the plan:\n```json\n{"b":2}\n```\n'), '{"b":2}');
  assert.equal(jsonBlock('```json\nnot closed\n\n~~~json\n{"c":3}\n~~~'), '{"c":3}');
  assert.equal(jsonBlock('````json\n```\n{}\n````'), '```\n{}');
  assert.equal(jsonBlock('  ```JSON the plan\n{}\n  ```  \n'), '{}');
  assert.equal(jsonBlock('```json\n\n```'), '');
  assert.equal(jsonBlock('```json\n```'), null);
  assert.equal(jsonBlock('no block here'), null);
});

test('many made-up answers read exactly as the pattern reads them', () => {
  const pieces = ['```json\n', '~~~json\n', '````json\n', '```JSON plan\n', '  ```json  \n', '```\n', '````\n', '~~~\n', '  ```  \n',
    '```\r\n', '```', '{"a":1}\n', 'text\n', '\n', '\r\n', ' ', '```json', 'x```json\n', '\t~~~~\n', '~~~~json\n', '```jsonx\n', '\r```json\n'];
  let seed = 7;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
  for (let n = 0; n < 5000; n++) {
    let s = '';
    for (let k = 1 + (next() % 12); k > 0; k--) s += pieces[next() % pieces.length];
    assert.equal(jsonBlock(s), byPattern(s), JSON.stringify(s));
  }
});

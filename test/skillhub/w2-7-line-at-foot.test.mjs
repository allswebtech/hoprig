// W2-7: the first chat of a project opened with "3 skills fit this project …" and a Review button between the first
// message and the first answer: the line was said when the session named its skills, before it answered. It is now
// said when the first turn ends, so it stands at the foot of the answer (src/chat/hear.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = fs.readFileSync(new URL('../../src/chat/hear.mjs', import.meta.url), 'utf8');
const caseOf = (name) => {
  const at = src.indexOf(`case '${name}':`);
  assert.ok(at > 0, name);
  return src.slice(at, src.indexOf('case ', at + 6));
};

test('W2-7: the skill line is not said when the session starts, only after a turn has ended', () => {
  assert.doesNotMatch(caseOf('session'), /sayFittingSkills/, 'not before the first answer');
  assert.match(caseOf('turn-end'), /turnEnd\(chat, ev\);\s*\n\s*sayFittingSkills\(chat\);/, 'after the turn-end event is pushed');
});

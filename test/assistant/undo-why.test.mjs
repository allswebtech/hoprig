// Why an Undo failed, as the result card says it (core.mjs undoWhy): the first line of the tool's error without its
// "Error: ", its "Next: …" and its full stop; and read in a time that grows with the length of the text only (code
// scan alert 111: a line with many ". Next: " and no end took seconds).
import assert from 'node:assert/strict';
import test from 'node:test';
import { undoWhy } from '../../src/assistant/core.mjs';

test('undoWhy: the reason alone, without Error, Next and the full stop', () => {
  assert.equal(undoWhy('Error: the task changed since. Next: look at the task.'), 'the task changed since');
  assert.equal(undoWhy('Error: the task list could not be read.\n<data>more</data>'), 'the task list could not be read');
  assert.equal(undoWhy('Error: it is off'), 'it is off');
  assert.equal(undoWhy('Error: one. Next: two. Next: three.'), 'one');
});

test('alert 111: a long line of repeated ". Next: " is read at once', () => {
  const line = `Error: x${'. Next: '.repeat(16_000)}\r`;
  const t = Date.now();
  assert.equal(undoWhy(line), 'x');
  assert.ok(Date.now() - t < 500, `${Date.now() - t} ms`);
});

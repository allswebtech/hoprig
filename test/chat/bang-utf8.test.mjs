// The output of a "!" command (src/chat/bang.mjs runBang) as the owner reads it: a letter of more than one byte that a
// pipe hands over in two reads is one letter, not two replacement marks. A stand-in child: no shell runs here.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';

const { runBang } = await import('../../src/chat/bang.mjs');
const tick = () => new Promise((r) => setImmediate(r));

test('a letter split between two reads of the pipe comes out whole, in the output and in each piece', async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {};
  const pieces = [];
  const run = runBang('/', 'echo café', { spawnImpl: () => child, onOutput: (t) => pieces.push(t), drainMs: 10, sinkMs: 10 });
  const word = Buffer.from('café ü\n', 'utf8');
  const cut = word.indexOf(0xc3) + 1; // after the first byte of "é"
  child.stdout.write(word.subarray(0, cut));
  await tick();
  child.stdout.write(word.subarray(cut));
  await tick();
  child.stderr.write(Buffer.from('ü', 'utf8').subarray(0, 1));
  await tick();
  child.stderr.write(Buffer.from('ü', 'utf8').subarray(1));
  await tick();
  child.emit('exit', 0);
  child.emit('close', 0);
  const r = await run;
  assert.equal(r.code, 0);
  assert.equal(r.output, 'café ü\nü');
  assert.equal(pieces.join(''), 'café ü\nü');
  assert.ok(!r.output.includes('�'), 'no replacement mark');
  child.stdout.destroy();
  child.stderr.destroy();
});

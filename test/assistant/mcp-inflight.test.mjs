// Tia's tool server (src/assistant/mcp.mjs serveMcp) keeps only the calls not yet answered: a long session's messages
// do not pile up. It once chained every answer onto the one before (Promise.all of the last chain and the new call),
// which held every answer until the session ended. Measured by what stays reachable: what the output's write returns
// is what an answered call resolves to, here a fresh object per answer; a chain holds them all, the set of calls not
// yet answered none (weak references to the first 1000, read after a full garbage collection).
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';
import { serveMcp } from '../../src/assistant/mcp.mjs';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

test('answered calls are let go while the session goes on', async () => {
  const input = new PassThrough();
  const first = [];
  let answers = 0;
  let wake = null;
  const output = {
    write() {
      answers += 1;
      const answer = { n: answers };
      if (first.length < 1000) first.push(new WeakRef(answer));
      if (wake) wake();
      return answer;
    },
  };
  const served = serveMcp({ input, output, client: { call: async () => ({ text: 'ok' }) } });
  const until = (n) => new Promise((resolve) => {
    const look = () => (answers >= n ? resolve() : (wake = look));
    look();
  });
  const settled = () => new Promise((r) => setImmediate(r));
  const COUNT = 5000;
  for (let i = 0; i < COUNT; i += 1000) {
    let lines = '';
    for (let j = i; j < i + 1000; j++) lines += `{"jsonrpc":"2.0","id":${j + 1},"method":"ping"}\n`;
    input.write(lines);
    await until(i + 1000);
  }
  for (let k = 0; k < 3; k++) {
    await settled();
    gc();
  }
  const held = first.filter((r) => r.deref() !== undefined).length;
  assert.ok(held < 100, `${held} of the first 1000 answers are still held after ${COUNT} messages`);
  input.end();
  await served;
  assert.equal(answers, COUNT);
});

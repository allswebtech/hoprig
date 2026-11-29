import assert from 'node:assert/strict';
import { loadAll } from '../src/loadall.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (id) => {
  await wait(id === 'a' ? 30 : id === 'b' ? 5 : 15);
  return id.toUpperCase();
};
assert.deepEqual(await loadAll(['a', 'b', 'c'], get), ['A', 'B', 'C']);
const started = Date.now();
await loadAll(['a', 'a', 'a', 'a'], get);
assert.ok(Date.now() - started < 100, 'all at once, not one after another');
console.log('ok');

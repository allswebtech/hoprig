import assert from 'node:assert/strict';
import { pageCount, pageOf } from '../src/page.mjs';

const items = ['a', 'b', 'c', 'd', 'e'];
assert.deepEqual(pageOf(items, 1, 2), ['a', 'b']);
assert.deepEqual(pageOf(items, 3, 2), ['e']);
assert.deepEqual(pageOf(items, 4, 2), []);
assert.equal(pageCount(items, 2), 3);
assert.throws(() => pageOf(items, 0, 2), RangeError);
console.log('ok');

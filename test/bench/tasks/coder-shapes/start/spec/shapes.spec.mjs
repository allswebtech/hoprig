import assert from 'node:assert/strict';
import { circle, rectangle, square } from '../src/shapes.mjs';

assert.equal(square(3), 9);
assert.equal(rectangle(2, 5), 10);
assert.equal(circle(1), Math.PI);
for (const bad of [-1, NaN, Infinity, '3', null]) {
  assert.throws(() => square(bad), { name: 'RangeError', message: 'size must be a non-negative number' });
  assert.throws(() => rectangle(1, bad), RangeError);
  assert.throws(() => rectangle(bad, 1), RangeError);
  assert.throws(() => circle(bad), RangeError);
}
console.log('ok');

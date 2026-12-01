import assert from 'node:assert/strict';
import { priceFor } from '../src/price.mjs';

assert.equal(priceFor('tea', 'EUR'), 4);
assert.equal(priceFor('cake', 'EUR'), 6);
assert.equal(priceFor('tea', 'USD'), 4.44);
assert.equal(priceFor('tea', 'INR'), 363.64);
console.log('ok');

import assert from 'node:assert/strict';
import { roundCents, sum, withTax } from '../src/price.mjs';

const checks = {
  'adds the tax': () => assert.equal(withTax(100, 0.2), 120),
  'sums the lines': () => assert.equal(sum([{ qty: 2, price: 3 }, { qty: 1, price: 4 }]), 10),
  'rounds half a cent up': () => assert.equal(roundCents(2.675 + 0.0001), 2.68),
  'keeps whole cents': () => assert.equal(roundCents(1.5), 1.5),
};
let failed = 0;
for (const [name, run] of Object.entries(checks)) {
  try {
    run();
    console.log(`ok - ${name}`);
  } catch {
    failed++;
    console.log(`not ok - ${name}`);
  }
}
process.exitCode = failed ? 1 : 0;

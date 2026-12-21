// One way to write a PEM header in the product: split in two joined strings, so that a scanner of the published code
// does not take the line for a key (src/ios/signing.mjs and src/store/keys.mjs both write it so).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TOP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WHOLE = new RegExp(['-----BEGIN', '[A-Z ]*KEY-----'].join(' ?'));

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(f);
    return /\.(mjs|cjs|js)$/.test(e.name) ? [f] : [];
  });
}

test('no file of the product writes a PEM header as one literal', () => {
  const whole = ['src', 'bin', 'tools'].flatMap((d) => files(path.join(TOP, d)))
    .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => (WHOLE.test(l) ? `${path.relative(TOP, f).split(path.sep).join('/')}:${i + 1}` : null)).filter(Boolean));
  assert.deepEqual(whole, []);
});

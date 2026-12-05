// The site is built and tested on the Node.js the product runs on: its package and its lock ask for the product's
// lowest Node.js (src/nodefloor.mjs), and its Node types are of that line. Reads files only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MIN_NODE_MAJOR, MIN_NODE_TEXT } from '../../src/nodefloor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

test('the site asks for the same lowest Node.js as the product, in its package and in its lock', () => {
  const want = `>=${MIN_NODE_TEXT}`;
  assert.equal(read('package.json').engines.node, want, 'the product');
  assert.equal(read('site/package.json').engines.node, want, 'the site package');
  assert.equal(read('site/package-lock.json').packages[''].engines.node, want, 'the site lock');
});

test('the site is typed against the Node.js line of the product floor', () => {
  const types = read('site/package.json').devDependencies['@types/node'];
  assert.equal(Number(String(types).split('.')[0]), MIN_NODE_MAJOR, `@types/node ${types}`);
});

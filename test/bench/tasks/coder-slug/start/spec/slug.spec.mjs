import assert from 'node:assert/strict';
import { slugify } from '../src/slug.mjs';

assert.equal(slugify('Hello World'), 'hello-world');
assert.equal(slugify('  Many   spaces  '), 'many-spaces');
assert.equal(slugify('Rock & Roll!'), 'rock-roll');
assert.equal(slugify('Café déjà vu'), 'cafe-deja-vu');
assert.equal(slugify('--Already-a-slug--'), 'already-a-slug');
assert.equal(slugify('Version 2.0'), 'version-2-0');
assert.equal(slugify('!!!'), '');
console.log('ok');

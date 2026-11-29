import assert from 'node:assert/strict';
import { loadConfig } from '../src/load.mjs';

const c = loadConfig(new URL('../config/app.json', import.meta.url));
assert.equal(c.name, 'mailer');
assert.equal(c.timeout, 30);
assert.equal(c.workers, 4);
assert.equal(c.queue, 'mail');
console.log('ok');

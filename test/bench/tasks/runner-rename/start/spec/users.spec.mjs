import assert from 'node:assert/strict';
import { isAdmin } from '../src/admin.mjs';
import { report } from '../src/report.mjs';
import { loadUser } from '../src/users.mjs';

assert.equal(loadUser(1).name, 'Asha');
assert.equal(loadUser(9), null);
assert.equal(report(), 'Asha\nRavi');
assert.equal(isAdmin(1), true);
assert.equal(isAdmin(2), false);
console.log('ok');

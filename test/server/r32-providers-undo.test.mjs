// PROVIDERS-13: Remove on a provider's page has Undo, as archive and the other removals have: for a short while the
// provider comes back as it was, its key, its name and its place in Auto mode's order.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { KEY, setUp } from './r32-providers-setup.mjs';

const { call, addKey, bodies } = await setUp('r32undo');
const { readProfile } = await import('../../src/profiles.mjs');
const { getAutoSwitch, setAutoSwitch } = await import('../../src/autoswitch.mjs');

test('PROVIDERS-13: removed, then put back by Undo with its key, its name and its place; an Undo works once', async () => {
  await addKey({ name: 'one', label: 'One' });
  await addKey({ name: 'two', label: 'Two' });
  setAutoSwitch({ order: ['one', 'two'], payPerUse: true });
  const before = readProfile('one');
  const r = await call('/api/accounts/one/delete', {});
  assert.equal(r.status, 200);
  assert.match(r.json.undo, /^[A-Za-z0-9_-]{16,}$/);
  assert.equal(readProfile('one'), null);
  assert.deepEqual(getAutoSwitch().order, ['two']);
  assert.equal((await call('/api/accounts/two/put-back', { undo: r.json.undo })).status, 404, 'an Undo is for its own provider');
  const back = await call('/api/accounts/one/put-back', { undo: r.json.undo });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(back.json.label, 'One');
  assert.deepEqual(readProfile('one').env, before.env);
  assert.equal(readProfile('one').label, 'One');
  assert.deepEqual(getAutoSwitch().order, ['one', 'two'], 'its place in the order');
  assert.equal((await call('/api/accounts/one/put-back', { undo: r.json.undo })).status, 404, 'once');
  assert.ok(!bodies.join('\n').includes(KEY), 'no answer carries the key');
});

test('PROVIDERS-13: the page gives the toast its Undo, and the docs say so', () => {
  const page = fs.readFileSync(new URL('../../web/accounts.js', import.meta.url), 'utf8');
  const fn = page.slice(page.indexOf('async function removeProvider'), page.indexOf('/** A provider no coding tool'));
  assert.match(fn, /undoToast\(`\$\{a\.label\} removed`/);
  assert.match(fn, /\/put-back`\), \{ undo: r\.undo \}/);
  const doc = fs.readFileSync(new URL('../../docs/PROVIDERS.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(doc.includes('The toast after **Remove** has **Undo** for a few seconds: it puts the provider back as it was, with its key, its name and its place in Auto mode\'s order.'));
});

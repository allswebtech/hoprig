// PROVIDERS-14: a second key of the same kind gets a name to show of its own, as its short name does, so two rows of
// Providers never read alike.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setUp } from './r32-providers-setup.mjs';

const { call, addKey } = await setUp('r32names');
const { readProfile } = await import('../../src/profiles.mjs');

test('PROVIDERS-14: the second Claude API key is Claude API 2, by the defaults and by the save itself', async () => {
  let d = (await call('/api/accounts')).json.defaults;
  assert.deepEqual([d.api.name, d.api.label], ['claude-api', 'Claude API']);
  assert.equal((await addKey({ name: d.api.name, label: d.api.label })).status, 200);
  d = (await call('/api/accounts')).json.defaults;
  assert.deepEqual([d.api.name, d.api.label], ['claude-api2', 'Claude API 2'], 'the page fills in a name of its own');
  assert.equal(d.openai.label, 'OpenAI API', 'another kind keeps its plain name');
  // A page that sends no name to show: the server numbers it the same way.
  const r = await addKey({ name: 'claude-api2', label: '' });
  assert.equal(r.status, 200);
  assert.equal(readProfile('claude-api2').label, 'Claude API 2');
  d = (await call('/api/accounts')).json.defaults;
  assert.deepEqual([d.api.name, d.api.label], ['claude-api3', 'Claude API 3']);
});

test('PROVIDERS-14: the docs say how a second provider of a kind is named', async () => {
  const fs = await import('node:fs');
  const doc = fs.readFileSync(new URL('../../docs/PROVIDERS.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(doc.includes('A second provider of the same kind gets its number in the name it shows (Claude API 2), as its short name does (claude-api2), so two rows never read alike.'));
});

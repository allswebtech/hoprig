// A computer that follows by a grant replaces the entry its grant names (by workspace label). The fallback by the dashboard
// id it sends itself never takes an entry listed as another computer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('claimtwingrant');
test.after(() => box.cleanup());
const S = await import('../../src/machines/store.mjs');
const { followedEntry } = await import('../../src/machines/link.mjs');
const ID = 'a'.repeat(32);

test('the dashboard-id fallback takes no entry labelled as another computer', () => {
  S.saveMachines([{ name: 'delta', label: 'delta', via: 'url', token: 'hop_x', url: 'https://delta.example.test', info: { workspace: 'delta', id: ID } }]);
  assert.equal(followedEntry(S.loadMachines(), 'beta', ID), null);
});

test('the fallback takes the same dashboard with no workspace label, and the label match wins', () => {
  S.saveMachines([{ name: 'old-box', label: 'old', via: 'url', token: 'hop_x', url: 'https://old.example.test', info: { id: ID } }]);
  assert.equal(followedEntry(S.loadMachines(), 'beta', ID).name, 'old-box');
  S.saveMachines([{ name: 'b1', via: 'url', token: 'hop_x', url: 'https://b.example.test', info: { workspace: 'beta' } }, { name: 'old-box', via: 'url', token: 'hop_x', url: 'https://o.example.test', info: { id: ID } }]);
  assert.equal(followedEntry(S.loadMachines(), 'beta', ID).name, 'b1');
});

// What a row of the Tools page says and offers.
import assert from 'node:assert/strict';
import test from 'node:test';

await import('../chat/fakedom.mjs');
globalThis.location = { hash: '#/tools', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', search: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { toolRow } = await import('../../web/tools.js');

const base = { needsAdd: true, size: 33 * 1048576, installed: null, update: false, runs: { ok: true }, adding: null };

test('not added: its size and Add; added: its disk, Open and Remove; a newer pin: Update', () => {
  assert.deepEqual(toolRow(base), { state: 'Download: 33 MB', primary: 'add', remove: false, update: false });
  const added = { ...base, installed: { version: '1', bytes: 35 * 1048576 } };
  assert.deepEqual(toolRow(added), { state: '35 MB on the disk', primary: 'open', remove: true, update: false });
  assert.match(toolRow({ ...added, update: true }).state, /Update available/);
  assert.equal(toolRow({ ...added, update: true }).update, true);
});

test('being added: how far and Stop; cannot run: why, and only Remove when it is there; nothing to add: Open', () => {
  assert.deepEqual(toolRow({ ...base, adding: { done: 5, total: 10 } }).primary, 'stop');
  assert.match(toolRow({ ...base, adding: { done: 5, total: 10 } }).state, /50%/);
  assert.deepEqual(toolRow({ ...base, runs: { ok: false, why: 'Install ffmpeg first.' } }), { state: 'Install ffmpeg first.', primary: null, remove: false, update: false });
  assert.deepEqual(toolRow({ ...base, needsAdd: false, size: 0 }), { state: 'Nothing to download', primary: 'open', remove: false, update: false });
});

// Tia → Activity asked a computer that was removed from the hub for its coding tools (GET /m/<name>/api/chats/tools,
// 404), because her older entries still name it. A computer that is not in the hub's list is never asked; this
// computer and a listed one still are.
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import '../chat/fakedom.mjs';

const asked = [];
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location ??= { hash: '', pathname: '/', search: '' };
const json = (data) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data });
globalThis.fetch = async (url) => {
  asked.push(String(url));
  if (/\/api\/machines\/sessions$/.test(url)) return json({ machines: [{ machine: null, label: 'This computer', sessions: [], profiles: [] }, { machine: 'box4', label: 'box4', sessions: [], profiles: [] }] });
  if (/\/api\/chats\/tools$/.test(url)) return json({ tools: [{ id: 'claude', name: 'Claude Code' }] });
  return json({});
};
const { placeAt } = await import('../../web/tia.js');
const { store } = await import('../../web/store.js');

test('a removed computer named by an old entry is never asked; this one and a listed one are', async () => {
  mock.timers.enable({ apis: ['setTimeout'] }); // the store's next poll stays unrun
  try {
    await store.refresh();
    assert.deepEqual(store.all.map((m) => m.machine), [null, 'box4']);
    asked.length = 0;
    const gone = placeAt('old-box');
    assert.equal(gone.tools, 1, 'no list is known: the tool is not named, as for Claude Code alone');
    assert.equal(gone.computer('old-box'), 'old-box');
    placeAt('box4');
    placeAt('this');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(asked.filter((u) => /chats\/tools/.test(u)).sort(), ['/api/chats/tools', '/m/box4/api/chats/tools']);
  } finally {
    mock.timers.reset();
  }
});

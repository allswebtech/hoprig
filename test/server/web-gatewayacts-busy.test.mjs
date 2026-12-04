// CHK-P6: Start and Restart on TRouteAI's page say what they do in a busy toast. A start or restart that takes longer
// than two minutes must still show it until the answer comes: the toast ends with the answer, not at a fixed time,
// and the busy line under Manage stays as long. A stand-in fetch whose answer comes when the test says; mocked timers.
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', replace() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

let answer = null;
globalThis.fetch = (u) => new Promise((resolve) => {
  answer = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true, lines: [`Started ${String(u).includes('restart') ? 'again' : 'it'}`] }) });
});

const { h } = await import('../../web/lib.js');
const { startIt } = await import('../../web/gatewayacts.js');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const busyToast = () => document.body.querySelector('.toast.busy');

test('CHK-P6: the busy toast of a start stays past two minutes, until the answer, and goes with it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let reloaded = 0;
    const ctx = { g: { id: 'trouteai', title: 'TRouteAI', service: {} }, computer: 'test-pc', out: h('div'), reload: () => { reloaded += 1; } };
    const done = startIt(ctx);
    await flush();
    assert.ok(busyToast(), 'Starting TRouteAI… is shown at once');
    mock.timers.tick(5 * 60_000);
    await flush();
    assert.ok(busyToast(), 'five minutes later, with no answer yet, it is still shown');
    assert.ok(ctx.out.querySelector('.spinner'), 'and the busy line under Manage too');
    answer();
    await done;
    assert.equal(busyToast(), null, 'the answer came: the busy toast is gone');
    assert.equal(reloaded, 1);
  } finally {
    mock.timers.reset();
  }
});

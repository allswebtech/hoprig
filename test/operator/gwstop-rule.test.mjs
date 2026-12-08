// GWSTOP-1 and GWSTOP-2: the Operator's gateway rule and Tia's restart act never act on an old "not running" (a
// stop or start under way or in the last minute, the gateway's own draining answer, a gateway that answers now), and
// a restart is whole: a start that does not come up is tried once more, then said as a card with Start.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gwstop-rule');
const P = await import('../../src/addons/gatewaypress.mjs');
const M = await import('../../src/operator/mends.mjs');
const { defaultActs } = await import('../../src/operator/sources.mjs');
const { detectProvider } = await import('../../src/operator/detect/provider.mjs');
const { ruleFor } = await import('../../src/operator/rules.mjs');

// A made-up gateway's port that answers `code` on /healthz and /health.
let code = 200;
// code 0: no answer at all (the connection is dropped), as a gateway that has ended.
const srv = http.createServer((q, s) => { if (!code) return q.socket.destroy(); s.statusCode = code; s.end(); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
test.after(() => { srv.close(); box.cleanup(); });

const gateway = (over = {}) => {
  const calls = [];
  return { calls, id: 'gw1', title: 'Gateway one', gateway: { port: () => port }, status: async () => ({ running: false }), stop: async () => (calls.push('stop'), { ok: true }), start: async () => (calls.push('start'), { ok: true }), ...over };
};
const fresh = () => { P.restorePress('gw1', null); P.clearGaveUp('gw1'); code = 200; };

test('GWSTOP-1: the rule does nothing while a stop or start runs or just ended, while the gateway drains (503), or when it answers now', async () => {
  for (const setUp of [
    () => P.pressBegin('gw1', 'stop'),
    () => P.pressEnd('gw1', P.pressBegin('gw1', 'start', Date.now() - 5000)),
    () => { code = 503; },
  ]) {
    fresh();
    setUp();
    const a = gateway();
    await assert.rejects(defaultActs({ gateways: () => [a] }).restartGateway({ addon: 'gw1' }, { by: 'tia' }), (e) => e.refusal?.code === 'settling');
    assert.deepEqual(a.calls, [], 'nothing stopped, nothing started');
  }
  fresh();
  const up = gateway({ status: async () => ({ running: true }) });
  await assert.rejects(defaultActs({ gateways: () => [up] }).restartGateway({ addon: 'gw1' }, { by: 'tia' }), (e) => e.refusal?.code === 'settling');
  assert.deepEqual(up.calls, []);
  // Tia's act asks the same.
  P.pressBegin('gw1', 'stop');
  const t = gateway();
  const r = await M.restartGateway({ id: 'gw1' }, { find: () => t });
  assert.equal(r.ok, false);
  assert.match(r.said, /left alone/);
  assert.deepEqual(t.calls, []);
});

test('GWSTOP-1: a stop or start a minute ago no longer holds it back, and the owner own tap is never held back by it', async () => {
  fresh();
  P.pressEnd('gw1', P.pressBegin('gw1', 'stop', Date.now() - 70_000), Date.now() - 65_000);
  code = 0;
  const a = gateway();
  assert.deepEqual(await defaultActs({ gateways: () => [a] }).restartGateway({ addon: 'gw1' }, { by: 'tia' }), { did: 'restarted gw1' });
  assert.deepEqual(a.calls, ['stop', 'start']);
  fresh();
  P.pressEnd('gw1', P.pressBegin('gw1', 'stop'));
  const b = gateway();
  assert.deepEqual(await defaultActs({ gateways: () => [b] }).restartGateway({ addon: 'gw1' }, { by: 'owner' }), { did: 'restarted gw1' });
  assert.deepEqual(b.calls, ['stop', 'start']);
});

test('GWSTOP-2: a start that does not come up is tried once more; then it is said, and the card offers Start, which no rule presses', async () => {
  fresh();
  let n = 0;
  const once = gateway({ start: async () => ({ ok: ++n > 1, error: 'no answer' }) });
  assert.equal((await M.restartGateway({ id: 'gw1', pressed: true }, { find: () => once })).ok, true);
  assert.equal(n, 2, 'tried once more');
  assert.equal(P.gaveUp('gw1'), null);
  const never = gateway({ start: async () => ({ ok: false, error: 'it did not answer within 30 seconds' }) });
  const r = await M.restartGateway({ id: 'gw1', pressed: true }, { find: () => never });
  assert.equal(r.ok, false);
  assert.match(r.said, /did not start again/);
  assert.deepEqual(never.calls, ['stop']);
  assert.ok(P.gaveUp('gw1'), 'marked for the card');
  const [it] = detectProvider({ gateways: [{ name: 'gw1', port, running: false, installed: true, usedBy: 1, users: ['api'], live: 1, answers: false, gaveUp: true }] });
  assert.match(it.facts[0], /^the gateway did not start again/);
  assert.equal(it.acts[0].id, 'restart-gateway');
  assert.equal(it.acts[0].label, 'Start');
  assert.equal(ruleFor(it), null, 'no rule starts it again by itself');
});

test('GWSTOP-1: the record of a stop or start is on disk only while it runs; a stop by the owner (the command too) holds the rule back by its own mark', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { stateDir } = await import('../../src/paths.mjs');
  const { noteStopped, noteStarted } = await import('../../src/addons/stopmark.mjs');
  fresh();
  const file = path.join(stateDir(), 'addons', 'gw1.press.json');
  const d = P.pressBegin('gw1', 'stop');
  assert.equal(fs.existsSync(file), true, 'there while it runs');
  P.pressEnd('gw1', d);
  assert.equal(fs.existsSync(file), false, 'gone when it ended: nothing is left in the folder for ever');
  assert.equal(P.pressState('gw1').recent, true, 'this process still knows it for a minute');
  fresh();
  code = 0;
  noteStopped('gw1');
  const a = gateway();
  await assert.rejects(defaultActs({ gateways: () => [a] }).restartGateway({ addon: 'gw1' }, { by: 'tia' }), (e) => e.refusal?.code === 'settling');
  assert.deepEqual(a.calls, []);
  noteStarted('gw1');
});

// gwmend: a gateway that answers slowly (a computer short of memory) or with 404 at its health address serves
// requests: a rule's restart would end those in flight, so it is left alone; the owner own tap still restarts it.
test('gwmend: a slow answer within 10 s, or a 404, holds the rule back; the owner tap still restarts', async () => {
  const slow = http.createServer((q, s) => setTimeout(() => { s.statusCode = 200; s.end(); }, 4000));
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  try {
    fresh();
    const a = { ...gateway(), gateway: { port: () => slow.address().port } };
    const calls = [];
    a.stop = async () => (calls.push('stop'), { ok: true });
    a.start = async () => (calls.push('start'), { ok: true });
    const r = await M.restartGateway({ id: 'gw1' }, { find: () => a });
    assert.equal(r.held, true, r.said);
    assert.deepEqual(calls, [], 'nothing stopped');
    code = 404;
    const b = gateway();
    assert.equal((await M.restartGateway({ id: 'gw1' }, { find: () => b })).held, true);
    assert.deepEqual(b.calls, []);
    assert.equal((await M.restartGateway({ id: 'gw1', pressed: true }, { find: () => b })).ok, true);
    assert.deepEqual(b.calls, ['stop', 'start']);
  } finally {
    slow.closeAllConnections();
    slow.close();
    fresh();
  }
});

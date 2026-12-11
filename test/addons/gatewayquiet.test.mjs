// gatewayQuiet (DESIGN-doctor-update sections 5 and 11): the gateway's quiet moment is read from its ready route when
// it says how many requests are in flight and how long it has been idle (inFlight, idleMs), and otherwise from Hoprig's
// own count: no session here whose provider reaches the gateway is working. A gateway that does not run is quiet.
// Stand-ins for the gateway, its ready route, the run records and the providers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gatewayquiet');
test.after(() => box.cleanup());
const { gatewayQuiet, QUIET_IDLE_MS } = await import('../../src/addons/gatewayupdate.mjs');

let up = true;
const gw = { id: 'gwq', title: 'Gateway q', gateway: { port: () => 20777 }, answering: async () => ({ up, mine: up }) };
const find = (id) => (id === 'gwq' ? gw : null);
const profiles = (name) => ({
  viagw: { prerun: '/usr/bin/node /x/hoprig.mjs addons start gwq', env: {} },
  byport: { prerun: '', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20777' } },
  sub: { prerun: '', env: {} },
}[name] || null);
const ask = (body, sessions = []) => gatewayQuiet('gwq', { find, ready: async () => (body ? { status: 200, body } : null), sessions: async () => sessions, profiles });

test('its ready route decides when it says inFlight and idleMs', async () => {
  assert.deepEqual(await ask({ ready: true, inFlight: 2, idleMs: 0 }), { quiet: false, why: 'Gateway q is answering 2 requests' });
  assert.deepEqual(await ask({ ready: true, inFlight: 0, idleMs: 5000 }), { quiet: false, why: 'Gateway q answered a request 5 s ago' });
  assert.deepEqual(await ask({ ready: true, inFlight: 0, idleMs: QUIET_IDLE_MS + 1000 }), { quiet: true, why: 'no request in flight for 21 s' });
});

test('without those fields (an older gateway), a working session whose provider reaches it holds the quiet moment', async () => {
  const old = { ready: true, reason: 'ok', usableAccounts: 1 };
  assert.deepEqual(await ask(old), { quiet: true, why: 'no session that uses it is working' });
  assert.deepEqual(await ask(old, [{ profile: 'viagw', status: 'working' }]), { quiet: false, why: '1 session that uses it is working (viagw)' });
  assert.deepEqual(await ask(old, [{ profile: 'byport', status: 'starting' }, { profile: 'viagw', status: 'working' }]), { quiet: false, why: '2 sessions that use it are working (byport, viagw)' });
  assert.equal((await ask(old, [{ profile: 'sub', status: 'working' }, { profile: 'viagw', status: 'idle' }])).quiet, true, 'another provider, or a session at rest');
  assert.equal((await ask(null, [{ profile: 'viagw', status: 'working' }])).quiet, false, 'no answer from the ready route: the own count');
});

// The update plan's step that has waited a day (src/automation/updater.mjs QUIET_WAIT_MAX_MS): anyone who reaches the
// gateway can keep its count up for ever, so only the sessions here that use it count then.
test('counts: false: its ready route is not asked; only a working session here that uses it holds the quiet moment', async () => {
  const never = async () => assert.fail('the ready route is not asked');
  const only = (sessions) => gatewayQuiet('gwq', { find, ready: never, sessions: async () => sessions, profiles, counts: false });
  assert.deepEqual(await only([]), { quiet: true, why: 'no session that uses it is working' });
  assert.deepEqual(await only([{ profile: 'viagw', status: 'working' }]), { quiet: false, why: '1 session that uses it is working (viagw)' });
  assert.equal((await only([{ profile: 'sub', status: 'working' }])).quiet, true, 'a session of another provider');
});

test('a gateway that does not run is quiet; an unknown one too', async () => {
  up = false;
  assert.deepEqual(await ask({ inFlight: 3, idleMs: 0 }), { quiet: true, why: 'Gateway q is not running' });
  up = true;
  assert.equal((await gatewayQuiet('nope', { find })).quiet, true);
});

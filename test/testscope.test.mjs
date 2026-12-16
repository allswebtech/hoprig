// tools/test-scope.mjs: a run started inside Hoprig's dashboard or a chat's scope runs in a scope of its own, so the
// product's proof of where a program runs is not failed by the place the run was started from. Facts only: no
// systemd-run is started here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHATS_SLICE, cgroupOf, inHoprigPlace, scopeProps, scopeWrap, scopedStart } from '../tools/test-scope.mjs';

const BASE = '/user.slice/user-1000.slice/user@1000.service';
const DASH = `${BASE}/app.slice/hoprig.service`;
const CHAT = `${BASE}/hoprig.slice/hoprig-chats.slice/hoprig-chat-11111111-2222-4333-8444-555555555555-mj0a1b2c.scope`;
const has = (...files) => (f) => files.includes(f);

test('the place of a run: the dashboard service and a chat scope are Hoprig places; a login, a gateway scope and our own scope are not', () => {
  assert.equal(cgroupOf(`1:name=x:/a\n0::${DASH}\n`), DASH);
  assert.equal(cgroupOf('nothing'), '');
  assert.ok(inHoprigPlace(DASH));
  assert.ok(inHoprigPlace(CHAT));
  for (const c of [`/user.slice/user-1000.slice/session-4.scope`, `${BASE}/app.slice/hoprig-gateway-trouteai-x1.scope`, `${BASE}/hoprig.slice/${CHATS_SLICE}/run-p1-i2.scope`, '', null]) assert.equal(inHoprigPlace(c), false, String(c));
});

test('a wrap only on Linux, only from a Hoprig place, only for the outer runner, only with systemd-run and env found and the probe passed', () => {
  const probed = [];
  const found = { pathEnv: '/x/bin:relative:/usr/bin', exists: has('/usr/bin/systemd-run', '/usr/bin/env'), probe: (bin, props) => (probed.push(props), true) };
  assert.deepEqual(scopeWrap({ platform: 'linux', cgroup: DASH, ...found, maxMs: 3_720_000 }), { bin: '/usr/bin/systemd-run', env: '/usr/bin/env', props: ['-p', 'RuntimeMaxSec=3720'] }, 'the dashboard restarts without its runs: not bound to it');
  const unit = CHAT.split('/').pop();
  assert.deepEqual(scopeWrap({ platform: 'linux', cgroup: CHAT, ...found }), { bin: '/usr/bin/systemd-run', env: '/usr/bin/env', props: ['-p', `BindsTo=${unit}`, '-p', `After=${unit}`] }, 'a chat that ends ends its tests');
  assert.deepEqual(probed, [['-p', 'RuntimeMaxSec=3720'], ['-p', `BindsTo=${unit}`, '-p', `After=${unit}`]], 'the probe asks with the same properties');
  assert.deepEqual(scopeProps(null, 0), []);
  assert.deepEqual(scopeProps(null, 1500), ['-p', 'RuntimeMaxSec=2']);
  assert.equal(scopeWrap({ platform: 'darwin', cgroup: DASH, ...found }), null);
  assert.equal(scopeWrap({ platform: 'linux', cgroup: DASH, nested: true, ...found }), null);
  assert.equal(scopeWrap({ platform: 'linux', cgroup: '/user.slice/user-1000.slice/session-4.scope', ...found }), null);
  assert.equal(scopeWrap({ platform: 'linux', cgroup: DASH, ...found, probe: () => false }), null, 'a user manager that says no: as before');
  assert.equal(scopeWrap({ platform: 'linux', cgroup: DASH, ...found, exists: has('/usr/bin/env') }), null, 'no systemd-run');
  assert.equal(scopeWrap({ platform: 'linux', cgroup: DASH, ...found, pathEnv: 'usr/bin' }), null, 'a relative folder is never searched');
});

test('the scoped start: systemd-run gets the bus variables, the test process the run environment exactly', () => {
  const runEnv = { LANG: 'C.UTF-8', HOME: '/sandbox/home' };
  const s = scopedStart({ bin: '/usr/bin/systemd-run', env: '/usr/bin/env', props: ['-p', 'RuntimeMaxSec=60'] }, ['/node', '--test', 'a.test.mjs'], runEnv, { XDG_RUNTIME_DIR: '/run/user/1000', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', SECRET_TOKEN: 'made-up' });
  assert.equal(s.command, '/usr/bin/systemd-run');
  assert.deepEqual(s.args, ['--user', '--scope', '--quiet', '--collect', `--slice=${CHATS_SLICE}`, '-p', 'RuntimeMaxSec=60', '--', '/usr/bin/env', '-u', 'XDG_RUNTIME_DIR', '-u', 'DBUS_SESSION_BUS_ADDRESS', '/node', '--test', 'a.test.mjs']);
  assert.deepEqual(s.env, { ...runEnv, XDG_RUNTIME_DIR: '/run/user/1000', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' }, 'nothing else of the person');
  const kept = scopedStart({ bin: '/b/systemd-run', env: '/b/env', props: [] }, ['/node'], { XDG_RUNTIME_DIR: '/own' }, { XDG_RUNTIME_DIR: '/run/user/1000' });
  assert.deepEqual(kept.args.slice(-2), ['/b/env', '/node'], 'a variable the run sets itself stays as the run set it');
  assert.equal(kept.env.XDG_RUNTIME_DIR, '/own');
});

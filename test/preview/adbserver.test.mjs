// adb's server of a preview starts in a scope of its own under the dashboard's service on Linux, so it never stays
// behind in the dashboard's unit (src/preview/adbserver.mjs); elsewhere adb starts it as before.
import assert from 'node:assert/strict';
import test from 'node:test';
import { adbServerArgv, ensureAdbServer } from '../../src/preview/adbserver.mjs';
import { CHILD_SCORE_VAR } from '../../src/server/service/oomscore.mjs';

const SERVICE = { [CHILD_SCORE_VAR]: '0', INVOCATION_ID: 'abc123' };

test('only the dashboard\'s service on Linux starts it in a scope of its own', () => {
  assert.deepEqual(adbServerArgv('/sdk/platform-tools/adb', { platform: 'linux', env: SERVICE }), ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--description=Hoprig preview: adb server', '/sdk/platform-tools/adb', 'start-server']);
  assert.equal(adbServerArgv('/sdk/platform-tools/adb', { platform: 'linux', env: { INVOCATION_ID: 'abc123' } }), null, 'another unit, not the dashboard\'s');
  assert.equal(adbServerArgv('/sdk/platform-tools/adb', { platform: 'linux', env: { [CHILD_SCORE_VAR]: '0' } }), null, 'not under systemd');
  assert.equal(adbServerArgv('/sdk/platform-tools/adb', { platform: 'darwin', env: SERVICE }), null);
  assert.equal(adbServerArgv('C:\\sdk\\adb.exe', { platform: 'win32', env: SERVICE }), null);
});

test('it starts once per adb, again only when asked, and a failure is no error', async () => {
  const calls = [];
  const exec = (cmd, args, o, cb) => {
    calls.push([cmd, ...args]);
    setImmediate(() => cb(calls.length === 3 ? new Error('no user manager') : null));
  };
  const o = { platform: 'linux', env: SERVICE, exec };
  assert.equal(await ensureAdbServer('/a/adb', o), true);
  assert.equal(await ensureAdbServer('/a/adb', o), true);
  assert.equal(calls.length, 1, 'once');
  assert.equal(await ensureAdbServer('/a/adb', { ...o, again: true }), true);
  assert.equal(await ensureAdbServer('/b/adb', o), false, 'systemd-run failed: adb starts its server itself');
  assert.equal(calls.length, 3);
  assert.equal(await ensureAdbServer('/c/adb', { ...o, platform: 'darwin' }), false);
  assert.equal(calls.length, 3, 'nothing started elsewhere');
});

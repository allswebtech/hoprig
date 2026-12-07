// Failed background jobs and long-idle sessions as Health lines (src/setup/userunits.mjs), and the Operator's rows
// for them. A stand-in answers for systemctl: the real one is never asked.
import assert from 'node:assert/strict';
import test from 'node:test';
import { failedUnits, unitChecks, idleSessions, idleChecks, IDLE_MS } from '../../src/setup/userunits.mjs';
import { detectMachine } from '../../src/operator/detect/machine.mjs';
import { healthChecks } from '../../src/machines/health.mjs';

const ENV = { XDG_RUNTIME_DIR: '/run/user/1000' };
const MANAGER = (p) => p === '/run/user/1000/systemd/private';
const T = Date.parse('2026-12-07T06:37:00Z');
const standIn = (failed) => async (argv) => {
  assert.equal(argv[0], 'systemctl');
  assert.equal(argv[1], '--user');
  if (argv[2] === 'list-units') return { ok: true, stdout: failed.map((u) => `${u} loaded failed failed Daily job`).join('\n') };
  if (argv[2] === 'show') return { ok: true, stdout: `Result=exit-code\nExecMainStatus=127\nStateChangeTimestamp=@${T / 1000}\nExecStart={ path=/gone/bin/daily.sh ; argv[]=/gone/bin/daily.sh ; }\n` };
  throw new Error(`not expected: ${argv.join(' ')}`);
};

test('a failed user unit is named with its unit, since when, exit 127 and the missing program', async () => {
  const units = await failedUnits({ platform: 'linux', run: standIn(['daily.service']), env: ENV, exists: MANAGER });
  assert.deepEqual(units, [{ unit: 'daily.service', since: T, code: 127, result: 'exit-code', missing: '/gone/bin/daily.sh' }]);
  const [c] = unitChecks(units);
  assert.equal(c.id, 'unit:daily.service');
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /failed since 2026-12-07 06:37 UTC, exit code 127, the program \/gone\/bin\/daily\.sh is missing/);
  assert.match(c.fix, /systemctl --user status daily\.service/);
});

test('nothing failed, another system, or no systemd: no line at all', async () => {
  assert.deepEqual(await failedUnits({ platform: 'linux', run: standIn([]), env: ENV, exists: MANAGER }), []);
  assert.deepEqual(await failedUnits({ platform: 'darwin', run: () => assert.fail('asked off Linux') }), []);
  assert.deepEqual(await failedUnits({ platform: 'win32', run: () => assert.fail('asked off Linux') }), []);
  assert.deepEqual(await failedUnits({ platform: 'linux', run: async () => ({ ok: false, stdout: '' }), env: ENV, exists: MANAGER }), []);
  assert.deepEqual(unitChecks([]), []);
});

test('a unit name that is not one is never asked about', async () => {
  const asked = [];
  const run = async (argv) => (asked.push(argv), argv[2] === 'list-units' ? { ok: true, stdout: '$(rm -rf x) loaded failed\n' } : { ok: true, stdout: '' });
  assert.deepEqual(await failedUnits({ platform: 'linux', run, env: ENV, exists: MANAGER }), []);
  assert.equal(asked.length, 1);
  // No user manager here (no runtime folder, or no socket in it): systemctl is never started.
  assert.deepEqual(await failedUnits({ platform: 'linux', run: () => assert.fail('asked'), env: {} }), []);
  assert.deepEqual(await failedUnits({ platform: 'linux', run: () => assert.fail('asked'), env: ENV, exists: () => false }), []);
});

test('a session with no turn for more than 2 days is named once, with the way to end it; a fresh one is not', () => {
  const runs = [
    { runId: 'a', cwd: '/w/projects/alpha', profile: 'plan-a', status: 'waiting', stopAt: T - 9 * 24 * 3600_000, statusAt: T - 9 * 24 * 3600_000 },
    { runId: 'b', cwd: '/w/projects/beta', profile: 'plan-a', status: 'waiting', stopAt: T - IDLE_MS + 60_000 },
    { runId: 'c', cwd: '/w/projects/gamma', status: 'working', statusAt: T - 9 * 24 * 3600_000 },
    { runId: 'd', cwd: '/w/projects/delta', status: 'ended', statusAt: T - 9 * 24 * 3600_000 },
    { runId: 'e', kind: 'chat', cwd: '/w/projects/eps', status: 'waiting', statusAt: T - 9 * 24 * 3600_000 },
  ];
  const idle = idleSessions(runs, T);
  assert.deepEqual(idle, [{ name: 'alpha', profile: 'plan-a', days: 9, run: 'a' }]);
  const shown = healthChecks(idleChecks(idle));
  assert.equal(shown.length, 1);
  assert.match(shown[0].detail, /^idle for 9 days/);
  assert.equal(shown[0].where, 'Home');
  assert.deepEqual(idleChecks(idleSessions([], T)), []);
});

test('the Operator names a failed job here and on a linked computer, and nothing when none failed', () => {
  const items = detectMachine({ machine: { units: [{ unit: 'daily.service', since: T, code: 127, missing: '/gone' }] }, computers: [{ name: 'box', online: true, failed: ['nightly.timer'] }] }, { now: T });
  const subj = items.map((i) => i.subject);
  assert.ok(subj.includes('job daily.service'), subj.join());
  assert.ok(subj.includes('job nightly.timer on box'), subj.join());
  assert.match(items.find((i) => i.subject === 'job daily.service').facts.join(' '), /exit code 127/);
  assert.deepEqual(detectMachine({ machine: { units: [] }, computers: [{ name: 'box', online: true, failed: [] }] }, { now: T }), []);
});

// The way back of the gateway's staged update when the new version's start never answers on its port (gw120 row H1, 11
// Dec 2026), continued from gatewaystage-leftover.test.mjs: a new version that ignores SIGTERM is ended with SIGKILL
// before its database goes back; and one whose child left the process group Hoprig started (so no signal of Hoprig's
// may reach it) is not undone under that child: the database and the pointer stay with the new version, and the
// answer names the process that still runs from its folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { leftoverWorld } from './leftover-world.mjs';

const skip = process.platform === 'win32' && 'POSIX processes and groups of the stand-in';
const W = await leftoverWorld('gw-stubborn', { '1.1.92': 'stubborn', '1.1.93': 'away' });
const { runningFrom } = await import('../../src/addons/gatewaystage.mjs');
const { readPointer } = await import('../../src/addons/owncopy.mjs');
test.after(W.after);

test('a new version that ignores SIGTERM: ended with SIGKILL before its database goes back, then the old version is back', { skip, timeout: 120_000 }, async () => {
  const g = await W.running();
  const r = await g.update({ target: '1.1.92', onLine: () => {}, proofMs: 3000 });
  assert.deepEqual([r.ok, r.rolledBack], [false, true], JSON.stringify(r));
  assert.match(r.error, new RegExp(`did not answer on port ${W.port} within \\d+ seconds[.,]`)); // 30 s, or longer on a slow computer where the gateway still showed signs of work
  assert.ok(r.error.endsWith(`${W.GATEWAY_PIN} and its database are back and ready.`), r.error);
  const mine = W.starts().filter((s) => s.version === '1.1.92');
  assert.deepEqual(mine.map((s) => s.role), ['main']);
  assert.equal(await W.ended(mine[0].pid), true, 'it was ended');
  assert.deepEqual(await runningFrom(W.stageDir('1.1.92')), []);
  assert.deepEqual(W.rows(), ['old']);
  assert.equal(await W.ready(), 200);
  await g.stop();
});

test('a child that left the group Hoprig started still runs from the new folder: nothing is put back under it, and the answer names it', { skip, timeout: 120_000 }, async () => {
  const g = await W.running();
  const r = await g.update({ target: '1.1.93', onLine: () => {}, proofMs: 3000 });
  const away = W.starts().find((s) => s.version === '1.1.93' && s.role === 'away');
  try {
    assert.ok(away, 'the child that left the group was started');
    assert.deepEqual([r.ok, r.rolledBack], [false, false], JSON.stringify(r));
    assert.match(r.error, new RegExp(`^TRouteAI 1\\.1\\.93 did not pass its check \\(TRouteAI did not answer on port ${W.port} within \\d+ seconds[.,].*\\) and its process ${away.pid} still runs from ${W.stageDir('1.1.93').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, so ${W.GATEWAY_PIN.replaceAll('.', '\\.')} was not put back: 1\\.1\\.93 and its database are left as they are\\.$`, 's'));
    assert.equal(await W.ended(away.pid, 300), false, 'Hoprig sent it no signal');
    const main = W.starts().find((s) => s.version === '1.1.93' && s.role === 'main');
    assert.equal(await W.ended(main.pid), true, 'what Hoprig started was ended');
    assert.equal(readPointer('trouteai')?.current, '1.1.93', 'the pointer stays on the new version');
    assert.ok(fs.existsSync(W.stageDir('1.1.93')), 'and its folder stays');
    assert.ok(W.rows().includes('migrated'), 'its database was not replaced under it');
  } finally {
    if (away) process.kill(away.pid, 'SIGKILL');
  }
  assert.equal(await W.ended(away.pid), true);
  await g.stop();
});

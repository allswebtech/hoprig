// The way back of the gateway's staged update when the new version's start never answers on its port (gw120 row H1, 11
// Dec 2026): the start gives up after its 30 seconds, but what it began goes on. The way back ends that process and the
// group it leads before the database is put back, also though the port is closed, and says the old version is back
// only when no process of the new folder is left: a new version that never listens (holding the database it wrote
// into), and one whose child listens on a port of its own. The rest in gatewaystage-stubborn.test.mjs (side by side:
// each waits the start's 30 seconds).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { knock } from '../../src/knock.mjs';
import { leftoverWorld } from './leftover-world.mjs';

const skip = process.platform === 'win32' && 'POSIX processes and groups of the stand-in';
const W = await leftoverWorld('gw-leftover', { '1.1.90': 'hang', '1.1.91': 'side' });
const { runningFrom } = await import('../../src/addons/gatewaystage.mjs');
const { readPointer } = await import('../../src/addons/owncopy.mjs');
test.after(W.after);

async function wayBack(version) {
  const g = await W.running();
  assert.equal(await W.ready(), 200);
  const lines = [];
  const r = await g.update({ target: version, onLine: (l) => lines.push(l), proofMs: 3000 });
  assert.deepEqual([r.ok, r.rolledBack], [false, true], JSON.stringify(r));
  assert.match(r.error, new RegExp(`^TRouteAI ${version.replaceAll('.', '\\.')} did not pass its check: TRouteAI did not answer on port ${W.port} within \\d+ seconds[.,]`)); // 30 s, or longer while it shows work (slow runners)
  assert.ok(r.error.endsWith(`${W.GATEWAY_PIN} and its database are back and ready.`), r.error);
  const mine = W.starts().filter((s) => s.version === version);
  assert.ok(mine.length >= 1, 'the new version did start');
  for (const s of mine) assert.equal(await W.ended(s.pid), true, `its ${s.role} process ${s.pid} was ended`);
  assert.deepEqual(await runningFrom(W.stageDir(version)), [], 'nothing runs from the new folder');
  assert.equal(fs.existsSync(W.stageDir(version)), false, 'the new folder is gone');
  assert.equal(readPointer('trouteai'), null, 'the folder before version folders is current again');
  assert.deepEqual(W.rows(), ['old'], 'the database is the snapshot, not what the new version wrote');
  assert.equal(await W.ready(), 200, 'the old version answers ready');
  assert.equal(W.starts().at(-1).version, W.GATEWAY_PIN);
  return { g, r, mine };
}

test('a new version that never listens: the way back ends it before the database goes back, and only then says it is back', { skip, timeout: 120_000 }, async () => {
  const { g, mine } = await wayBack('1.1.90');
  assert.deepEqual(mine.map((s) => s.role), ['main']);
  await g.stop();
});

test('a new version whose child listens on a port of its own: both are ended, the other port is free again', { skip, timeout: 120_000 }, async () => {
  const { g, mine } = await wayBack('1.1.91');
  assert.deepEqual(mine.map((s) => s.role).sort(), ['main', 'part']);
  assert.equal(await knock({ port: W.side, host: '127.0.0.1' }), 'closed', 'nothing listens on the child\'s port');
  await g.stop();
});

test('a stop while the port is closed ends only the process the start spawned, shown by its identity; a pid file of another process gets no signal', { skip, timeout: 120_000 }, async () => {
  const g = await W.running();
  assert.equal((await g.stop()).ok, true);
  const pidFile = (await import('node:path')).join(process.env.HOPRIG_STATE_DIR, 'addons', 'trouteai.pid');
  // A process that is not the one start() spawned: its pid with another identity, and a bare pid of an older version.
  const { spawn } = await import('node:child_process');
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    for (const text of [JSON.stringify({ pid: other.pid, proc: 'L::1' }), String(other.pid)]) {
      fs.writeFileSync(pidFile, text);
      assert.deepEqual(await g.stop(), { ok: true, already: true }, text);
      assert.equal(await W.ended(other.pid, 300), false, 'it still runs');
    }
  } finally {
    other.kill('SIGKILL');
  }
});

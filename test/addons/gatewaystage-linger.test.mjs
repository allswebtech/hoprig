// The way back of the gateway's staged update when a stopped version ends a moment after its port closed (a server that
// drains, then writes and closes its database; the shipped one takes up to 9.5 s), the second check of lane wayback (11
// Dec 2026): a stop answers only once what it signalled has ended, and the way back gives what still runs from the new
// folder outside that group a while to end, so the database goes back under no process of the new version, and the
// old version is started again instead of being left down.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { leftoverWorld } from './leftover-world.mjs';

const skip = process.platform === 'win32' && 'POSIX processes and groups of the stand-in';
const W = await leftoverWorld('gw-linger', { pin: 'linger', '1.1.94': 'lag', '1.1.95': 'lagaway' });
const { runningFrom } = await import('../../src/addons/gatewaystage.mjs');
const { readPointer } = await import('../../src/addons/owncopy.mjs');
test.after(W.after);

async function wayBack(version, roles) {
  const g = await W.running();
  assert.equal(await W.ready(), 200);
  const r = await g.update({ target: version, onLine: () => {}, proofMs: 3000 });
  assert.deepEqual([r.ok, r.rolledBack], [false, true], JSON.stringify(r));
  assert.match(r.error, new RegExp(`^TRouteAI ${version.replaceAll('.', '\\.')} did not pass its check: it was ready before and is not now \\(its ready route says starting\\)\\.`));
  assert.ok(r.error.endsWith(`${W.GATEWAY_PIN} and its database are back and ready.`), r.error);
  const mine = W.starts().filter((s) => s.version === version);
  assert.deepEqual(mine.map((s) => s.role).sort(), roles);
  for (const s of mine) assert.equal(await W.ended(s.pid, 0), true, `its ${s.role} process ${s.pid} had ended`);
  assert.deepEqual(await runningFrom(W.stageDir(version)), [], 'nothing runs from the new folder');
  assert.equal(fs.existsSync(W.stageDir(version)), false, 'the new folder is gone');
  assert.equal(readPointer('trouteai'), null, 'the folder before version folders is current again');
  assert.deepEqual(W.rows(), ['old'], 'the database is the snapshot, not what the new version wrote');
  assert.equal(await W.ready(), 200, 'the old version answers ready');
  assert.equal(W.starts().at(-1).version, W.GATEWAY_PIN);
  await g.stop();
}

test('a stop of a gateway that closes its port and ends 1.5 s later answers only once it has ended', { skip, timeout: 60_000 }, async () => {
  const g = await W.running();
  const pid = W.starts().at(-1).pid;
  const t0 = Date.now();
  assert.deepEqual(await g.stop(), { ok: true });
  const ms = Date.now() - t0;
  assert.equal(await W.ended(pid, 0), true, `process ${pid} had ended when the stop answered (after ${ms} ms)`);
});

test('a new version that is never ready and ends 1.5 s after its port closed: it is ended, then the old version and its database are back', { skip, timeout: 90_000 }, async () => {
  await wayBack('1.1.94', ['main']);
});

test('a child of the new version outside the group Hoprig started ends 1.5 s after it: the way back waits for it, then puts the old version back', { skip, timeout: 90_000 }, async () => {
  await wayBack('1.1.95', ['away', 'main']);
});

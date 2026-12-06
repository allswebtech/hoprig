// After the move: the seven days, the way back when the new computer is lost or alive, and the failures that must leave
// one hub or none, never two. Each scenario is its own made-up pair of computers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MARK, fullMove, moveWorld } from './world.mjs';
import { SKIP, allText, treeHash } from './helpers.mjs';

const worlds = [];
test.after(() => worlds.forEach((w) => w.cleanup()));
const DAY = 24 * 3600_000;
async function pair(name, { link = false } = {}) {
  const W = await moveWorld(`hmove-${name}`);
  worlds.push(W);
  if (link) {
    W.N.use();
    const { putMachine } = await import('../../src/machines/store.mjs');
    putMachine({ name: 'alpha', label: 'alpha', via: 'url', url: 'https://alpha.example.test', token: 'hop_x-token-of-alpha', own: true });
  }
  return W;
}
const backupDir = (W) => path.join(W.A.home, '.state', 'move-backup');

test('the backup is kept seven days, said a day before, and then deleted for good', async () => {
  const W = await pair('days');
  await fullMove(W);
  const state = async () => (await W.page(W.A, 'GET', '/api/move/state')).json;
  assert.equal((await state()).backup.daysLeft, 7);
  W.clock.t += 6 * DAY + 3600_000;
  const b = (await state()).backup;
  assert.equal(b.daysLeft, 1);
  assert.equal(b.lastDay, true, 'the page says so a day before');
  assert.ok(fs.existsSync(backupDir(W)));
  W.clock.t += DAY;
  assert.equal((await state()).backup, undefined);
  assert.equal(fs.existsSync(backupDir(W)), false, 'the sealed backup is gone');
  const r = await W.page(W.A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' });
  assert.equal(r.status, 410);
  assert.match(r.json.error, /backup is gone/);
});

test('with the new computer lost, the backup comes back after its name is typed', async () => {
  const W = await pair('restore');
  await fullMove(W);
  const { A } = W;
  assert.equal((await W.page(A, 'POST', '/api/move/undo', { restore: true, typed: 'gam' })).status, 400, 'a wrong name');
  assert.equal((await W.tia(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' })).status, 403, 'Tia cannot restore');
  assert.equal((await W.hub(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' })).status, 403, 'nor a token');
  assert.equal(fs.readdirSync(path.join(A.home, '.profiles')).length, 0);
  const r = await W.page(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(r.json.relink, true, 'the computers that followed gamma are linked again with a code');
  A.use();
  assert.match(fs.readFileSync(path.join(A.home, '.profiles', 'shop-api.env'), 'utf8'), new RegExp(`${MARK}-api`));
  assert.ok(fs.existsSync(path.join(A.home, '.trouteai', 'storage.sqlite-wal')));
  assert.ok(fs.existsSync(path.join(A.home, '.trouteai', 'server.env')));
  assert.equal(fs.existsSync(backupDir(W)), false);
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.equal(movedMode(), null);
  assert.equal((await W.page(A, 'GET', '/api/move/state')).json.hub, true);
  assert.equal(W.gwA.calls.at(-1), 'start');
});

test('a gateway copy that does not match stops the confirm and changes nothing', async () => {
  const W = await pair('gwbad');
  const { A, N } = W;
  const look = await W.page(A, 'POST', '/api/move/look', {});
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen })).status, 200);
  // the copy on gamma reports another number of readable accounts (the key that opens them did not come)
  W.gwN.check = async () => ({ ok: true, accounts: 0, combos: 1, keys: 3, reason: 'cannot open the accounts' });
  N.use();
  const before = treeHash(N.home, [...SKIP, '.state/move-kept']);
  const r = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'gateway');
  assert.match(r.json.error, /Nothing was changed/);
  assert.match(r.json.error, /cannot open the accounts/, 'the gateway\'s own reason line');
  assert.deepEqual(treeHash(N.home, [...SKIP, '.state/move-kept']), before);
  A.use();
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.equal(movedMode(), null, 'alpha is still the hub');
});

test('a swap that fails puts gamma back as it was, and alpha, handed over, is restored by its own look', async () => {
  const W = await pair('swapbad');
  const { A, N } = W;
  N.use();
  // gamma's own files that the swap replaces, and a file where a folder of the swap must go: it fails after those were written
  fs.mkdirSync(path.join(N.home, '.profiles'), { recursive: true });
  fs.writeFileSync(path.join(N.home, '.profiles', 'shop-api.env'), 'LABEL=Own\n', { mode: 0o600 });
  fs.writeFileSync(path.join(N.home, '.state', 'chats.json'), '["own-chat"]\n');
  fs.writeFileSync(path.join(N.home, '.state', 'automation'), 'in the way\n');
  const look = await W.page(A, 'POST', '/api/move/look', {});
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen })).status, 200);
  N.use();
  const before = treeHash(N.home, [...SKIP, '.state/move-kept']);
  const r = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(r.status, 500);
  assert.equal(r.json.code, 'swap');
  assert.match(r.json.error, /put back as it was/);
  assert.deepEqual(treeHash(N.home, [...SKIP, '.state/move-kept']), before, 'gamma is as it was');
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.incoming.status, 'staged', 'the move still waits there');
  // alpha handed over before the swap: for a moment nobody is the hub, never two
  A.use();
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.ok(movedMode(), 'alpha is in moved mode');
  W.clock.t += 60_000;
  await W.featA.core.tick();
  A.use();
  assert.equal(movedMode(), null, 'alpha saw gamma wait again and took its own state back');
  assert.match(fs.readFileSync(path.join(A.home, '.profiles', 'shop-api.env'), 'utf8'), new RegExp(`${MARK}-api`));
});

test('a hand-over that does not come stops the confirm before anything is written', async () => {
  const W = await pair('nohand');
  const { A, N } = W;
  const look = await W.page(A, 'POST', '/api/move/look', {});
  assert.equal((await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen })).status, 200);
  W.handoverBy = N; // gamma asks itself: there is nobody to hand over (alpha stays the hub)
  N.use();
  const before = treeHash(N.home, [...SKIP, '.state/move-kept']);
  const r = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'handover');
  assert.deepEqual(treeHash(N.home, [...SKIP, '.state/move-kept']), before);
  assert.equal(allText(path.join(N.home, '.profiles')).includes(MARK), false);
  A.use();
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.equal(movedMode(), null);
});

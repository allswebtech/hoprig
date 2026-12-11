// The way back of the gateway's staged update (src/addons/gatewaystage.mjs stagedUpdate) when one of its own steps
// fails: a new version that cannot be stopped keeps its database and the pointer (a version that still runs would
// write into a database replaced under it), and a database that cannot be put back leaves the pointer on the new
// version, which is started again on its own database. The add-on's parts are stand-ins; the pointer, the files and
// the database files are real files of this test's own folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const box = sandbox('gatewaystage-wayback');
const { toolsDir } = await import('../../src/paths.mjs');
const { stagedUpdate } = await import('../../src/addons/gatewaystage.mjs');
const { readPointer, writePointer } = await import('../../src/addons/owncopy.mjs');
test.after(() => box.cleanup());

const port = await ownPort(); // nothing listens on it: the new version's proof fails at once
let n = 0;
/** A gateway at 1.0.0 that runs, its database with a -wal file, and the parts the staged update asks for. */
function world({ stop, snapshot }) {
  const id = `gwfake${++n}`;
  const vdir = (v) => path.join(toolsDir(), `${id}-v`, v);
  fs.mkdirSync(vdir('1.0.0'), { recursive: true });
  writePointer(id, { current: '1.0.0', previous: null, retired: {} });
  const data = path.join(box.root, `${id}-data`);
  fs.mkdirSync(data, { recursive: true });
  const db = path.join(data, 'storage.sqlite');
  fs.writeFileSync(db, 'rows of the new version');
  fs.writeFileSync(`${db}-wal`, 'writes of the new version');
  const seen = { stops: 0, starts: 0 };
  const own = {
    dir: () => vdir(readPointer(id)?.current || '1.0.0'),
    version: () => readPointer(id)?.current || '1.0.0',
    stage: (v) => ({ name: v, dir: vdir(v), tool: { install: async ({ version }) => (fs.mkdirSync(vdir(version), { recursive: true }), { ok: true, version }) } }),
  };
  const ctx = {
    id, title: 'Gateway', pin: '1.1.0', own,
    copy: () => ({ version: own.version() }), runs: async () => ({ mine: true, up: false }),
    stop: async () => stop(++seen.stops), start: async () => (seen.starts++, { ok: true }), port: () => port,
    listener: async () => null, service: async () => ({ made: false }), rewrite: async () => {},
    data: () => data, missing: () => false, healthy: async () => true, toolOptions: () => ({}), why: () => 'install failed',
  };
  const opts = { onLine: () => {}, room: () => null, proofMs: 300, snapshot };
  return { id, ctx, opts, db, seen };
}
const copySnap = async (db, out) => {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, 'rows of the old version');
  return { ok: true };
};

test('a new version that cannot be stopped on the way back: the pointer stays on it and its database is not replaced', async () => {
  const w = world({ stop: (k) => (k === 1 ? { ok: true } : { ok: false, error: 'it still answers' }), snapshot: copySnap });
  const r = await stagedUpdate(w.ctx, w.opts);
  assert.deepEqual([r.ok, r.rolledBack], [false, false], JSON.stringify(r));
  assert.equal(r.error, 'Gateway 1.1.0 did not pass its check (it does not listen on port ' + port + ') and could not be stopped (it still answers), so 1.0.0 was not put back: 1.1.0 and its database are left as they are.');
  assert.equal(readPointer(w.id).current, '1.1.0', 'the pointer still names the version that runs');
  assert.equal(fs.readFileSync(w.db, 'utf8'), 'rows of the new version', 'its database was not replaced under it');
  assert.ok(fs.existsSync(`${w.db}-wal`), 'and its -wal is kept');
});

test('a database that cannot be put back: the pointer stays on the new version, which starts again on its own database', async () => {
  const w = world({ stop: () => ({ ok: true }), snapshot: async () => ({ ok: true }) }); // the snapshot is not there
  const r = await stagedUpdate(w.ctx, w.opts);
  assert.deepEqual([r.ok, r.rolledBack], [false, false], JSON.stringify(r));
  assert.match(r.error, /and its database could not be put back \(ENOENT\): the copy is kept in .*\. 1\.1\.0 was started again on its own database\.$/);
  assert.equal(readPointer(w.id).current, '1.1.0', 'not back on 1.0.0 over the migrated database');
  assert.equal(w.seen.starts, 2, 'started, and started again');
  assert.equal(fs.readFileSync(w.db, 'utf8'), 'rows of the new version');
  assert.ok(fs.existsSync(`${w.db}-wal`), 'its -wal is kept: nothing was removed before the copy was there');
});

test('a way back that works: the database first, then the pointer, then the old version starts', async () => {
  const w = world({ stop: () => ({ ok: true }), snapshot: copySnap });
  const r = await stagedUpdate(w.ctx, w.opts);
  assert.deepEqual([r.ok, r.rolledBack], [false, true], JSON.stringify(r));
  assert.equal(readPointer(w.id).current, '1.0.0');
  assert.equal(fs.readFileSync(w.db, 'utf8'), 'rows of the old version');
  assert.equal(fs.existsSync(`${w.db}-wal`), false, 'the new version\'s -wal is gone');
});

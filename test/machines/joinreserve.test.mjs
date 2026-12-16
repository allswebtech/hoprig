// Lane joinreserve: two reserves at one moment never get the same port. The hub answers each join request in a process
// of its own (`hoprig machines accept` over SSH), so a promised port is kept under the reservations file's lock across
// processes, and the changes of one process go one after the other.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { OWN_PORTS } from '../../src/preview/port.mjs';

sandbox('machines-joinreserve');
const join = await import('../../src/machines/join.mjs');
const { stateDir } = await import('../../src/paths.mjs');
const { lockRun } = await import('../../src/runfile.mjs');
const file = () => path.join(stateDir(), 'join-reservations.json');
const listed = () => JSON.parse(fs.readFileSync(file(), 'utf8')).list;

test('two reserves at once in one process: two ports, both kept', async (t) => {
  fs.rmSync(file(), { force: true });
  const random = Math.random;
  Math.random = () => 0; // both searches start at the first port of the range
  t.after(() => {
    Math.random = random;
  });
  const [a, b] = await Promise.all([join.acceptReserve({ name: 'box-a', label: 'Box A' }), join.acceptReserve({ name: 'box-b', label: 'Box B' })]);
  assert.ok(a.ok && b.ok);
  // A port of the range; not always the first: another test of the whole run may hold it for a moment, and the search
  // skips a port in use (portIn).
  for (const x of [a, b]) assert.ok(x.port >= OWN_PORTS.join[0] && x.port <= OWN_PORTS.join[1], `in the range: ${x.port}`);
  assert.notEqual(a.port, b.port, 'a port promised and not confirmed is not handed out again');
  assert.deepEqual(listed().map((r) => r.id).sort(), [a.id, b.id].sort(), 'neither reservation is lost');
});

test('a reserve in another process waits for the lock and skips the port promised meanwhile', async () => {
  fs.rmSync(file(), { force: true });
  const url = new URL('../../src/machines/join.mjs', import.meta.url).href;
  const code = `Math.random = () => 0;
const join = await import(${JSON.stringify(url)});
process.stdout.write('ready\\n');
for await (const _ of process.stdin) break;
process.stdout.write(JSON.stringify(await join.acceptReserve({ name: 'box-c', label: 'Box C' })) + '\\n');
process.exit(0);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  const ended = new Promise((resolve) => child.on('exit', resolve));
  await new Promise((resolve) => child.stdout.on('data', (c) => {
    out += c;
    if (out.includes('ready\n')) resolve();
  }));
  // Another reserve holds the lock: the child is let go, then this one promises the first port and lets go.
  const release = lockRun(file());
  assert.equal(release.held, true);
  child.stdin.write('go\n');
  await new Promise((r) => setTimeout(r, 300));
  const first = OWN_PORTS.join[0];
  fs.writeFileSync(file(), `${JSON.stringify({ list: [{ id: 'aaaaaaaaaaaa', port: first, name: 'box-d', label: 'Box D', expires: Date.now() + 60_000 }] })}\n`, { mode: 0o600 });
  release();
  assert.equal(await ended, 0);
  const c = JSON.parse(out.split('\n')[1]);
  assert.ok(c.ok);
  assert.notEqual(c.port, first, 'the port promised under the lock is not given again');
  assert.deepEqual(listed().map((r) => r.port).sort(), [first, c.port].sort(), 'both reservations are kept');
});

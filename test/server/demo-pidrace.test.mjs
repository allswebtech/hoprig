// A stop that comes right after the demo wrote demo.pid (a slow computer in that window) still ends the demo through its
// own handler: it removes its folder. A preload holds the process 3 s right after the demo.pid write; the product's code
// is unchanged by it. Before, the handlers were set only after isolate() and an import, so SIGTERM ended the demo by the
// default action and left its folder behind.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DEMO = fileURLToPath(new URL('../../src/demo/index.mjs', import.meta.url));
const HOLD = `'use strict';
const fs = require('node:fs');
const w = fs.writeFileSync;
fs.writeFileSync = function (p, ...rest) {
  const out = w.call(this, p, ...rest);
  if (typeof p === 'string' && p.endsWith('demo.pid')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
  return out;
};
`;

test('a SIGTERM right after demo.pid is written ends the demo by its handler and removes its folder', { timeout: 90_000, skip: process.platform === 'win32' && 'SIGTERM is a POSIX signal: Windows ends a process only at once, with no handler' }, async (t) => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'demorace-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const preload = path.join(tmp, 'hold.cjs');
  fs.writeFileSync(preload, HOLD);
  const ready = path.join(tmp, 'ready.json');
  const env = { ...process.env, TMPDIR: tmp, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${preload}` };
  const child = spawn(process.execPath, [DEMO, '--secondary', '--no-open', '--quiet', '--ready-file', ready], { env, stdio: ['pipe', 'ignore', 'pipe'] });
  t.after(() => child.exitCode === null && child.signalCode === null && child.kill('SIGKILL'));
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  const ended = new Promise((r) => child.once('exit', (code, sig) => r({ code, sig })));
  const demos = () => fs.readdirSync(tmp).filter((n) => n.startsWith('hoprig-demo-'));
  const pidWritten = () => demos().some((n) => fs.existsSync(path.join(tmp, n, 'demo.pid')));
  while (!pidWritten() && child.exitCode === null) await new Promise((r) => setTimeout(r, 5));
  assert.ok(pidWritten(), `the demo wrote demo.pid: ${err.slice(0, 300)}`);
  child.kill('SIGTERM');
  const end = await ended;
  assert.deepEqual(end, { code: 0, sig: null }, `ended by its own handler: ${err.slice(0, 300)}`);
  assert.deepEqual(demos(), [], 'the demo removed its folder');
});

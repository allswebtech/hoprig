// Two previews started one after the other, before the first one's program has bound its port: each gets a port of its
// own. The range path (freePort with "preview": { "ports" }) gives the first port nothing listens on, and a port picked
// for a preview that is still starting is not listened on yet; seen in a loaded run (two units on one port, the second
// ended on EADDRINUSE).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { makeRunner } from '../../src/preview/runner.mjs';
import { store } from '../../src/preview/store.mjs';
import { ownRange } from './ownports.mjs';

const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';
const box = sandbox('preview-runner-ports');
const backend = new TmuxBackend({ socket: `hoprig-prevports-${process.pid}` });
test.after(async () => {
  await backend.killServer().catch(() => {});
  box.cleanup();
});
// A program that binds its port only after 1.5 s, as a dev server that compiles first does.
const LATE = "setTimeout(() => require('node:http').createServer((q, r) => r.end('ok')).listen(Number(process.argv[2]), '127.0.0.1'), 1500);";
const late = (name) => {
  const dir = path.join(box.workspace, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'late.js'), LATE);
  const real = fs.realpathSync(dir);
  store.setCommand(real, { run: [process.execPath, 'late.js', '{port}'], port: '{port}' });
  return real;
};
const until = async (fn, ms = 30000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};

test('two previews started before the first one listens get two ports of the range', { skip }, async () => {
  const [from] = ownRange();
  const r = makeRunner({ backend, ports: () => [from, from + 9], every: 150, readySeconds: 60 });
  try {
    const a = await r.start({ dir: late('late1') });
    const b = await r.start({ dir: late('late2') });
    assert.notEqual(a.port, b.port, `both got port ${a.port}`);
    for (const v of [a, b]) await until(() => r.get(v.id)?.state === 'running');
    await r.stop(a.id);
    await r.stop(b.id);
  } finally {
    r.close();
  }
});

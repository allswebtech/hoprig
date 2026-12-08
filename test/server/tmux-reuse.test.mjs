import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PANE_FORMAT, TmuxBackend } from '../../src/server/backends/tmux.mjs';

// A stand-in tmux: notes every call, answers list-panes with one pane.
function standIn() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-tmuxreuse-'));
  const calls = path.join(dir, 'calls');
  const line = PANE_FORMAT.split('\t').map((f, i) => (f === '#{session_name}' ? 's1' : f === '#{pane_id}' ? '%1' : f === '#{pane_pid}' ? '123' : f === '#{pane_current_path}' ? '/tmp' : `v${i}`)).join('\t');
  const bin = path.join(dir, 'tmux');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$2" >> '${calls}'\nif [ "$2" = list-panes ]; then printf '%s\\n' '${line}'; fi\n`, { mode: 0o755 });
  return { bin, count: (cmd) => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '').split('\n').filter((c) => c === cmd).length, dir };
}

test('the panes are listed once within the reuse time; a change made through tmux lists them again', async (t) => {
  const s = standIn();
  t.after(() => fs.rmSync(s.dir, { recursive: true, force: true }));
  const b = new TmuxBackend({ bin: s.bin });
  b.reuseMs = () => 10_000;
  const a = await b.list();
  await b.list();
  await b.list();
  assert.equal(s.count('list-panes'), 1);
  assert.equal(a[0].session, 's1');
  a[0].session = 'changed by a caller';
  assert.equal((await b.list())[0].session, 's1', 'a caller cannot change the kept listing');
  await b.run(['rename-session', '-t', '=s1', 's2']);
  await b.list();
  assert.equal(s.count('list-panes'), 2, 'after a change tmux is asked again');
  await b.run(['display-message', '-p', '#{pid}']);
  await b.list();
  assert.equal(s.count('list-panes'), 2, 'a read changes nothing');
  await b.list({ fresh: true });
  assert.equal(s.count('list-panes'), 3, 'a fresh look always asks tmux');
});

test('without a reuse time (a backend nobody set up) every list asks tmux', async (t) => {
  const s = standIn();
  t.after(() => fs.rmSync(s.dir, { recursive: true, force: true }));
  const b = new TmuxBackend({ bin: s.bin });
  await b.list();
  await b.list();
  assert.equal(s.count('list-panes'), 2);
});

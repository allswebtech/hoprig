// A tmux server whose last session has ended but which has not exited yet (a moment on a loaded computer, or a server
// that keeps running with exit-empty off) answers a listing of every pane with "no current target". That is a server
// with no panes: list() gives an empty list, as for no server at all, instead of failing the caller (a start's look for
// a free name, the watcher's tick).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SHELL_STANDINS } from '../seal.mjs';

const { TmuxBackend } = await import('../../src/server/backends/tmux.mjs');
const { tmuxUsable } = await import('../../src/server/backends/index.mjs');

test('a stand-in tmux that says "no current target" to list-panes: no panes; another error still fails', SHELL_STANDINS, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-tmuxnosession-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'tmux');
  fs.writeFileSync(bin, '#!/bin/sh\nif [ "$2" = list-panes ]; then echo "$TMUX_STANDIN_ANSWER" >&2; exit 1; fi\n', { mode: 0o755 });
  const b = new TmuxBackend({ bin });
  process.env.TMUX_STANDIN_ANSWER = 'no current target';
  assert.deepEqual(await b.list({ fresh: true }), []);
  process.env.TMUX_STANDIN_ANSWER = 'unknown option -- z';
  await assert.rejects(b.list({ fresh: true }), /unknown option/);
  delete process.env.TMUX_STANDIN_ANSWER;
});

const skip = (process.platform === 'win32' || !tmuxUsable()) && 'no tmux 3.2 or newer here (or Windows)';

test('a real tmux server with no session left: list() is empty, and a session made then is listed', { skip }, async (t) => {
  const socket = `hoprig-nosession-${process.pid}`;
  const conf = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-tmuxnosession-conf-'));
  const file = path.join(conf, 'tmux.conf');
  fs.writeFileSync(file, 'set -s exit-empty off\n');
  t.after(() => {
    try {
      execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
    } catch {
      /* not running */
    }
    fs.rmSync(path.join(process.env.TMUX_TMPDIR || '/tmp', `tmux-${process.getuid()}`, socket), { force: true });
    fs.rmSync(conf, { recursive: true, force: true });
  });
  execFileSync('tmux', ['-L', socket, '-f', file, 'start-server'], { stdio: 'ignore' });
  const b = new TmuxBackend({ socket, configFile: file });
  assert.ok(await b.serverPid(), 'the server runs, with no session');
  assert.deepEqual(await b.list({ fresh: true }), []);
  await b.create({ name: 'one', dir: conf });
  assert.deepEqual((await b.list({ fresh: true })).map((p) => p.session), ['one']);
  await b.kill('one');
  assert.deepEqual(await b.list({ fresh: true }), [], 'its last session ended, the server stays: still no failure');
});

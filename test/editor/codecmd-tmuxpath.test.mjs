// Hoprig's `code` (src/editor/codecmd.mjs) and the person's own tmux windows.
// Hoprig's terminals share the person's default tmux server. When Hoprig's new-session starts that server, the call's
// PATH (Hoprig's term-bin first, src/server/backends/tmux.mjs #codePath) becomes the server's global environment, and a
// window the person opens by a key in a session of his own takes its PATH from there. In such a window `code <file>`
// is Hoprig's script; the dashboard does not know that pane (term: false), and the command must then hand on to the
// person's own code further on PATH, as it does for a shell outside Hoprig. In 0.4.36 that `code` was VS Code's.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { codeBin } from '../../src/editor/codebin.mjs';
import { main } from '../../src/editor/codecmd.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codecmd-tmuxpath-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the tmux server Hoprig starts keeps Hoprig\'s term-bin first in its global PATH', { timeout: 30_000, skip: (!tmuxUsable() || process.platform === 'win32') && 'tmux is not installed here' }, async () => {
  const { TmuxBackend } = await import('../../src/server/backends/tmux.mjs');
  const socket = `codecmd-tmuxpath-${process.pid}`;
  const dir = path.join(tmp, 'term-bin');
  const b = new TmuxBackend({ socket, codeBin: () => dir });
  try {
    await b.create({ name: 'hoprig-one', dir: tmp });
    const g = execFileSync('tmux', ['-L', socket, 'show-environment', '-g', 'PATH'], { encoding: 'utf8' }).trim();
    assert.ok(g.startsWith(`PATH=${dir}${path.delimiter}`), `the global PATH a key-made window of any session gets: ${g.slice(0, 120)}`);
  } finally {
    try {
      execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
  }
});

test('a pane the dashboard does not know (term: false) hands code on to the person\'s own code further on PATH', { skip: process.platform === 'win32' && 'Hoprig\'s code is not put on Windows terminals' }, async () => {
  const state = fs.mkdtempSync(path.join(tmp, 'state-'));
  fs.writeFileSync(path.join(state, 'dashboard.json'), JSON.stringify({ host: '127.0.0.1', port: 9, key: 'k' }));
  const own = codeBin({ state });
  const other = path.join(tmp, 'vscode-bin');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'code'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { HOPRIG_CODE_STATE: state, TMUX_PANE: '%7', PATH: [own, other].join(path.delimiter) }; // seal: a value no program is started with
  const runs = [];
  const run = (f, args) => (runs.push([f, args]), 0);
  const lines = [];
  const fetchImpl = async () => ({ status: 200, ok: true, json: async () => ({ term: false }) });
  const code = await main(['notes.md'], { env, cwd: tmp, fetchImpl, run, err: (l) => lines.push(l), out: (l) => lines.push(l) });
  assert.deepEqual(runs, [[path.join(other, 'code'), ['notes.md']]], `the person's own code runs; said: ${lines.join(' | ')}`);
  assert.equal(code, 0);
});

// The tmux backend keeps one listing of the panes for a while (server.mjs sets reuseMs) and drops it at every change
// it makes. A listing asked WHILE a change runs (the page polls, the watcher ticks) holds what was before the change:
// it must not be used after the change is done. Before, a session renamed was still found under its old name for up to
// that while, and the next press on it (Kill) answered 404 (seen in the end-to-end test on a busy computer).
// Against the real tmux on a socket of its own, through a stand-in that makes rename-session slow.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';

const hasTmux = tmuxUsable();

test('a listing asked while a rename runs is not used once the rename is done', { skip: !hasTmux && 'no tmux 3.2 or newer here', timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-tmlist-'));
  const conf = path.join(dir, 'empty.conf');
  fs.writeFileSync(conf, '');
  // The stand-in: tmux by its name (found on the test's PATH), one second late for a rename.
  const bin = path.join(dir, 'slow-tmux');
  fs.writeFileSync(bin, '#!/bin/sh\ncase " $* " in *" rename-session "*) sleep 1 ;; esac\nexec tmux "$@"\n', { mode: 0o755 });
  const backend = new TmuxBackend({ socket: `hoprig-tmlist-${process.pid}`, configFile: conf, bin, codeBin: () => null });
  backend.reuseMs = () => 10_000; // as while nobody looks: the longest reuse the dashboard sets
  t.after(async () => {
    const sock = await backend.run(['display', '-p', '#{socket_path}']).catch(() => '');
    await backend.killServer().catch(() => {});
    if (sock.trim()) fs.rmSync(sock.trim(), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const names = async () => [...new Set((await backend.list()).map((p) => p.session))];

  await backend.create({ name: 'before', dir });
  assert.deepEqual(await names(), ['before']);
  const renaming = backend.rename('before', 'after');
  await delay(300);
  assert.deepEqual(await names(), ['before'], 'asked while the rename runs: still the old name');
  await renaming;
  assert.deepEqual(await names(), ['after'], 'the rename is done: the listing asked during it is not used again');
});

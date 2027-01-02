// A socket a tmux server left behind is answered without starting tmux (src/server/backends/tmux.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';

let tmux = true;
try {
  execFileSync('tmux', ['-V']);
} catch {
  tmux = false;
}

/** kill-server returns while the server may still take a connection: wait until nobody listens (10 s at most). */
async function gone(file) {
  const listens = () => new Promise((resolve) => {
    const c = net.connect(file);
    c.once('connect', () => (c.destroy(), resolve(true)));
    c.once('error', () => resolve(false));
  });
  for (const until = Date.now() + 10_000; Date.now() < until && (await listens()); ) await new Promise((r) => setTimeout(r, 20));
}

test('a server gone, its socket left: no session and no tmux started; a server there: asked', { skip: !tmux || !process.getuid }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-'));
  const was = process.env.TMUX_TMPDIR;
  process.env.TMUX_TMPDIR = dir;
  const socket = 'probe';
  try {
    const b = new TmuxBackend({ socket });
    await b.create({ name: 'one', dir });
    assert.equal((await b.list({ fresh: true })).length, 1);
    execFileSync('tmux', ['-L', socket, 'kill-server']);
    const file = path.join(dir, `tmux-${process.getuid()}`, socket);
    await gone(file);
    // Whether an ending tmux server unlinks its socket differs by build and moment: leave a dead one ourselves (a
    // process that exits without closing its server leaves the file).
    fs.rmSync(file, { force: true });
    execFileSync(process.execPath, ['-e', 'require("node:net").createServer().listen(process.argv[1], () => process.exit(0))', file]);
    assert.ok(fs.existsSync(file));
    b.run = () => assert.fail('tmux was started');
    assert.deepEqual(await b.list({ fresh: true }), []);
  } finally {
    try {
      execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
    } catch {
      /* gone already */
    }
    if (was === undefined) delete process.env.TMUX_TMPDIR;
    else process.env.TMUX_TMPDIR = was;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

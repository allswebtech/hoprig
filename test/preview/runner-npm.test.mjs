// A preview's program is started with npm's update check and funding line off: an `npm run dev` of the owner's makes no
// registry call of its own on every start (seen: one GET to the registry per start, npm's update check).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { makeRunner } from '../../src/preview/runner.mjs';
import { store } from '../../src/preview/store.mjs';
import { ownPorts } from './ownports.mjs';

const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';
const box = sandbox('preview-runner-npm');
const backend = new TmuxBackend({ socket: `hoprig-prevnpm-${process.pid}` });
test.after(async () => {
  await backend.killServer().catch(() => {});
  box.cleanup();
});
const ENVSITE = "const e = process.env; require('node:fs').writeFileSync('env.json', JSON.stringify({ notifier: e.npm_config_update_notifier, fund: e.npm_config_fund })); require('node:http').createServer((q, r) => r.end('ok')).listen(Number(process.argv[2]), '127.0.0.1');";

test('a preview program gets npm_config_update_notifier=false and npm_config_fund=false', { skip }, async () => {
  const dir = path.join(box.workspace, 'npmsite');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'site.js'), ENVSITE);
  const real = fs.realpathSync(dir);
  store.setCommand(real, { run: [process.execPath, 'site.js', '{port}'], port: '{port}' });
  const r = makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60 });
  try {
    const v = await r.start({ dir: real });
    for (const end = Date.now() + 30000; r.get(v.id).state !== 'running';) {
      if (Date.now() > end) throw new Error(`not running: ${JSON.stringify(r.get(v.id))}`);
      await new Promise((x) => setTimeout(x, 100));
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(real, 'env.json'), 'utf8')), { notifier: 'false', fund: 'false' });
    await r.stop(v.id);
  } finally {
    r.close();
  }
});

// Run as a service on macOS (src/addons/servicetakeover.mjs, the launchd branch): a launchd agent file that Hoprig
// wrote itself (an older version folder, after an update) is Hoprig's own, not a file to take over: no copy of it is
// kept as "the file that was there", and the line says nothing of a copy. Scratch home, stand-in commands; nothing of
// launchd is reached.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from '../setup/helpers.mjs';

const s = scratch();
test.after(() => s.cleanup());
const { rewriteService, servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { keptDir } = await import('../../src/addons/servicetakeover.mjs');
const { stateDir, toolsDir } = await import('../../src/paths.mjs');

const home = process.env.HOME; // the scratch home
const PORT = 20998;
const entryOf = (v) => path.join(toolsDir(), 'beta-v', v, 'node_modules', 'beta', 'bin', 'beta.mjs');
const gw = (v) => ({
  id: 'beta', title: 'Gateway beta', ownCopy: true, marksFirst: false, gateway: { port: () => PORT },
  command: () => [process.execPath, entryOf(v), '--port', String(PORT)],
  listen: () => ({ args: [], env: { HOST: '127.0.0.1' } }),
  logPath: () => path.join(stateDir(), 'addons', 'beta.log'),
});
const ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' }; // seal: servicePlan's input, written into the plist's text only
const plan = (v) => servicePlan(gw(v), { platform: 'darwin', env: ENV, home, uid: 501 });
const run = async () => ({ ok: true, stdout: '', stderr: '' });

test('macOS: an agent file Hoprig wrote itself (an older version folder) is written again without a copy kept as taken over', { skip: process.platform === 'win32' && 'POSIX paths' }, async () => {
  const old = plan('1.1.0');
  fs.mkdirSync(path.dirname(old.file), { recursive: true });
  fs.writeFileSync(old.file, old.text); // Hoprig's own text, as its Run as a service wrote it before the update
  const r = await rewriteService(plan('1.2.0'), { run });
  assert.equal(r.ok, true, r.lines.join(' | '));
  assert.equal(r.changed, true);
  assert.equal(fs.readFileSync(old.file, 'utf8'), plan('1.2.0').text);
  assert.doesNotMatch(r.lines.join('\n'), /copy of the file that was there/, 'Hoprig\'s own file is not taken over');
  assert.equal(fs.existsSync(path.join(keptDir(), path.basename(old.file))), false, 'no copy of Hoprig\'s own file in services/before');
});

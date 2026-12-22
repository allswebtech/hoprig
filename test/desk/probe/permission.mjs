// A probe of Desk's process under Node's permission model. Not a test of the
// suite: it needs Desk's libraries installed from the lock, so it runs on a work server after `npm ci --ignore-scripts`:
//
//   node test/desk/probe/permission.mjs <folder where the lock was installed>
//
// It makes a throwaway home, starts child.mjs with exactly the flags Desk runs with (src/desk/deps.mjs deskNodeFlags)
// and prints one line per check, then a line `probe: <passed> passed, <failed> failed` (exit 1 on a failure). Where this
// Node guards the network (--allow-net), it also starts the child once without that flag, to show the flag is needed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tools = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(path.join(tools, 'node_modules', 'baileys'))) {
  console.error('usage: node test/desk/probe/permission.mjs <folder with node_modules from the Desk lock>');
  process.exit(2);
}
const { deskNodeFlags } = await import('../../../src/desk/deps.mjs');
const P = await import('../../../src/desk/paths.mjs');
const child = path.join(path.dirname(fileURLToPath(import.meta.url)), 'child.mjs');
const tmps = [];

// Each run gets a throwaway home of its own; the flags are made for it (its two Desk folders, the tools under test).
const run = (drop, label) => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hdp-')));
  tmps.push(tmp);
  const home = path.join(tmp, 'h');
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's'), HOPRIG_TOOLS_DIR: path.join(home, 't'), DESK_PROBE_TOOLS: tools, DESK_PROBE_OUTSIDE: path.join(tmp, 'outside') };
  Object.assign(process.env, env);
  for (const d of [P.deskKeyDir(), P.deskDataDir(), env.DESK_PROBE_OUTSIDE]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(env.DESK_PROBE_OUTSIDE, 'secret.txt'), 'made-up\n');
  const flags = deskNodeFlags({ tools, has: (f) => process.allowedNodeEnvironmentFlags.has(f) }).filter((f) => f !== drop);
  console.log(`== Node ${process.version}, ${label}: ${flags.filter((f) => !f.startsWith('--allow-fs')).join(' ')} (+${flags.filter((f) => f.startsWith('--allow-fs')).length} folder allows)`);
  const r = spawnSync(process.execPath, [...flags, child], { env, encoding: 'utf8', timeout: 120_000 });
  process.stdout.write(r.stdout || '');
  if (r.stderr) process.stdout.write(r.stderr.split('\n').map((l) => (l ? `  stderr: ${l}` : l)).join('\n'));
  return r;
};
const main = run(null, 'Desk\'s flags');
let extra = 0;
if (process.allowedNodeEnvironmentFlags.has('--allow-net')) {
  const r = run('--allow-net', 'without --allow-net');
  const refused = /net-listen: refused/.test(r.stdout || '');
  console.log(`${refused ? 'PASS' : 'FAIL'} without --allow-net this Node refuses the network (so Desk needs the flag here)`);
  if (!refused) extra = 1;
}
for (const t of tmps) fs.rmSync(t, { recursive: true, force: true });
const m = /probe: (\d+) passed, (\d+) failed/.exec(main.stdout || '');
if (!m || main.status !== 0 || extra) {
  console.log(`probe: FAILED (child exit ${main.status}${extra ? ', network check' : ''})`);
  process.exit(1);
}

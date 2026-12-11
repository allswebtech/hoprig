// An update never leaves Hoprig half updated: npm installs beside the running version (selfupdate-staged.test.mjs holds
// the switch and the way back), and after the switch the last line says when the background service would start another
// install. Nothing here runs npm.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
const { stageUpdate, switchHere } = await import('../../src/setup/selfupdate.mjs');

/** An npm install of a made-up Hoprig at `version`, as npm lays it out. */
function npmRoot(name, version) {
  const root = path.join(s.tmp, name, 'lib', 'node_modules', 'hoprig');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(root, 'src', 'main.mjs'), `// ${version}\n`);
  return root;
}
const npmThat = (version) => async (argv) => {
  const p = argv[argv.indexOf('--prefix') + 1];
  if (!argv.includes('install')) return { ok: true, code: 0 };
  const dir = path.join(p, 'lib', 'node_modules', 'hoprig');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  return { ok: true, code: 0 };
};

// The command on PATH may be another install than the one the service's unit starts (another Node.js, an older nvm
// folder): `service restart` then starts the old version again, so the last line points at `service install` instead.
test('after a switch, a service whose unit starts another Node or install is pointed at this one', { skip: process.platform !== 'linux' && 'the service played here is the systemd unit' }, async () => {
  const { serviceFiles } = await import('../../src/server/service/index.mjs');
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(s.tmp, 'xdg');
  let n = 0;
  const go = async () => {
    n += 1;
    const root = npmRoot(`service-${n}`, '0.3.5');
    const state = path.join(s.tmp, `service-state-${n}`);
    const lines = [];
    await stageUpdate({ root, state, current: '0.3.5', run: npmThat('99.0.0'), onLine: () => {} });
    const r = await switchHere({ root, state, to: '99.0.0', run: async () => ({ ok: true, code: 0, stdout: '99.0.0\n' }), onLine: (l) => lines.push(l) });
    assert.equal(r.ok, true, lines.join('\n'));
    return `${lines.join('\n')}\n`;
  };
  try {
    assert.match(await go(), /Hoprig 99\.0\.0: switched · runs 99\.0\.0 ✓\n$/, 'no service');
    for (const f of serviceFiles('linux')) {
      fs.mkdirSync(path.dirname(f.file), { recursive: true });
      fs.writeFileSync(f.file, f.text);
    }
    assert.match(await go(), /runs 99\.0\.0 ✓\n$/, 'the service starts this install: nothing more to say');
    const [unit] = serviceFiles('linux');
    fs.writeFileSync(unit.file, unit.text.replace(/^ExecStart=.*$/m, 'ExecStart="/opt/older-node/bin/node" "/opt/older-node/lib/node_modules/hoprig/bin/hoprig.mjs" serve'));
    const said = await go();
    assert.match(said, /The background service's files differ from what this version writes: it may start another Node\.js or another install of hoprig\. To run this version there: hoprig service install\n$/);
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = before;
  }
});

test('the install guide says what hoprig update does and when it names service install', () => {
  const page = fs.readFileSync(new URL('../../docs/INSTALL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.match(page, /Hoprig itself is installed beside the running copy and switched in while the dashboard restarts; if the new version does not answer within a minute, the old one is put back\./);
  assert.match(page, /When the background service was set up for another Node\.js or another install of Hoprig, `hoprig update` says to run `hoprig service install`\./);
});

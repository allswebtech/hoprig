// Gap 5.2 of the command line against the dashboard: "Open the dashboard" had no word of its own (`link --open`,
// `link`, `service start` and `serve` each did a part; the menu's `d` chose among them). `hoprig open` is that choice
// under one word: the same rule as `d` (src/mainmenu/facts.mjs dashboardState), the same command run as typed, and one
// line that names it. Made-up providers in a throw-away home.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { probeEnv } from '../tools/build-skill.mjs';
import { sealed } from './seal.mjs';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'opendashboard-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
for (const [k, v] of Object.entries(probeEnv(home))) if (k !== 'PATH' && k !== 'NO_COLOR') process.env[k] = v;

const BIN = path.join(import.meta.dirname, '..', 'bin', 'hoprig.mjs');
const D = await import('../src/server/dashboardfile.mjs');
const { screenOf } = await import('../src/mainmenu/entries.mjs');
const { facts } = await import('../src/mainmenu/facts.mjs');
const { openArgv } = await import('../src/opendashboard.mjs');
const env = (more = {}) => {
  const e = sealed({ ...probeEnv(home), PORT: '0', ...more });
  for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'SSH_CONNECTION', 'SSH_TTY']) delete e[k];
  return e;
};
const hop = (...args) => spawnSync(process.execPath, [BIN, ...args], { env: env(), cwd: home, encoding: 'utf8', input: '', timeout: 30_000 });

test('gap 5.2: hoprig open runs what d of the menu runs, by the same rule', () => {
  const d = (e) => screenOf(facts({ cwd: home, env: e }), 'top').items.find((i) => i.key === 'd').argv;
  assert.deepEqual(openArgv({}), d({}), 'not running, no service: the same');
  assert.deepEqual(openArgv({}), ['serve']);
  D.writeDashboardFile({ host: '127.0.0.1', port: 1 });
  try {
    assert.deepEqual(openArgv({}), ['link'], 'it runs, no browser here: a link for a phone');
    assert.deepEqual(openArgv({}), d({}));
  } finally {
    fs.rmSync(D.dashboardFile(), { force: true });
  }
});

test('gap 5.2: hoprig open is a command: its help, a stray word refused, and with the dashboard running a link', () => {
  const help = hop('help', 'open');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^ {2}hoprig open {2,}open the dashboard/m, help.stdout.slice(0, 300));
  assert.equal(hop('open', '--help').stdout, help.stdout);
  const stray = hop('open', 'now');
  assert.equal(stray.status, 2);
  assert.match(stray.stderr, /usage:\n {2}hoprig open /);
  assert.doesNotMatch(stray.stderr, /neither a command nor a profile/);
  D.writeDashboardFile({ host: '127.0.0.1', port: 1 });
  try {
    const r = hop('open');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /^hoprig open: hoprig link$/m, 'it says which command it runs');
    assert.match(r.stdout, /Scan with your phone's camera to sign in/);
  } finally {
    fs.rmSync(D.dashboardFile(), { force: true });
  }
  assert.match(hop('help').stdout, /^ {2}hoprig open {2,}\S/m, 'a row of its own in the top help');
});

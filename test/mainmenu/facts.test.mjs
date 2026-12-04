// The main menu's facts come from files of this computer only: a provider at its limit, one signed out, one its
// gateway cannot answer, an Auto order, a folder with none, one and three sessions, a dashboard record that is there and
// one whose process is gone, a kept newer version and none. A child builds the facts and draws the screen under a
// preload that refuses every started program and every connection: the menu can never wait for anything.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mainmenu-facts-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
process.env.XDG_CONFIG_HOME = path.join(tmp, 'xdg');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const D = await import('../../src/server/dashboardfile.mjs');
const { UNIT } = await import('../../src/server/service/systemd.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { projectDir } = await import('../../src/sessions.mjs');
const { facts, groupOf, knownNewer } = await import('../../src/mainmenu/facts.mjs');
const page = await import('../../web/providerwords.js');

const state = (...p) => path.join(tmp, 'state', ...p);
const writeJson = (file, v) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(v)}\n`);
};
const folder = (n) => {
  const d = path.join(tmp, 'work', n);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const addSessions = (dir, n) => {
  fs.mkdirSync(projectDir(dir), { recursive: true });
  for (let i = 0; i < n; i++) {
    const f = path.join(projectDir(dir), `1111111${i}-2222-4333-8444-555555555555.jsonl`);
    fs.writeFileSync(f, '{}\n');
    const t = new Date(Date.now() - (2 + i) * 3600_000);
    fs.utimesSync(f, t, t);
  }
};

P.writeProfile('alpha', { label: 'Claude Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat01-made-up-alpha' } });
P.writeProfile('beta', { label: 'Claude Pro', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat01-made-up-beta' } });
P.writeProfile('delta', { label: 'Claude account' });
P.writeProfile('gamma', { label: 'API via gateway', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', ANTHROPIC_AUTH_TOKEN: 'made-up-gamma' } });
P.writeProfile('omega', { label: 'OpenAI key', env: { OPENAI_API_KEY: 'sk-made-up-omega' } });

test('the providers in the Providers page\'s groups, the Auto row, and the provider Enter takes', () => {
  const none = folder('none');
  let f = facts({ cwd: none });
  assert.deepEqual(f.providers.map((p) => [p.name, p.state]), [['alpha', 'work'], ['beta', 'work'], ['delta', 'work'], ['gamma', 'work']], 'only providers of Claude Code');
  assert.equal(f.enter, 'alpha');
  const until = Date.now() + 2 * 3600_000;
  A.markLimited('beta', { until, reason: 'limit', text: 'made up' });
  writeJson(state('claude-login.json'), { at: Date.now(), loggedIn: false });
  writeJson(state('gateway-needs.json'), { gamma: 'account' });
  A.setAutoSwitch({ order: ['alpha', 'gamma'] });
  f = facts({ cwd: none });
  const by = Object.fromEntries(f.providers.map((p) => [p.name, p]));
  assert.equal(f.providers[0].name, 'auto', 'auto first with an order');
  assert.deepEqual([by.auto.label, by.auto.state], ['alpha → gamma', 'auto']);
  assert.deepEqual([by.alpha.state, by.beta.state, by.delta.state, by.gamma.state], ['work', 'limit', 'signin', 'cannot']);
  assert.equal(by.beta.about, false, 'an exact end');
  assert.ok(by.beta.back, 'a time it is back');
  assert.equal(f.enter, 'alpha', 'Auto mode off: Enter takes a provider that can work');
  assert.equal(f.autoOn, false);
  A.setAutoSwitch({ enabled: true });
  f = facts({ cwd: none });
  assert.deepEqual([f.enter, f.autoOn], ['auto', true]);
  A.setAutoSwitch({ enabled: false });
  assert.deepEqual(f.all, ['alpha', 'beta', 'delta', 'gamma', 'omega'], 'every provider can be removed');
  assert.equal(f.opencode, true, 'a provider serves OpenCode');
});

test('the menu\'s state rule is the Providers page\'s groupOf', () => {
  const views = [
    {}, { signedOut: true }, { signinRefused: { at: 1 } }, { limited: { reason: 'auth', until: 2 } }, { signedIn: false },
    { signedIn: null }, { unusable: true }, { gatewayNeeds: 'install' }, { gatewayNeeds: 'account' }, { limited: { until: 9, exact: true } },
    { limited: { reason: 'billing_error' } }, { signedIn: false, limited: { until: 9 } }, { gatewayNeeds: 'account', limited: { until: 9 } }, { inUse: 2 },
  ];
  for (const v of views) assert.equal(groupOf(v), page.groupOf(v), JSON.stringify(v));
});

test('sessions of the folder: none, one and three', () => {
  const one = folder('one');
  const three = folder('three');
  addSessions(one, 1);
  addSessions(three, 3);
  assert.deepEqual([facts({ cwd: folder('none') }).sessions, facts({ cwd: one }).sessions, facts({ cwd: three }).sessions], [0, 1, 3]);
  assert.equal(facts({ cwd: one }).last, '2 h ago');
  assert.equal(facts({ cwd: three, args: ['-c'], sessionNamed: true }).sessions, 0, 'a flag that names the session: none offered');
  assert.equal(facts({ cwd: one }).folder.endsWith(path.join('work', 'one')), true);
});

test('the dashboard: running, its process gone, a service installed or not', () => {
  const cwd = folder('none');
  assert.deepEqual([facts({ cwd }).dashboard, facts({ cwd }).service], ['terminal', false]);
  const unit = path.join(tmp, 'xdg', 'systemd', 'user', UNIT);
  if (process.platform === 'linux') {
    fs.mkdirSync(path.dirname(unit), { recursive: true });
    fs.writeFileSync(unit, '[Unit]\n');
    assert.deepEqual([facts({ cwd }).dashboard, facts({ cwd }).service], ['service', true]);
  }
  D.writeDashboardFile({ host: '127.0.0.1', port: 1 });
  assert.equal(facts({ cwd, env: {} }).dashboard, 'phone', 'running, no browser at hand (no terminal, no display)');
  // A record whose process is gone counts as not running.
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const rec = JSON.parse(fs.readFileSync(D.dashboardFile(), 'utf8'));
  writeJson(D.dashboardFile(), { ...rec, pid: gone });
  assert.equal(facts({ cwd }).dashboard, process.platform === 'linux' ? 'service' : 'terminal');
  fs.rmSync(D.dashboardFile());
  fs.rmSync(unit, { force: true });
});

test('a newer Hoprig only from the kept record of the dashboard\'s own look; the public link from the settings', () => {
  const cwd = folder('none');
  assert.equal(facts({ cwd }).update, null, 'nothing kept: nothing said');
  writeJson(state('automation', 'updates.json'), { told: { hoprig: '99.0.0' } });
  assert.equal(facts({ cwd }).update, '99.0.0');
  assert.equal(knownNewer('99.0.0'), null, 'the installed version is no news');
  assert.equal(knownNewer('100.0.0'), null, 'an older one neither');
  writeJson(state('automation', 'updates.json'), { told: { hoprig: 'x; rm' } });
  assert.equal(facts({ cwd }).update, null, 'only a version');
  fs.rmSync(state('automation'), { recursive: true });
  assert.equal(facts({ cwd }).publicOn, false);
  saveConfig({ publicLink: { on: true, kind: 'temporary', at: 1 } });
  assert.equal(facts({ cwd }).publicOn, true);
  saveConfig({ publicLink: { on: false, kind: 'temporary', at: 1 } });
});

// On every system: macOS and Windows tell a process's start only through a program (ps, PowerShell), Linux from /proc.
// The child is given the platform before any module of the menu loads, as the "darwin: the judges" tests of procid do.
for (const platform of [...new Set([process.platform, 'darwin'])]) test(`the facts and the screen are made with no program started and no connection made (${platform})`, () => {
  const log = path.join(tmp, `refused-${platform}.log`);
  const preload = path.join(tmp, `refuse-${platform}.cjs`);
  fs.writeFileSync(preload, `'use strict';
Object.defineProperty(process, 'platform', { ...Object.getOwnPropertyDescriptor(process, 'platform'), value: ${JSON.stringify(platform)} });
const cp = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const stop = (what) => { fs.appendFileSync(${JSON.stringify(log)}, what + '\\n'); throw new Error('refused: ' + what); };
for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[k] = (f) => stop(k + ' ' + f);
require('node:module').syncBuiltinESMExports();
net.Socket.prototype.connect = (o) => stop('connect ' + JSON.stringify(o));
net.Server.prototype.listen = () => stop('listen');
globalThis.fetch = async (u) => stop('fetch ' + u);
`);
  const three = folder('three');
  D.writeDashboardFile({ host: '127.0.0.1', port: 1 });
  writeJson(state('automation', 'updates.json'), { told: { hoprig: '99.0.0' } });
  const src = (p) => JSON.stringify(pathToFileURL(path.join(ROOT, p)).href);
  const code = `const { facts } = await import(${src('src/mainmenu/facts.mjs')});
const { draw } = await import(${src('src/mainmenu/draw.mjs')});
const t = performance.now();
const f = facts();
const lines = draw(f, { mark: 0 }, { cols: 40, rows: 30 });
console.log(JSON.stringify({ lines, ms: performance.now() - t }));`;
  const r = spawnSync(process.execPath, ['--require', preload, '--input-type=module', '-e', code], { cwd: three, env: process.env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', '', 'nothing started, nothing asked');
  const { lines } = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(lines.includes('  c  Continue the last one (2 h ago)'), lines.join('\n'));
  assert.ok(lines.includes('  r  Choose an earlier session'));
  assert.ok(lines.includes('! delta needs a sign-in: see Providers.'));
  assert.ok(lines.includes('! Hoprig 99.0.0 is ready.'));
  // Running, no browser at hand (a child without a terminal); at 40 columns the line wraps under its text.
  const d = lines.findIndex((l) => l.startsWith('  d  '));
  assert.deepEqual(lines.slice(d, d + 2), ['  d  Open the dashboard (a link for', '     your phone)'], lines.join('\n'));
  assert.ok(!r.stdout.includes('sk-ant') && !r.stdout.includes('made-up'), 'no key on the screen');
  fs.rmSync(D.dashboardFile());
});

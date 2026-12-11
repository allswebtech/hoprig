// `claude doctor` as Hoprig reads it: Claude Code 2.1.341's own words, a stand-in for its issues, the 20 s limit, the
// answer kept 10 minutes, and who updates Claude Code. Hoprig only shows these; Claude Code's own /doctor fixes them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeFetch, fakeNodeBin, scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
globalThis.fetch = fakeFetch({}); // the newest-version lookup of a look that is not offline: answered here, never sent
const C = await import('../../src/setup/claudedoctor.mjs');
const text = (name) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', `claude-doctor-2.1.341-${name}.txt`), 'utf8');

test('2.1.341\'s real words: "No installation issues found." is clean, and its updater line is read', () => {
  assert.deepEqual(C.parseClaudeDoctor(text('clean')), { clean: true, issues: [], updater: 'off' });
});

test('2.1.341\'s real words with four warnings: each with its own fix line, the Remote Control lines are not issues', () => {
  const p = C.parseClaudeDoctor(text('warnings'));
  assert.equal(p.clean, false);
  assert.equal(p.updater, 'on');
  assert.equal(p.issues.length, 4);
  assert.match(p.issues[0].text, /not in your PATH/);
  assert.match(p.issues[0].fix, /export PATH/);
  assert.equal(p.issues[1].fix, 'Run claude install to update configuration');
  assert.ok(!p.issues.some((i) => /Remote Control|claude\.ai/.test(i.text)));
});

test('words this Hoprig does not know claim nothing; "Multiple installations found" as an issue is shown', () => {
  assert.equal(C.parseClaudeDoctor('something else\n').clean, null);
  const p = C.parseClaudeDoctor('Claude Code doctor\n\n1 warning found\n- Multiple installations found\n  Fix: Remove the npm copy\n');
  assert.deepEqual(p.issues, [{ text: 'Multiple installations found', fix: 'Remove the npm copy' }]);
  const c = C.claudeDoctorCheck({ ran: true, ...p });
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /Multiple installations found/);
  assert.equal(c.fix, C.DOCTOR_LINE);
  // Never fixed by Hoprig: only the person, with Claude Code's own /doctor (one press opens it).
  assert.deepEqual(c.repair, { id: 'claude-doctor', class: 'owner', when: null });
  assert.equal(C.claudeDoctorCheck({ ran: true, clean: true, issues: [] }).status, 'ok');
});

test('it runs in the home folder, with no input and a 20 s limit; the answer is kept 10 minutes', async () => {
  C.forgetClaudeDoctor();
  const calls = [];
  let t = 1_000_000;
  const run = async (argv, opts) => {
    calls.push({ argv, cwd: opts.cwd, timeout: opts.timeout, input: opts.input });
    assert.equal(opts.env.npm_config_logs_max, '0', 'the npm it asks writes no debug log');
    return { ok: true, code: 0, stdout: text('clean'), stderr: '' };
  };
  const a = await C.claudeDoctor({ bin: '/x/claude', home: '/home/someone', run, now: () => t });
  assert.equal(a.clean, true);
  assert.deepEqual(calls, [{ argv: ['/x/claude', 'doctor'], cwd: '/home/someone', timeout: 20_000, input: '' }]);
  t += 9 * 60_000;
  await C.claudeDoctor({ bin: '/x/claude', home: '/home/someone', run, now: () => t });
  assert.equal(calls.length, 1, 'kept for 10 minutes');
  t += 2 * 60_000;
  await C.claudeDoctor({ bin: '/x/claude', home: '/home/someone', run, now: () => t });
  assert.equal(calls.length, 2, 'asked again after 10 minutes');
});

test('the limit holds for a real program that does not answer: the look goes on, and says so', async () => {
  C.forgetClaudeDoctor();
  const dir = fakeNodeBin(path.join(s.tmp, 'slow'), { claude: 'setTimeout(() => {}, 60_000);' });
  const started = Date.now();
  const a = await C.claudeDoctor({ bin: path.join(dir, 'claude'), home: s.env.HOME, limitMs: 800 });
  assert.ok(Date.now() - started < 10_000, 'it did not wait for the program');
  assert.equal(a.ran, false);
  assert.match(a.why, /no answer within 1 s/);
  assert.equal(C.claudeDoctorCheck(a).status, 'info');
});

// A background service often has the PATH of a non-interactive ssh shell, without ~/.local/bin. Its `claude doctor`
// gets that folder at the end of its PATH, as every Claude Code session Hoprig starts (claudebin.mjs withNativeBin), so
// it never says what no session here sees. The stand-in answers with 2.1.341's own words: its four warnings (the first
// "Native installation exists but ~/.local/bin is not in your PATH") when the folder is not on its PATH, else clean.
test('under a PATH without ~/.local/bin, claude doctor runs with that folder on its PATH, as every session here', { skip: process.platform === 'win32' && 'a stand-in with a #! line' }, async () => {
  C.forgetClaudeDoctor();
  const bin = path.join(s.env.HOME, '.local', 'bin');
  const only = path.join(s.tmp, 'node-only');
  fs.mkdirSync(only, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(only, 'node')); // the stand-in's #! line finds Node here, and nothing else is on this PATH
  fakeNodeBin(bin, { claude: `if (process.argv[2] === 'doctor') process.stdout.write((process.env.PATH || '').split(':').includes(${JSON.stringify(bin)}) ? ${JSON.stringify(text('clean'))} : ${JSON.stringify(text('warnings'))});` });
  try {
    const a = await C.claudeDoctor({ env: { ...process.env, PATH: only } });
    assert.equal(a.ran, true, a.why);
    assert.deepEqual(a.issues, [], 'no "not in your PATH" warning');
    assert.equal(a.clean, true);
    assert.equal(C.claudeDoctorCheck(a).status, 'ok');
  } finally {
    C.forgetClaudeDoctor();
    fs.rmSync(path.join(s.env.HOME, '.local'), { recursive: true, force: true });
  }
});

test('who updates Claude Code: nobody asks once to turn Hoprig\'s on; both is a rule that changes nothing', () => {
  assert.equal(C.updaterCheck({ installed: false }), null);
  const none = C.updaterCheck({ installed: true, ownOff: true, hoprigAuto: false });
  assert.equal(none.status, 'warn');
  assert.deepEqual(none.repair, { id: 'claude-updates-on', class: 'ask', when: 'now' });
  const both = C.updaterCheck({ installed: true, ownOff: false, hoprigAuto: true });
  assert.equal(both.status, 'info');
  assert.equal(both.repair.class, 'info');
  assert.equal(C.updaterCheck({ installed: true, ownOff: false, hoprigAuto: false }).status, 'ok');
  assert.equal(C.updaterCheck({ installed: true, ownOff: true, hoprigAuto: true }).status, 'ok');
});

test('its own updater is off by DISABLE_AUTOUPDATER in the environment or in its settings\' "env"', () => {
  const dir = path.join(s.tmp, 'claude-own');
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(C.ownUpdaterOff({ env: {}, dir }), false);
  assert.equal(C.ownUpdaterOff({ env: { DISABLE_AUTOUPDATER: '1' }, dir }), true);
  assert.equal(C.ownUpdaterOff({ env: { DISABLE_AUTOUPDATER: '0' }, dir }), false);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: { DISABLE_AUTOUPDATER: '1' } }));
  assert.equal(C.ownUpdaterOff({ env: {}, dir }), true);
  assert.equal(C.ownUpdaterOff({ env: {}, dir, said: 'on' }), false, 'what claude doctor said wins');
});

test('"autoUpdates": false turns its own updater off for the doctor too: one rule with the update plan', async () => {
  const { claudeUpdatesItself } = await import('../../src/automation/updateitems.mjs');
  const home = path.join(s.tmp, 'claude-auto-home');
  const dir = path.join(home, '.claude');
  fs.mkdirSync(dir, { recursive: true });
  const both = () => [C.ownUpdaterOff({ env: {}, dir, home }), !claudeUpdatesItself({ env: {}, dir, home })];
  assert.deepEqual(both(), [false, false]);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ autoUpdates: false }));
  assert.deepEqual(both(), [true, true], 'in its settings');
  fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ autoUpdates: false }));
  assert.deepEqual(both(), [true, true], 'in ~/.claude.json');
  assert.equal(claudeUpdatesItself, C.claudeUpdatesItself, 'one helper');
});

test('--offline never runs claude doctor (it asks Anthropic\'s servers itself)', async () => {
  const O = await import('../../src/setup/overview.mjs');
  const K = await import('../../src/setup/checks.mjs');
  const { closedGateways } = await import('../seal.mjs');
  (await import('../../src/config.mjs')).saveConfig({ server: { port: 1 }, addons: closedGateways() });
  const sys = K.sysInfo({ env: { ...process.env, PATH: '' }, platform: 'linux', has: () => false, pm: null, root: false, probe: async () => 'ECONNREFUSED', running: async () => null, ownGateways: false });
  let asked = 0;
  const parts = { pc: async () => [], skills: async () => ({ user: { installed: [], suggested: [] }, updates: [], checked: true }), workspace: async () => [], units: async () => [], runs: async () => [], claudeDoctor: async () => { asked++; return { ran: true, clean: true, issues: [] }; } };
  await O.overview({ sys, offline: true, parts });
  assert.equal(asked, 0);
  const list = await O.overview({ sys, offline: false, parts: { ...parts, uses: async () => ({ trouteai: null, remoteGateways: [], claude: true, tools: [], link: false, dashboard: true, gateways: [] }) } });
  assert.equal(asked, 1);
  assert.equal(list.find((c) => c.id === 'claude-doctor').status, 'ok');
});

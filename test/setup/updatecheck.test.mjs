// Gap 5.6 of the command line against the dashboard: no command said "a newer version exists" without updating.
// `hoprig update --check` is Check now of Settings → Version and updates from a terminal: the same items
// (src/automation/updateitems.mjs), asked afresh, each in the page's state word, the command that updates it, and
// nothing installed. Stand-in items; made-up versions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { byClass } from '../chat/fakedom.mjs';
import { probeEnv } from '../../tools/build-skill.mjs';
import { sealed } from '../seal.mjs';

void byClass;
globalThis.location ||= { hash: '', search: '', pathname: '/' };
globalThis.window.dispatchEvent ||= () => true;
globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => ({}) });
const page = await import('../../web/updates.js');
const { checkLines, stateWord, updateCheck } = await import('../../src/setup/updatecheck.mjs');

const stand = (id, info, { fail = null } = {}) => ({
  id, title: id === 'hoprig' ? 'Hoprig' : id === 'claude' ? 'Claude Code' : id,
  asked: [], blocked: () => null, autoOk: () => false, update: () => { throw new Error('nothing is installed by a check'); },
  async info(o) { this.asked.push(o); if (fail) throw new Error(fail); return info; },
});

test('gap 5.6: the state word of each item is the Settings page\'s own', () => {
  const rows = [
    { error: 'x' }, { installed: null }, { installed: '1.0.0', updateAvailable: true, latest: '1.1.0' },
    { installed: '1.0.0', latest: null, method: 'git checkout', canUpdate: true }, { installed: '1.0.0', latest: null, canUpdate: true },
    { installed: '1.0.0', latest: null, canUpdate: false }, { installed: '1.0.0', latest: '1.0.0' },
  ];
  for (const r of rows) assert.equal(stateWord(r), page.stateOf(r), JSON.stringify(r));
});

test('gap 5.6: hoprig update --check asks every item afresh, says what is new and how to update it, installs nothing', async () => {
  const items = [
    stand('hoprig', { installed: '0.4.10', latest: '0.4.11', method: 'npm', updateAvailable: true, canUpdate: true }),
    stand('claude', { installed: '2.1.1', latest: '2.1.1', method: 'npm', updateAvailable: false, canUpdate: true }),
    stand('opencode', { installed: null, latest: '2.4.4', updateAvailable: false, canUpdate: true }),
    stand('cloudflared', {}, { fail: 'no answer' }),
  ];
  let out = '';
  const code = await updateCheck([], { items, write: (s) => { out += s; } });
  assert.equal(code, 0);
  for (const it of items) assert.deepEqual(it.asked, [{ fresh: true }], `${it.id}: asked once, afresh`);
  const lines = out.trimEnd().split('\n');
  assert.equal(lines[0], 'Version and updates (Check now of Settings; nothing is installed):');
  assert.match(out, /^ {2}Hoprig: Update available, 0\.4\.10 → 0\.4\.11 {2}\(hoprig update hoprig\)$/m);
  assert.match(out, /^ {2}Claude Code: Up to date, 2\.1\.1$/m);
  assert.match(out, /^ {2}opencode: Not installed$/m);
  assert.match(out, /^ {2}cloudflared: Could not look \(no answer\)$/m);
  assert.equal(lines.at(-1), '1 update available (hoprig update brings everything up to date, in order). On the dashboard: Settings, Version and updates.');
  assert.deepEqual(checkLines([{ id: 'claude', title: 'Claude Code', installed: '2.1.1', latest: '2.1.1' }]).at(-1), 'Nothing new. On the dashboard: Settings, Version and updates.');
  assert.match(checkLines([{ id: 'claude', title: 'Claude Code', installed: '2.1.1', latest: '2.1.2', updateAvailable: true }]).join('\n'), /\(hoprig update claude\)/);
  // One item: only its line.
  out = '';
  assert.equal(await updateCheck(['claude'], { items, write: (s) => { out += s; } }), 0);
  assert.match(out, /Claude Code: Up to date/);
  assert.doesNotMatch(out, /Hoprig:/);
});

// The check reads the version of the install it runs from. The service's unit may start another Node.js or another
// install, so "Up to date" here said nothing of the dashboard in the background: the check says so, and how to mend it.
test('hoprig update --check says when the background service starts another Node or install than this command', { skip: process.platform !== 'linux' && 'the service played here is the systemd unit' }, async () => {
  const { serviceFiles } = await import('../../src/server/service/index.mjs');
  const before = process.env.XDG_CONFIG_HOME;
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'updatecheck-xdg-'));
  process.env.XDG_CONFIG_HOME = own;
  const check = async () => {
    let out = '';
    const items = [stand('hoprig', { installed: '0.4.11', latest: '0.4.11', method: 'npm', updateAvailable: false, canUpdate: true })];
    assert.equal(await updateCheck([], { items, write: (s) => { out += s; } }), 0);
    return out;
  };
  try {
    assert.doesNotMatch(await check(), /service install/, 'no service');
    for (const f of serviceFiles('linux')) {
      fs.mkdirSync(path.dirname(f.file), { recursive: true });
      fs.writeFileSync(f.file, f.text);
    }
    assert.doesNotMatch(await check(), /service install/, 'the service starts this install');
    const [unit] = serviceFiles('linux');
    fs.writeFileSync(unit.file, unit.text.replace(/^ExecStart=.*$/m, 'ExecStart="/opt/older-node/bin/node" "/opt/older-node/lib/node_modules/hoprig/bin/hoprig.mjs" serve'));
    const out = await check();
    assert.match(out, /^ {2}Hoprig: Up to date, 0\.4\.11$/m);
    assert.equal(out.trimEnd().split('\n').at(-1), "The background service's files differ from what this version writes: the dashboard there may run another Node.js or another install of hoprig than the one checked here. To run this version there: hoprig service install");
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = before;
    fs.rmSync(own, { recursive: true, force: true });
  }
});

test('gap 5.6: the command takes --check, its help says so, a stray word is refused', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updatecheck-')));
  try {
    const hop = (...a) => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', '..', 'bin', 'hoprig.mjs'), ...a], { env: sealed({ ...probeEnv(home), PORT: '0' }), cwd: home, encoding: 'utf8', timeout: 30_000 });
    assert.match(hop('help', 'update').stdout, /hoprig update \[item\] \[--now\] \[--check\] \[--last\]/);
    const r = hop('update', '--check', 'now');
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /usage: hoprig update \[trouteai \| hoprig \| claude \| opencode \| codex \| cloudflared\] --check/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

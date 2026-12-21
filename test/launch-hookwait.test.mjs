// A hold must not let a call through on a loaded computer. Claude Code runs a tool call WITHOUT a hook's answer once
// the hook's timeout is past, so the PreToolUse entries that hold (the wall of Hands-off, the floor of Allow
// everything, a session or chat of Tia's, the key folders' guard, the posting hold) wait 60 s; every other entry keeps 5 s, on every system. On a Claude Code
// that surely knows it, a hold also fails closed (onFailure block): a hold that times out or fails blocks the call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { withPlatform } from './pin-platform.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-hookwait-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const L = await import('../src/launch.mjs');
const { WALL_MATCHER } = await import('../src/handsoff.mjs');
const { postMatcher } = await import('../src/posthold.mjs');
const HOLDS = new Set([WALL_MATCHER, L.KEY_MATCHER, postMatcher()]);

// Every entry of a hooks object: [event, matcher, timeout].
const entries = (hooks) => Object.entries(hooks || {}).flatMap(([ev, list]) => list.flatMap((e) => e.hooks.map((h) => [ev, e.matcher ?? null, h.timeout])));
const failures = (hooks) => Object.entries(hooks || {}).flatMap(([ev, list]) => list.flatMap((e) => e.hooks.map((h) => [ev, e.matcher ?? null, h.onFailure ?? null])));
// The versions proven to know onFailure block for a command hook (read in their programs): from 2.1.330 on.
const knows = (v) => ['2.1.330', '2.1.337', '2.1.339', '2.2.0'].includes(v);
const check = (hooks, label, version) => {
  for (const [ev, matcher, timeout] of entries(hooks)) {
    const hold = ev === 'PreToolUse' && HOLDS.has(matcher);
    assert.equal(timeout, hold ? 60 : 5, `${label}: ${ev} ${matcher ?? ''}`);
  }
  for (const [ev, matcher, onFailure] of failures(hooks)) {
    const hold = ev === 'PreToolUse' && HOLDS.has(matcher);
    assert.equal(onFailure, hold && knows(version) ? 'block' : null, `${label}: ${ev} ${matcher ?? ''} onFailure`);
  }
};
const holdOf = (hooks) => entries(hooks).filter(([ev, m]) => ev === 'PreToolUse' && m === WALL_MATCHER);

const CASES = [];
for (const version of [null, '', 'nonsense', '2.1.318', L.EXACT_SINCE, '2.1.329', '2.1.330', '2.1.337', '2.1.339', '2.2.0'])
  for (const offered of [false, true]) for (const hers of [false, true]) for (const floor of [false, true]) CASES.push({ version, offered, hers, floor });

for (const platform of ['linux', 'darwin', 'win32']) {
  test(`${platform}: the hold entries wait 60 s, every other entry 5 s`, async () => {
    await withPlatform(platform, () => {
      assert.equal(L.HOLD_TIMEOUT, 60);
      assert.equal(L.FAIL_CLOSED_SINCE, '2.1.330');
      let holds = 0;
      for (const c of CASES) {
        const label = `${platform} ${JSON.stringify(c)}`;
        const s = L.hookSettings({ ...c, statusScript: null });
        check(s.hooks, `terminal ${label}`, c.version);
        const ch = L.chatHooks(c.version, c.offered, c.hers, c.floor);
        check(ch, `chat ${label}`, c.version);
        holds += holdOf(s.hooks).length + holdOf(ch).length;
        // A session or chat of Tia's always holds, on every system and version.
        if (c.hers) assert.deepEqual([holdOf(s.hooks).length, holdOf(ch).length], [1, 1], label);
        // The floor holds on every system; the wall gate exists only where a POSIX shell runs it.
        if (!c.hers && c.floor) assert.equal(holdOf(s.hooks).length, 1, label);
        if (!c.hers && c.offered && !c.floor) assert.equal(holdOf(s.hooks).length, platform === 'win32' ? 0 : 1, label);
      }
      assert.ok(holds > 0);
      // The Lead model entry and the chat's permission answer are not holds: 5 s.
      assert.deepEqual(entries(L.leadHook()), [['PreToolUse', 'Agent|Task', 5]]);
      assert.deepEqual(entries(L.permissionHook('2.1.339')), [['PermissionRequest', null, 5]]);
      assert.deepEqual(failures(L.leadHook()), [['PreToolUse', 'Agent|Task', null]]);
      assert.deepEqual(failures(L.permissionHook('2.1.339')), [['PermissionRequest', null, null]]);
    });
  });
}

test('the cheap shell gate of the hold stays as it was: the hold entry carries the same command, only its wait grew', async () => {
  await withPlatform('linux', () => {
    const s = L.hookSettings({ version: '2.1.339', offered: true, floor: true });
    const [entry] = s.hooks.PreToolUse;
    assert.equal(entry.matcher, WALL_MATCHER);
    assert.deepEqual(Object.keys(entry.hooks[0]).sort(), ['command', 'onFailure', 'timeout', 'type']);
    assert.equal(entry.hooks[0].onFailure, 'block');
    assert.ok(entry.hooks[0].command.startsWith('f="${HOPRIG_RUN_FILE%/runs/*}"; if [ -e '), entry.hooks[0].command);
    assert.equal(entry.hooks[0].timeout, 60);
  });
});

test('a hold fails closed only on a Claude Code proven to know it: older or unknown versions keep the plain entry', async () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    await withPlatform(platform, () => {
      for (const [version, want] of [[null, null], ['2.1.329', null], ['2.1.330', 'block'], ['2.1.339', 'block']]) {
        const pre = L.hookSettings({ version, hers: true }).hooks.PreToolUse[0].hooks[0];
        assert.deepEqual([pre.timeout, pre.onFailure ?? null], [60, want], `${platform} ${version}`);
        const chat = L.chatHooks(version, false, true, false).PreToolUse[0].hooks[0];
        assert.deepEqual([chat.timeout, chat.onFailure ?? null], [60, want], `${platform} chat ${version}`);
      }
    });
  }
});

test('the gate starts nothing and exits 0 for an ordinary call, so a hold that fails closed never blocks it', { skip: process.platform === 'win32' && 'the gate is a POSIX shell test' }, async () => {
  const { spawnSync } = await import('node:child_process');
  await withPlatform('linux', () => {
    const run = path.join(tmp, 'state', 'runs', 'r1.json');
    fs.mkdirSync(path.dirname(run), { recursive: true });
    const gate = L.wallGate('exit 7', { offered: true, floor: true, win: false });
    for (const input of ['', '{"tool_input":{"command":"npm test"}}']) {
      const r = spawnSync('sh', ['-c', gate], { input, env: { ...process.env, HOPRIG_RUN_FILE: run }, encoding: 'utf8' });
      assert.equal(r.status, 0, `no mark: ${input}`);
    }
    // With the floor mark, an ordinary command is still let go by the shell; a command line with rm reaches the hook.
    fs.mkdirSync(path.join(tmp, 'state', 'hook-settings'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'state', 'hook-settings', 'r1.json.all'), '');
    const ord = spawnSync('sh', ['-c', gate], { input: '{"tool_input":{"command":"npm test"}}', env: { ...process.env, HOPRIG_RUN_FILE: run }, encoding: 'utf8' });
    assert.equal(ord.status, 0);
    const rm = spawnSync('sh', ['-c', gate], { input: '{"tool_input":{"command":"rm -rf x"}}', env: { ...process.env, HOPRIG_RUN_FILE: run }, encoding: 'utf8' });
    assert.equal(rm.status, 7, 'the hook ran');
  });
});

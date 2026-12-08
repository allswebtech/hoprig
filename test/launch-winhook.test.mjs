// Windows without Git Bash: Claude Code runs a hook's line in PowerShell there, and PowerShell starts no program for a
// line of two quoted paths, so every hook failed and a hold blocked every call. On Windows each entry Hoprig writes
// names the program and its argument instead (exec form: command and args), which Claude Code starts with no shell,
// Git Bash or not. Linux and macOS keep their line byte for byte. The last test runs on Windows only: the hook program
// really runs from the written entry, and the old line starts nothing in PowerShell.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { sandbox } from './server/helpers.mjs';
import { withPlatform } from './pin-platform.mjs';
import { windowsSh } from '../tools/test-seal.mjs';

const box = sandbox('winhook');
test.after(() => box.cleanup());

const L = await import('../src/launch.mjs');
const { hookFile } = await import('../src/paths.mjs');
const { claude } = await import('../src/chat/engines/claude.mjs');
const R = await import('../src/runs.mjs');
const { readRun } = await import('../src/runfile.mjs');

const posixLine = `'${process.execPath.replace(/'/g, `'\\''`)}' '${hookFile().replace(/'/g, `'\\''`)}'`;
const exec = { command: process.execPath, args: [hookFile()] };
// Every hook of a settings object: [event, the hook].
const hooksOf = (hooks) => Object.entries(hooks || {}).flatMap(([ev, list]) => list.flatMap((e) => e.hooks.map((h) => [ev, h])));
// Every way Hoprig writes hooks for one version: terminals (plain, offered, Allow everything, Tia's), chats, the lead.
const everyWay = (version) => [
  ...[{}, { offered: true }, { floor: true }, { offered: true, floor: true }, { hers: true }].map((o) => L.hookSettings({ version, ...o }).hooks),
  ...[[false, false, false], [true, false, false], [false, false, true], [false, true, false]].map((a) => L.chatHooks(version, ...a)),
  L.leadHook(version),
];

test('Linux and macOS: every hook keeps its shell line, byte for byte', async () => {
  for (const platform of ['linux', 'darwin']) {
    await withPlatform(platform, () => {
      for (const version of [null, '2.1.138', '2.1.330', '2.1.337', '2.1.339']) {
        for (const hooks of everyWay(version)) {
          for (const [ev, h] of hooksOf(hooks)) {
            const label = `${platform} ${version} ${ev}`;
            assert.equal('args' in h, false, label);
            assert.equal(typeof h.command, 'string', label);
            // A plain entry is the line itself; a gated one (the wall, the floor, the batch) holds it unchanged.
            assert.ok(h.command === posixLine || h.command.includes(`${posixLine};`) || h.command.includes(`| ${posixLine};;`), `${label}: ${h.command}`);
          }
        }
      }
      assert.deepEqual(L.leadHook('2.1.337'), { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: posixLine, timeout: 5 }] }] });
    });
  }
});

test('Windows: every hook Hoprig writes is in exec form, for a Claude Code that knows it or whose version is not known', async () => {
  await withPlatform('win32', () => {
    for (const version of [null, '', L.EXEC_SINCE, '2.1.330', '2.1.337', '2.1.339', '2.2.0']) {
      let n = 0;
      for (const hooks of everyWay(version)) {
        for (const [ev, h] of hooksOf(hooks)) {
          assert.deepEqual([h.type, h.command, h.args, 'shell' in h], ['command', exec.command, exec.args, false], `${version} ${ev}`);
          n++;
        }
      }
      assert.ok(n > 10, `${version}: ${n} hooks`);
    }
    // The holds keep their wait and fail closed as before, now in exec form.
    const hold = L.hookSettings({ version: '2.1.337', hers: true }).hooks.PreToolUse[0];
    assert.deepEqual(hold, { matcher: 'Bash|Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', ...exec, timeout: 60, onFailure: 'block' }] });
    const floor = L.hookSettings({ version: '2.1.337', floor: true }).hooks.PreToolUse[0].hooks[0];
    assert.deepEqual(floor, { type: 'command', ...exec, timeout: 60, onFailure: 'block' });
    assert.deepEqual(L.leadHook(null), { PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', ...exec, timeout: 5 }] }] });
    // A Claude Code known to be older than the exec form keeps the line it had.
    const old = L.hookSettings({ version: '2.1.138' }).hooks.Stop[0].hooks[0];
    assert.deepEqual([old.command, 'args' in old], [`"${process.execPath}" "${hookFile()}"`, false]);
  });
});

test('a chat writes its hooks, the lead hook too, in exec form on Windows and as the line elsewhere', async () => {
  for (const platform of ['win32', 'linux']) {
    await withPlatform(platform, async () => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 4242, kill() {} });
      const runFile = path.join(box.state, 'runs', `chat-${platform}.json`);
      const s = claude.open({
        cwd: box.root, env: {}, sessionId: '7e570000-0000-4000-8000-0000000c0001', runFile, version: '2.1.337', mode: 'default',
        lead: { can: true, agents: {}, words: 'lead' }, command: { command: 'claude-stand-in', args: [] }, spawnImpl: () => child, emit: () => {},
      });
      const written = JSON.parse(fs.readFileSync(s.settingsFile, 'utf8'));
      const all = hooksOf(written.hooks);
      assert.ok(all.some(([ev]) => ev === 'PreToolUse') && all.some(([ev]) => ev === 'PermissionRequest'), JSON.stringify(written.hooks));
      for (const [ev, h] of all) {
        if (platform === 'win32') assert.deepEqual([h.command, h.args], [exec.command, exec.args], ev);
        else assert.ok(!('args' in h) && (h.command === posixLine || h.command.includes(`${posixLine};`)), `${ev}: ${h.command}`);
      }
      child.emit('exit', 0);
      child.emit('close', 0);
      assert.equal(fs.existsSync(s.settingsFile), false);
    });
  }
});

// What Claude Code does with an entry: exec form is started with no shell (its program, 2.1.337: the `args` branch
// comes before the shell is chosen); a line goes to Git Bash, or to PowerShell where Git Bash is missing.
test('Windows: the written entry runs the hook program, with or without Git Bash; the old line starts nothing in PowerShell', { skip: process.platform !== 'win32' && 'runs on Windows only (the release runs it there)' }, () => {
  const ev = (id) => JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: id });
  const ran = (run) => {
    const { file } = R.createRun({ profile: 'sub', cwd: box.root });
    const id = '7e570000-0000-4000-8000-0000000c0002';
    const r = run({ input: ev(id), env: { ...process.env, HOPRIG_RUN_FILE: file, CLAUDE_PROJECT_DIR: box.root }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    const rec = readRun(file);
    R.removeRun(file);
    return { status: r.status, ran: rec.status === 'working' && rec.sessionId === id, out: `${r.stdout || ''}${r.stderr || ''}` };
  };
  const h = L.hookSettings({ version: '2.1.337', hers: true }).hooks.Stop[0].hooks[0];
  assert.deepEqual([h.command, h.args], [exec.command, exec.args]);
  // The entry as Claude Code starts it: the hook program runs and writes the record.
  const direct = ran((o) => spawnSync(h.command, h.args, o));
  assert.deepEqual([direct.status, direct.ran], [0, true], direct.out);
  // The line Hoprig wrote before: PowerShell starts no program for two quoted paths.
  const line = `"${process.execPath}" "${hookFile()}"`;
  const ps = ran((o) => spawnSync('powershell.exe', ['-NoProfile', '-Command', line], o));
  assert.equal(ps.ran, false, `PowerShell ran the old line: ${ps.out}`);
  // Git Bash, where it is there, runs the old line: those who had it were not hit.
  const sh = windowsSh(String(Object.entries(process.env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] || ''));
  if (sh) {
    const bash = ran((o) => spawnSync(sh, ['-c', line.replace(/\\/g, '/')], o));
    assert.deepEqual([bash.status, bash.ran], [0, true], bash.out);
  }
});

// The Windows tasks start their PowerShell without a console window (service/windows.mjs: the launcher
// start-hidden.js under wscript.exe) only where the real chain was proven on the computer, fall back to the plain start
// where it clearly does not run, and at a start of the dashboard only the tasks' one action is changed. Made-up Windows
// programs only: nothing here reaches the real schtasks, whoami, wscript or PowerShell
// (test/server/service-windows-task-real.test.mjs does, on Windows).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as winsvc from '../../src/server/service/windows.mjs';
import { plainBack, psArgs } from '../../src/server/service/winaction.mjs';
import { sandbox } from './helpers.mjs';

const box = sandbox('svchide');
test.after(() => box.cleanup());

const SID = 'S-1-5-21-1004336348-1177238915-682003330-1001';
const DIR = 'C:\\Users\\a b\\AppData\\Local\\hoprig\\state\\service';
const KEEP = `${DIR}\\keeper-service.ps1`;
const DASH = `${DIR}\\dashboard-service.ps1`;
const withoutExec = (x) => x.replace(/ {6}<Command>[^<]*<\/Command>\r\n {6}<Arguments>[^<]*<\/Arguments>\r\n/, '');

test('both tasks: the hidden start is wscript.exe with the launcher beside the script; nothing else of the task changes', () => {
  for (const [make, script, name] of [[winsvc.taskXml, DASH, 'dashboard-service.ps1'], [winsvc.keepTaskXml, KEEP, 'keeper-service.ps1']]) {
    const hidden = make({ user: SID, script, home: 'C:\\Users\\a b' });
    const plain = make({ user: SID, script, home: 'C:\\Users\\a b', hidden: false });
    assert.ok(hidden.includes('      <Command>wscript.exe</Command>\r\n'), name);
    assert.ok(hidden.includes(`      <Arguments>//B //E:JScript //Nologo &quot;${DIR}\\start-hidden.js&quot; ${name}</Arguments>\r\n`), name);
    assert.ok(plain.includes('      <Command>powershell.exe</Command>\r\n'), name);
    assert.ok(plain.includes(`      <Arguments>-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File &quot;${script}&quot;</Arguments>\r\n`), name);
    // Triggers (every minute for the keeper, at logon for the dashboard), time limits, the account, the working folder.
    assert.equal(withoutExec(hidden), withoutExec(plain), `${name}: only the program and its arguments differ`);
    assert.notEqual(withoutExec(hidden), hidden);
  }
  const k = winsvc.keepTaskXml({ user: SID, script: KEEP, home: 'C:\\h' });
  assert.match(k, /<Interval>PT1M<\/Interval>/);
  assert.match(k, /<ExecutionTimeLimit>PT5M<\/ExecutionTimeLimit>/);
  assert.match(k, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.deepEqual(winsvc.taskAction(KEEP, false), { command: 'powershell.exe', args: winsvc.taskArguments(KEEP) });
  assert.equal(winsvc.hiddenArguments('C:\\s\\service\\keeper-service.ps1'), '//B //E:JScript //Nologo C:\\s\\service\\start-hidden.js keeper-service.ps1', 'quoted only with a space');
});

/** The launcher run in Node with stand-ins for Windows Script Host: what it asked, what it quit with. */
function runLauncher({ argv, full = `${DIR}\\start-hidden.js`, exit = 7 }) {
  const asked = { runs: [], out: '', dir: null, code: undefined };
  class Quit extends Error {}
  const WScript = {
    Arguments: { length: argv.length, Item: (i) => argv[i] },
    ScriptFullName: full,
    StdOut: { Write: (s) => (asked.out += s) },
    Quit: (c) => {
      asked.code = c;
      throw new Quit();
    },
  };
  function ActiveXObject(progid) {
    assert.equal(progid, 'WScript.Shell');
    return {
      set CurrentDirectory(d) {
        asked.dir = d;
      },
      Run: (cmd, style, wait) => (asked.runs.push({ cmd, style, wait }), exit),
    };
  }
  try {
    new Function('ActiveXObject', 'WScript', winsvc.launcherText())(ActiveXObject, WScript);
  } catch (e) {
    if (!(e instanceof Quit)) throw e;
  }
  return asked;
}

test('the launcher: plain ASCII, no BOM, Windows line ends; it starts the script hidden, waits, and quits with its exit code', () => {
  const text = winsvc.launcherText();
  assert.match(text, /^[\x20-\x7e\r\n]*$/, 'ASCII only: Windows Script Host reads a file without a BOM in the ANSI code page');
  assert.ok(!text.includes('\n') || text.split('\n').slice(0, -1).every((l) => l.endsWith('\r')), 'CRLF');
  const r = runLauncher({ argv: ['keeper-service.ps1'] });
  assert.equal(r.runs.length, 1);
  // The same PowerShell arguments the plain start gives (a path with a space is quoted the same way), then the word the
  // dashboard script's loop guard needs.
  assert.equal(r.runs[0].cmd, `powershell.exe ${winsvc.taskArguments(KEEP)} hidden`);
  assert.equal(r.runs[0].style, 0, 'window style 0: hidden from its first moment');
  assert.equal(r.runs[0].wait, true, 'waits, so the task runs as long as the script and IgnoreNew holds');
  assert.equal(r.code, 7, 'the exit code of the script is the exit code of the task');
  assert.equal(r.dir, DIR);
  assert.equal(runLauncher({ argv: ['dashboard-service.ps1'], exit: -1073741510 }).code, -1073741510, 'any code, also a negative one');
});

test('the launcher: a folder with a % names the script relative to its own folder (WshShell.Run expands %NAME%)', () => {
  const r = runLauncher({ argv: ['keeper-service.ps1'], full: 'C:\\Users\\a%USERNAME%b\\service\\start-hidden.js' });
  assert.equal(r.dir, 'C:\\Users\\a%USERNAME%b\\service');
  assert.equal(r.runs[0].cmd, 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File .\\keeper-service.ps1 hidden');
});

test('the launcher: no argument says ready and starts nothing; a name that is not a plain .ps1 beside it is refused', () => {
  const ready = runLauncher({ argv: [] });
  assert.deepEqual([ready.out, ready.code, ready.runs.length], ['ready', 0, 0]);
  for (const bad of ['..\\x.ps1', 'C:\\x.ps1', 'x.ps1 -Command evil', 'x.bat', '"x.ps1"', 'x.ps1\r\n']) {
    const r = runLauncher({ argv: [bad] });
    assert.deepEqual([r.code, r.runs.length], [87, 0], bad);
  }
});

/**
 * A made-up Windows that runs the real chain of the check: wscript.exe with the launcher and the check's script beside
 * it, which writes its word into its mark and quits with its code. `code` and `mark` say what this Windows does.
 */
function chain({ code = winsvc.PROBE_CODE, mark = true, slow = false, err = '' } = {}) {
  const asked = [];
  const run = async (cmd, args, opts) => {
    asked.push({ cmd, args, opts, script: null });
    const script = path.join(path.dirname(args[3]), args[4]);
    const text = fs.readFileSync(script, 'utf8');
    asked.at(-1).script = text;
    const m = /Set-Content -LiteralPath '((?:[^']|'')*)' -Value '([0-9a-f]+)'/.exec(text);
    if (mark && m) fs.writeFileSync(m[1].replace(/''/g, "'"), `\ufeff${m[2]}\r\n`);
    if (slow) return { ok: false, code: null, slow: true, out: '', err: 'Command failed' };
    return { ok: code === 0, code, slow: false, out: '', err };
  };
  return { run, asked };
}
const SYS = { SystemRoot: 'C:\\Windows' };
const isWscript = (f) => f === 'C:\\Windows\\System32\\wscript.exe';

test('the check of the hidden start runs the real chain: wscript.exe, the launcher, PowerShell on a script that writes a mark and quits with a fixed code', async () => {
  const launcher = path.join(box.root, 'svc', winsvc.LAUNCHER);
  const c = chain();
  assert.deepEqual(await winsvc.canStartHidden({ run: c.run, env: SYS, exists: isWscript, launcher, ms: 5000 }), { ok: true });
  assert.equal(c.asked.length, 1);
  assert.equal(c.asked[0].cmd, 'C:\\Windows\\System32\\wscript.exe', "Windows' own wscript by its full path");
  assert.deepEqual(c.asked[0].args, ['//B', '//E:JScript', '//Nologo', launcher, winsvc.PROBE], 'the arguments of the tasks, with the check as the script');
  assert.deepEqual(c.asked[0].opts, { timeout: 5000 }, 'bounded in time');
  assert.match(c.asked[0].script, /^\ufeff# Written by the check of the hidden start/);
  assert.match(c.asked[0].script, new RegExp(`\\r\\nexit ${winsvc.PROBE_CODE}\\r\\n$`));
  assert.deepEqual(fs.readdirSync(path.dirname(launcher)), [], 'the check and its mark are removed');
  assert.equal(winsvc.PROBE_MS, 60_000);
});

test('the check of the hidden start says no unless both the mark and the exit code come back; a time-out is said as slow, not as no', async () => {
  const launcher = path.join(box.root, 'svc2', winsvc.LAUNCHER);
  const ask = (o) => winsvc.canStartHidden({ run: chain(o).run, env: SYS, exists: isWscript, launcher });
  assert.deepEqual(await winsvc.canStartHidden({ run: chain().run, env: SYS, exists: () => false, launcher }), { ok: false, why: 'wscript.exe is not on this computer' });
  // What the old check took as a yes: Windows Script Host answers, but PowerShell is never started through wscript.
  const ready = await winsvc.canStartHidden({ run: async () => ({ ok: true, code: 0, out: 'ready', err: '' }), env: SYS, exists: isWscript, launcher });
  assert.deepEqual(ready, { ok: false, why: 'Windows did not run the hidden start (exit code 0, no mark written: ready)' });
  const blocked = await ask({ code: 1, mark: false, err: 'Windows Script Host access is disabled on this machine. Contact your administrator for details.\r\n' });
  assert.deepEqual(blocked, { ok: false, why: 'Windows did not run the hidden start (exit code 1, no mark written: Windows Script Host access is disabled on this machine. Contact your administrator for details.)' });
  assert.equal((await ask({ mark: false })).ok, false, 'the code alone is not enough (PowerShell never ran the script)');
  assert.deepEqual(await ask({ code: 0 }), { ok: false, why: 'Windows did not run the hidden start (exit code 0, its mark written)' }, 'the launcher did not hand the code on');
  assert.deepEqual(await ask({ slow: true, mark: false }), { ok: false, slow: true, why: 'the check of the hidden start did not end within 60 seconds' });
  assert.deepEqual(fs.readdirSync(path.dirname(launcher)), []);
});

test('a registered task is told apart: the plain start an older version wrote, the hidden one, or not ours', () => {
  const plain = winsvc.taskAction(KEEP, false);
  const hidden = winsvc.taskAction(KEEP, true);
  assert.equal(winsvc.startKind({ exec: [{ path: plain.command, args: plain.args }] }, KEEP), 'plain');
  assert.equal(winsvc.startKind({ exec: [{ path: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\POWERSHELL.EXE', args: ` ${plain.args.toUpperCase()} ` }] }, KEEP), 'plain', 'a full path, another case');
  assert.equal(winsvc.startKind({ exec: [{ path: hidden.command, args: hidden.args }] }, KEEP), 'hidden');
  assert.equal(winsvc.startKind({ exec: [{ path: 'powershell.exe', args: winsvc.taskArguments('D:\\other\\keeper-service.ps1') }] }, KEEP), null, 'another state folder');
  assert.equal(winsvc.startKind({ exec: [{ path: 'powershell.exe', args: `${plain.args} -Extra` }] }, KEEP), null, 'changed by hand');
  assert.equal(winsvc.startKind({ exec: [{ path: plain.command, args: plain.args }, { path: plain.command, args: plain.args }] }, KEEP), null, 'two actions');
  assert.equal(winsvc.startKind({ exec: [] }, KEEP), null);
  assert.equal(winsvc.startKind(null, KEEP), null);
});

test('the tasks question: Task Scheduler COM, the product task names quoted, ASCII JSON', () => {
  const s = winsvc.tasksScript();
  assert.match(s, /New-Object -ComObject Schedule\.Service/);
  assert.ok(s.includes(`foreach ($n in @('${winsvc.TASK}', '${winsvc.KEEP_TASK}'))`));
  assert.ok(winsvc.tasksScript(["it's"]).includes("@('it''s')"));
  assert.match(s, /Emit \$out$/);
  assert.doesNotMatch(s, /Import-Module|Get-ScheduledTask/, 'no module to load');
});

/**
 * A made-up Windows for refreshTasks: the registered tasks (the tasks question), and the swap of their action (each
 * swap script it got, its answer by `swap(name)`). Anything else is not expected.
 */
function fakeTasks(registered, { swap = () => 'done', ps = null, swapRun = null } = {}) {
  const calls = [];
  const swaps = [];
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === 'powershell.exe') {
      const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
      if (script === winsvc.tasksScript()) return ps || { ok: true, out: JSON.stringify(registered), err: '' };
      swaps.push(script);
      if (swapRun) return swapRun(script);
      const names = [winsvc.KEEP_TASK, winsvc.TASK].filter((n) => script.includes(`@('${n}', `));
      return { ok: true, out: names.map((n) => `${n} ${swap(n)}\r\n`).join(''), err: '' };
    }
    return { ok: false, out: '', err: `not expected: ${cmd}` };
  };
  return { run, calls, swaps };
}
const as = (script, hidden, enabled = true) => {
  const a = winsvc.taskAction(script, hidden);
  return { enabled, exec: [{ path: a.command, args: a.args }] };
};
const HIDDEN_OK = { ok: true };
const OFF = { ok: false, why: 'Windows did not run the hidden start (exit code 1, no mark written)' };
const SLOW = { ok: false, slow: true, why: 'the check of the hidden start did not end within 60 seconds' };
const entry = (name, script, toHidden) => ({ name, from: winsvc.taskAction(script, !toHidden), to: winsvc.taskAction(script, toHidden) });

test('at a start: tasks an older version wrote (PowerShell started by the task) get the hidden start, and only their action is changed', async () => {
  const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), false) });
  const said = [];
  const done = await winsvc.refreshTasks({ run: w.run, log: (l) => said.push(l), probe: HIDDEN_OK });
  assert.deepEqual(done, [winsvc.KEEP_TASK, winsvc.TASK], 'the keeper first');
  assert.deepEqual(w.swaps, [winsvc.swapScript([entry(winsvc.KEEP_TASK, winsvc.keepScriptFile(), true), entry(winsvc.TASK, winsvc.scriptFile(), true)])], 'one swap of the action, from plain to hidden');
  assert.deepEqual(said, [`changed the start of the task ${winsvc.KEEP_TASK}: it starts without a console window`, `changed the start of the task ${winsvc.TASK}: it starts without a console window`]);
  // No new task definition from install's XML: no schtasks, no whoami, no file of a task.
  assert.deepEqual(w.calls.map((c) => c[0]), ['powershell.exe', 'powershell.exe']);
  assert.ok(!fs.existsSync(winsvc.serviceDir()) || fs.readdirSync(winsvc.serviceDir()).every((f) => !f.endsWith('.xml')));
});

test('the swap: only the one Exec action of the task is changed and the same definition registered again, by Task Scheduler COM', () => {
  const s = winsvc.swapScript([entry(winsvc.KEEP_TASK, KEEP, true)]);
  assert.match(s, /New-Object -ComObject Schedule\.Service/);
  assert.match(s, /\$d = \$t\.Definition;/);
  assert.match(s, /\$e\[0\]\.Path = \$w\[3\]; \$e\[0\]\.Arguments = \$w\[4\]/); // seal: a pattern of the swap script's text (the task action's Path), no environment
  assert.match(s, /RegisterTaskDefinition\(\$w\[0\], \$d, 4, \$null, \$null, \$d\.Principal\.LogonType\)/, 'TASK_UPDATE of the same definition, its own logon type');
  assert.doesNotMatch(s, /RegisterTask\(|schtasks|Triggers|Principal\.UserId|Settings\./, 'nothing else of the task is written');
  assert.match(s, /\$d\.Actions\.Count -ne 1 -or \$e\.Count -ne 1 -or \(\[IO\.Path\]::GetFileName\(\[string\]\$e\[0\]\.Path\)\)\.ToLowerInvariant\(\) -ne \$w\[1\] -or \(\[string\]\$e\[0\]\.Arguments\)\.Trim\(\)\.ToLowerInvariant\(\) -ne \$w\[2\]/, 'only the action as it was read');
  const a = winsvc.taskAction(KEEP, false);
  const b = winsvc.taskAction(KEEP, true);
  assert.ok(s.includes(`@(@('${winsvc.KEEP_TASK}', '${a.command}', '${a.args.toLowerCase()}', '${b.command}', '${b.args}'), $null)`), 'one task stays a list of one');
  assert.ok(winsvc.swapScript([{ name: "it's", from: a, to: b }]).includes("@('it''s', "));
  assert.doesNotMatch(s, /Import-Module|Get-ScheduledTask|Set-ScheduledTask/, 'no module to load');
  assert.deepEqual(winsvc.parseSwap(`${winsvc.KEEP_TASK} done\r\n${winsvc.TASK} failed Access is denied. (0x80070005)\r\nx done\r\n`, [{ name: winsvc.KEEP_TASK }, { name: winsvc.TASK }]), { [winsvc.KEEP_TASK]: 'done', [winsvc.TASK]: 'failed Access is denied. (0x80070005)' });
  assert.equal(winsvc.parseSwap('', [{ name: winsvc.TASK }]), null);
});

test('at a start: tasks that start hidden already, or that are not ours, or turned off, are left alone', async () => {
  for (const registered of [
    { [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), true), [winsvc.TASK]: as(winsvc.scriptFile(), true) },
    { [winsvc.KEEP_TASK]: { enabled: true, exec: [{ path: 'powershell.exe', args: '-File C:\\mine.ps1' }] } },
    { [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false, false) },
    {},
  ]) {
    const w = fakeTasks(registered);
    assert.deepEqual(await winsvc.refreshTasks({ run: w.run, probe: HIDDEN_OK }), []);
    assert.deepEqual(w.swaps, [], JSON.stringify(registered));
    assert.ok(!w.calls.some((c) => /wscript/i.test(c[0])), 'no probe');
  }
  // Only the keeper is old: only the keeper is changed.
  const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), true) });
  assert.deepEqual(await winsvc.refreshTasks({ run: w.run, probe: HIDDEN_OK }), [winsvc.KEEP_TASK]);
  assert.deepEqual(w.swaps, [winsvc.swapScript([entry(winsvc.KEEP_TASK, winsvc.keepScriptFile(), true)])]);
});

test('at a start where the real chain clearly fails: old tasks stay plain, hidden ones go back to plain, and a line says why', async () => {
  const said = [];
  const plain = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), false) });
  assert.deepEqual(await winsvc.refreshTasks({ run: plain.run, log: (l) => said.push(l), probe: OFF }), []);
  assert.deepEqual(plain.swaps, []);
  assert.deepEqual(said, ['The background tasks start PowerShell themselves, which can show a console window for a moment: Windows did not run the hidden start (exit code 1, no mark written).']);
  said.length = 0;
  const back = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), true), [winsvc.TASK]: as(winsvc.scriptFile(), true) });
  assert.deepEqual(await winsvc.refreshTasks({ run: back.run, log: (l) => said.push(l), probe: OFF }), [winsvc.KEEP_TASK, winsvc.TASK]);
  assert.deepEqual(back.swaps, [winsvc.swapScript([entry(winsvc.KEEP_TASK, winsvc.keepScriptFile(), false), entry(winsvc.TASK, winsvc.scriptFile(), false)])], 'a keeper that would not start any more is put back');
  assert.equal(said.at(-1), `changed the start of the task ${winsvc.TASK}: it starts PowerShell itself`);
});

test('at a start: a check that only took too long changes nothing, hidden or plain, and says so in one line', async () => {
  for (const hidden of [true, false]) {
    const said = [];
    const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), hidden), [winsvc.TASK]: as(winsvc.scriptFile(), hidden) });
    assert.deepEqual(await winsvc.refreshTasks({ run: w.run, log: (l) => said.push(l), probe: SLOW }), []);
    assert.deepEqual(w.swaps, [], `hidden ${hidden}: not flipped by one slow check`);
    assert.deepEqual(said, ['The background tasks were left as they are: the check of the hidden start did not end within 60 seconds.']);
  }
});

test('at a start: the probe is the real one by default (here: no wscript.exe, so the plain start stays)', async () => {
  const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false) });
  const said = [];
  assert.deepEqual(await winsvc.refreshTasks({ run: w.run, log: (l) => said.push(l), exists: () => false }), []);
  assert.match(said[0], /wscript\.exe is not on this computer/);
  assert.deepEqual(w.swaps, []);
});

test('at a start: no answer from Task Scheduler, a refused or changed task changes nothing of it and says so', async () => {
  for (const ps of [{ ok: false, out: '', err: 'x' }, { ok: true, out: 'not json', err: '' }, { ok: true, out: 'null', err: '' }]) {
    const w = fakeTasks({}, { ps });
    assert.deepEqual(await winsvc.refreshTasks({ run: w.run, probe: HIDDEN_OK }), []);
    assert.deepEqual(w.calls.map((c) => c[0]), ['powershell.exe']);
  }
  const old = { [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), false) };
  const said = [];
  const silent = fakeTasks(old, { swapRun: () => ({ ok: false, out: '', err: 'Exception calling "Connect"\r\nmore' }) });
  assert.deepEqual(await winsvc.refreshTasks({ run: silent.run, log: (l) => said.push(l), probe: HIDDEN_OK }), []);
  assert.equal(said.at(-1), 'The background tasks were not changed: Task Scheduler did not answer (Exception calling "Connect").');
  said.length = 0;
  const mixed = fakeTasks(old, { swap: (n) => (n === winsvc.KEEP_TASK ? 'failed Access is denied.' : 'other') });
  assert.deepEqual(await winsvc.refreshTasks({ run: mixed.run, log: (l) => said.push(l), probe: HIDDEN_OK }), []);
  assert.deepEqual(said, [`The task ${winsvc.KEEP_TASK} was not changed (Access is denied.); it starts as before.`, `The task ${winsvc.TASK} was not changed: its action changed meanwhile.`]);
});

test('before a rollback: the tasks that start through the launcher get the plain start, in one bounded call; none where no launcher was written', () => {
  const asked = [];
  const run = (cmd, args, timeout) => (asked.push([cmd, args, timeout]), { ok: true, out: `${winsvc.KEEP_TASK} done\r\n${winsvc.TASK} other\r\n` });
  assert.equal(plainBack({ run, exists: () => false }), null);
  assert.deepEqual(asked, [], 'no launcher: no task can start through it, nothing is asked');
  assert.deepEqual(plainBack({ run, exists: (f) => f === winsvc.launcherFile() }), { [winsvc.KEEP_TASK]: 'done', [winsvc.TASK]: 'other' });
  const both = [entry(winsvc.KEEP_TASK, winsvc.keepScriptFile(), false), entry(winsvc.TASK, winsvc.scriptFile(), false)];
  assert.deepEqual(asked, [['powershell.exe', psArgs(winsvc.swapScript(both)), 30_000]], 'from the hidden start to the plain one, both tasks, at most 30 s');
  assert.equal(plainBack({ run: () => ({ ok: false, out: '' }), exists: () => true }), null);
});

test('the service files: the launcher is one of them, so the keeper and the doctor write it again where it differs', () => {
  const f = winsvc.files({ env: {}, home: box.home, node: 'C:\\n\\node.exe', bin: 'C:\\app\\bin\\hoprig.mjs' });
  assert.deepEqual(f.map((x) => path.basename(x.file)), ['dashboard-service.ps1', 'keeper-service.ps1', 'start-hidden.js']);
  assert.equal(f[2].file, winsvc.launcherFile());
  assert.equal(f[2].text, winsvc.launcherText());
  assert.equal(path.dirname(winsvc.launcherFile()), path.dirname(winsvc.scriptFile()), 'beside the scripts: the task names it from the script');
});

test('the dashboard script: under the hidden start its loop ends when its starter is gone, another program has its number, or it cannot be read; WMI read once and bounded', () => {
  const lines = winsvc.scriptText({ node: 'C:\\n\\node.exe', bin: 'C:\\app\\b.mjs', env: {}, home: 'C:\\Users\\me', log: 'C:\\l.log', stopped: 'C:\\s\\stopped' }).split('\r\n');
  const loop = lines.indexOf('while ($true) {');
  const parent = winsvc.LAUNCHER_PARENT.map((l) => lines.indexOf(l));
  assert.ok(parent.every((i) => i >= 0 && i < loop), 'the starter is read once, before the loop, while it surely is the starter');
  const gone = winsvc.LAUNCHER_GONE.map((l) => lines.indexOf(l));
  assert.ok(gone.every((i) => i > lines.indexOf('  Start-Sleep -Seconds 3')), 'after the wait: a task ended during the wait starts nothing more');
  assert.ok(gone.every((i) => i < lines.indexOf('}', loop)), 'the last step before the next start');
  const p = winsvc.LAUNCHER_PARENT.join('\n');
  assert.match(p, /^\$hidden = \$args -contains 'hidden'$/m, 'only under the hidden start (the launcher hands the word; the plain start does not)');
  assert.match(p, /ManagementObjectSearcher\]::new\("SELECT ParentProcessId FROM Win32_Process WHERE ProcessId=\$PID"\); \$q\.Options\.ReturnImmediately = \$true; \$q\.Options\.Timeout = \[TimeSpan\]::FromSeconds\(10\)/, 'a WMI read with a time limit');
  assert.doesNotMatch(p, /\[wmi\]/, 'not the [wmi] read, which waits without a limit');
  assert.match(p, /if \(\$up\) \{ try \{ \$upAt = \(Get-Process -Id \$up -ErrorAction Stop\)\.StartTime \} catch \{\} \}/);
  const g = winsvc.LAUNCHER_GONE.join('\n');
  assert.match(g, /^ {2}if \(\$hidden\) \{/);
  assert.match(g, /if \(\$null -eq \$upAt -or \$at -ne \$upAt\) \{ break \}/, 'unreadable at the start or now, gone, or another start time: the loop ends');
  assert.doesNotMatch(g, /catch \{\} \}$|ProcessCommandException/, 'no case where an unreadable starter lets it go on');
  // The keeper's script runs once and has no loop.
  assert.ok(!winsvc.keepScriptText({ node: 'n', bin: 'b', env: {}, home: 'h', log: 'l' }).includes('ParentProcessId'));
});

test('a dashboard start registers older tasks again on Windows, inside the part only the copy the service starts runs, without waiting', () => {
  // afterStart is not exported (it reads the real state); held by its text: the call is inside `if (serviceRunsThis(...))`.
  const text = fs.readFileSync(new URL('../../src/server/cli.mjs', import.meta.url), 'utf8');
  const start = text.indexOf('async function afterStart()');
  const block = text.slice(text.indexOf('if (serviceRunsThis(process.platform)) {', start), text.indexOf('keeper.announceNote(', start));
  const call = block.slice(block.indexOf("if (process.platform === 'win32') {"));
  assert.match(call, /^if \(process\.platform === 'win32'\) \{\s+import\('\.\/service\/windows\.mjs'\)\s+\.then\(\(w\) => w\.refreshTasks\(\{ log: \(line\) => keeper\.logLine\(state, line\) \}\)\)\s+\.catch\(/);
  assert.doesNotMatch(call.slice(0, call.indexOf('.catch(')), /await/, 'not waited for: the start check and the rest of the start go on');
});

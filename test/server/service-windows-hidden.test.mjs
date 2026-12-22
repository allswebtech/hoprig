// The Windows tasks start their PowerShell without a console window (service/windows.mjs: the launcher
// start-hidden.js under wscript.exe), fall back to the plain start where Windows Script Host does not run, and an older
// install's tasks are registered again at a start of the dashboard. Made-up Windows programs only: nothing here
// reaches the real schtasks, whoami, cscript or PowerShell (test/server/service-windows-task-real.test.mjs does, on
// Windows).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as winsvc from '../../src/server/service/windows.mjs';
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
  // The same PowerShell arguments the plain start gives (a path with a space is quoted the same way).
  assert.equal(r.runs[0].cmd, `powershell.exe ${winsvc.taskArguments(KEEP)}`);
  assert.equal(r.runs[0].style, 0, 'window style 0: hidden from its first moment');
  assert.equal(r.runs[0].wait, true, 'waits, so the task runs as long as the script and IgnoreNew holds');
  assert.equal(r.code, 7, 'the exit code of the script is the exit code of the task');
  assert.equal(r.dir, DIR);
  assert.equal(runLauncher({ argv: ['dashboard-service.ps1'], exit: -1073741510 }).code, -1073741510, 'any code, also a negative one');
});

test('the launcher: a folder with a % names the script relative to its own folder (WshShell.Run expands %NAME%)', () => {
  const r = runLauncher({ argv: ['keeper-service.ps1'], full: 'C:\\Users\\a%USERNAME%b\\service\\start-hidden.js' });
  assert.equal(r.dir, 'C:\\Users\\a%USERNAME%b\\service');
  assert.equal(r.runs[0].cmd, 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File .\\keeper-service.ps1');
});

test('the launcher: no argument says ready and starts nothing; a name that is not a plain .ps1 beside it is refused', () => {
  const ready = runLauncher({ argv: [] });
  assert.deepEqual([ready.out, ready.code, ready.runs.length], ['ready', 0, 0]);
  for (const bad of ['..\\x.ps1', 'C:\\x.ps1', 'x.ps1 -Command evil', 'x.bat', '"x.ps1"', 'x.ps1\r\n']) {
    const r = runLauncher({ argv: [bad] });
    assert.deepEqual([r.code, r.runs.length], [87, 0], bad);
  }
});

test('the hidden start works here only with wscript.exe there and the launcher answering under cscript.exe', async () => {
  const env = { SystemRoot: 'C:\\Windows' };
  const asked = [];
  const runner = (out, ok = true, err = '') => async (cmd, args) => (asked.push([cmd, ...args]), { ok, out, err });
  assert.deepEqual(await winsvc.canStartHidden({ run: runner('ready'), env, exists: () => false, launcher: 'L.js' }), { ok: false, why: 'wscript.exe is not on this computer' });
  assert.equal(asked.length, 0, 'nothing is started without wscript.exe');
  assert.deepEqual(await winsvc.canStartHidden({ run: runner('ready'), env, exists: (f) => f === 'C:\\Windows\\System32\\wscript.exe', launcher: 'L.js' }), { ok: true });
  assert.deepEqual(asked.at(-1), ['C:\\Windows\\System32\\cscript.exe', '//Nologo', '//E:JScript', 'L.js'], "Windows' own cscript by its full path");
  const off = await winsvc.canStartHidden({ run: runner('', false, 'Windows Script Host access is disabled on this machine. Contact your administrator for details.\r\n'), env, exists: () => true, launcher: 'L.js' });
  assert.equal(off.ok, false);
  assert.match(off.why, /Windows Script Host did not run the launcher \(Windows Script Host access is disabled on this machine/);
  assert.equal((await winsvc.canStartHidden({ run: runner('something else'), env, exists: () => true, launcher: 'L.js' })).ok, false, 'only the word ready counts');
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

/** A made-up Windows for refreshTasks: the registered tasks, the XML each /Create got, whoami. */
function fakeTasks(registered, { create = () => ({ ok: true, out: 'SUCCESS', err: '' }), who = true, ps = null } = {}) {
  const calls = [];
  const made = {};
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === 'powershell.exe') {
      const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
      assert.equal(script, winsvc.tasksScript());
      return ps || { ok: true, out: JSON.stringify(registered), err: '' };
    }
    if (/whoami/i.test(cmd)) return who ? { ok: true, out: `"pc\\alex","${SID}"`, err: '' } : { ok: false, out: '', err: 'no' };
    if (cmd === 'schtasks' && args[0] === '/Create') {
      const name = args[args.indexOf('/TN') + 1];
      made[name] = fs.readFileSync(args[args.indexOf('/XML') + 1]).subarray(2).toString('utf16le');
      return create(name);
    }
    return { ok: false, out: '', err: `not expected: ${cmd}` };
  };
  return { run, calls, made };
}
const as = (script, hidden, enabled = true) => {
  const a = winsvc.taskAction(script, hidden);
  return { enabled, exec: [{ path: a.command, args: a.args }] };
};
const HIDDEN_OK = { ok: true };
const OFF = { ok: false, why: 'Windows Script Host did not run the launcher (access is disabled)' };

test('at a start: tasks an older version wrote (PowerShell started by the task) are registered again with the hidden start', async () => {
  const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), false) });
  const said = [];
  const done = await winsvc.refreshTasks({ run: w.run, log: (l) => said.push(l), probe: HIDDEN_OK });
  assert.deepEqual(done, [winsvc.KEEP_TASK, winsvc.TASK], 'the keeper first');
  assert.equal(w.made[winsvc.KEEP_TASK], winsvc.keepTaskXml({ user: SID }), 'exactly what install writes now');
  assert.equal(w.made[winsvc.TASK], winsvc.taskXml({ user: SID }));
  assert.match(w.made[winsvc.KEEP_TASK], /<Command>wscript\.exe<\/Command>/);
  assert.deepEqual(said, [`wrote the task ${winsvc.KEEP_TASK} again: it starts without a console window`, `wrote the task ${winsvc.TASK} again: it starts without a console window`]);
  assert.deepEqual(w.calls.filter((c) => c[0] === 'schtasks').map((c) => c.slice(0, 3)), [['schtasks', '/Create', '/TN'], ['schtasks', '/Create', '/TN']]);
  assert.ok(w.calls.filter((c) => c[0] === 'schtasks').every((c) => c.at(-1) === '/F'));
  assert.ok(!w.calls.some((c) => c[0] === 'schtasks' && ['/End', '/Run', '/Delete'].includes(c[1])), 'nothing is ended, started or removed');
  assert.deepEqual(fs.readdirSync(winsvc.serviceDir()).filter((f) => f.endsWith('.xml')), [], 'the task files are removed');
});

test('at a start: tasks that start hidden already, or that are not ours, or turned off, are left alone', async () => {
  for (const registered of [
    { [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), true), [winsvc.TASK]: as(winsvc.scriptFile(), true) },
    { [winsvc.KEEP_TASK]: { enabled: true, exec: [{ path: 'powershell.exe', args: '-File C:\\mine.ps1' }] } },
    { [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false, false) },
    {},
  ]) {
    const w = fakeTasks(registered);
    let probed = 0;
    assert.deepEqual(await winsvc.refreshTasks({ run: w.run, probe: HIDDEN_OK, exists: () => (probed++, true) }), []);
    assert.ok(!w.calls.some((c) => c[0] === 'schtasks' || /whoami/i.test(c[0])), JSON.stringify(registered));
    assert.ok(!w.calls.some((c) => /cscript/i.test(c[0])), 'no probe');
  }
  // Only the keeper is old: only the keeper is written.
  const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), true) });
  assert.deepEqual(await winsvc.refreshTasks({ run: w.run, probe: HIDDEN_OK }), [winsvc.KEEP_TASK]);
});

test('at a start where Windows Script Host does not run: old tasks stay plain, hidden ones go back to plain, and a line says why', async () => {
  const said = [];
  const plain = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false), [winsvc.TASK]: as(winsvc.scriptFile(), false) });
  assert.deepEqual(await winsvc.refreshTasks({ run: plain.run, log: (l) => said.push(l), probe: OFF }), []);
  assert.ok(!plain.calls.some((c) => c[0] === 'schtasks'));
  assert.deepEqual(said, ['The background tasks start PowerShell themselves, which can show a console window for a moment: Windows Script Host did not run the launcher (access is disabled).']);
  said.length = 0;
  const back = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), true), [winsvc.TASK]: as(winsvc.scriptFile(), true) });
  assert.deepEqual(await winsvc.refreshTasks({ run: back.run, log: (l) => said.push(l), probe: OFF }), [winsvc.KEEP_TASK, winsvc.TASK]);
  assert.equal(back.made[winsvc.KEEP_TASK], winsvc.keepTaskXml({ user: SID, hidden: false }), 'a keeper that would not start any more is put back');
  assert.equal(back.made[winsvc.TASK], winsvc.taskXml({ user: SID, hidden: false }));
  assert.equal(said.at(-1), `wrote the task ${winsvc.TASK} again: it starts PowerShell itself`);
});

test('at a start: the probe is the real one by default (here: no wscript.exe, so the plain start stays)', async () => {
  const w = fakeTasks({ [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false) });
  const said = [];
  assert.deepEqual(await winsvc.refreshTasks({ run: w.run, log: (l) => said.push(l), exists: () => false }), []);
  assert.match(said[0], /wscript\.exe is not on this computer/);
});

test('at a start: no answer from Task Scheduler, from whoami, or a failed /Create changes nothing and says so', async () => {
  for (const ps of [{ ok: false, out: '', err: 'x' }, { ok: true, out: 'not json', err: '' }, { ok: true, out: 'null', err: '' }]) {
    const w = fakeTasks({}, { ps });
    assert.deepEqual(await winsvc.refreshTasks({ run: w.run, probe: HIDDEN_OK }), []);
    assert.deepEqual(w.calls.map((c) => c[0]), ['powershell.exe']);
  }
  const old = { [winsvc.KEEP_TASK]: as(winsvc.keepScriptFile(), false) };
  const said = [];
  const nobody = fakeTasks(old, { who: false });
  assert.deepEqual(await winsvc.refreshTasks({ run: nobody.run, log: (l) => said.push(l), probe: HIDDEN_OK }), []);
  assert.ok(!nobody.calls.some((c) => c[0] === 'schtasks'));
  assert.match(said.at(-1), /not written again: Windows did not say which account this is/);
  const refused = fakeTasks(old, { create: () => ({ ok: false, out: '', err: 'ERROR: Access is denied.' }) });
  assert.deepEqual(await winsvc.refreshTasks({ run: refused.run, log: (l) => said.push(l), probe: HIDDEN_OK }), []);
  assert.equal(said.at(-1), `The task ${winsvc.KEEP_TASK} was not written again (ERROR: Access is denied.); it starts as before.`);
  assert.deepEqual(fs.readdirSync(winsvc.serviceDir()).filter((f) => f.endsWith('.xml')), []);
});

test('the service files: the launcher is one of them, so the keeper and the doctor write it again where it differs', () => {
  const f = winsvc.files({ env: {}, home: box.home, node: 'C:\\n\\node.exe', bin: 'C:\\app\\bin\\hoprig.mjs' });
  assert.deepEqual(f.map((x) => path.basename(x.file)), ['dashboard-service.ps1', 'keeper-service.ps1', 'start-hidden.js']);
  assert.equal(f[2].file, winsvc.launcherFile());
  assert.equal(f[2].text, winsvc.launcherText());
  assert.equal(path.dirname(winsvc.launcherFile()), path.dirname(winsvc.scriptFile()), 'beside the scripts: the task names it from the script');
});

test('the dashboard script ends its loop when the program that started it is gone (the task was ended), before it starts again', () => {
  const lines = winsvc.scriptText({ node: 'C:\\n\\node.exe', bin: 'C:\\app\\b.mjs', env: {}, home: 'C:\\Users\\me', log: 'C:\\l.log', stopped: 'C:\\s\\stopped' }).split('\r\n');
  const stop = lines.indexOf("  if (Test-Path -LiteralPath 'C:\\s\\stopped') { break }");
  const gone = winsvc.LAUNCHER_GONE.map((l) => lines.indexOf(l));
  assert.ok(gone.every((i) => i > stop), 'after the owner stop');
  assert.ok(gone.every((i) => i < lines.indexOf('  Start-Sleep -Seconds 3')), 'before the wait and the next start');
  assert.match(winsvc.LAUNCHER_GONE[0], /\[wmi\]"Win32_Process\.Handle='\$PID'"\)\.ParentProcessId/);
  assert.match(winsvc.LAUNCHER_GONE[1], /StartTime -gt \(Get-Process -Id \$PID\)\.StartTime\) \{ break \}/, 'a number handed out again counts as gone');
  assert.match(winsvc.LAUNCHER_GONE[1], /catch \[Microsoft\.PowerShell\.Commands\.ProcessCommandException\] \{ break \} catch \{\}/, 'gone: break; cannot be told: go on');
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

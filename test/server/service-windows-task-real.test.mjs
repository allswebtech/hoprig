// Windows, for real: a throwaway scheduled task of this account with the hidden start (service/windows.mjs: wscript.exe
// and the launcher start-hidden.js) runs its script and hands its exit code on to Task Scheduler, the check of the hidden
// start runs that very chain, the swap at a start changes only the task's action, ending the dashboard's task ends the
// dashboard script's loop, and after a rollback to a version without the loop guard one loop is left. What these runs
// cannot show is a window on a desktop, or what a security product does to a scheduled start: only a person on a real
// Windows desktop can judge those.
//
// The task is registered, started, ended and deleted through Task Scheduler's own COM object (Schedule.Service, as
// `schtasks /Create /XML`, `/Run`, `/End` and `/Delete` do): schtasks itself is a trapped name in the test runner
// (tools/seal-core.cjs TRAPPED), which no test may start. Its name is new for each run and it is deleted at the end.
//
// The account's logon: a task with the product's InteractiveToken runs only while its user is logged on in a desktop
// session. GitHub's Windows runner runs the job in the logged-on session of its own account (session 1, WinSta0); where
// a job runs in session 0 instead (a runner installed as a service), the test's own task is registered as S4U ("run
// whether the user is logged on or not", no password, the account's own batch logon), so the chain runs there too and
// these tests never skip on Windows. The logon used is said in the test's output.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { psArgs } from '../../src/server/service/winaction.mjs';
import * as winsvc from '../../src/server/service/windows.mjs';

const WINDOWS = { skip: process.platform !== 'win32' && 'Task Scheduler and Windows Script Host exist only on Windows (the release pull request runs this there)', timeout: 180_000 };

/** The last line of `stdout` that is JSON, parsed; with none, an error that shows the whole output. */
function lastJson(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).map((l) => l.trim());
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/^[{[]/.test(lines[i])) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {}
  }
  throw new Error(`PowerShell printed no line of JSON; its whole output:\n${stdout}`);
}
const ps = (script, timeout = 150_000) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout, windowsHide: true });
  assert.equal(r.status, 0, `PowerShell: ${r.stderr || r.error?.message}\nits output: ${r.stdout}`);
  return lastJson(r.stdout);
};
const q = winsvc.psQuote;

/** A folder of the test's own with a space in its name, the launcher in it. */
function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig task '));
  fs.writeFileSync(path.join(dir, winsvc.LAUNCHER), winsvc.launcherText());
  return dir;
}

/** A new name for the test's task. */
const taskName = () => `hoprig-test-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

/**
 * Register `xml` (its user placeholder made this account's SID) under `name`, then run `during` (PowerShell lines
 * with $f the root folder, $name the task and $logon what it was registered with) and print its JSON; the task is
 * deleted whatever happens. In session 0 the task is registered as S4U (see the head of this file).
 */
function withTask(xmlText, during, t, name = taskName()) {
  const out = ps(`$ErrorActionPreference = 'Stop'
$s = New-Object -ComObject Schedule.Service
$s.Connect()
$f = $s.GetFolder('\\')
$name = ${q(name)}
$xml = ${q(xmlText)}.Replace('__SID__', [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$logon = 3
if ($session -eq 0) { $xml = $xml.Replace('<LogonType>InteractiveToken</LogonType>', '<LogonType>S4U</LogonType>'); $logon = 2 }
[void]$f.RegisterTask($name, $xml, 6, $null, $null, $logon, $null)
try {
${during}
} finally { try { $f.DeleteTask($name, 0) } catch {} }
`);
  t?.diagnostic(`this job runs in Windows session ${out.session}; the test task was registered with logon type ${out.logon === 2 ? 'S4U' : 'InteractiveToken'}`);
  return out;
}
/** What every `during` adds to its JSON: the session and the logon type. */
const SESSION = 'session = $session; logon = $logon';

/**
 * PowerShell lines that run the swap of `entries` as the product runs it (winaction.mjs: plainBack and refreshTasks
 * start its own powershell.exe with psArgs(swapScript(...)) and read its stdout lines) and put its stdout into `$<v>`
 * and its exit code into `$<v>Exit`. The encoded script is read from a file in `dir`, so the test's own command line
 * stays short. Not a script block of the test's PowerShell: the swap writes its answer with [Console]::Out, which goes
 * past any capture there, straight to stdout ahead of the test's JSON.
 */
function swapIn(dir, entries, v) {
  const args = psArgs(winsvc.swapScript(entries));
  const file = path.join(dir, `swap-${crypto.randomBytes(4).toString('hex')}.txt`);
  fs.writeFileSync(file, args.at(-1));
  return `$${v} = ((& powershell.exe ${args.slice(0, -1).map(q).join(' ')} ([IO.File]::ReadAllText(${q(file)}))) | Out-String).Trim()
$${v}Exit = $LASTEXITCODE`;
}

// Last Result values of Task Scheduler (winerror.h SCHED_S_*): still running, never run.
const RUNNING = 267009;
const NOT_RUN = 267011;

test('the launcher on this Windows: it answers ready under cscript, and under wscript runs a script beside it with the word hidden and quits with its exit code', WINDOWS, () => {
  const dir = folder();
  try {
    const launcher = path.join(dir, winsvc.LAUNCHER);
    assert.equal(execFileSync('cscript.exe', ['//Nologo', '//E:JScript', launcher], { encoding: 'utf8', windowsHide: true, timeout: 30_000 }), 'ready');
    const ran = path.join(dir, 'ran.txt');
    fs.writeFileSync(path.join(dir, 'job.ps1'), `Set-Content -LiteralPath ${q(ran)} -Value ($PWD.Path + '|' + ($args -join ','))\r\nexit 7\r\n`);
    const r = spawnSync('wscript.exe', ['//B', '//E:JScript', '//Nologo', launcher, 'job.ps1'], { windowsHide: true, timeout: 60_000 });
    assert.equal(r.status, 7, 'the exit code of the script');
    const [where, words] = fs.readFileSync(ran, 'utf8').trim().split('|');
    // Both by their long names (the temp folder can come as a short 8.3 name).
    assert.equal(fs.realpathSync.native(where).toLowerCase(), fs.realpathSync.native(dir).toLowerCase(), 'it ran in the launcher folder');
    assert.equal(words, winsvc.HIDDEN_WORD, 'the script gets the word its loop guard needs');
    assert.equal(spawnSync('wscript.exe', ['//B', '//E:JScript', '//Nologo', launcher, '..\\job.ps1'], { windowsHide: true, timeout: 30_000 }).status, 87, 'a name that is not beside it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the check of the hidden start on this Windows: the real chain says yes; a launcher that never starts PowerShell says no, not slow', WINDOWS, async () => {
  const dir = folder();
  try {
    const launcher = path.join(dir, winsvc.LAUNCHER);
    process.env.HOPRIG_SEAL_REAL = 'wscript'; // seal: the check starts Windows' own wscript by its full path, on a launcher and a script in the test's own folder
    const t0 = Date.now();
    assert.deepEqual(await winsvc.canStartHidden({ launcher }), { ok: true });
    assert.ok(Date.now() - t0 < winsvc.PROBE_MS, 'within its time');
    assert.deepEqual(fs.readdirSync(dir), [winsvc.LAUNCHER], 'the check and its mark are removed');
    // As a launcher that Windows Script Host runs but whose PowerShell is blocked: it ends with another code, no mark.
    fs.writeFileSync(launcher, 'WScript.Quit(5);\r\n');
    const gone = await winsvc.canStartHidden({ launcher });
    assert.equal(gone.ok, false);
    assert.equal(gone.slow, undefined, gone.why);
    assert.match(gone.why, /^Windows did not run the hidden start \(exit code 5, no mark written/);
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: only the two checks above
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the swap of a real task: only its action changes; a trigger and a time limit changed by hand stay; a task with another action is left', WINDOWS, (t) => {
  const dir = folder();
  try {
    const script = path.join(dir, 'keeper-service.ps1');
    // As an older install wrote it, then changed by hand: every 7 minutes, at most 9 minutes a run.
    const xml = winsvc.keepTaskXml({ user: '__SID__', script, home: dir, hidden: false }).replace('<Interval>PT1M</Interval>', '<Interval>PT7M</Interval>').replace('<ExecutionTimeLimit>PT5M</ExecutionTimeLimit>', '<ExecutionTimeLimit>PT9M</ExecutionTimeLimit>');
    const hidden = winsvc.taskAction(script, true);
    const plain = winsvc.taskAction(script, false);
    const name = taskName();
    const entries = [{ name, from: plain, to: hidden }];
    const out = withTask(xml, `${swapIn(dir, entries, 'said')}
$x = $f.GetTask($name).Xml
${swapIn(dir, entries, 'again')}
[Console]::Out.Write((@{ said = $said; saidExit = $saidExit; again = $again; againExit = $againExit; xml = $x; ${SESSION} } | ConvertTo-Json -Compress))`, t, name);
    assert.deepEqual([out.saidExit, winsvc.parseSwap(out.said, entries)], [0, { [name]: 'done' }], out.said);
    assert.match(out.xml, /<Command>wscript\.exe<\/Command>/);
    assert.ok(out.xml.includes(`<Arguments>${hidden.args.replace(/"/g, '&quot;')}</Arguments>`) || out.xml.includes(`<Arguments>${hidden.args}</Arguments>`), out.xml);
    assert.match(out.xml, /<Interval>PT7M<\/Interval>/, 'the trigger changed by hand stays');
    assert.match(out.xml, /<ExecutionTimeLimit>PT9M<\/ExecutionTimeLimit>/, 'the time limit changed by hand stays');
    assert.match(out.xml, new RegExp(`<LogonType>${out.logon === 2 ? 'S4U' : 'InteractiveToken'}</LogonType>`), 'the logon stays');
    assert.deepEqual([out.againExit, winsvc.parseSwap(out.again, entries)], [0, { [name]: 'other' }], `an action that is not the one read is not changed: ${out.again}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * PowerShell functions for what a failing rollback test prints. `TaskLook <task>`: its state (0 unknown, 1 disabled,
 * 2 queued, 3 ready, 4 running), whether it is turned on, its last run, its Last Result, its missed runs and its running
 * instances. `Procs <folder>`: each powershell.exe and wscript.exe, and each node.exe whose command line names the
 * folder, with its number, its parent and its command line (300 characters at most). Neither throws.
 */
const LOOK = `function TaskLook($t) {
  $i = @(); try { foreach ($x in $t.GetInstances(0)) { $i += ('engine ' + $x.EnginePID + ', state ' + $x.State + ', action ' + $x.CurrentAction) } } catch { $i = @('instances unreadable: ' + $_.Exception.Message) }
  $at = ''; try { $at = ([datetime]$t.LastRunTime).ToString('s') } catch {}
  @{ state = [int]$t.State; enabled = [bool]$t.Enabled; lastRun = $at; lastResult = [int64]$t.LastTaskResult; missed = [int]$t.NumberOfMissedRuns; instances = $i }
}
function Procs($dir) {
  $r = @()
  try { foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='wscript.exe' OR Name='node.exe'")) { $c = [string]$p.CommandLine; if ($p.Name -eq 'node.exe' -and -not $c.ToLowerInvariant().Contains($dir)) { continue }; if ($c.Length -gt 300) { $c = $c.Substring(0, 300) + '...' }; $r += ([string]$p.ProcessId + ' (parent ' + $p.ParentProcessId + ') ' + $p.Name + ': ' + $c) } } catch { $r = @('processes unreadable: ' + $_.Exception.Message) }
  ,$r
}`;

/** The PowerShell processes whose command line names `script` (the loops of a dashboard script). */
const loops = (script) => `@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains(${q(script.toLowerCase())}) }).Count`;

test('a real keeper task of this account with the hidden start runs its script, and Task Scheduler gets its exit code', WINDOWS, (t) => {
  const dir = folder();
  try {
    const ran = path.join(dir, 'ran.txt');
    const script = path.join(dir, 'keeper-service.ps1');
    fs.writeFileSync(script, `Set-Content -LiteralPath ${q(ran)} -Value 'ran'\r\nexit 7\r\n`);
    const xml = winsvc.keepTaskXml({ user: '__SID__', script, home: dir });
    assert.match(xml, /<Command>wscript\.exe<\/Command>/);
    const out = withTask(xml, `[void]$f.GetTask($name).Run($null)
$end = (Get-Date).AddSeconds(90)
do { Start-Sleep -Milliseconds 500; $t = $f.GetTask($name) } while ((Get-Date) -lt $end -and ($t.State -eq 4 -or $t.LastTaskResult -eq ${NOT_RUN} -or $t.LastTaskResult -eq ${RUNNING} -or -not (Test-Path -LiteralPath ${q(ran)})))
[Console]::Out.Write((@{ state = [int]$t.State; last = [int64]$t.LastTaskResult; ran = [bool](Test-Path -LiteralPath ${q(ran)}); ${SESSION} } | ConvertTo-Json -Compress))`, t);
    assert.equal(out.ran, true, `the script ran (task state ${out.state}, last result ${out.last}, session ${out.session}, logon ${out.logon})`);
    assert.equal(out.last, 7, 'the exit code of the script reached Task Scheduler through the launcher');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * The dashboard script's lines as an older version (0.6.x) wrote them: the same loop without the guard. Each guard block
 * (LAUNCHER_PARENT before the loop, LAUNCHER_GONE in it) is cut out whole, where it stands once as a run of lines. Not
 * line by line: the `}` that closes the block before the loop is also the line that closes the loop, and a script
 * without it is one Windows PowerShell refuses and runs none of (seen on the Windows runner: 0 starts).
 */
function older(lines) {
  return [winsvc.LAUNCHER_PARENT, winsvc.LAUNCHER_GONE].reduce((out, block) => {
    const at = out.flatMap((_, i) => (block.every((l, j) => out[i + j] === l) ? [i] : []));
    assert.equal(at.length, 1, `the guard block that starts with ${block[0].trim()} stands once in the dashboard script`);
    return [...out.slice(0, at[0]), ...out.slice(at[0] + block.length)];
  }, lines);
}

test('the rollback test\'s older script is the dashboard script as 0.6.0 wrote it: the loop guard cut out whole, every brace closed', () => {
  const o = { node: 'C:\\n\\node.exe', bin: 'C:\\t\\beat.mjs', env: {}, home: 'C:\\t', log: 'C:\\t\\dashboard.log', stopped: 'C:\\t\\stopped' };
  const got = older(winsvc.scriptText(o).split('\r\n'));
  // 0.6.0's scriptText (src/server/service/windows.mjs at v0.6.0) for the same values.
  assert.deepEqual(got, [
    `# Written by \`${winsvc.TASK} service install\`. Remove with \`${winsvc.TASK} service uninstall\`.`,
    "$PSDefaultParameterValues['Out-File:Encoding'] = 'utf8'",
    "Set-Location -LiteralPath 'C:\\t'",
    '$code = 0',
    'while ($true) {',
    "  & 'C:\\n\\node.exe' 'C:\\t\\beat.mjs' 'serve' *>> 'C:\\t\\dashboard.log'",
    '  $code = $LASTEXITCODE',
    "  if (Test-Path -LiteralPath 'C:\\t\\stopped') { break }",
    '  Start-Sleep -Seconds 3',
    '}',
    'exit $code',
    '',
  ]);
  const text = got.join('\n');
  assert.equal(text.split('{').length, text.split('}').length, 'as many { as }: Windows PowerShell refuses a script with an open block, and runs none of it');
});

/** A stand-in dashboard: one line at its start, then it ends after a second; the script starts it again 3 s later. */
function dashboard(dir, { guard = true } = {}) {
  const beats = path.join(dir, 'beats.txt');
  const bin = path.join(dir, 'beat.mjs');
  fs.writeFileSync(bin, `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(beats)}, Date.now() + '\\n');\nsetTimeout(() => {}, 1000);\n`);
  const script = path.join(dir, 'dashboard-service.ps1');
  const text = (g) => {
    const lines = winsvc.scriptText({ node: process.execPath, bin, env: {}, home: dir, log: path.join(dir, 'dashboard.log'), stopped: path.join(dir, 'stopped') }).split('\r\n');
    return '\ufeff' + (g ? lines : older(lines)).join('\r\n');
  };
  fs.writeFileSync(script, text(guard));
  const count = `$(if (Test-Path -LiteralPath ${q(beats)}) { @(Get-Content -LiteralPath ${q(beats)}).Count } else { 0 })`;
  return { script, count, old: text(false) };
}

test('a real dashboard task with the hidden start: changed while it runs it goes on; ended, its loop ends and nothing starts again', WINDOWS, (t) => {
  const dir = folder();
  try {
    const d = dashboard(dir);
    const xml = winsvc.taskXml({ user: '__SID__', script: d.script, home: dir });
    const { count } = d;
    const out = withTask(xml, `[void]$f.GetTask($name).Run($null)
$end = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $end -and ${count} -lt 2) { Start-Sleep -Milliseconds 300 }
$before = ${count}
# What a start of a newer dashboard does (refreshTasks: the same definition registered again, TASK_UPDATE): the
# running instance is left alone, so the dashboard keeps running.
$d = $f.GetTask($name).Definition
[void]$f.RegisterTaskDefinition($name, $d, 4, $null, $null, $d.Principal.LogonType)
$end = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $end -and ${count} -lt ($before + 2)) { Start-Sleep -Milliseconds 300 }
$afterUpdate = ${count}
$f.GetTask($name).Stop(0)
Start-Sleep -Seconds 2
$atEnd = ${count}
Start-Sleep -Seconds 12
[Console]::Out.Write((@{ before = $before; afterUpdate = $afterUpdate; atEnd = $atEnd; after = ${count}; left = ${loops(d.script)}; last = [int64]$f.GetTask($name).LastTaskResult; ${SESSION} } | ConvertTo-Json -Compress))`, t);
    assert.ok(out.before >= 2, `the script started the dashboard again after it ended (${out.before} starts, last result ${out.last}, session ${out.session}, logon ${out.logon})`);
    assert.ok(out.afterUpdate >= out.before + 2, `registered again while it ran, the task's script went on (${out.before} then ${out.afterUpdate} starts)`);
    // 12 s is three of its 4-s rounds: a loop that went on would have started it again at least twice.
    assert.equal(out.after, out.atEnd, `no start after the task was ended (${out.atEnd} then ${out.after})`);
    assert.equal(out.left, 0, 'no loop of the script is left');
  } finally {
    fs.writeFileSync(path.join(dir, 'stopped'), ''); // a loop that went on anyway ends at its next round
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('a rollback to a version without the loop guard: the task goes plain, the old script is written, its restart leaves exactly one loop, its stop none', WINDOWS, (t) => {
  const dir = folder();
  try {
    const d = dashboard(dir);
    const xml = winsvc.taskXml({ user: '__SID__', script: d.script, home: dir });
    const name = taskName();
    const back = [{ name, from: winsvc.taskAction(d.script, true), to: winsvc.taskAction(d.script, false) }];
    const { count } = d;
    const log = path.join(dir, 'dashboard.log');
    const out = withTask(xml, `${LOOK}
[void]$f.GetTask($name).Run($null)
$end = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $end -and ${count} -lt 2) { Start-Sleep -Milliseconds 300 }
$hiddenBeats = ${count}
# The rollback (keep.mjs rollBack, winaction.mjs plainBack): the plain start, while the newer script still runs.
${swapIn(dir, back, 'said')}
$cmd = [string]$f.GetTask($name).Definition.Actions.Item(1).Path
$xmlAfterSwap = ''; try { $xmlAfterSwap = [string]$f.GetTask($name).Xml } catch { $xmlAfterSwap = 'unreadable: ' + $_.Exception.Message }
# The older version writes its own script, without the guard, and its restart ends the task and starts it again.
[IO.File]::WriteAllText(${q(d.script)}, ${q(d.old)}, [Text.UTF8Encoding]::new($false))
$tk = $null; $pe = $null; [void][System.Management.Automation.Language.Parser]::ParseFile(${q(d.script)}, [ref]$tk, [ref]$pe)
$oldParse = @(); foreach ($e in @($pe)) { if ($e) { $oldParse += ('line ' + $e.Extent.StartLineNumber + ': ' + $e.Message) } }
$oldHead = @([IO.File]::ReadAllLines(${q(d.script)}) | Select-Object -First 12)
$f.GetTask($name).Stop(0)
Start-Sleep -Seconds 2
$atEnd = ${count}
Start-Sleep -Seconds 12
$quiet = ${count}
$leftAfterEnd = ${loops(d.script)}
$beforeRun = TaskLook ($f.GetTask($name))
[void]$f.GetTask($name).Run($null)
$end = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $end -and ${count} -lt ($quiet + 3)) { Start-Sleep -Milliseconds 300 }
$running = ${loops(d.script)}
$afterRun = TaskLook ($f.GetTask($name))
$procs = Procs ${q(dir.toLowerCase())}
$standinLog = @(); if (Test-Path -LiteralPath ${q(log)}) { $standinLog = @(Get-Content -LiteralPath ${q(log)} -Tail 20) }
$f.GetTask($name).Stop(0)
Start-Sleep -Seconds 2
$atStop = ${count}
Start-Sleep -Seconds 12
[Console]::Out.Write((@{ hiddenBeats = $hiddenBeats; said = $said; saidExit = $saidExit; cmd = $cmd; atEnd = $atEnd; quiet = $quiet; leftAfterEnd = $leftAfterEnd; running = $running; plainBeats = ${count} - $quiet; atStop = $atStop; after = ${count}; left = ${loops(d.script)}; oldParse = $oldParse; oldHead = $oldHead; xmlAfterSwap = $xmlAfterSwap; beforeRun = $beforeRun; afterRun = $afterRun; procs = $procs; standinLog = $standinLog; ${SESSION} } | ConvertTo-Json -Compress -Depth 5))`, t, name);
    // On a failure, every fact that names its cause, as lines of the test's output (nothing is printed on a pass).
    const look = () => [
      `the older script: ${out.oldParse?.length ? `${out.oldParse.length} parse errors: ${out.oldParse.join(' | ')}` : 'parses, 0 errors'}`,
      `its first lines: ${JSON.stringify(out.oldHead)}`,
      `the task before its plain run: ${JSON.stringify(out.beforeRun)}`,
      `the task after its plain run: ${JSON.stringify(out.afterRun)}`,
      `the task after the swap: ${String(out.xmlAfterSwap).replace(/\s*\r?\n\s*/g, ' ')}`,
      ...(out.procs?.length ? out.procs.map((p) => `process ${p}`) : ['no powershell.exe or wscript.exe, and no node.exe of the test folder']),
      `the stand-in's log: ${out.standinLog?.length ? out.standinLog.join(' | ') : 'empty or none'}`,
    ];
    try {
      assert.ok(out.hiddenBeats >= 2, `the hidden start ran (${out.hiddenBeats} starts, session ${out.session}, logon ${out.logon})`);
      assert.deepEqual([out.saidExit, winsvc.parseSwap(out.said, back)], [0, { [name]: 'done' }], out.said);
      assert.equal(out.cmd.toLowerCase(), 'powershell.exe', 'the task starts PowerShell itself now');
      assert.equal(out.quiet, out.atEnd, `the newer loop ended with its task (${out.atEnd} then ${out.quiet})`);
      assert.equal(out.leftAfterEnd, 0, 'no loop left after the end');
      assert.deepEqual(out.oldParse ?? [], [], 'the older script parses under this Windows PowerShell');
      assert.ok(out.plainBeats >= 3, `the older script runs under the plain start (${out.plainBeats} starts; last result ${out.afterRun?.lastResult})`);
      assert.equal(out.running, 1, 'exactly one loop of the dashboard script');
      assert.equal(out.after, out.atStop, `ended, the plain start leaves nothing that starts again (${out.atStop} then ${out.after})`);
      assert.equal(out.left, 0);
    } catch (e) {
      for (const line of look()) t.diagnostic(`rollback look: ${line}`);
      throw e;
    }
  } finally {
    fs.writeFileSync(path.join(dir, 'stopped'), '');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

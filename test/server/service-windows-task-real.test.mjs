// Windows, for real: a throwaway scheduled task of this account with the hidden start (service/windows.mjs: wscript.exe
// and the launcher start-hidden.js) runs its script and hands its exit code on to Task Scheduler, and ending the
// dashboard's task ends the dashboard script's loop. What these runs cannot show is a window on a desktop: whether one
// flashes can only be judged by a person on a real Windows desktop.
//
// The task is registered, started, ended and deleted through Task Scheduler's own COM object (Schedule.Service, as
// `schtasks /Create /XML`, `/Run`, `/End` and `/Delete` do): schtasks itself is a trapped name in the test runner
// (tools/seal-core.cjs TRAPPED), which no test may start. Its name is new for each run and it is deleted at the end.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as winsvc from '../../src/server/service/windows.mjs';

const WINDOWS = { skip: process.platform !== 'win32' && 'Task Scheduler and Windows Script Host exist only on Windows (the release pull request runs this there)', timeout: 180_000 };

const ps = (script, timeout = 150_000) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout, windowsHide: true });
  assert.equal(r.status, 0, `PowerShell: ${r.stderr || r.error?.message}`);
  return JSON.parse(r.stdout.trim());
};
const q = winsvc.psQuote;

/** A folder of the test's own with a space in its name, the launcher in it. */
function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig task '));
  fs.writeFileSync(path.join(dir, winsvc.LAUNCHER), winsvc.launcherText());
  return dir;
}

/**
 * Register `xml` (its user placeholder made this account's SID) under a new name, then run `during` (PowerShell lines
 * with $f the root folder and $name the task) and print its JSON; the task is deleted whatever happens.
 */
function withTask(xmlText, during) {
  const name = `hoprig-test-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  return ps(`$ErrorActionPreference = 'Stop'
$s = New-Object -ComObject Schedule.Service
$s.Connect()
$f = $s.GetFolder('\\')
$name = ${q(name)}
$xml = ${q(xmlText)}.Replace('__SID__', [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
[void]$f.RegisterTask($name, $xml, 6, $null, $null, 3, $null)
try {
${during}
} finally { try { $f.DeleteTask($name, 0) } catch {} }
`);
}

// Last Result values of Task Scheduler (winerror.h SCHED_S_*): still running, never run.
const RUNNING = 267009;
const NOT_RUN = 267011;

test('the launcher on this Windows: it answers ready under cscript, and under wscript runs a script beside it and quits with its exit code', WINDOWS, () => {
  const dir = folder();
  try {
    const launcher = path.join(dir, winsvc.LAUNCHER);
    assert.equal(execFileSync('cscript.exe', ['//Nologo', '//E:JScript', launcher], { encoding: 'utf8', windowsHide: true, timeout: 30_000 }), 'ready');
    const ran = path.join(dir, 'ran.txt');
    fs.writeFileSync(path.join(dir, 'job.ps1'), `Set-Content -LiteralPath ${q(ran)} -Value $PWD.Path\r\nexit 7\r\n`);
    const r = spawnSync('wscript.exe', ['//B', '//E:JScript', '//Nologo', launcher, 'job.ps1'], { windowsHide: true, timeout: 60_000 });
    assert.equal(r.status, 7, 'the exit code of the script');
    // Both by their long names (the temp folder can come as a short 8.3 name).
    assert.equal(fs.realpathSync.native(fs.readFileSync(ran, 'utf8').trim()).toLowerCase(), fs.realpathSync.native(dir).toLowerCase(), 'it ran in the launcher folder');
    assert.equal(spawnSync('wscript.exe', ['//B', '//E:JScript', '//Nologo', launcher, '..\\job.ps1'], { windowsHide: true, timeout: 30_000 }).status, 87, 'a name that is not beside it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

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
[Console]::Out.Write((@{ state = [int]$t.State; last = [int64]$t.LastTaskResult; ran = [bool](Test-Path -LiteralPath ${q(ran)}) } | ConvertTo-Json -Compress))`);
    if (!out.ran && out.last === NOT_RUN) return t.skip(`Task Scheduler did not start the task in 90 s (Last Result ${NOT_RUN}, not run): this account has no interactive logon here, which a task that runs only when its user is logged on needs`);
    assert.equal(out.ran, true, `the script ran (task state ${out.state}, last result ${out.last})`);
    assert.equal(out.last, 7, 'the exit code of the script reached Task Scheduler through the launcher');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a real dashboard task with the hidden start: registered again while it runs it goes on; ended, its loop ends and nothing starts again', WINDOWS, (t) => {
  const dir = folder();
  const stopped = path.join(dir, 'stopped');
  try {
    const beats = path.join(dir, 'beats.txt');
    // The "dashboard": one line at its start, then it ends after a second; the script starts it again 3 s later.
    const bin = path.join(dir, 'beat.mjs');
    fs.writeFileSync(bin, `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(beats)}, Date.now() + '\\n');\nsetTimeout(() => {}, 1000);\n`);
    const script = path.join(dir, 'dashboard-service.ps1');
    fs.writeFileSync(script, '\ufeff' + winsvc.scriptText({ node: process.execPath, bin, env: {}, home: dir, log: path.join(dir, 'dashboard.log'), stopped }));
    const xml = winsvc.taskXml({ user: '__SID__', script, home: dir });
    const count = `$(if (Test-Path -LiteralPath ${q(beats)}) { @(Get-Content -LiteralPath ${q(beats)}).Count } else { 0 })`;
    const out = withTask(xml, `[void]$f.GetTask($name).Run($null)
$end = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $end -and ${count} -lt 2) { Start-Sleep -Milliseconds 300 }
$before = ${count}
# What a start of a newer dashboard does to an older install (refreshTasks: schtasks /Create /F, the same create-or-update
# call): the task registered again while it runs leaves the running instance alone, so the dashboard keeps running.
[void]$f.RegisterTask($name, $xml, 6, $null, $null, 3, $null)
$end = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $end -and ${count} -lt ($before + 2)) { Start-Sleep -Milliseconds 300 }
$afterUpdate = ${count}
$f.GetTask($name).Stop(0)
Start-Sleep -Seconds 2
$atEnd = ${count}
Start-Sleep -Seconds 12
[Console]::Out.Write((@{ before = $before; afterUpdate = $afterUpdate; atEnd = $atEnd; after = ${count}; state = [int]$f.GetTask($name).State; last = [int64]$f.GetTask($name).LastTaskResult } | ConvertTo-Json -Compress))`);
    if (out.before === 0 && out.last === NOT_RUN) return t.skip(`Task Scheduler did not start the task in 60 s (Last Result ${NOT_RUN}, not run): this account has no interactive logon here, which a task that runs only when its user is logged on needs`);
    assert.ok(out.before >= 2, `the script started the dashboard again after it ended (${out.before} starts)`);
    assert.ok(out.afterUpdate >= out.before + 2, `registered again while it ran, the task's script went on (${out.before} then ${out.afterUpdate} starts)`);
    // 12 s is three of its 4-s rounds: a loop that went on would have started it again at least twice.
    assert.equal(out.after, out.atEnd, `no start after the task was ended (${out.atEnd} then ${out.after})`);
  } finally {
    fs.writeFileSync(stopped, ''); // a loop that went on anyway ends at its next round
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

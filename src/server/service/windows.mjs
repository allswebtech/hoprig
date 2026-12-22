// The dashboard as a per-user Scheduled Task (Windows): it starts when you log on, runs as you, and needs no admin
// rights. Written for Windows 10/11; not yet run on a real Windows machine (see the tests for what is covered).
//
// Three files, all under the state folder so nothing lands in system places:
//   dashboard-service.ps1  sets the carried environment, then runs `node <bin> serve`, appending to the log.
//                          Task Scheduler has no environment settings of its own, hence this small script.
//   task.xml               the task definition, handed to `schtasks /Create /XML` and deleted afterwards. XML,
//                          not `schtasks /SC ONLOGON`: that form asks for admin rights, while a logon trigger
//                          limited to your own account in XML does not.
//   start-hidden.js        the tasks' program: Windows Script Host (wscript.exe, a GUI program) starts the script's
//                          PowerShell with its console window hidden from its first moment and hands its exit code
//                          on to Task Scheduler. Started by the task itself, powershell.exe gets a console window
//                          that -WindowStyle Hidden hides only once PowerShell runs: a flash at every run of the
//                          keeper, and with Windows Terminal as the default terminal a Terminal window.
//   dashboard.log          the dashboard's output.
// Where Windows Script Host does not run (turned off by a policy), the tasks start PowerShell themselves as before, and
// install and the dashboard's start say so.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { binFile, stateDir } from '../../paths.mjs';
import { APP_NAME } from '../brand.mjs';
import { carried, swapBetween } from './env.mjs';
import { keeperDir } from '../../keeper/keep.mjs';
import { endOldDashboard, insideWords, portBase, readRecord, refusedFromInside } from '../takeover.mjs';
import { stateKey } from '../dashboardfile.mjs';
import { clearPort, insideTree, readTree, tail, treeOf, waitForNew } from './wintree.mjs';
import { NO_MODULE_PRELUDE, WHOAMI, parseWhoami } from '../platform/win32.mjs';
import { whoamiBin } from '../../setup/winowner.mjs';

import {
  HIDDEN_WORD, KEEP_TASK, LAUNCHER, PS_ARGS, TASK, cmdArg, hiddenArguments, keepScriptFile, launcherFile, ourTasks, parseSwap, psArgs,
  psQuote, scriptFile, serviceDir, startKind, swapScript, taskAction, taskArguments,
} from './winaction.mjs';

export { HIDDEN_WORD, KEEP_TASK, LAUNCHER, TASK, hiddenArguments, keepScriptFile, launcherFile, parseSwap, psQuote, scriptFile, serviceDir, startKind, swapScript, taskAction, taskArguments };
export const logFile = () => path.join(stateDir(), 'dashboard.log');

/**
 * The loop guard of the startup script. `schtasks /End` ends the program the task started; under the hidden start that
 * is wscript.exe, and the script would go on and start the old dashboard again beside a new one. Only under the hidden
 * start (the launcher hands the script the word `hidden` after its name; the plain start hands none, and there /End
 * ends this very PowerShell) the script reads, once before its loop while it surely is its parent, the number and the
 * start time of the program that started it. WMI through System.Management (no module), as a query that may wait at
 * most 10 s for its answer. In the loop it ends when that program is gone, its number is another program's now (another
 * start time), or it cannot be read at all: unreadable at the start (no answer from WMI) or now (a program of another
 * account or an elevated one took the number). Ending is the safe side: the keeper starts the task again within its
 * minute, while a loop that went on would start a second dashboard.
 */
export const LAUNCHER_PARENT = [
  `$hidden = $args -contains '${HIDDEN_WORD}'`,
  '$up = $null; $upAt = $null',
  'if ($hidden) {',
  '  try { $q = [System.Management.ManagementObjectSearcher]::new("SELECT ParentProcessId FROM Win32_Process WHERE ProcessId=$PID"); $q.Options.ReturnImmediately = $true; $q.Options.Timeout = [TimeSpan]::FromSeconds(10); foreach ($p in $q.Get()) { $up = [int]$p[\'ParentProcessId\'] } } catch {}',
  '  if ($up) { try { $upAt = (Get-Process -Id $up -ErrorAction Stop).StartTime } catch {} }',
  '}',
];
export const LAUNCHER_GONE = [
  '  if ($hidden) { $at = $null; if ($up) { try { $at = (Get-Process -Id $up -ErrorAction Stop).StartTime } catch {} }; if ($null -eq $upAt -or $at -ne $upAt) { break } }',
];

/**
 * The startup script. Pure, so it can be tested. It starts the dashboard again 3 seconds after ANY exit, a clean one
 * too, unless the owner stopped it himself (`hoprig stop` leaves the marker file `stopped`, src/keeper/keep.mjs).
 */
export function scriptText({ node = process.execPath, bin = binFile(), env = process.env, home = os.homedir(), log = logFile(), stopped = path.join(keeperDir(), 'stopped') } = {}) {
  return [
    `# Written by \`${APP_NAME} service install\`. Remove with \`${APP_NAME} service uninstall\`.`,
    ...carried(env).map(([k, v]) => `$env:${k} = ${psQuote(v)}`),
    // Redirection writes UTF-16 in Windows PowerShell 5.1 unless told otherwise.
    "$PSDefaultParameterValues['Out-File:Encoding'] = 'utf8'",
    `Set-Location -LiteralPath ${psQuote(home)}`,
    '$code = 0',
    ...LAUNCHER_PARENT,
    'while ($true) {',
    `  & ${psQuote(node)} ${psQuote(bin)} 'serve' *>> ${psQuote(log)}`,
    '  $code = $LASTEXITCODE',
    `  if (Test-Path -LiteralPath ${psQuote(stopped)}) { break }`,
    '  Start-Sleep -Seconds 3',
    // After the wait, right before the next start: a task ended during the wait starts nothing more (seen on
    // Windows: with the guard before the wait, one more start came after the end).
    ...LAUNCHER_GONE,
    '}',
    'exit $code',
    '',
  ].join('\r\n');
}

/** The keeper's script: one run of `hoprig keep`. Pure. */
export function keepScriptText({ node = process.execPath, bin = binFile(), env = process.env, home = os.homedir(), log = logFile() } = {}) {
  return [
    `# Written by \`${APP_NAME} service install\`. Remove with \`${APP_NAME} service uninstall\`.`,
    ...carried(env).map(([k, v]) => `$env:${k} = ${psQuote(v)}`),
    "$PSDefaultParameterValues['Out-File:Encoding'] = 'utf8'",
    `Set-Location -LiteralPath ${psQuote(home)}`,
    `& ${psQuote(node)} ${psQuote(bin)} 'keep' *>> ${psQuote(log)}`,
    'exit $LASTEXITCODE',
    '',
  ].join('\r\n');
}

/** The files install writes as scripts, as the product would write them now (the carried variables stay those there). */
export function files({ home = os.homedir(), node, bin, env = process.env } = {}) {
  const read = (f) => {
    try {
      return fs.readFileSync(f, 'utf8');
    } catch {
      return undefined;
    }
  };
  const opts = { env, home, ...(node ? { node } : {}), ...(bin ? { bin } : {}) };
  const bom = (f, text, to) => ({ file: f, text: swapBetween(read(f), '\ufeff' + text, '$env:', to) });
  return [
    bom(scriptFile(), scriptText(opts), '$PSDefaultParameterValues'),
    bom(keepScriptFile(), keepScriptText(opts), '$PSDefaultParameterValues'),
    { file: launcherFile(), text: launcherText() },
  ];
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The launcher (start-hidden.js). JScript: Microsoft's VBScript deprecation covers vbscript.dll only. Plain ASCII with
 * no BOM, which Windows Script Host reads as it is. Given the name of a script beside it, it starts that script's
 * PowerShell with the task's arguments and its window hidden (WshShell.Run style 0), waits for it and quits with its
 * exit code. WshShell.Run expands %NAME% in its command line, so in a folder with a % in its path the script is named
 * relative to the launcher's folder (made the current folder) instead. After the script's name PowerShell gets the
 * word `hidden`, which the dashboard script's loop guard needs (LAUNCHER_PARENT); the keeper's script and a script of
 * an older version leave it unused. With no argument it writes "ready".
 */
export function launcherText() {
  return [
    `// Written by \`${APP_NAME} service install\`. Remove with \`${APP_NAME} service uninstall\`.`,
    '// Starts a PowerShell script of this folder with no console window and quits with its exit code.',
    "var sh = new ActiveXObject('WScript.Shell');",
    'var args = WScript.Arguments;',
    "if (args.length === 0) { WScript.StdOut.Write('ready'); WScript.Quit(0); }",
    'var name = args.Item(0);',
    String.raw`if (!/^[A-Za-z0-9._-]+\.ps1$/.test(name)) WScript.Quit(87);`,
    String.raw`var dir = WScript.ScriptFullName.replace(/\\[^\\]*$/, '');`,
    'sh.CurrentDirectory = dir;',
    String.raw`var file = dir.indexOf('%') < 0 ? '"' + dir + '\\' + name + '"' : '.\\' + name;`,
    `WScript.Quit(sh.Run('powershell.exe ${PS_ARGS.join(' ')} ' + file + ' ${HIDDEN_WORD}', 0, true));`,
    '',
  ].join('\r\n');
}

const execXml = (script, hidden) => {
  const a = taskAction(script, hidden);
  return [`      <Command>${xml(a.command)}</Command>`, `      <Arguments>${xml(a.args)}</Arguments>`];
};

/**
 * The task definition. `user` is the installing account's SID (S-1-5-21-…), as `whoami /user` gives it: Task
 * Scheduler takes a SID as a UserId and needs no name lookup for it, so it works the same in an SSH session, where
 * USERDOMAIN says WORKGROUP for a local account and a DOMAIN\\name built from it does not resolve.
 */
export function taskXml({ user, script = scriptFile(), home = os.homedir(), hidden = true }) {
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Description>${xml(`${APP_NAME} dashboard (Claude Code sessions). Written by \`${APP_NAME} service install\`.`)}</Description>`,
    '  </RegistrationInfo>',
    '  <Triggers>',
    `    <LogonTrigger><Enabled>true</Enabled><UserId>${xml(user)}</UserId></LogonTrigger>`,
    '  </Triggers>',
    '  <Principals>',
    `    <Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>`,
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>false</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    // No time limit (the default stops a task after 72 hours), normal priority, restart after a crash.
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
    '    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    ...execXml(script, hidden),
    `      <WorkingDirectory>${xml(home)}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\r\n');
}

/** schtasks reads XML task files as UTF-16; a BOM says which byte order. */
export const utf16 = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);

/** The keeper's task: every minute, one run of the keeper's script. */
export function keepTaskXml({ user, script = keepScriptFile(), home = os.homedir(), hidden = true }) {
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Description>${xml(`${APP_NAME} keeper (looks after the dashboard when it is down). Written by \`${APP_NAME} service install\`.`)}</Description>`,
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <TimeTrigger><Repetition><Interval>PT1M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>2020-01-01T00:00:00</StartBoundary><Enabled>true</Enabled></TimeTrigger>',
    '  </Triggers>',
    '  <Principals>',
    `    <Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>`,
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    ...execXml(script, hidden),
    `      <WorkingDirectory>${xml(home)}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\r\n');
}

export { WHOAMI, parseWhoami };

/**
 * Who this process really is, asked of the system (never USERDOMAIN): { name, sid } or null. Windows' own whoami by its
 * full path (setup/winowner.mjs whoamiBin): another whoami earlier on PATH would name another user, or none.
 */
export async function whoAmI(runner = run, bin = whoamiBin()) {
  const r = await runner(bin, WHOAMI[1]);
  return r.ok ? parseWhoami(r.out) : null;
}

/** schtasks argv for each step. */
export const schtasksArgs = {
  create: (xmlFile) => ['/Create', '/TN', TASK, '/XML', xmlFile, '/F'],
  run: () => ['/Run', '/TN', TASK],
  end: () => ['/End', '/TN', TASK],
  remove: () => ['/Delete', '/TN', TASK, '/F'],
  query: () => ['/Query', '/TN', TASK, '/V', '/FO', 'LIST'],
  createKeeper: (xmlFile) => ['/Create', '/TN', KEEP_TASK, '/XML', xmlFile, '/F'],
  removeKeeper: () => ['/Delete', '/TN', KEEP_TASK, '/F'],
};

/**
 * `schtasks /Query /V /FO LIST` → { status, lastRun, lastResult, nextRun }. The labels are those of an English
 * Windows; on other display languages they differ and the fields stay null (status prints the raw text then).
 */
export function parseQuery(text) {
  const get = (label) => {
    const m = new RegExp(`^${label}:\\s*(.*)$`, 'mi').exec(text);
    return m ? m[1].trim() : null;
  };
  return { status: get('Status'), lastRun: get('Last Run Time'), lastResult: get('Last Result'), nextRun: get('Next Run Time') };
}

// `code`: the program's exit code (null when it gave none, as after a time-out); `slow`: ended at the time limit.
const run = (cmd, args, { timeout = 30_000 } = {}) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) =>
      resolve({
        ok: !err, code: err ? (typeof err.code === 'number' ? err.code : null) : 0, slow: !!(err && err.killed),
        out: (stdout || '').trim(), err: (stderr || (err && err.message) || '').trim(),
      }),
    );
  });

// The check of the hidden start: its script and the mark it writes, beside the launcher, removed right after.
export const PROBE = 'hidden-check.ps1';
export const PROBE_MARK = 'hidden-check.txt';
export const PROBE_CODE = 23;
// A first start of PowerShell after a logon can take long on a slow disk: the check waits this long before it says slow.
export const PROBE_MS = 60_000;

/** The check's script: writes `word` into the mark and quits with PROBE_CODE. UTF-8 with a BOM, as the tasks' scripts. */
export const probeText = (mark, word) =>
  ['\ufeff# Written by the check of the hidden start; removed when it is done.', `Set-Content -LiteralPath ${psQuote(mark)} -Value ${psQuote(word)}`, `exit ${PROBE_CODE}`, ''].join('\r\n');

/**
 * Whether the hidden start works on this computer, by running the very chain the tasks run: Windows' own wscript.exe
 * starts the launcher, which starts PowerShell with the tasks' arguments on a script beside it; that script writes a
 * word of this check into a file and quits with a fixed code, which must come back through the launcher. So a policy
 * that turns Windows Script Host off, a security product that blocks the launcher or the PowerShell it starts, or a
 * launcher that is gone, all say no. → { ok: true }, { ok: false, why }, or { ok: false, slow: true, why } when the
 * chain did not end within `ms` (not a clear no: a start of the dashboard then leaves the tasks as they are).
 */
export async function canStartHidden({ run: runner = run, exists = fs.existsSync, env = process.env, launcher = launcherFile(), word = crypto.randomBytes(8).toString('hex'), ms = PROBE_MS } = {}) {
  const sys32 = path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32');
  const wscript = path.win32.join(sys32, 'wscript.exe');
  if (!exists(wscript)) return { ok: false, why: 'wscript.exe is not on this computer' };
  const dir = path.dirname(launcher);
  const script = path.join(dir, PROBE);
  const mark = path.join(dir, PROBE_MARK);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(mark, { force: true });
    fs.writeFileSync(script, probeText(mark, word));
  } catch (e) {
    return { ok: false, why: `the check of the hidden start could not be written (${String(e?.message || e).slice(0, 120)})` };
  }
  try {
    const r = await runner(wscript, ['//B', '//E:JScript', '//Nologo', launcher, PROBE], { timeout: ms });
    let got = null;
    try {
      got = fs.readFileSync(mark, 'utf8').replace(/^\ufeff/, '').trim();
    } catch {
      /* no mark: said below */
    }
    if (r.code === PROBE_CODE && got === word) return { ok: true };
    if (r.slow) return { ok: false, slow: true, why: `the check of the hidden start did not end within ${Math.round(ms / 1000)} seconds` };
    const said = String(r.err || r.out || '').split(/\r?\n/).find((l) => l.trim()) || '';
    return { ok: false, why: `Windows did not run the hidden start (exit code ${r.code ?? 'none'}, ${got === word ? 'its mark written' : 'no mark written'}${said ? `: ${said.trim().slice(0, 160)}` : ''})` };
  } finally {
    fs.rmSync(script, { force: true });
    fs.rmSync(mark, { force: true });
  }
}

const plainWords = (why) => `The background tasks start PowerShell themselves, which can show a console window for a moment: ${why}.`;

/**
 * The actions of this user's two tasks as Task Scheduler holds them, through its own COM object (no module, no
 * administrator; names and paths come back as plain ASCII JSON, NO_MODULE_PRELUDE's Emit). A task not there is left out.
 * `names` are the product's own task names (a test hands in a throwaway one).
 */
export const tasksScript = (names = [TASK, KEEP_TASK]) => `${NO_MODULE_PRELUDE}$s = New-Object -ComObject Schedule.Service
try { $s.Connect() } catch { Emit $null; exit }
$out = @{}
foreach ($n in @(${names.map(psQuote).join(', ')})) {
  $t = $null; try { $t = $s.GetFolder('\\').GetTask($n) } catch {}
  if ($t) { $e = @(); foreach ($a in $t.Definition.Actions) { if ($a.Type -eq 0) { $e += @{ path = [string]$a.Path; args = [string]$a.Arguments } } }; $out[$n] = @{ enabled = [bool]$t.Enabled; exec = $e } }
}
Emit $out`;

/**
 * At a start of the dashboard (after an update too): this user's two tasks, when they still start the way Hoprig wrote
 * them, get the start this computer can do: hidden only when the check of the real chain (canStartHidden) passed now,
 * plain when it clearly failed (also back to plain when a policy turned it off since). A check that only took too long
 * changes nothing. Only the task's one Exec action is changed (swapScript): its triggers, conditions, account and
 * anything else changed by hand stay. A task with another action, or turned off, is left as it is. `log(line)` gets
 * what was done; → the names of the tasks changed.
 */
export async function refreshTasks({ run: runner = run, log = () => {}, probe = null, exists } = {}) {
  const r = await runner('powershell.exe', psArgs(tasksScript()));
  let have = null;
  try {
    have = r.ok ? JSON.parse(r.out) : null;
  } catch {
    /* no answer: nothing is changed */
  }
  if (!have || typeof have !== 'object') return [];
  const ours = ourTasks().filter((t) => have[t.name] && have[t.name].enabled !== false && startKind(have[t.name], t.script));
  if (!ours.length) return [];
  const can = probe || (await canStartHidden({ run: runner, ...(exists ? { exists } : {}) }));
  if (can.slow) {
    log(`The background tasks were left as they are: ${can.why}.`);
    return [];
  }
  if (!can.ok) log(plainWords(can.why));
  const todo = ours.filter((t) => startKind(have[t.name], t.script) !== (can.ok ? 'hidden' : 'plain'));
  if (!todo.length) return [];
  const entries = todo.map((t) => ({ name: t.name, from: taskAction(t.script, !can.ok), to: taskAction(t.script, can.ok) }));
  const sw = await runner('powershell.exe', psArgs(swapScript(entries)));
  const got = parseSwap(sw.out, entries);
  if (!got) {
    log(`The background tasks were not changed: Task Scheduler did not answer${sw.err ? ` (${sw.err.split(/\r?\n/)[0].slice(0, 160)})` : ''}.`);
    return [];
  }
  const done = [];
  for (const e of entries) {
    const g = got[e.name] || 'no answer';
    if (g === 'done') {
      done.push(e.name);
      log(`changed the start of the task ${e.name}: ${can.ok ? 'it starts without a console window' : 'it starts PowerShell itself'}`);
    } else if (g.startsWith('failed')) log(`The task ${e.name} was not changed (${g.slice(7) || 'no reason given'}); it starts as before.`);
    else if (g !== 'absent') log(`The task ${e.name} was not changed: ${g === 'other' ? 'its action changed meanwhile' : g}.`);
  }
  return done;
}

/**
 * Ending the task stops only its PowerShell wrapper: the `node … serve` it started keeps the port, and a new start
 * cannot listen. So the old dashboard is ended by its own process id (takeover.mjs checks it is that very program)
 * before the task starts again. Says what happened; false when an old one runs and could not be ended.
 */
const AGAIN = 'Close that dashboard (or restart the computer), then run this again.';

async function endOld(run, deps) {
  const r = await endOldDashboard({ platform: 'win32', run, ...deps });
  if (r.ended) console.log(`The dashboard that was running (process ${r.ended}) was ended.`);
  else if (r.left) console.log(`Not ended: ${r.left}.`);
  else if (r.why) console.error(`The dashboard that was running was not ended: ${r.why}.`);
  return !r.why;
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Before the task is ended: the old dashboard's port (its record's, else the settings' or the default 7433) and the
 * process table, read while the PowerShell wrapper still links the old `serve` to this task.
 */
async function lookBefore(run, deps) {
  const rec = readRecord(deps.file);
  let port = rec && (typeof rec.state !== 'string' || rec.state === stateKey()) ? rec.port : null;
  if (!Number.isInteger(port)) {
    try {
      port = (await import('../../config.mjs')).loadConfig().server?.port;
    } catch {
      port = null;
    }
  }
  if (!Number.isInteger(port)) port = 7433; // the dashboard's default (server.mjs DEFAULT_PORT)
  const snap = await readTree(port, run);
  const old = new Set([...(rec ? [rec.pid] : []), ...treeOf(snap, scriptFile()).members.map((p) => p.pid)]);
  return { port, snap, old };
}

/**
 * Typed in a terminal of the old dashboard when it has no record (refusedFromInside cannot see it then): the table read
 * before shows it. True after saying so; nothing was ended or changed.
 */
function insideOld(b, deps) {
  const pid = insideTree(b.snap, scriptFile(), deps.kept, deps.self);
  if (pid) console.error(insideWords(pid));
  return !!pid;
}

/** After the old one was ended: its port is free, or each holder is named and false comes back. */
// `deps.self`: this process's pid and parent (tests hand in their own; wintree.mjs selfAndAbove says why).
const portFreed = (b, run, deps, me) => clearPort({ port: b.port, before: b.snap, run, me, script: scriptFile(), kept: deps.kept, sleep: deps.sleep || realSleep, self: deps.self });

const WAIT_MS = 30_000;

/** After `schtasks /Run`: the new dashboard answers on its port, or the log and the status are shown and false comes back. */
async function answers(run, deps, b, done) {
  const waitMs = deps.waitNewMs ?? WAIT_MS;
  const rec = await waitForNew({ old: b.old, file: deps.file, fetchImpl: deps.fetchImpl, sleep: deps.sleep || realSleep, now: deps.now, waitMs });
  if (rec) {
    console.log(`${done} It answers at ${portBase(rec)} (process ${rec.pid}).`);
    return true;
  }
  console.error(`The new dashboard did not answer within ${Math.round(waitMs / 1000)} seconds of its start, so this did not work.`);
  const t = tail(logFile());
  console.error(t ? `The last lines of its log (${logFile()}):\n${t}` : `Its log (${logFile()}) has nothing in it.`);
  console.error(`${APP_NAME} service status:\n${statusText(await run('schtasks', schtasksArgs.query()))}`);
  return false;
}

const statusText = (r) => {
  if (!r.ok) return 'not installed';
  const q = parseQuery(r.out);
  return q.status ? `${TASK}: ${q.status}\nlast run: ${q.lastRun} (result ${q.lastResult})\nlog: ${logFile()}` : r.out;
};

/**
 * `deps.run(cmd, args)` → { ok, out, err }: how the programs are started; the rest goes to takeover.mjs (tests hand
 * in a made-up Windows).
 */
export async function service(sub, { run: runner = run, ...deps } = {}) {
  const run = runner;
  // Typed in a terminal of the dashboard itself: ending that dashboard would end this command before the task starts
  // again, and nothing would serve until the next sign-in. So nothing is changed.
  if (['install', 'restart', 'uninstall', 'stop'].includes(sub)) {
    const inside = await refusedFromInside({ platform: 'win32', run, ...deps });
    if (inside) {
      console.error(inside);
      return 1;
    }
  }
  switch (sub) {
    case 'install': {
      const me = await whoAmI(run);
      if (!me) {
        console.error('Could not find out which Windows account this is (whoami /user gave no answer). Nothing was installed.');
        return 1;
      }
      const b = await lookBefore(run, deps);
      if (insideOld(b, deps)) return 1;
      await run('schtasks', schtasksArgs.end()); // a running previous version, if any
      // A dashboard that runs and could not be ended keeps the port: a new task would only fail beside it.
      if (!(await endOld(run, deps)) || !(await portFreed(b, run, deps, me))) {
        console.error(`Nothing was installed. ${AGAIN}`);
        return 1;
      }
      fs.mkdirSync(serviceDir(), { recursive: true });
      // UTF-8 with a BOM: Windows PowerShell 5.1 reads a script without one in the old ANSI code page, which would
      // garble any non-ASCII path in it.
      fs.writeFileSync(scriptFile(), '﻿' + scriptText());
      fs.writeFileSync(keepScriptFile(), '﻿' + keepScriptText());
      fs.writeFileSync(launcherFile(), launcherText());
      // Both tasks start their PowerShell through the launcher, so no console window opens; where it cannot run here,
      // PowerShell is started by the task itself, as before, and this says why.
      const can = await canStartHidden({ run, ...(deps.exists ? { exists: deps.exists } : {}) });
      if (!can.ok) console.log(plainWords(can.why));
      const xmlFile = path.join(serviceDir(), 'task.xml');
      fs.writeFileSync(xmlFile, utf16(taskXml({ user: me.sid, hidden: can.ok })));
      const r = await run('schtasks', schtasksArgs.create(xmlFile));
      fs.rmSync(xmlFile, { force: true });
      if (!r.ok) {
        console.error(`schtasks /Create failed: ${r.err || r.out}`);
        return 1;
      }
      // The keeper's task: a failure here is said and does not undo the dashboard's own task.
      const keeperXml = path.join(serviceDir(), 'keeper-task.xml');
      fs.writeFileSync(keeperXml, utf16(keepTaskXml({ user: me.sid, hidden: can.ok })));
      const kr = await run('schtasks', schtasksArgs.createKeeper(keeperXml));
      fs.rmSync(keeperXml, { force: true });
      if (!kr.ok) console.error(`The keeper task was not made (${kr.err || kr.out}); the dashboard task is installed and starts again by itself.`);
      const started = await run('schtasks', schtasksArgs.run());
      if (!started.ok) {
        console.error(`The task is installed but did not start now: ${started.err || started.out}`);
        return 1;
      }
      if (!(await answers(run, deps, b, `Scheduled task "${TASK}" installed: the dashboard starts at every logon.`))) return 1;
      console.log(`Log: ${logFile()}. See it with: ${APP_NAME} service status`);
      return 0;
    }
    case 'restart': {
      const q = await run('schtasks', schtasksArgs.query());
      if (!q.ok) {
        console.error(`The service is not installed. Install it with: ${APP_NAME} service install`);
        return 3;
      }
      const b = await lookBefore(run, deps);
      if (insideOld(b, deps)) return 1;
      await run('schtasks', schtasksArgs.end());
      if (!(await endOld(run, deps))) return 1;
      if (!(await portFreed(b, run, deps, null))) {
        console.error(`Nothing was started. ${AGAIN}`);
        return 1;
      }
      const started = await run('schtasks', schtasksArgs.run());
      if (!started.ok) {
        console.error(`The task did not start: ${started.err || started.out}`);
        return 1;
      }
      if (!(await answers(run, deps, b, 'The dashboard started again.'))) return 1;
      return 0;
    }
    case 'start': {
      const q = await run('schtasks', schtasksArgs.query());
      if (!q.ok) {
        console.error(`The service is not installed. Install it with: ${APP_NAME} service install`);
        return 3;
      }
      const started = await run('schtasks', schtasksArgs.run());
      if (!started.ok) {
        console.error(`The task did not start: ${started.err || started.out}`);
        return 1;
      }
      console.log('The dashboard task was started.');
      return 0;
    }
    case 'stop': {
      const q = await run('schtasks', schtasksArgs.query());
      if (!q.ok) {
        console.error(`The service is not installed. Install it with: ${APP_NAME} service install`);
        return 3;
      }
      // The task's script starts the dashboard again after any exit unless the stop marker is there (index.mjs writes it
      // before this runs), so the task is ended first, then the dashboard.
      await run('schtasks', schtasksArgs.end());
      if (!(await endOld(run, deps))) return 1;
      console.log(`The dashboard was stopped. It stays stopped until: ${APP_NAME} service start`);
      return 0;
    }
    // Hidden: the scripts are read at every start; nothing to load.
    case 'reload':
      return 0;
    case 'uninstall': {
      await run('schtasks', schtasksArgs.end());
      if (!(await endOld(run, deps))) {
        console.error(`Nothing was removed. ${AGAIN}`);
        return 1;
      }
      await run('schtasks', schtasksArgs.removeKeeper());
      fs.rmSync(keepScriptFile(), { force: true });
      const r = await run('schtasks', schtasksArgs.remove());
      fs.rmSync(scriptFile(), { force: true });
      fs.rmSync(launcherFile(), { force: true });
      console.log(r.ok ? `Scheduled task "${TASK}" removed.` : 'The service was not installed.');
      return 0;
    }
    case 'status': {
      const r = await run('schtasks', schtasksArgs.query());
      console.log(statusText(r));
      return r.ok ? 0 : 3;
    }
    default:
      console.error(`usage: ${APP_NAME} service install | uninstall | status | start | stop | restart`);
      return 2;
  }
}

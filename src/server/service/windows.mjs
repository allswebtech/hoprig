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

export const TASK = APP_NAME;
// The keeper's task: `hoprig keep` every minute (src/keeper/keep.mjs).
export const KEEP_TASK = `${APP_NAME}-keeper`;

// The native path module (path.win32 on Windows): on another system a test's state folder is a POSIX path, and
// path.win32 would make a relative name of it in the working folder.
export const serviceDir = () => path.join(stateDir(), 'service');
export const scriptFile = () => path.join(serviceDir(), 'dashboard-service.ps1');
export const logFile = () => path.join(stateDir(), 'dashboard.log');
export const keepScriptFile = () => path.join(serviceDir(), 'keeper-service.ps1');
export const LAUNCHER = 'start-hidden.js';
export const launcherFile = () => path.join(serviceDir(), LAUNCHER);

/**
 * A PowerShell single-quoted string: only a quote needs doubling. PowerShell takes the typographic quotes
 * U+2018 to U+201B as single quotes too (about_Quoting_Rules), so a folder named Bob’s would end the string early.
 */
export const psQuote = (s) => `'${String(s).replace(/['‘-‛]/g, '$&$&')}'`;

/**
 * In the loop of the startup script: was the task ended? `schtasks /End` ends the program the task started; under the
 * hidden start that is wscript.exe, and this script would go on and start the old dashboard again beside a new one.
 * So the loop ends when the process that started this script is gone, or its number belongs to a later process now.
 * When that cannot be told (a parent of another account, as the Task Scheduler service is under the plain start, or no
 * answer from WMI) the loop goes on as before. WMI through [wmi] (System.Management): no module to load.
 */
export const LAUNCHER_GONE = [
  `  $up = $null; try { $up = [int]([wmi]"Win32_Process.Handle='$PID'").ParentProcessId } catch {}`,
  '  if ($up) { try { if ((Get-Process -Id $up -ErrorAction Stop).StartTime -gt (Get-Process -Id $PID).StartTime) { break } } catch [Microsoft.PowerShell.Commands.ProcessCommandException] { break } catch {} }',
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
    'while ($true) {',
    `  & ${psQuote(node)} ${psQuote(bin)} 'serve' *>> ${psQuote(log)}`,
    '  $code = $LASTEXITCODE',
    `  if (Test-Path -LiteralPath ${psQuote(stopped)}) { break }`,
    ...LAUNCHER_GONE,
    '  Start-Sleep -Seconds 3',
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

/** Windows command-line quoting for one argument that cannot contain a double quote (a path). */
const cmdArg = (s) => (/[\s"]/.test(s) ? `"${s}"` : s);

const PS_ARGS = ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File'];

/** The PowerShell arguments the task runs: the plain start's, and what the launcher hands PowerShell. */
export const taskArguments = (script = scriptFile()) => [...PS_ARGS, cmdArg(script)].join(' ');

/**
 * The launcher (start-hidden.js). JScript: Microsoft's VBScript deprecation covers vbscript.dll only. Plain ASCII with
 * no BOM, which Windows Script Host reads as it is. Given the name of a script beside it, it starts that script's
 * PowerShell with the task's arguments and its window hidden (WshShell.Run style 0), waits for it and quits with its
 * exit code. WshShell.Run expands %NAME% in its command line, so in a folder with a % in its path the script is named
 * relative to the launcher's folder (made the current folder) instead. With no argument it writes "ready": the check
 * that it runs on this computer, through cscript.exe.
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
    `WScript.Quit(sh.Run('powershell.exe ${PS_ARGS.join(' ')} ' + file, 0, true));`,
    '',
  ].join('\r\n');
}

/** The launcher's arguments for one script: batch mode (never a dialog), JScript whatever .js opens with, the launcher beside the script. */
export const hiddenArguments = (script = scriptFile()) =>
  ['//B', '//E:JScript', '//Nologo', cmdArg(path.win32.join(path.win32.dirname(script), LAUNCHER)), path.win32.basename(script)].join(' ');

/** The task's program and arguments: through the launcher (hidden), or PowerShell started by the task itself (plain). */
export const taskAction = (script, hidden = true) =>
  hidden ? { command: 'wscript.exe', args: hiddenArguments(script) } : { command: 'powershell.exe', args: taskArguments(script) };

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

const run = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: (stdout || '').trim(), err: (stderr || (err && err.message) || '').trim() }),
    );
  });

const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

/**
 * Whether the hidden start works on this computer: Windows' own wscript.exe is there and the launcher runs under
 * Windows Script Host (cscript.exe, same engine and settings; a policy can turn it off). → { ok } or { ok: false, why }.
 */
export async function canStartHidden({ run: runner = run, exists = fs.existsSync, env = process.env, launcher = launcherFile() } = {}) {
  const sys32 = path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32');
  if (!exists(path.win32.join(sys32, 'wscript.exe'))) return { ok: false, why: 'wscript.exe is not on this computer' };
  const r = await runner(path.win32.join(sys32, 'cscript.exe'), ['//Nologo', '//E:JScript', launcher]);
  if (r.ok && r.out === 'ready') return { ok: true };
  const said = String(r.err || r.out || 'no answer').split(/\r?\n/).find((l) => l.trim()) || 'no answer';
  return { ok: false, why: `Windows Script Host did not run the launcher (${said.trim().slice(0, 200)})` };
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

/** Which start of `script` a registered task's actions are: 'hidden', 'plain' (as an older Hoprig wrote it), or null (not ours). */
export function startKind(task, script) {
  const exec = Array.isArray(task?.exec) ? task.exec : [];
  if (exec.length !== 1) return null;
  const low = (s) => String(s || '').trim().toLowerCase();
  for (const hidden of [true, false]) {
    const want = taskAction(script, hidden);
    if (low(path.win32.basename(String(exec[0].path || ''))) === want.command && low(exec[0].args) === low(want.args)) return hidden ? 'hidden' : 'plain';
  }
  return null;
}

/**
 * At a start of the dashboard (after an update too): this user's two tasks, when they still start the way an older
 * version wrote them, are registered again with the start this computer can do: hidden where Windows Script Host runs,
 * else plain (also back to plain when a policy turned it off since). A task changed by hand (another program, other
 * arguments) or turned off is left as it is. `log(line)` gets what was done; → the names of the tasks written again.
 */
export async function refreshTasks({ run: runner = run, log = () => {}, probe = null, me = null, exists } = {}) {
  const r = await runner('powershell.exe', psArgs(tasksScript()));
  let have = null;
  try {
    have = r.ok ? JSON.parse(r.out) : null;
  } catch {
    /* no answer: nothing is changed */
  }
  if (!have || typeof have !== 'object') return [];
  const ours = [
    { name: KEEP_TASK, script: keepScriptFile(), make: keepTaskXml, create: schtasksArgs.createKeeper, file: 'keeper-task.xml' },
    { name: TASK, script: scriptFile(), make: taskXml, create: schtasksArgs.create, file: 'task.xml' },
  ].filter((t) => have[t.name] && have[t.name].enabled !== false && startKind(have[t.name], t.script));
  if (!ours.length) return [];
  const can = probe || (await canStartHidden({ run: runner, ...(exists ? { exists } : {}) }));
  const want = can.ok ? 'hidden' : 'plain';
  if (!can.ok) log(plainWords(can.why));
  const todo = ours.filter((t) => startKind(have[t.name], t.script) !== want);
  if (!todo.length) return [];
  const who = me || (await whoAmI(runner));
  if (!who) {
    log('The background tasks were not written again: Windows did not say which account this is (whoami /user).');
    return [];
  }
  const done = [];
  fs.mkdirSync(serviceDir(), { recursive: true });
  for (const t of todo) {
    const file = path.join(serviceDir(), t.file);
    fs.writeFileSync(file, utf16(t.make({ user: who.sid, hidden: can.ok })));
    const c = await runner('schtasks', t.create(file));
    fs.rmSync(file, { force: true });
    if (c.ok) {
      done.push(t.name);
      log(`wrote the task ${t.name} again: ${can.ok ? 'it starts without a console window' : 'it starts PowerShell itself'}`);
    } else log(`The task ${t.name} was not written again (${c.err || c.out}); it starts as before.`);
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

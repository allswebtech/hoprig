// The program and arguments of the two Windows scheduled tasks (service/windows.mjs), and the one change Hoprig makes to
// a task it finds registered: its Exec action swapped, nothing else of the task touched. A module of its own, with no
// import of the service or the keeper, so the keeper's rollback (src/keeper/keep.mjs) can put the plain start back
// before it puts an older version back.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../../paths.mjs';
import { APP_NAME } from '../brand.mjs';

export const TASK = APP_NAME;
// The keeper's task: `hoprig keep` every minute (src/keeper/keep.mjs).
export const KEEP_TASK = `${APP_NAME}-keeper`;

// The native path module (path.win32 on Windows): on another system a test's state folder is a POSIX path, and
// path.win32 would make a relative name of it in the working folder.
export const serviceDir = () => path.join(stateDir(), 'service');
export const scriptFile = () => path.join(serviceDir(), 'dashboard-service.ps1');
export const keepScriptFile = () => path.join(serviceDir(), 'keeper-service.ps1');
export const LAUNCHER = 'start-hidden.js';
export const launcherFile = () => path.join(serviceDir(), LAUNCHER);
// The word the launcher hands the script after its name: the dashboard script's loop guard runs only then.
export const HIDDEN_WORD = 'hidden';

/**
 * A PowerShell single-quoted string: only a quote needs doubling. PowerShell takes the typographic quotes
 * U+2018 to U+201B as single quotes too (about_Quoting_Rules), so a folder named Bob’s would end the string early.
 */
export const psQuote = (s) => `'${String(s).replace(/['‘-‛]/g, '$&$&')}'`;

/** Windows command-line quoting for one argument that cannot contain a double quote (a path). */
export const cmdArg = (s) => (/[\s"]/.test(s) ? `"${s}"` : s);

export const PS_ARGS = ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File'];

/** The PowerShell arguments the task runs: the plain start's, and what the launcher hands PowerShell (before its word). */
export const taskArguments = (script = scriptFile()) => [...PS_ARGS, cmdArg(script)].join(' ');

/** The launcher's arguments for one script: batch mode (never a dialog), JScript whatever .js opens with, the launcher beside the script. */
export const hiddenArguments = (script = scriptFile()) =>
  ['//B', '//E:JScript', '//Nologo', cmdArg(path.win32.join(path.win32.dirname(script), LAUNCHER)), path.win32.basename(script)].join(' ');

/** The task's program and arguments: through the launcher (hidden), or PowerShell started by the task itself (plain). */
export const taskAction = (script, hidden = true) =>
  hidden ? { command: 'wscript.exe', args: hiddenArguments(script) } : { command: 'powershell.exe', args: taskArguments(script) };

const low = (s) => String(s || '').trim().toLowerCase();

/** Which start of `script` a registered task's actions are: 'hidden', 'plain' (as an older Hoprig wrote it), or null (not ours). */
export function startKind(task, script) {
  const exec = Array.isArray(task?.exec) ? task.exec : [];
  if (exec.length !== 1) return null;
  for (const hidden of [true, false]) {
    const want = taskAction(script, hidden);
    if (low(path.win32.basename(String(exec[0].path || ''))) === want.command && low(exec[0].args) === low(want.args)) return hidden ? 'hidden' : 'plain';
  }
  return null;
}

/** The product's two tasks and their scripts. */
export const ourTasks = () => [
  { name: KEEP_TASK, script: keepScriptFile() },
  { name: TASK, script: scriptFile() },
];

export const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

/**
 * The swap, through Task Scheduler's own COM object (no module, no administrator): for each `{ name, from, to }` the
 * registered task's definition is read, and only when it has exactly one action, an Exec of `from` (program by its file
 * name and arguments, case and outer spaces aside), that action's Path and Arguments become `to`'s and the same
 * definition is registered again (TASK_UPDATE, its own principal and logon type). Triggers, conditions, settings, the
 * account, the working folder and any change made by hand stay as they are. One line per task: `<name> done`,
 * `<name> other` (not that action now), `<name> absent`, `<name> failed <why>`; nothing at all when Task Scheduler does
 * not answer. A task that runs is not ended: the new action counts from its next start.
 */
export function swapScript(entries) {
  const row = (e) => `@(${[e.name, e.from.command, low(e.from.args), e.to.command, e.to.args].map(psQuote).join(', ')})`;
  return `$ErrorActionPreference = 'Stop'
$s = New-Object -ComObject Schedule.Service
try { $s.Connect() } catch { exit 3 }
$f = $s.GetFolder('\\')
foreach ($w in @(${entries.map(row).join(', ')}, $null)) {
  if ($null -eq $w) { continue }
  $t = $null; try { $t = $f.GetTask($w[0]) } catch {}
  if (-not $t) { [Console]::Out.WriteLine($w[0] + ' absent'); continue }
  $d = $t.Definition; $e = @(); foreach ($a in $d.Actions) { if ($a.Type -eq 0) { $e += $a } }
  if ($d.Actions.Count -ne 1 -or $e.Count -ne 1 -or ([IO.Path]::GetFileName([string]$e[0].Path)).ToLowerInvariant() -ne $w[1] -or ([string]$e[0].Arguments).Trim().ToLowerInvariant() -ne $w[2]) { [Console]::Out.WriteLine($w[0] + ' other'); continue }
  $e[0].Path = $w[3]; $e[0].Arguments = $w[4]
  try { [void]$f.RegisterTaskDefinition($w[0], $d, 4, $null, $null, $d.Principal.LogonType); [Console]::Out.WriteLine($w[0] + ' done') }
  catch { [Console]::Out.WriteLine($w[0] + ' failed ' + ($_.Exception.Message -replace '[^\\x20-\\x7e]', ' ').Trim()) }
}
`;
}

/** The swap's answer → { <name>: 'done' | 'other' | 'absent' | 'failed <why>' }, or null when nothing came back. */
export function parseSwap(out, entries) {
  const names = new Set(entries.map((e) => e.name));
  const got = {};
  for (const line of String(out || '').split(/\r?\n/)) {
    const m = /^(\S+) (done|other|absent|failed)(?: (.*))?$/.exec(line.trim());
    if (m && names.has(m[1])) got[m[1]] = m[2] === 'failed' ? `failed ${(m[3] || '').slice(0, 200)}`.trim() : m[2];
  }
  return Object.keys(got).length ? got : null;
}

const runSync = (cmd, args, timeout) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }) };
  } catch (e) {
    return { ok: false, out: String(e?.stdout || '') };
  }
};

/**
 * Before an older version is put back (the keeper's rollBack, src/keeper/keep.mjs): the tasks that start through the
 * launcher get the plain start again, because the older version's dashboard script may have no loop guard (`schtasks
 * /End` would then end only wscript.exe, and its loop would start a second dashboard beside the next one). A version
 * that knows the hidden start writes it again at its next start, after its own check. Only where the launcher was ever
 * written (else no task can start through it). Synchronous, one PowerShell call of at most `timeout` ms.
 * → the swap's answer, or null when nothing was asked or nothing came back.
 */
export function plainBack({ run = runSync, exists = fs.existsSync, launcher = launcherFile(), timeout = 30_000 } = {}) {
  if (!exists(launcher)) return null;
  const entries = ourTasks().map((t) => ({ name: t.name, from: taskAction(t.script, true), to: taskAction(t.script, false) }));
  const r = run('powershell.exe', psArgs(swapScript(entries)), timeout);
  return parseSwap(r.out, entries);
}

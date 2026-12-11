// What the owner forgot or what failed quietly, as Health lines that show only while it is so:
//
//   - a user unit of systemd that failed (a service, or the service a timer starts): its name, since when, its exit
//     code and, for 127, the program that is missing. Linux only; nothing on other systems.
//   - a coding session that has waited for a turn for more than 2 days: "idle for N days", ended on its own page.
//
// `run(argv)` answers like system.mjs capture ({ ok, stdout }); tests pass a stand-in, never the real systemctl.
import fs from 'node:fs';
import path from 'node:path';
import { runsDir, tilde } from '../paths.mjs';

const result = (id, label, status, detail, fix = '', where = null) => ({ id, label, status, detail, fix, ...(where ? { where } : {}) });
const UNIT = /^[A-Za-z0-9@._:\\-]{1,200}$/;
export const IDLE_MS = 2 * 24 * 3600_000;
const DAY = 24 * 3600_000;

/** `systemctl show` lines (key=value) as an object. */
const props = (text) => Object.fromEntries(String(text || '').split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]).filter(([k]) => k));

/** "@1796653220" or a date line → ms, or null. */
function when(v) {
  const s = String(v || '').trim();
  if (/^@\d+$/.test(s)) return Number(s.slice(1)) * 1000;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

/** The program of an ExecStart line ("{ path=/x/y ; argv[]=... }"), or null. */
const programOf = (exec) => /path=([^ ;]+)/.exec(String(exec || ''))?.[1] || null;

/** The user manager's failed units: [{ unit, since, code, missing }] (empty off Linux or without systemd). */
export async function failedUnits({ platform = process.platform, run, exists = fs.existsSync, env = process.env } = {}) {
  if (platform !== 'linux' || typeof run !== 'function') return [];
  // Only where a user manager answers: its socket in the runtime folder (none over a plain su, in a container, or in
  // a test's own environment): systemctl is not even started otherwise.
  if (!env.XDG_RUNTIME_DIR || !exists(`${env.XDG_RUNTIME_DIR}/systemd/private`)) return [];
  const r = await run(['systemctl', '--user', 'list-units', '--failed', '--all', '--plain', '--no-legend', '--no-pager']);
  if (!r || !r.ok) return [];
  const units = String(r.stdout).split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((u) => u && UNIT.test(u)).slice(0, 20);
  const out = [];
  for (const unit of units) {
    const s = await run(['systemctl', '--user', 'show', unit, '--timestamp=unix', '-p', 'Result,ExecMainStatus,StateChangeTimestamp,InactiveEnterTimestamp,ExecStart']);
    const p = s && s.ok ? props(s.stdout) : {};
    const code = /^\d+$/.test(p.ExecMainStatus || '') ? Number(p.ExecMainStatus) : null;
    const prog = code === 127 ? programOf(p.ExecStart) : null;
    out.push({ unit, since: when(p.StateChangeTimestamp) ?? when(p.InactiveEnterTimestamp), code, result: p.Result || null, missing: prog && !exists(prog) ? prog : null });
  }
  return out;
}

const dateOf = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

/** Health's lines for failed units: one per unit, none when nothing failed. */
export function unitChecks(units) {
  return (units || []).map((u) => result(`unit:${u.unit}`, `Background job ${u.unit}`, 'warn',
    [`failed${u.since ? ` since ${dateOf(u.since)} UTC` : ''}`, u.code != null ? `exit code ${u.code}` : u.result ? `result ${u.result}` : null, u.missing ? `the program ${tilde(u.missing)} is missing` : u.code === 127 ? 'a program it runs is missing' : null].filter(Boolean).join(', '),
    `systemctl --user status ${u.unit}   (fix it or remove it, then: systemctl --user reset-failed ${u.unit})`));
}

/**
 * Coding sessions that wait for a turn for more than 2 days: [{ name, profile, days }]. `runs`: listRuns()'s
 * records (status, stopAt, statusAt, cwd, profile).
 */
export function idleSessions(runs, now = Date.now()) {
  return (runs || []).filter((r) => r && r.kind !== 'chat' && r.status !== 'ended' && r.status !== 'working' && r.status !== 'starting').map((r) => {
    const at = [r.stopAt, r.statusAt].map(Number).filter(Number.isFinite).sort((a, b) => b - a)[0];
    return at != null && now - at > IDLE_MS ? { name: String(r.cwd || '').split(/[\\/]/).filter(Boolean).pop() || 'session', profile: r.profile || null, days: Math.floor((now - at) / DAY), run: r.runId || null } : null;
  }).filter(Boolean);
}

/** Health's line per idle session: shown only while one exists; ended on its own page (Sessions). */
export function idleChecks(list) {
  return (list || []).map((s) => result(`idle:${s.run || s.name}`, `Session in ${s.name}`, 'warn', `idle for ${s.days} days${s.profile ? ` (${s.profile})` : ''}: no turn since; it still holds memory`, 'Open it on Sessions: go on with it, or End it there', 'Sessions'));
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * The run records whose process still runs, read and nothing else: listRuns (runs.mjs) also removes the records of
 * ended processes, and the doctor's look changes nothing. `chats`: also the App chats' records.
 */
export function readRuns({ chats = false, dir = runsDir(), isAlive = alive } = {}) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    if (!f.endsWith('.json')) continue;
    let run;
    try {
      run = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    if (!run || typeof run !== 'object' || !Number.isInteger(run.pid) || run.pid <= 0 || !isAlive(run.pid)) continue;
    if (run.kind === 'chat' && !chats) continue;
    out.push({ ...run, runId: f.slice(0, -'.json'.length) });
  }
  return out.sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0));
}

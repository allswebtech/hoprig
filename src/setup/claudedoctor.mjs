// What Claude Code's own `claude doctor` says about its installation, and who updates Claude Code. Hoprig only reads
// and shows: Claude Code's own /doctor fixes its installation with the person, and two fixers would fight (Claude
// Code's /doctor trims files Hoprig rightly never rewrites once they are edited).
//
// `claude doctor` runs with the home folder as its working folder (it reads the settings of its working folder, and
// the home's need no trust prompt), with no input, for at most 20 s. Its answer is kept 10 minutes in this process,
// so the doctor's look after its fixes does not ask again. `--offline` skips it: it asks Anthropic's servers itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withNativeBin } from '../claudebin.mjs';
import { cleanEnv, resolveClaude } from '../claudecode.mjs';
import { claudeDir } from '../paths.mjs';
import { capture } from './system.mjs';

export const LIMIT_MS = 20_000;
export const KEEP_MS = 10 * 60_000;
export const CLEAN = 'No installation issues found.';
export const DOCTOR_LINE = 'claude   (then type /doctor)';

/**
 * `claude doctor`'s text → { clean, issues: [{ text, fix }], updater: 'on' | 'off' | null }. `clean` is null when the
 * text is not one we know (an older or newer Claude Code): then nothing is claimed.
 */
export function parseClaudeDoctor(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const auto = lines.map((l) => /^Auto-updates:\s*(\S+)/.exec(l.trim())).find(Boolean);
  const updater = auto ? (/^enabled/i.test(auto[1]) ? 'on' : /^disabled/i.test(auto[1]) ? 'off' : null) : null;
  if (lines.some((l) => l.trim() === CLEAN)) return { clean: true, issues: [], updater };
  const head = lines.findIndex((l) => /^\d+ (warnings?|issues?|errors?|problems?) found\b/i.test(l.trim()));
  if (head < 0) return { clean: null, issues: [], updater };
  const issues = [];
  for (const l of lines.slice(head + 1)) {
    if (!l.trim()) break;
    const item = /^\s*-\s+(.*)$/.exec(l);
    const fix = /^\s+Fix:\s*(.*)$/.exec(l);
    if (item) issues.push({ text: item[1].trim(), fix: '' });
    else if (fix && issues.length) issues[issues.length - 1].fix = fix[1].trim();
  }
  return { clean: issues.length ? false : null, issues, updater };
}

const kept = new Map(); // program → { at, answer }
export const forgetClaudeDoctor = () => kept.clear();

/**
 * Run `claude doctor` once (or take the answer kept for 10 minutes): { ran, clean, issues, updater, why }. `run` and
 * `now` are for tests; `bin` is the program to ask (default: the one Hoprig starts).
 */
export async function claudeDoctor({ env = process.env, home = env.HOME || os.homedir(), bin = null, run = capture, now = Date.now, limitMs = LIMIT_MS } = {}) {
  const found = bin ? { path: bin } : resolveClaude({ env });
  if (!found) return { ran: false, clean: null, issues: [], updater: null, why: 'Claude Code is not installed' };
  const k = kept.get(found.path);
  if (k && now() - k.at < KEEP_MS) return k.answer;
  const started = now();
  // It asks npm for its global folder (npm --global config get prefix), and npm writes a debug log of that into
  // ~/.npm/_logs on every run: logs-max 0 keeps the look from writing anything. Its PATH is the one every Claude Code
  // session Hoprig starts gets (claudebin.mjs withNativeBin): under a service whose PATH lacks ~/.local/bin it would
  // say "Native installation exists but ~/.local/bin is not in your PATH", which no session here sees.
  const r = await run([found.path, 'doctor'], { env: { ...withNativeBin(cleanEnv(env)), npm_config_logs_max: '0' }, cwd: home, timeout: limitMs, input: '' });
  const took = now() - started;
  let answer;
  if (!r.ok && took >= limitMs) answer = { ran: false, clean: null, issues: [], updater: null, why: `it gave no answer within ${Math.round(limitMs / 1000)} s` };
  else if (!r.ok && r.code === null) answer = { ran: false, clean: null, issues: [], updater: null, why: `it could not be started${r.error ? ` (${r.error})` : ''}` };
  else answer = { ran: true, ...parseClaudeDoctor(`${r.stdout}\n${r.stderr || ''}`), why: null };
  kept.set(found.path, { at: now(), answer });
  return answer;
}

/** The doctor's line for `claude doctor`'s answer, or null when nothing is to be said. */
export function claudeDoctorCheck(a) {
  if (!a) return null;
  const base = { id: 'claude-doctor', label: 'Claude Code checkup', product: 'claude' };
  if (!a.ran) return { ...base, status: 'info', detail: `claude doctor was not read: ${a.why}`, fix: '', repair: { id: 'claude-doctor', class: 'info', when: null } };
  if (a.clean === true) return { ...base, status: 'ok', detail: 'claude doctor: no installation issues', fix: '', repair: null };
  if (a.clean === null) return { ...base, status: 'info', detail: 'claude doctor answered in words this Hoprig does not know', fix: DOCTOR_LINE, repair: { id: 'claude-doctor', class: 'info', when: null } };
  const n = a.issues.length;
  return {
    ...base,
    status: 'warn',
    detail: `claude doctor found ${n} installation issue${n === 1 ? '' : 's'}: ${a.issues.map((i) => i.text).join('; ')}. Claude Code's own /doctor fixes these with you`,
    fix: DOCTOR_LINE,
    issues: a.issues.slice(0, 10),
    // One press: a new terminal with `claude`, where /doctor runs. Hoprig never fixes Claude Code's installation itself.
    repair: { id: 'claude-doctor', class: 'owner', when: null },
  };
}

const truthy = (v) => v !== undefined && v !== null && v !== '' && v !== '0' && String(v).toLowerCase() !== 'false';
const readJsonFile = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * Does Claude Code update itself here? Yes unless DISABLE_AUTOUPDATER is set (in the environment Hoprig starts it with,
 * or in the "env" of ~/.claude/settings.json) or "autoUpdates" is false there or in ~/.claude.json
 * (https://code.claude.com/docs/en/setup, "Disable auto-updates"). The one rule of the doctor (ownUpdaterOff) and of
 * the update plan (automation/updateitems.mjs): Hoprig is its updater only when it does not.
 */
export function claudeUpdatesItself({ env = process.env, dir = claudeDir(), home = path.dirname(claudeDir()) } = {}) {
  if (truthy(env.DISABLE_AUTOUPDATER)) return false;
  const s = readJsonFile(path.join(dir, 'settings.json')) || {};
  if (s.env && typeof s.env === 'object' && truthy(s.env.DISABLE_AUTOUPDATER)) return false;
  if (s.autoUpdates === false) return false;
  const g = readJsonFile(path.join(home, '.claude.json')) || {};
  return g.autoUpdates !== false;
}

/** Claude Code's own updater is off (claudeUpdatesItself), unless what `claude doctor` said (`said`) tells. */
export function ownUpdaterOff({ env = process.env, dir = claudeDir(), home = path.dirname(dir), said = null } = {}) {
  if (said === 'off') return true;
  if (said === 'on') return false;
  return !claudeUpdatesItself({ env, dir, home });
}

/**
 * Who updates Claude Code: nobody (its own updater off and Hoprig's Automatic off for it: asks once to turn Hoprig's
 * on), both (a rule: Hoprig leaves it to its own updater), or one of them (nothing to say). `hoprigAuto`: Hoprig's
 * Automatic is on for Claude Code (updates.mjs modeOf).
 */
export function updaterCheck({ installed, ownOff, hoprigAuto }) {
  if (!installed) return null;
  const base = { id: 'claude-updater', label: 'Claude Code updates', product: 'claude' };
  if (ownOff && !hoprigAuto) {
    return { ...base, status: 'warn', detail: 'nobody updates it: its own updater is off (DISABLE_AUTOUPDATER) and Hoprig\'s Automatic is off for it', fix: 'Settings → Version and updates: Automatic for Claude Code', repair: { id: 'claude-updates-on', class: 'ask', when: 'now' } };
  }
  if (!ownOff && hoprigAuto) {
    return { ...base, status: 'info', detail: 'it updates itself; Hoprig leaves it to its own updater and does not install it too', fix: '', repair: { id: 'claude-updater-rule', class: 'info', when: null } };
  }
  return { ...base, status: 'ok', detail: ownOff ? 'Hoprig updates it at quiet moments' : 'it updates itself', fix: '', repair: null };
}

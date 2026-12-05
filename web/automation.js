// The automations (src/automation): things the dashboard does by itself, by fixed rules, without AI. There is no page of
// their own any more (fewer pages): their parts live where a person looks for them.
//   Schedules  Work → Schedules (#/work/schedules, web/workschedules.js): the list, "Add schedule" (this file's form,
//              a sentence that says what will happen), and the queue below it
//   Rules      Settings → While you are away (#/settings/automations, below): one switch per automation; "Pause all
//              automations", rarely used, under Advanced. The schedules' own two settings are on top of Work → Schedules.
//   Activity   Work → Activity (#/work/activity): what the automations did, under the runs of the tasks
// The same file brings the session view's "Queue" button and the "3 queued" badge on Home's session cards.
import { icon } from './icons.js';
import { TOOL_NAMES, add, ago, api, askChanged, at, btn, chooseSheet, confirmSheet, fill, h, isCodingCard, link, machine, needsYouFirst, openSheet, press, servesTool, stateOf, tildePath, toast } from './lib.js';

import { chatTools } from './chat/start.js';
import { registerCardBadge, registerSessionAction, registerSettingsPage } from './registry.js';
import { emptyState, errorBox, fold, groupHead, panel, savedMark, toggle } from './shell.js';
import { store } from './store.js';
import { accountLabel, providerLine } from './providerword.js';
import './addons.js';
import { askedStop } from './workdo.js';
import { runSheet } from './workhistory.js';
import { KINDS } from './kinds.js';
import { money } from './chat/words.js';
import { modelPicker } from './modelpicker.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const folderName = (dir) => String(dir || '').split(/[\\/]/).filter(Boolean).pop() || dir || '';

// ---------- words (exported for the tests) ----------

export const nth = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** "Every day at 08:30", "Weekdays at 18:00", "Mon, Wed at 09:00", "Once, Sat 15 Nov at 10:00". */
export function whenText(w) {
  if (w.kind === 'daily') return `Every day at ${w.time}`;
  if (w.kind === 'weekly') {
    const d = [...w.days].sort().join(',');
    if (d === '1,2,3,4,5') return `Weekdays at ${w.time}`;
    if (d === '0,6') return `Weekends at ${w.time}`;
    if (d === '0,1,2,3,4,5,6') return `Every day at ${w.time}`;
    if (w.days.length === 1) return `Every ${DAY_NAMES[w.days[0]]} at ${w.time}`;
    return `${[...w.days].sort().map((x) => DAYS[x]).join(', ')} at ${w.time}`;
  }
  if (w.kind === 'monthly') return `Every month on the ${nth(w.day)}${w.day > 28 ? ' (or its last day)' : ''} at ${w.time}`;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(w.date || '') ? new Date(`${w.date}T00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : 'a day to pick';
  return `Once, ${date} at ${w.time}`;
}

/**
 * "start a session in the App in api-server on Auto mode" / "send a message to data-pipeline". `accountLabel(name)`
 * gives a provider's display name, `sessionLabel(name)` a session's (one in the App is "chat:<id>": its title).
 * o.named: the computer offers more than one coding tool, so the sentence names Claude Code too ("start Claude Code in
 * the Terminal").
 */
export function whatText(a, accountLabel = (n) => n, sessionLabel = (n) => (n.startsWith('chat:') ? 'a session in the App' : n), o = {}) {
  if (a.type === 'alone') {
    const where = `${a.project || 'a project'}${a.folder ? `/${a.folder}` : ''}`;
    return `let the AI work by itself in ${where} in a separate copy, so your project is not changed until you accept, for at most ${a.minutes || 30} minutes${a.provider ? ` on ${accountLabel(a.provider)}` : ''}${a.model ? ` with ${a.model}` : ''}${a.effort ? ` at ${a.effort} effort` : ''}${a.mode === 'bypassPermissions' ? ', allowed everything without asking' : a.mode === 'acceptEdits' ? ', allowed to edit files in its own copy' : ''}, and ${a.tell === 'always' ? 'tell you every time' : 'tell you only when there is something to report'}`;
  }
  if (a.type === 'start') {
    const where = folderName(a.dir);
    const chat = a.in === 'chat';
    const other = chat && a.tool && a.tool !== 'claude';
    const what = !o.named ? (chat ? 'a session in the App' : 'a session in the Terminal') + (other ? ` with ${TOOL_NAMES[a.tool] || a.tool}` : '')
      : chat ? `a session in the App with ${other ? TOOL_NAMES[a.tool] || a.tool : 'Claude Code'}` : 'Claude Code in the Terminal';
    return `start ${what}${where ? ` in ${where}` : ''}${a.profile ? ` on ${accountLabel(a.profile)}` : ''}`;
  }
  return `send a message to ${a.session ? sessionLabel(a.session) : 'a session'}`;
}

/** The whole schedule as one sentence: "Every day at 08:30, start a session in the Terminal in api-server on Auto mode." */
export const scheduleSentence = (s, accountLabel, sessionLabel, o = {}) => `${whenText(s.when)}, ${whatText(s.action, accountLabel, sessionLabel, o)}.`;

const WHO = { queue: 'Queue', schedules: 'Schedule', restore: 'Reopen after a restart', retry: 'Try again', updates: 'Updates', idle: 'Housekeeping', hub: 'Another dashboard', handsoff: 'Hands-off' };

/**
 * One line of Activity in plain words: { title, sub, problem } — the title says what happened as a sentence, `problem`
 * (or null) what went wrong. `sessionLabel(name)`: a session as a person reads it (one in the App is "chat:<id>": its
 * title, else "a session in the App"; never its id).
 */
export function activityLine(e, sessionLabel = (n) => (n.startsWith('chat:') ? 'a session in the App' : n)) {
  const did = String(e.did || '').trim();
  const title = `${cap(did)}${/[.!?]$/.test(did) ? '' : '.'}`;
  // Lines written before the wording was plain named a setting by its key; said in the page's words instead.
  const o = String(e.outcome || 'ok').replace(/\(not saved in the brain's history: the commitMap switch is off\)/, 'not saved in the AI brain\'s history (Settings → Workspace: "Save a change of the map" is off)');
  const problem = /^failed/.test(o) ? `It did not work${o.slice(6) ? `: ${o.replace(/^failed:?\s*/, '')}` : ''}.`
    : /^gave up/.test(o) ? 'It gave up; open the session to see why.'
      : /^missed/.test(o) ? `Missed: ${o.replace(/^missed:?\s*/, '')}.`
        // A schedule's run that was stopped (a refused step, the time limit): what stopped it, with its fix (WORKREST-4).
        : /^stopped:/.test(o) ? `Stopped: ${o.replace(/^stopped:\s*/, '').replace(/\.?$/, '.')}`
        // A run that ended but had a step refused (src/work/alone.mjs): it needs the owner, never a plain success.
        : /^ok: a step needed an OK and was refused/.test(o) ? `${cap(o.replace(/^ok:\s*/, ''))}: nobody was there to allow it.`
          : /^ok: another branch moved/.test(o) ? `${cap(o.replace(/^ok:\s*/, ''))} while it ran, by the run or by you: if it was not you, look at it.`
            : null;
  const note = problem || o === 'ok' ? null : cap(o.replace(/:\s*/, ': '));
  // A line that names a setting opens its page (`to`): the sentence says where, the link goes there.
  const to = /Settings → Workspace/.test(o) ? { href: '#/settings/workspace', label: 'Open Settings → Workspace' } : null;
  return { title, sub: [WHO[e.automation] || cap(e.automation), e.session ? sessionLabel(String(e.session)) : null, note].filter(Boolean).join(' · '), problem, ...(to ? { to } : {}) };
}

const GAINED = /^The map gained (.+)$/;
const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);

/**
 * Entries one after another as one row: [{ e, n }], `e` the newest (the log is newest first). The same sentence
 * again is one row with how many times (n). Several "The map gained …" of one round (the same outcome, within a
 * minute) are one sentence: "The map gained api-server, docs-site and mobile-app".
 */
export function foldActivity(entries) {
  const out = [];
  const kin = (a, b) => a.automation === b.automation && (a.session || '') === (b.session || '') && a.outcome === b.outcome;
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && kin(last.e, e) && last.e.did === e.did && !last.gained) {
      last.n++;
      continue;
    }
    const g = GAINED.exec(String(e.did || ''));
    const near = last && Math.abs(Date.parse(last.at) - Date.parse(e.time)) <= 60_000;
    if (g && last && last.gained && kin(last.e, e) && near) {
      if (!last.gained.includes(g[1])) last.gained.push(g[1]);
      last.e = { ...last.e, did: `The map gained ${and([...last.gained].reverse())}` };
      last.at = e.time;
      continue;
    }
    out.push({ e, n: 1, ...(g ? { gained: [g[1]], at: e.time } : {}) });
  }
  return out.map(({ e, n }) => ({ e, n }));
}

// ---------- the data of the open computer: kept per computer, so a part draws at once when it was seen before ----------
const cache = new Map(); // computer key → GET /api/automation
const keyOf = () => machine.current || '~';


/** Save automation settings; resolves the new status or throws after saying why. */
async function saveSettings(patch) {
  try {
    await api('/api/automation/settings', patch);
    const st = await api('/api/automation');
    cache.set(keyOf(), st);
    return st;
  } catch (e) {
    toast(`${e.message}. Nothing was changed; try again.`, { kind: 'error', ms: 6000 });
    throw e;
  }
}

const loading = (text = 'Loading…') => h('div.empty.compact.au-loading', h('div.spinner', { 'aria-hidden': 'true' }), h('p', text));

// ---------- Schedules ----------

/**
 * Work → Schedules, by who does the work (web/kinds.js): the head AI automation over the schedules and the tasks an AI
 * does at a time (`aiRows`), the head Automation over the tasks that only repeat in the list (`rows`). `runs`: what
 * each schedule's runs did, by its id ({ last, week }, GET /api/work/schedules).
 */
export function schedulesPart(st, { reload, addSchedule, rows = null, aiRows = null, runs = {}, computers = [] }) {
  // The two settings of the schedules, on top of the list they are about (they were in Settings → While you are away).
  const settings = h('div.card.au-sched-settings',
    toggle('Run schedules', st.settings.schedules.enabled, async (v) => {
      await saveSettings({ schedules: { enabled: v } });
      reload();
    }, 'Off: nothing starts at a set time; on: a schedule and the run time of a task start by themselves at their time.'),
    atOnceRow(st, () => reload()));
  if (!st.schedules.length && !(rows && rows.length) && !(aiRows && aiRows.length)) {
    const example = {
      label: 'Morning dependency check',
      when: { kind: 'weekly', time: '08:30', days: [1, 2, 3, 4, 5] },
      prompt: 'Check for outdated dependencies and write a short summary',
    };
    return [settings, h('div.au-empty',
      emptyState('clock', 'No schedules yet. A schedule lets the AI work by itself, starts a session or sends a message at a set time, for example:'),
      h('p.au-example', '“Weekdays at 08:30, let the AI work by itself in my project and check for outdated dependencies.”'),
      btn('secondary', { icon: 'pencil', label: 'Start from this example', onclick: () => addSchedule(example) }))];
  }
  const list = st.schedules.map((s) => scheduleRow(s, reload, st.timeZone, computers, !!st.settings.paused, st.settings.schedules.lateHours, runs[s.id] || null));
  // One head per kind with its sentence; a kind with no row has no head.
  const group = (id, items) => (items.length ? [groupHead(KINDS[id].name, items.length), h('p.hint.au-kind-line', KINDS[id].sentence), h('div.rows', items)] : null);
  return [
    settings,
    group('job', [...list, ...(aiRows || [])]),
    group('rule', rows || []),
    h('p.hint.au-foot', `Times are this computer's clock${st.timeZone ? ` (${st.timeZone})` : ''}. A run that ends by itself works in a separate copy of the project, so your project is not changed until you accept; a message waits in the session's queue, so it never interrupts a reply. A run missed while the computer was off still runs if it is less than ${st.settings.schedules.lateHours} hours late. A run on another computer that cannot be reached at its time is missed and runs nowhere else; at its time limit a run is stopped and keeps what it did.`),
  ];
}

/**
 * When a schedule runs next, always as a day and the 24-hour clock its rule is written in ("today 18:00",
 * "tomorrow 08:30", "Tue 08:30", "21 Nov 08:30"): one list never mixes "in 7 h 1 min" with "Tue 08:30". The day and
 * the clock are the computer's (`timeZone`, from the server), as its rule sentence is, also when the page is opened
 * from another time zone; without it, the browser's. A time already past (a page left open) says its day too.
 */
export function nextRunText(ms, now = Date.now(), timeZone = undefined) {
  const opts = { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' };
  let zone = timeZone;
  let f;
  try {
    f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: zone });
  } catch {
    zone = undefined; // a zone this browser does not know: its own clock
    f = new Intl.DateTimeFormat('en-US', opts);
  }
  const parts = (t) => Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  const a = parts(ms);
  const dayNo = (p) => Date.UTC(p.year, p.month - 1, p.day) / 86_400_000;
  const days = dayNo(a) - dayNo(parts(now));
  const two = (n) => String(n).padStart(2, '0');
  const name = (o) => new Date(ms).toLocaleDateString([], { ...o, timeZone: zone });
  const day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days > 1 && days < 7 ? name({ weekday: 'short' }) : name({ day: 'numeric', month: 'short' });
  return `${day} ${two(a.hour % 24)}:${two(a.minute)}`; // % 24: an engine that writes midnight as 24
}

/** A slot that was skipped, too late to run: "Missed today 15:30: the computer was off for more than 2 hours". */
export function missedText(ms, lateHours, now = Date.now(), timeZone = undefined) {
  return `Missed ${nextRunText(ms, now, timeZone)}: the computer was off for more than ${lateHours} hour${lateHours === 1 ? '' : 's'}`;
}
/** The schedule's last slot was skipped (nothing ran after it). */
export const wasMissed = (s) => !!(s && s.missedAt && (!s.lastAt || s.missedAt > s.lastAt));

/** The run line of a schedule or a task's run time on this computer while all automations are paused. */
export const PAUSED_RUN = 'Paused: will not run until you resume';

/** How a once schedule's run ended, in the run sheet's words (web/workdo.js): "Ran once and stopped: a step needed your OK". */
export function onceWords(r) {
  if (r.state === 'done') return 'Done: it ran once';
  if (r.state === 'running') return 'Running now';
  if (r.state === 'stopped') return askedStop(r) ? 'Ran once and stopped: a step needed your OK' : 'Ran once and stopped';
  if (r.state === 'limit') return 'Ran once and stopped at a usage limit';
  return 'Ran once and failed';
}

const RUN_STATE = { done: 'Done', failed: 'Failed', stopped: 'Stopped', limit: 'Stopped at a usage limit', running: 'Running now' };
const num = (n) => Number(n).toLocaleString('en');

/**
 * What a schedule works with and for how long, in a few words: "sonnet, low effort · at most 30 min". Without a model:
 * "the provider's default model" (the run passes none, so Claude Code takes the provider's own). A session a schedule
 * starts, or a message it sends, goes on in its session with no time limit.
 */
export function workWords(a) {
  if (a.type !== 'alone') return 'goes on in its session: no time limit';
  return `${[a.model || "the provider's default model", a.effort ? `${a.effort} effort` : null].filter(Boolean).join(', ')} · at most ${a.minutes || 30} min`;
}

/**
 * What a schedule's runs did (src/work/clisched.mjs runsOfSchedule): "Last: Done 2 h ago, 84,000 tokens · 7 days: 5
 * runs, 410,000 tokens ($0.31)". Tokens only where a run reported them, a cost only where it was paid. Null: no run.
 */
export function lastWords(r) {
  if (!r || !r.last) return null;
  const l = r.last;
  const when = l.state === 'running' ? RUN_STATE.running : `${RUN_STATE[l.state] || 'Ended'} ${ago(l.at)}`;
  const use = l.tokens === null ? 'its use not reported' : `${num(l.tokens)} tokens${l.costUsd !== null ? `, ${money(l.costUsd)}` : ''}`;
  const w = r.week;
  const weekUse = !w || w.runs === w.unrecorded ? 'use not reported'
    : `${num(w.tokens)} tokens${w.costUsd !== null ? ` (${money(w.costUsd)})` : ''}${w.unrecorded ? `, ${w.unrecorded} not reported` : ''}`;
  const week = w && w.runs ? ` · 7 days: ${w.runs} run${w.runs === 1 ? '' : 's'}, ${weekUse}` : '';
  return `Last: ${when}, ${use}${week}`;
}

function scheduleRow(s, reload, timeZone, computers = [], paused = false, lateHours = 2, runs = null) {
  const mark = savedMark();
  const line = providerLine((label) => scheduleSentence(s, label));
  // The computer it runs on, by its name, and the time on that computer's own clock where it is another.
  const other = s.computer ? computers.find((c) => c.id === s.computer) : null;
  const on = s.computer && !(other && other.here) ? ` · on ${other ? other.label : 'a computer not linked now'}${!paused && other && other.timeZone && other.timeZone !== timeZone && s.nextAt ? ` (${nextRunText(s.nextAt, Date.now(), other.timeZone)} there)` : ''}` : ' · on this computer';
  // While all automations are paused nothing runs by itself (src/automation/index.mjs tick): no next run is promised.
  // A once schedule that ran by itself: its row says how that run ended, as the run sheet does, never Done for a run
  // that stopped or failed (LOOK-WORKREST-4-ROW). Until its run is read (or when it cannot be) it says only "Ran once".
  const ranAlone = s.enabled && !s.nextAt && s.action.type === 'alone' && !!s.lastAt;
  const state = h('span', !s.enabled ? 'Off' : paused && s.nextAt ? PAUSED_RUN : s.nextAt ? `Next run ${nextRunText(s.nextAt, Date.now(), timeZone)}` : ranAlone ? 'Ran once' : 'Done: it ran once');
  const next = [state, s.action.type === 'alone' ? on : '', ` · ${workWords(s.action)}`];
  const openRun = h('span.au-open-run');
  // The newest run of this schedule (its run file): Open the run on every row that has one.
  const last = runs && runs.last;
  if (last) fill(openRun, btn('small ghost', { icon: 'play', label: 'Open the run', onclick: () => runSheet(last.id, s.label || "A schedule's run") }));
  const lastLine = s.action.type === 'alone' ? lastWords(runs) || (s.lastAt ? null : 'Has not run yet') : null;
  if (ranAlone) {
    api(`/api/work/runs?item=${encodeURIComponent(s.id)}`).then(({ runs }) => {
      const r = runs && runs[0];
      if (!r) return;
      fill(state, onceWords(r));
      fill(openRun, btn('small ghost', { icon: 'play', label: 'Open the run', onclick: () => runSheet(r.id, r.title) }));
    }, () => {});
  }
  const away = s.computer && other && !other.here && other.reachable === false ? `${other.label} is not connected now: at its time this does not run anywhere.` : null;
  const turn = async (e) => {
    const on = e.target.checked;
    try {
      const { id, nextAt, lastAt, missedAt, since, ...rest } = s; // (computer stays in rest)
      await api('/api/automation/schedules', { op: 'change', id, schedule: { ...rest, enabled: on } });
      mark.show(on ? 'On' : 'Off');
      setTimeout(reload, 900);
    } catch (err) {
      e.target.checked = !on;
      toast(`${err.message}. Nothing was changed.`, { kind: 'error', ms: 6000 });
    }
  };
  const remove = async () => {
    if (!(await confirmSheet({ title: 'Remove this schedule?', text: `${s.label ? `${s.label}: ` : ''}${line.textContent} It will not run again.`, ok: 'Remove', danger: true }))) return;
    try {
      await api('/api/automation/schedules', { op: 'delete', id: s.id });
      toast('Schedule removed');
    } catch (e) {
      toast(`${e.message}. The schedule is still there.`, { kind: 'error', ms: 6000 });
    }
    reload();
  };
  return h(`div.row.static.au-sched${s.enabled ? '' : '.off'}`,
    h('span.row-icon', icon('clock')),
    h('div.au-sched-main',
      h('span.row-title', s.label || line, mark),
      s.label ? h('span.au-sentence-line', line) : null,
      h('span.row-sub', next, s.lastAt && !(runs && runs.last) ? ` · last ran ${ago(s.lastAt)}` : ''),
      lastLine ? h('span.row-sub.au-last', lastLine) : null,
      wasMissed(s) ? h('span.wk-waits', icon('alert', { size: 14 }), h('span', missedText(s.missedAt, lateHours, Date.now(), timeZone))) : null,
      away ? h('span.wk-waits', icon('alert', { size: 14 }), h('span', away)) : null,
      h('div.au-sched-actions',
        openRun,
        btn('small ghost', { icon: 'pencil', label: 'Change', onclick: async () => (await scheduleForm(s)) && reload() }),
        btn('small ghost', { icon: 'trash', label: 'Remove', onclick: remove }))),
    h('input.switch', { type: 'checkbox', role: 'switch', checked: s.enabled, 'aria-label': `${s.label || 'This schedule'}: on or off`, onchange: turn }));
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The add / change form. `preset` fills a new one (the example). Resolves true when saved. */
export async function scheduleForm(old, preset = null) {
  const d = store.data || { sessions: [], profiles: [] };
  // The projects to pick from, recent first, as New session lists them; "Another folder" types one.
  const [recent, proj, tools, work, comps, settings] = await Promise.all([
    api('/api/folders/recent').catch(() => ({ folders: [] })),
    api('/api/pcsetup/projects').catch(() => null), // an older computer, or no projects folder
    chatTools(), // the coding tools a chat can run on the open computer (Claude Code alone on most)
    api('/api/work').catch(() => ({ projects: [] })), // the workspace's projects (a run that ends by itself works in one)
    api('/api/work/computers').catch(() => ({ computers: [] })), // this computer and the linked ones
    api('/api/settings').catch(() => ({})), // the efforts this computer offers (sessionChoices)
  ]);
  const efforts = (settings.sessionChoices && Array.isArray(settings.sessionChoices.efforts) && settings.sessionChoices.efforts) || ['low', 'medium', 'high', 'xhigh', 'max'];
  const wsProjects = work.projects || [];
  const computers = comps.computers || [];
  const folders = [...new Set([
    ...recent.folders.map((f) => f.path),
    ...(proj ? [...proj.workspaces.flatMap((w) => w.repos.map((r) => r.dir)), ...proj.repos.map((r) => r.dir)] : []),
  ])];
  // A schedule starts Claude Code in a terminal, or a chat in its coding tool: only the providers that serve that tool.
  const toolOf = (a) => (a.in === 'chat' && a.tool ? a.tool : 'claude');
  const accountsFor = (tool) => (d.profiles || []).filter((p) => servesTool(p, tool)).map((p) => [p.name, p.virtual ? 'Auto mode (the next provider at a limit)' : p.label]);
  // The provider a new schedule names first: the computer's default for that coding tool (src/defaultprovider.mjs:
  // `recommended`, another tool's in `toolDefaults`), else the first that serves it.
  const firstFor = (tool) => {
    const list = accountsFor(tool);
    const rec = tool === 'claude' ? d.recommended : d.toolDefaults && d.toolDefaults[tool] ? d.toolDefaults[tool].recommended : null;
    return (tool === 'claude' ? rec : list.some(([n]) => n === rec) && rec) || (list[0] || [''])[0];
  };
  const firstAccount = firstFor('claude');
  // Where a message can go: the coding sessions in a terminal and the ones open in the App (by their title).
  const targets = (d.sessions || []).filter((x) => isCodingCard(x) || x.kind === 'chat')
    .map((x) => [x.name, x.kind === 'chat' ? `App: ${x.title || x.display || 'New session'}` : x.name]);
  const claudeSessions = targets.map(([n]) => n);
  const sessionLabel = (n) => (targets.find(([x]) => x === n) || [null, n.startsWith('chat:') ? 'a session in the App' : n])[1].replace(/^App: (.*)$/, 'the App session "$1"');
  const tomorrow = ymd(new Date(Date.now() + 86_400_000));
  const aloneOf = (prompt = '') => ({ type: 'alone', project: wsProjects[0] || '', prompt, provider: firstAccount, minutes: 30 });
  const s = old
    ? JSON.parse(JSON.stringify({ label: old.label || '', when: old.when, action: old.action, enabled: old.enabled, ...(old.computer ? { computer: old.computer } : {}) }))
    : {
      label: (preset && preset.label) || '',
      enabled: true,
      when: (preset && preset.when) || { kind: 'daily', time: '09:00' },
      action: wsProjects.length ? aloneOf((preset && preset.prompt) || '') : { type: 'start', in: 'chat', dir: folders[0] || '', profile: firstAccount, prompt: (preset && preset.prompt) || '' },
    };
  return openSheet({ title: old ? 'Change schedule' : 'New schedule', subtitle: 'Read the sentence: that is what will happen.', wide: true }, (close) => {
    const err = h('p.form-error', { role: 'alert' });
    const sentence = h('p.au-sentence', { 'aria-live': 'polite' });
    const paintSentence = () => (sentence.textContent = scheduleSentence(s, accountLabel, sessionLabel, { named: tools.length > 1 }));
    const whenBox = h('div.au-form-part');
    const whatBox = h('div.au-form-part');
    const seg = (label, options, cur, pick) => h('div.segmented', { role: 'radiogroup', 'aria-label': label },
      options.map(([v, t]) => h('button.seg', { type: 'button', role: 'radio', 'aria-checked': String(cur === v), onclick: () => pick(v) }, h('span', t))));
    const paintWhen = () => {
      const w = s.when;
      fill(whenBox,
        seg('How often', [['daily', 'Every day'], ['weekly', 'On some days'], ['monthly', 'Every month'], ['once', 'Once']], w.kind, (k) => {
          s.when = k === 'once' ? { kind: k, time: w.time, date: tomorrow } : k === 'weekly' ? { kind: k, time: w.time, days: [1, 2, 3, 4, 5] } : k === 'monthly' ? { kind: k, time: w.time, day: new Date().getDate() } : { kind: k, time: w.time };
          paintWhen();
          paintSentence();
        }),
        w.kind === 'monthly' ? h('p.hint', 'In a shorter month, a day past its end is its last day (the 31st in April is the 30th).') : null,
        w.kind === 'weekly'
          ? h('div.checks.au-days', { role: 'group', 'aria-label': 'Days' }, DAYS.map((name, i) => h('label.check', h('input', { type: 'checkbox', checked: w.days.includes(i), onchange: (e) => { w.days = e.target.checked ? [...w.days, i].sort() : w.days.filter((x) => x !== i); } }), h('span', name))))
          : null,
        h('div.au-inline-fields',
          w.kind === 'monthly' ? h('label.fieldrow', h('span.field-label', 'On day'), h('input.field.au-num', { type: 'number', min: 1, max: 31, value: w.day, oninput: (e) => (w.day = Number(e.target.value)) })) : null,
          w.kind === 'once' ? h('label.fieldrow', h('span.field-label', 'Day'), h('input.field', { type: 'date', value: w.date, min: ymd(new Date()), oninput: (e) => (w.date = e.target.value) })) : null,
          h('label.fieldrow', h('span.field-label', 'At'), h('input.field', { type: 'time', value: w.time, required: true, oninput: (e) => (w.time = e.target.value) }))));
    };
    // A project from the list, or "Another folder…" with a box to type its path.
    const folderPick = (a) => {
      const other = h('input.field', { value: folders.includes(a.dir) ? '' : tildePath(a.dir), placeholder: '~/projects/my-app', 'aria-label': 'Folder path', autocapitalize: 'off', spellcheck: 'false',
        oninput: (e) => (a.dir = e.target.value.trim()) });
      const typed = !folders.length || (a.dir && !folders.includes(a.dir));
      other.classList.toggle('hidden', !typed);
      const sel = h('select.field', { 'aria-label': 'In the folder', onchange: (e) => {
        const v = e.target.value;
        other.classList.toggle('hidden', v !== '');
        a.dir = v || other.value.trim();
        if (v === '') other.focus();
      } },
      folders.map((f) => h('option', { value: f, selected: f === a.dir }, `${folderName(f)} — ${tildePath(f)}`)),
      h('option', { value: '', selected: typed }, 'Another folder…'));
      return h('div.fieldrow', h('span.field-label', 'In the folder'), sel, other);
    };
    const paintWhat = () => {
      const a = s.action;
      fill(whatBox,
        seg('What it does', [['alone', 'Let the AI work by itself'], ['start', 'Start a session'], ['send', 'Send a message']], a.type, (t) => {
          s.action = t === 'alone' ? aloneOf() : t === 'start' ? { type: 'start', in: 'chat', dir: folders[0] || '', profile: firstAccount, prompt: '' } : { type: 'send', session: claudeSessions[0] || '', text: '' };
          if (t !== 'alone') delete s.computer;
          paintWhat();
          paintSentence();
        }),
        a.type === 'alone' ? aloneFields(a) : a.type === 'start'
          ? [
            h('div.field-label', 'Open as'),
            seg('Open as', [['chat', 'App'], ['terminal', 'Terminal']], a.in === 'chat' ? 'chat' : 'terminal', (v) => {
              if (v === 'chat') a.in = 'chat';
              else {
                delete a.in;
                delete a.tool; // a terminal a schedule starts runs Claude Code
                if (!accountsFor('claude').some(([n]) => n === a.profile)) a.profile = firstAccount;
              }
              paintWhat();
              paintSentence();
            }),
            // Where more than one coding tool is offered: a terminal a schedule starts is Claude Code's, said so.
            a.in !== 'chat' && tools.length > 1 ? h('p.hint', 'A schedule starts Claude Code in a terminal; for another coding tool, choose App.') : null,
            // The coding tool of the chat, where this computer offers more than one.
            a.in === 'chat' && tools.length > 1 ? [
              h('div.field-label', 'Coding tool'),
              seg('Coding tool', tools.map((t) => [t.id, t.name]), toolOf(a), (v) => {
                if (v === 'claude') delete a.tool;
                else a.tool = v;
                if (!accountsFor(v).some(([n]) => n === a.profile)) a.profile = firstFor(v);
                paintWhat();
                paintSentence();
              }),
            ] : null,
            folderPick(a),
            accountsFor(toolOf(a)).length
              ? h('label.fieldrow', h('span.field-label', 'On the provider'),
                h('select.field', { onchange: (e) => { a.profile = e.target.value; paintSentence(); } }, accountsFor(toolOf(a)).map(([v, t]) => h('option', { value: v, selected: v === a.profile }, t))))
              : h('p.hint', `No provider serves ${TOOL_NAMES[toolOf(a)] || toolOf(a)} yet: add one under `, h('a', { href: link('#/providers') }, 'Providers'), '.'),
            h('label.fieldrow', h('span.field-label', 'First message (optional)'),
              h('textarea.field', { rows: 2, value: a.prompt || '', placeholder: `What ${toolOf(a) === 'claude' ? 'Claude' : TOOL_NAMES[toolOf(a)] || 'it'} should start with`, oninput: (e) => (a.prompt = e.target.value) })),
          ]
          : [
            claudeSessions.length || a.session
              ? h('label.fieldrow', h('span.field-label', 'To the session'),
                h('select.field', { onchange: (e) => { a.session = e.target.value; paintSentence(); } },
                  [...new Set([a.session, ...claudeSessions].filter(Boolean))].map((n) => h('option', { value: n, selected: n === a.session }, (targets.find(([x]) => x === n) || [n, n])[1]))))
              : h('p.hint', 'No session of a coding tool is open on this computer. Start one first, or pick "Start a session".'),
            h('label.fieldrow', h('span.field-label', 'Message'),
              h('textarea.field', { rows: 2, value: a.text || '', required: true, placeholder: 'run the tests and fix what fails', oninput: (e) => (a.text = e.target.value) })),
          ]);
    };
    // A run that ends by itself: where, what, on which provider and computer, how long at most, what to tell.
    function aloneFields(a) {
      // Shown only while it is chosen (a banner's own display would beat `hidden`, so it is left out instead).
      const bypass = a.mode === 'bypassPermissions' ? h('p.banner.warn.au-inline', icon('alert', { size: 18 }), h('span', 'Nobody watches this run: with this on, it can change, delete or send anything without asking you, also switch or move other branches, push and delete them. A branch other than its own that moves while it runs is always told.')) : null;
      return [
        wsProjects.length
          ? h('label.fieldrow', h('span.field-label', 'In the project'), h('select.field', { onchange: (e) => { a.project = e.target.value; paintSentence(); } }, wsProjects.map((p) => h('option', { value: p, selected: p === a.project }, p))))
          : h('p.hint', 'The workspace has no project yet: a run by itself works in one.'),
        h('label.fieldrow', h('span.field-label', 'What it should do'),
          h('textarea.field', { rows: 3, value: a.prompt || '', required: true, maxlength: 4000, placeholder: 'Check for outdated dependencies and update the safe ones', oninput: (e) => (a.prompt = e.target.value) })),
        h('div.au-inline-fields',
          accountsFor('claude').length
            ? h('label.fieldrow', h('span.field-label', 'On the provider'), h('select.field', { onchange: (e) => {
              a.provider = e.target.value;
              delete a.model; // another provider has its own models
              paintWhat();
              paintSentence();
            } }, accountsFor('claude').map(([v, t]) => h('option', { value: v, selected: v === a.provider }, t))))
            : h('p.hint', 'No provider serves Claude Code yet: add one under ', h('a', { href: link('#/providers') }, 'Providers'), '.'),
          modelPicker({ provider: a.provider, tool: 'claude', value: a.model || '', key: 'model', emptyLabel: 'Default', quiet: true, onchange: (x) => {
            if (x) a.model = x;
            else delete a.model;
            paintSentence();
          } }),
          h('label.fieldrow', h('span.field-label', 'Effort'), h('select.field', { 'data-key': 'effort', 'aria-label': 'Effort', onchange: (e) => {
            if (e.target.value) a.effort = e.target.value;
            else delete a.effort;
            paintSentence();
          } }, [['', 'Default'], ...efforts.map((x) => [x, x])].map(([v, t]) => h('option', { value: v, selected: v === (a.effort || '') }, t)))),
          h('label.fieldrow', h('span.field-label', 'Time limit (minutes)'), h('input.field.au-num', { type: 'number', min: 1, max: 240, value: a.minutes || 30, oninput: (e) => (a.minutes = Number(e.target.value)) }))),
        h('p.hint', "Left at Default, the run uses the provider's own default model and effort. For a job that repeats, a smaller model costs less every run."),
        computers.length > 1 ? h('label.fieldrow', h('span.field-label', 'On the computer'), h('select.field', { onchange: (e) => {
          if (e.target.value) s.computer = e.target.value;
          else delete s.computer;
          paintSentence();
        } }, computers.map((c) => h('option', { value: c.here ? '' : c.id, selected: c.here ? !s.computer : c.id === s.computer }, c.here ? `${c.label} (this computer)` : `${c.label}${c.reachable ? '' : ' (not connected now)'}`)))) : null,
        h('div.field-label', 'Tell me'),
        seg('Tell me', [['news', 'Only when there is something to report'], ['always', 'Every time']], a.tell === 'always' ? 'always' : 'news', (v) => {
          if (v === 'always') a.tell = 'always';
          else delete a.tell;
          paintWhat();
          paintSentence();
        }),
        h('div.field-label', 'What it may do without asking'),
        // Between the mode that asks (a step that needs an OK is refused) and allow-everything: edits of files.
        seg('What it may do without asking', [['manual', 'Nothing: a step that needs an OK is refused'], ['acceptEdits', 'Edit files in its own copy'], ['bypassPermissions', 'Every step']], ['acceptEdits', 'bypassPermissions'].includes(a.mode) ? a.mode : 'manual', (v) => {
          if (v === 'manual') delete a.mode;
          else a.mode = v;
          paintWhat();
          paintSentence();
        }),
        bypass,
        h('p.hint', 'It runs once without a person, in a separate copy of the project, and ends at the time limit. A step that needs your OK is refused and said in its result. Nothing is pushed or merged.'),
      ];
    }
    paintWhen();
    paintWhat();
    paintSentence();
    let busy = false; // a double press (a double tap on a phone) makes one schedule (WORKREST-2)
    const go = h('button.btn.primary', { type: 'submit' }, old ? 'Save' : 'Add schedule');
    const form = h('form.au-form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (busy) return;
        err.textContent = '';
        const schedule = { ...s, label: s.label.trim() };
        if (!schedule.label) delete schedule.label;
        if (schedule.action.type === 'start' && !schedule.action.prompt) delete schedule.action.prompt;
        if (schedule.action.type === 'alone' && !String(schedule.action.prompt || '').trim()) {
          err.textContent = 'Say what it should do.';
          return;
        }
        if (schedule.when.kind === 'weekly' && !schedule.when.days.length) {
          err.textContent = 'Pick at least one day.';
          return;
        }
        busy = true;
        go.disabled = true;
        try {
          await api('/api/automation/schedules', old ? { op: 'change', id: old.id, schedule } : { op: 'add', schedule });
          toast(old ? 'Schedule saved' : 'Schedule added');
          close(true);
        } catch (x) {
          err.textContent = `${cap(x.message)}. Change it above and save again.`;
          busy = false;
          go.disabled = false;
        }
      },
    },
    sentence,
    h('div.field-label', 'When'), whenBox,
    h('div.field-label', 'What'), whatBox,
    h('label.fieldrow', h('span.field-label', 'Name (optional)'), h('input.field', { value: s.label, maxlength: 60, placeholder: 'Morning checks', oninput: (e) => (s.label = e.target.value) })),
    err,
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Cancel'),
      go));
    // Every change of a field shows in the sentence at once.
    form.addEventListener('input', paintSentence);
    form.addEventListener('change', paintSentence);
    return form;
  }).then((v) => v === true);
}

// ---------- Queue ----------

export function queuePart(st, reload) {
  const rows = Object.entries(st.queues || {}).filter(([, q]) => q.count || q.paused).sort((a, b) => b[1].count - a[1].count);
  const off = !st.settings.queue.enabled;
  return [
    // The queue has no switch any more (it acts only on messages you queued). A file that still says off keeps it off.
    off ? h('p.banner.info', icon('info', { size: 18 }), h('span', 'Sending the next queued message is turned off, so queued messages wait.'),
      btn('small secondary', { label: 'Turn it on', onclick: () => saveSettings({ queue: { enabled: true } }).then(reload, () => {}) })) : null,
    h('div.savebar.start', btn('primary', { icon: 'plus', label: 'Queue a message', onclick: () => queueFor(reload) })),
    rows.length
      ? [groupHead('Sessions with a queue', rows.length),
        h('div.rows', rows.map(([name, q]) => h('button.row.au-queue', { type: 'button', onclick: () => queueSheet(name, reload) },
          h('span.row-icon', icon('send')),
          h('span.row-main',
            h('span.row-title', name),
            h('span.row-sub', `${q.count} ${q.count === 1 ? 'message waits' : 'messages wait'}${q.paused ? ` · paused: ${q.waits || 'nothing is sent until you resume'}` : q.waits ? ` · ${q.waits}` : ' · sent one per finished reply'}`)),
          h('span.row-end', icon('chevronRight', { size: 18 })))))]
      : emptyState('send', 'Nothing is queued. A queue holds your next messages for a session and sends one each time a reply ends.'),
    h('p.hint.au-foot', 'Tap a session to see, reorder or remove what waits. A session\'s more button (…) has Queue as well.'),
  ];
}

/** The coding sessions of the open computer a message can be queued for, the ones that need you first. */
export function queueChoices(sessions, queues = {}) {
  return sessions.filter(isCodingCard).sort(needsYouFirst).map((x) => {
    const q = queues[x.name];
    return { value: x.name, label: x.display || x.name, icon: 'sparkle',
      sub: `${stateOf(x).text}${q && q.count ? ` · ${q.count} queued` : ''}` };
  });
}

/** "Queue a message": pick the session, then its queue sheet with the message box ready. */
async function queueFor(reload) {
  const d = store.data || { sessions: [] };
  let queues = {};
  try {
    queues = (await api('/api/automation')).queues || {};
  } catch {
    /* the counts are only a help */
  }
  const items = queueChoices(d.sessions || [], queues);
  if (!items.length) return toast('No session of a coding tool runs on this computer. Start one first.', { kind: 'info' });
  const name = items.length === 1 ? items[0].value : await chooseSheet({ title: 'Queue a message for', subtitle: 'Sent when its current reply ends', items });
  if (name) queueSheet(name, reload);
}

// ---------- Rules ----------

/** One rule with a choice at its end instead of a switch. */
function choiceRow(label, value, options, onchange, hint) {
  const mark = savedMark();
  const sel = h('select.field.au-select', { 'aria-label': label, onchange: async (e) => {
    try {
      await onchange(e.target.value);
      mark.show();
    } catch {
      e.target.value = String(value);
    }
  } }, options.map(([v, t]) => h('option', { value: String(v), selected: String(v) === String(value) }, t)));
  return h('div.switchrow.au-choice', h('span.switchrow-text', h('span.switchrow-label', label, mark), hint ? h('span.hint', hint) : null), sel);
}

/**
 * "Mend problems by itself": the operator's own setting (operator.mends, on unless turned off), so it is read and written
 * through the operator's route; the automation route knows only the automation settings. `st.mends` holds it.
 */
// Which lines of the activity log (src/automation/store.mjs) are a switch's: Close idle terminals and Stop an unused
// gateway both write "idle", a terminal's line with its session, a gateway's without.
const ACTED = {
  mend: (e) => e.automation === 'mend',
  retry: (e) => e.automation === 'retry',
  restore: (e) => e.automation === 'restore',
  shells: (e) => e.automation === 'idle' && !!e.session,
  gateway: (e) => e.automation === 'idle' && !e.session,
};

/**
 * When a switch last acted, from the newest line of its automation in `log` (newest first): "Last: 12 min ago,
 * reopened on Plan A." with what went wrong after it, or "Has not acted yet". `log` null (not read): null.
 */
export function lastActed(log, key) {
  if (!Array.isArray(log)) return null;
  const e = log.find(ACTED[key]);
  if (!e) return 'Has not acted yet';
  const did = String(e.did || '').trim().replace(/[.!?]?$/, '.');
  const { problem } = activityLine(e);
  return `Last: ${ago(Date.parse(e.time))}, ${did}${problem ? ` ${problem}` : ''}`;
}

/** The switch row `row` (shell.js toggle) with its Last line under its words, where the log was read. */
const withLast = (row, log, key) => {
  const line = lastActed(log, key);
  if (line) add(row.children[0], h('span.hint.au-last', line));
  return row;
};

function mendsRow(st) {
  const row = toggle('Mend problems by itself', st.mends !== false, async (v) => {
    try {
      await api('/api/operator/settings', { mends: v });
      st.mends = v;
    } catch (e) {
      row.querySelector('input').checked = !v;
      toast(`${e.message}. Nothing was changed; try again.`, { kind: 'error', ms: 6000 });
      throw e;
    }
  }, { line: 'Restarts a gateway or the public link that stops answering, reopens a session whose tool died, and clears its own leftovers.',
    more: 'No AI and no usage. Each mend is a line in Activity; one that did not help becomes a row in Needs you.' });
  return withLast(row, st.log, 'mend');
}

export function rulesPart(st, after) {
  const s = st.settings;
  const set = async (patch) => {
    const next = await saveSettings(patch);
    after(next);
    return next;
  };
  // A switch that says "Saved" when the change is kept, and goes back when it was not; its Last line from the log.
  const KEY_OF = { 'Try again after a server error': 'retry', 'Reopen sessions after a restart': 'restore', 'Close idle terminals': 'shells', 'Stop an unused gateway': 'gateway' };
  const rule = (label, on, patch, hint, done = () => {}) => {
    const row = toggle(label, on, async (v) => {
      try {
        await set(patch(v));
        done(v);
      } catch (e) {
        row.querySelector('input').checked = !v;
        throw e;
      }
    }, hint);
    return withLast(row, st.log, KEY_OF[label]);
  };
  const hours = [1, 2, 4, 8, 12, 24, 48, 168].map((n) => [n, n === 168 ? 'a week' : `${n} ${n === 1 ? 'hour' : 'hours'}`]);
  const minutes = [15, 30, 60, 120, 240].map((n) => [n, n < 60 ? `${n} minutes` : `${n / 60} ${n === 60 ? 'hour' : 'hours'}`]);
  const idleShells = h('div.au-sub', choiceRow('Quiet for', s.idle.shellHours, hours, (v) => set({ idle: { shellHours: Number(v) } })));
  const idleGateway = h('div.au-sub', choiceRow('Unused for', s.idle.gatewayMinutes, minutes, (v) => set({ idle: { gatewayMinutes: Number(v) } })));
  idleShells.hidden = !s.idle.shells;
  idleGateway.hidden = !s.idle.gateway;
  return [
    panel({ icon: 'clock', title: 'Keep the work going', desc: 'What happens when you are not watching.' },
      mendsRow(st),
      rule('Try again after a server error', s.retry.enabled, (v) => ({ retry: { enabled: v } }),
        { line: 'In a Claude Code session: when the provider\'s servers are busy or the connection breaks, it sends "continue" after a short wait.',
          more: 'Up to three times; never at a usage limit. Other coding tools\' sessions are left as they are.' }),
      rule('Reopen sessions after a restart', !!st.restoreOn, (v) => ({ restore: { enabled: v } }),
        { line: 'Claude Code and OpenCode sessions lost when the computer or the dashboard restarts come back with their conversation.',
          more: 'Nothing is typed into them. Another coding tool\'s session is not reopened.' })),
    panel({ icon: 'settings', title: 'Housekeeping', desc: ['Keep the computer tidy. New versions have a page of their own: ', h('a', { href: link('#/settings/updates') }, 'Settings → Version and updates'), '.'] },
      rule('Close idle terminals', s.idle.shells, (v) => ({ idle: { shells: v } }),
        { line: 'Closes a plain terminal that has been quiet for a while; a coding tool\'s session is never closed.',
          more: 'Only a terminal that nobody uses.' }, (v) => (idleShells.hidden = !v)),
      idleShells,
      rule('Stop an unused gateway', s.idle.gateway, (v) => ({ idle: { gateway: v } }),
        { line: 'Stops an add-on gateway that no session has used for a while, to free memory.',
          more: 'It starts again when a session needs it.' }, (v) => (idleGateway.hidden = !v)),
      idleGateway),
  ];
}

/** The rare switch, under Advanced. `after(next)`: the status as saved. */
function pauseRow(st, after) {
  const row = toggle('Pause all automations', !!st.settings.paused, async (v) => {
    try {
      after(await saveSettings({ paused: v }));
    } catch (e) {
      row.querySelector('input').checked = !v;
      throw e;
    }
  }, { line: 'Nothing is sent, started, closed or updated by itself while this is on.', more: 'Your schedules and queues are kept.' });
  return row;
}

/** The banner every place of the automations shows while they are paused, with Resume (one tap). */
export function pausedBanner(st, after) {
  return st && st.settings.paused
    ? h('div.banner.warn.au-inline', { role: 'status' }, icon('alert', { size: 18 }), h('span', 'All automations are paused. Nothing runs by itself until you resume them.'),
      btn('small secondary', { label: 'Resume', onclick: () => saveSettings({ paused: false }).then(after, () => {}) }))
    : null;
}

/** "At most this many at once": how many runs that end by themselves this computer runs side by side. */
function atOnceRow(st, after) {
  return choiceRow('At most this many at once', st.settings.schedules.atOnce || 1, [1, 2, 3, 4].map((n) => [n, String(n)]),
    async (v) => after(await saveSettings({ schedules: { atOnce: Number(v) } })),
    'Never two of one project; a run that has to wait starts when a place is free.');
}

/** The foot of While you are away: why the schedules are elsewhere, and where everything that runs by itself is. */
export const awayFoot = () => h('p.hint.au-away-foot',
  'Schedules put an AI to work, so they are not on this page: ', h('a', { href: link('#/work/schedules') }, 'Work → Schedules'),
  '. Everything that runs by itself: ', h('a', { href: link('#/work') }, 'Work → Today'), '.');

// Settings → While you are away: the switches of what the dashboard does by itself (the schedules' own two settings are
// on top of Work → Schedules).
function automationSettings() {
  const box = h('div.au-settings', loading());
  const paint = (st) => {
    cache.set(keyOf(), st);
    const again = (next) => paint({ ...next, mends: st.mends, log: st.log }); // the operator's setting and the log are not part of the automation state
    fill(box,
      pausedBanner(st, again),
      rulesPart(st, again),
      awayFoot(),
      fold('automations-advanced', 'Advanced', panel({}, pauseRow(st, again))));
  };
  const seen = cache.get(keyOf());
  if (seen) paint(seen);
  // The mends switch is the operator's setting: read beside the automation settings (an older computer without it: on).
  // The log's newest 500 lines (its route's most) give each switch its Last line; not read: no line at all.
  Promise.all([api('/api/automation'), api('/api/operator/settings').then((o) => o.mends, () => undefined), api('/api/automation/log?limit=500').then((r) => (Array.isArray(r.entries) ? r.entries : null), () => null)])
    .then(([st, mends, log]) => paint({ ...st, mends, log }), (e) => fill(box, errorBox(`Could not load the automations: ${e.message}`, () => automationSettings())));
  return box;
}
registerSettingsPage({
  id: 'automations', title: 'While you are away', icon: 'zap', order: 18, desc: 'What the dashboard does by itself, by fixed rules, without AI: trying again, reopening sessions, housekeeping.',
  summary: () => (cache.get(keyOf()) && cache.get(keyOf()).settings.paused ? 'Paused' : 'Retry, restart, housekeeping'), render: automationSettings,
});

// ---------- Activity ----------

export async function activityPart(box, isAlive) {
  if (!box.querySelector('.au-activity')) fill(box, loading('Loading what the automations did…'));
  let r;
  try {
    r = await api('/api/automation/log?limit=50');
  } catch (e) {
    if (isAlive()) fill(box, errorBox(`Could not load the activity: ${e.message}`, () => activityPart(box, isAlive)));
    return;
  }
  if (!isAlive()) return;
  const refresh = btn('secondary small', { icon: 'refresh', label: 'Refresh', onclick: () => activityPart(box, isAlive).then(() => toast('Up to date')) });
  if (!r.entries.length) {
    fill(box, h('div.au-activity', groupHead('What the automations did', 0), emptyState('text', 'Nothing yet. Each time an automation does something (a schedule, the queue, a restart), it shows here in one sentence.'), h('div.au-foot-row', refresh)));
    return;
  }
  // A session in the App by its title while it is open; one that closed since is "a session in the App".
  const chats = new Map(((store.data && store.data.sessions) || []).filter((x) => x.kind === 'chat').map((x) => [x.name, x.title || x.display]));
  const sessionLabel = (n) => (n.startsWith('chat:') ? (chats.get(n) ? `the App session "${chats.get(n)}"` : 'a session in the App') : n);
  fill(box, h('div.au-activity',
    groupHead('What the automations did', r.entries.length),
    h('div.rows', foldActivity(r.entries).map(({ e, n }) => {
      const l = activityLine(e, sessionLabel);
      return h(`div.row.static.au-act${l.problem ? '.bad' : ''}`,
        h('span.row-icon', icon(l.problem ? 'alert' : 'check', { size: 18 })),
        h('span.row-main',
          h('span.au-act-title', l.title, n > 1 ? h('span.badge.soft.au-act-n', `${n} times`) : null),
          l.problem ? h('span.au-act-problem', l.problem) : null,
          h('span.row-sub', `${l.sub} · ${n > 1 ? 'last ' : ''}${ago(Date.parse(e.time))}`),
          l.to ? h('a.au-act-link', { href: link(l.to.href) }, l.to.label) : null));
    })),
    h('div.au-foot-row', h('p.hint', 'The newest 50, kept on this computer.'), refresh)));
}

// ---------- the queue: session view and Home ----------

/**
 * The "3 queued" badges on Home. Home draws a card again only when the session itself changed, so each badge is
 * a live element this file fills: queue sizes are asked per computer at most every 5 seconds (on the page's own
 * poll), and every badge still on the page is painted with the answer.
 */
const counts = new Map(); // machine key → { at, queues }
const badges = new Set(); // { el, key, name }

function paintBadge(b) {
  const q = ((counts.get(b.key) || {}).queues || {})[b.name];
  b.el.classList.toggle('hidden', !(q && q.count));
  b.el.title = q && q.paused ? 'Queue paused' : 'Sent one per finished reply';
  fill(b.el, q && q.count ? [icon('clock', { size: 13 }), ` ${q.count} queued${q.paused ? ' · paused' : ''}`] : null);
}

function askCounts(key, m) {
  const c = counts.get(key);
  if (c && Date.now() - c.at < 5000) return;
  counts.set(key, { at: Date.now(), queues: c ? c.queues : {}, held: c ? c.held : null });
  // With the ETag of the last answer: unchanged queues cost a 304. The store's poll paces this, so a hidden tab asks less.
  askChanged(at(m, '/api/automation'), c ? c.held : null).then(({ data: r, held }) => {
    counts.set(key, { at: Date.now(), queues: r.queues || {}, held });
    for (const b of badges) {
      if (!b.el.isConnected) badges.delete(b);
      else if (b.key === key) paintBadge(b);
    }
  }).catch(() => {});
}

// The poller is joined when Home draws its first badge, not at load: a page without session cards starts nothing.
let following = false;
function followStore() {
  if (following) return;
  following = true;
  store.subscribe(() => {
    for (const key of new Set([...badges].map((b) => b.key))) askCounts(key, key === '~' ? null : key);
  });
}

registerCardBadge((s) => {
  if (!isCodingCard(s)) return null;
  followStore();
  const b = { el: h('span.badge.soft.hidden'), key: s.machine || '~', name: s.name };
  badges.add(b);
  paintBadge(b);
  askCounts(b.key, s.machine || null);
  return b.el;
});

registerSessionAction({
  id: 'queue',
  label: 'Queue',
  sub: 'Messages sent one per finished reply',
  icon: 'clock',
  async describe({ name }) {
    try {
      const q = await api(`/api/automation/queue/${encodeURIComponent(name)}`);
      return { sub: q.items.length ? `${q.items.length} queued${q.paused ? ' · paused' : ''}` : 'Messages sent one per finished reply' };
    } catch (e) {
      return e.status === 404 || e.status === 503 ? null : {}; // a computer without automations: no row
    }
  },
  run: ({ name }) => queueSheet(name, () => {}),
});

/** The queue of one session, in a sheet: add, reorder, remove, pause. */
function queueSheet(name, after) {
  const base = `/api/automation/queue/${encodeURIComponent(name)}`;
  const list = h('div.rows');
  const pauseBtn = h('button.btn.small.secondary', { type: 'button' }, 'Pause');
  const input = h('textarea.field', { rows: 3, placeholder: 'What to do next', 'aria-label': 'Message to queue' });
  const err = h('p.form-error', { role: 'alert' });
  let q = { paused: false, items: [] };
  const op = async (body) => {
    err.textContent = '';
    try {
      q = await api(base, body);
      paint();
      after();
      return true;
    } catch (e) {
      err.textContent = e.message;
      return false;
    }
  };
  // Why the next message waits although the session looked free: its coding tool was not the program in front.
  const waits = h('p.banner.info', { role: 'status' });
  function paint() {
    waits.style.display = q.waits ? '' : 'none'; // .banner is a flex box: the hidden attribute alone would not hide it
    waits.textContent = q.waits ? `Waiting: ${q.waits}.` : ''; // the server's plain sentence (automation/queue.mjs HELD_WHY)
    pauseBtn.textContent = q.paused ? 'Resume' : 'Pause';
    pauseBtn.onclick = press(pauseBtn, () => op({ op: 'pause', paused: !q.paused }));
    fill(list, q.items.length
      ? q.items.map((it, i) => h('div.row.static',
        h('span.order-n', String(i + 1)),
        h('span.row-main', h('span.row-title', { style: { whiteSpace: 'normal', overflowWrap: 'anywhere' } }, it.text.length > 140 ? `${it.text.slice(0, 139)}…` : it.text)),
        btn('icon ghost', { icon: 'up', title: 'Earlier', disabled: i === 0, onclick: () => op({ op: 'move', id: it.id, to: i - 1 }) }),
        btn('icon ghost', { icon: 'down', title: 'Later', disabled: i === q.items.length - 1, onclick: () => op({ op: 'move', id: it.id, to: i + 1 }) }),
        btn('icon ghost', { icon: 'x', title: 'Remove', onclick: () => op({ op: 'remove', id: it.id }) })))
      : h('p.muted', 'Nothing queued.'));
  }
  api(base).then((r) => {
    q = r;
    paint();
  }).catch((e) => (err.textContent = e.message));
  paint();
  setTimeout(() => input.focus(), 50); // the message box is what one came for
  return openSheet({ title: `Queue · ${name}`, subtitle: 'Each time a reply ends, the next message is sent. It waits while the session needs your OK, hits a limit or an error.', wide: true }, (close) => [
    waits,
    list,
    h('div.mrow-actions', pauseBtn, btn('small ghost', { icon: 'trash', label: 'Clear all', onclick: () => op({ op: 'clear' }) })),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        if (await op({ op: 'add', text: input.value })) input.value = '';
      },
    },
    input,
    err,
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Done'),
      h('button.btn.primary', { type: 'submit' }, 'Add to queue'))),
  ]);
}

// The parts of the Work page that show and change one item (work.js draws the page): the words for a date and for
// who does it, one row of the list, the sheet that adds or changes an item, and the item's actions (done, open
// again, drop, remove). Every change goes to /api/work/…, which checks it; the page only shows what it answered.
import { icon } from './icons.js';
import { DAYS, api, btn, chooseSheet, confirmSheet, fill, h, openSheet, servesTool, toast, wayLink, dateOf, dayMs } from './lib.js';
import { modelPicker } from './modelpicker.js';
import { store } from './store.js';
import { KINDS } from './kinds.js';
import { accept, doItSheet, openable, runsSheet, sendBack, sessionLink } from './workdo.js';

export const STATUS_WORDS = { open: 'Open', doing: 'A session works on it', review: 'Ready for your review', waiting: 'Waiting for you', done: 'Done', dropped: 'Dropped' };
const CLOSED = ['done', 'dropped'];
// A task's ⋯ → "Plan" (workplans.js sets it: the Plans part knows the plans; set late, so the two files do not import
// each other).
let planChooser = null;
export const setPlanChooser = (fn) => (planChooser = fn);

/** "Wed 19 Nov" for a YYYY-MM-DD day (the year only when it is not `thisYear`; none given: always without). */
export const dayName = (date, thisYear = null) => dateOf(dayMs(date), thisYear ? new Date(thisYear, 0, 1).getTime() : dayMs(date));

const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** A day of "This week" in two parts: ["Today" | "Tomorrow" | "Thursday", "19 Nov"]. `i`: days from today. */
export function weekLabel(date, i) {
  const [y, m, d] = date.split('-').map(Number);
  const name = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : LONG_DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return [name, dateOf(dayMs(date), dayMs(date), { weekday: false })];
}

/** A day as Today and the list say it: "Today", "Tomorrow", "Yesterday", else "Wed 19 Nov". */
export function dayWord(date, days, thisYear = null) {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return dayName(date, thisYear);
}

/** When an item is due, in words: "3 days overdue", "Due today", "Due about Wed 19 Nov", "No date". */
export function whenText(it, thisYear = null) {
  if (!it.date) return 'No date';
  const about = it.approx ? 'about ' : '';
  if (!CLOSED.includes(it.status) && it.days < 0) return `${-it.days} day${it.days === -1 ? '' : 's'} overdue`;
  if (it.days === 0) return `Due ${about}today`;
  if (it.days === 1) return `Due ${about}tomorrow`;
  return `Due ${about}${dayName(it.date, thisYear)}`;
}

/** Who does it: "You", "AI", or the role's name. */
export const whoText = (by) => (by === 'me' ? 'You' : by === 'ai' ? 'AI' : by ? by.charAt(0).toUpperCase() + by.slice(1) : 'You');

const yearOf = (today) => Number(String(today || '').slice(0, 4)) || null;

// ---------- actions ----------

async function act(path, body, okText, after) {
  try {
    await api(path, body);
    if (okText) toast(okText);
  } catch (e) {
    toast(`${e.message}. Nothing was changed.`, { kind: 'error', ms: 6000 });
  }
  after();
}
const enc = encodeURIComponent;
/** A repeat in two or three words for a row: "Daily", "Mon, Thu", "Monthly, 31st", "Every 10 days". */
export function repeatWord(r) {
  if (r.kind === 'daily') return 'Daily';
  if (r.kind === 'every' && Number.isInteger(r.days)) return `Every ${r.days} days`;
  if (r.kind === 'weekly' && Array.isArray(r.days)) return r.days.map((d) => DAYS[d]).join(', ');
  if (r.kind === 'monthly') return `Monthly, ${r.day}${r.day % 10 === 1 && r.day !== 11 ? 'st' : r.day % 10 === 2 && r.day !== 12 ? 'nd' : r.day % 10 === 3 && r.day !== 13 ? 'rd' : 'th'}`;
  return 'Repeats';
}
// Every change names the item by its place in the list and its id together (two items may share an id).
export const setStatus = (it, status, after, okText = null) => act(`/api/work/items/${enc(it.id)}/status`, { at: it.at, status }, okText, after);

export async function removeItem(it, after) {
  if (!(await confirmSheet({ title: 'Remove this task?', text: `"${it.title}" is taken out of the list. Until you save, the last saved version still has it.`, ok: 'Remove', danger: true }))) return;
  act(`/api/work/items/${enc(it.id)}/remove`, { at: it.at }, 'Task removed', after);
}

/**
 * The day the next one of a repeating task comes when this one is closed, as the server makes it (src/work/repeat.mjs
 * nextOccurrence: the day after its own date or today, whichever is later). → YYYY-MM-DD, or null.
 */
export function nextRepeatDate(it, today) {
  const r = it && it.repeat;
  if (!r || typeof today !== 'string') return null;
  const from = typeof it.date === 'string' && it.date > today ? it.date : today;
  const [y, m, d] = from.split('-').map(Number);
  // Every N days: the first day after `from` that is the task's date plus a whole number of N days.
  if (r.kind === 'every' && Number.isInteger(r.days) && r.days > 0) {
    const dayMs = 86_400_000;
    const anchor = typeof it.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : from;
    const [ay, am, ad] = anchor.split('-').map(Number);
    const a = Date.UTC(ay, am - 1, ad);
    const steps = Math.floor(Math.round((Date.UTC(y, m - 1, d) - a) / dayMs) / r.days) + 1;
    return new Date(a + steps * r.days * dayMs).toISOString().slice(0, 10);
  }
  for (let i = 1; i <= 400; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i));
    const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    const on = r.kind === 'weekly' ? (r.days || []).includes(day.getUTCDay()) : r.kind === 'monthly' ? day.getUTCDate() === Math.min(r.day, last) : true;
    if (on) return day.toISOString().slice(0, 10);
  }
  return null;
}

/** Skip one of a repeating task (it is dropped, the next one comes): the toast names the next one's day. */
async function skipOne(it, next, after) {
  try {
    const r = await api(`/api/work/items/${enc(it.id)}/status`, { at: it.at, status: 'dropped' });
    const day = (r && r.next && r.next.date) || next;
    toast(day ? `Skipped: the next comes ${dayName(day)}` : 'Skipped');
  } catch (e) {
    toast(`${e.message}. Nothing was changed.`, { kind: 'error', ms: 6000 });
  }
  after();
}

/** The "more" choices of an item: Do it, its runs, change, the statuses it can move to, drop, remove (only one you added). */
export async function moreActions(it, ctx, after) {
  const closed = CLOSED.includes(it.status);
  const run = ctx.runs && ctx.runs[it.id];
  const repeats = !!it.repeat;
  const next = repeats ? nextRepeatDate(it, ctx.today) : null;
  const items = [
    canDoIt(it, ctx) ? { value: 'do', label: 'Do it with a session', sub: 'A coding session works on it; you look at what it did', icon: 'play' } : null,
    run ? { value: 'runs', label: 'Runs', sub: 'What the sessions did: their answers, commits and changed files', icon: 'text' } : null,
    { value: 'edit', label: 'Change', icon: 'pencil' },
    // What it waits for may never come (a task removed, or one he wants to start before): he can end the wait.
    it.editable && !closed && it.waits && it.waits.length ? { value: 'nowait', label: 'Stop waiting', sub: `Start it without waiting for ${it.waits.map((w) => `"${w.title}"`).join(', ')}`, icon: 'clock' } : null,
    planChooser && it.editable ? { value: 'plan', label: it.plan ? 'Its plan' : 'Put it in a plan', sub: it.plan ? 'Move it to another milestone or plan, or take it out' : 'A plan of your workspace and one of its milestones', icon: 'stack' } : null,
    closed ? { value: 'open', label: 'Open again', icon: 'undo' } : { value: 'done', label: 'Mark done', icon: 'check' },
    !closed && it.status !== 'waiting' ? { value: 'waiting', label: 'Waiting for you', sub: 'It needs you first: an account, a purchase, a yes', icon: 'clock' } : null,
    // A repeating task: Drop skips this one and the next comes (WORKREST-6); ending the series is its own choice.
    !closed && !repeats ? { value: 'dropped', label: 'Drop', sub: 'Not doing it; it stays in the list as dropped', icon: 'x' } : null,
    !closed && repeats ? { value: 'skip', label: 'Skip this one', sub: next ? `It stays in the list as dropped; the next comes ${dayName(next)}` : 'It stays in the list as dropped; the next one comes', icon: 'x' } : null,
    !closed && repeats && it.editable ? { value: 'norepeat', label: 'Stop repeating', sub: 'This one stays as it is; no next one is made', icon: 'refresh' } : null,
    it.removable
      ? { value: 'remove', label: 'Remove', sub: 'Take it out of the list', icon: 'trash', danger: true }
      : { value: 'none', label: 'Remove', sub: 'It came from a plan, so it is dropped instead of removed', icon: 'trash', disabled: true },
  ].filter(Boolean);
  const pick = await chooseSheet({ title: it.title, items });
  if (pick === 'do') return doItSheet(it).then((r) => r && after());
  if (pick === 'runs') return runsSheet(it, after);
  if (pick === 'edit') return itemSheet(it, ctx).then((ok) => ok && after());
  if (pick === 'plan') return planChooser(it).then((ok) => ok && after());
  if (pick === 'nowait') return act(`/api/work/items/${enc(it.id)}/plan`, { at: it.at, after: [] }, 'It no longer waits', after);
  if (pick === 'remove') return removeItem(it, after);
  if (pick === 'open') return setStatus(it, 'open', after, 'Open again');
  if (pick === 'skip') return skipOne(it, next, after);
  if (pick === 'norepeat') return act(`/api/work/items/${enc(it.id)}`, { at: it.at, repeat: null }, 'It no longer repeats', after);
  if (pick === 'done' || pick === 'waiting' || pick === 'dropped') return setStatus(it, pick, after, pick === 'done' ? 'Done' : pick === 'dropped' ? 'Dropped' : 'Waiting for you');
  return null;
}

// ---------- one row ----------

/**
 * One item in a list: a round button that marks it done (or open again), its title and the line under it (when, its
 * project, who does it, why it needs you), a High mark, and "more". Pressing the title opens the change sheet.
 */
export function itemRow(it, ctx, after, { why = null } = {}) {
  const closed = CLOSED.includes(it.status);
  const late = !closed && typeof it.days === 'number' && it.days < 0;
  const check = h(`button.wk-check${it.status === 'done' ? '.wk-checked' : ''}`, {
    type: 'button',
    title: it.status === 'done' ? 'Open again' : 'Mark done',
    'aria-label': `${it.status === 'done' ? 'Open again' : 'Mark done'}: ${it.title}`,
    disabled: !it.editable || it.status === 'dropped',
    onclick: () => setStatus(it, it.status === 'done' ? 'open' : 'done', after, it.status === 'done' ? 'Open again' : 'Done'),
  }, icon('check', { size: 16 }));
  const bits = [
    h(`span${late ? '.wk-late' : ''}`, why || whenText(it, yearOf(ctx.today))),
    // (A task left doing by a run that ended: the line under it says no session works on it, not this.)
    it.status !== 'open' && !why && !closed && runLineKind(it, ctx.runs && ctx.runs[it.id]) !== 'ended' ? h('span', STATUS_WORDS[it.status]) : null,
    it.project ? h('span.wk-tag', icon('folder', { size: 13 }), it.project) : null,
    !it.project && it.brands.length ? h('span.wk-tag', it.brands.join(', ')) : null,
    h('span.wk-tag', icon(it.by === 'ai' ? 'sparkle' : 'user', { size: 13 }), whoText(it.by)),
    // A task another program added (a Work token): its words are that program's, said on the row. A plain tag with the
    // token's key (not a link's colour and arrow: it goes nowhere); the Do it sheet says it in words (workdo.js).
    it.from ? h('span.wk-tag.wk-from', { title: 'Added by another program with a Work token: it starts only when you start it' }, icon('key', { size: 13 }), `From ${it.from.name}`) : null,
    it.repeat ? h('span.wk-tag', icon('refresh', { size: 13 }), repeatWord(it.repeat)) : null,
    it.work && it.work.at ? h('span.wk-tag', icon('clock', { size: 13 }), it.work.at.computer ? `AI at ${it.work.at.time}` : `AI at ${it.work.at.time}: choose the computer`) : null,
    it.plan && ctx.planLinks !== false ? h('a.wk-tag.wk-plan-link', { href: `#/work/plans/${encodeURIComponent(it.plan)}`, title: 'The plan this task is in' }, icon('stack', { size: 13 }), h('span.wk-plan-name', (ctx.planTitles && ctx.planTitles[it.plan]) || 'Its plan')) : null,
  ].filter(Boolean);
  // A task of a plan that waits for another not done yet says so, and is not offered "Do it" (canDoIt).
  const waits = it.waits && it.waits.length && !closed ? h('div.wk-waits', icon('clock', { size: 14 }), h('span', `Waits for ${it.waits.map((w) => `"${w.title}"`).join(', ')}`)) : null;
  return h(`div.row.static.wk-item.wk-st-${it.status}`, { dataset: { id: it.id } },
    check,
    h('div.wk-main',
      h('button.wk-title', { type: 'button', disabled: !it.editable, onclick: () => itemSheet(it, ctx).then((ok) => ok && after()) }, it.title),
      h('div.wk-sub', bits),
      // A Send card shows the message whole, as it goes to the person: his Send is for exactly these words.
      it.send && it.message ? h('p.wk-note.wk-sends', it.message) : it.note ? h('p.wk-note', it.note) : null,
      waits,
      runLine(it, ctx, after)),
    it.priority === 'high' ? h('span.badge.wk-high', 'High') : it.priority === 'low' ? h('span.badge.soft', 'Low') : null,
    // A task given to a person of the team not on this page (a session, a program, Tia): it goes to his chat only on
    // this press, which sets its Who does it again as the owner's own (src/team/door.mjs).
    it.send ? btn('small primary', { icon: 'send', label: 'Send', title: `Send to ${it.send} on Telegram: ${it.title}`, 'aria-label': `Send to ${it.send} on Telegram: ${it.title}`, onclick: () => act(`/api/work/items/${enc(it.id)}`, { at: it.at, by: it.by }, `Sent to ${it.send}`, after) }) : null,
    canDoIt(it, ctx) && it.status !== 'doing' ? btn('small secondary.wk-doit', { icon: 'play', label: 'Do it', title: `Do it with a session: ${it.title}`, 'aria-label': `Do it with a session: ${it.title}`, onclick: () => doItSheet(it).then((r) => r && after()) }) : null,
    btn('icon small ghost', { icon: 'more', title: `More for ${it.title}`, disabled: !it.editable, onclick: () => moreActions(it, ctx, after) }));
}

/**
 * Whether "Do it" is offered for item `it`: not closed, not in review (its answer waits for Accept or Send back), and no
 * session of this computer at work on it (a task left doing by a run that ended can be done again).
 */
export function canDoIt(it, ctx) {
  const run = ctx.runs && ctx.runs[it.id];
  if (!ctx.doIt || !it.editable || CLOSED.includes(it.status) || it.status === 'review' || (it.waits && it.waits.length)) return false;
  return !(run && run.state === 'running' && run.here);
}

/**
 * What the line under a task says of its runs (runLine draws it): null, or one of
 *   working   a session of this computer works on it       elsewhere  one works on it on another computer
 *   review    its answer, with Accept and Send back          ended      it is doing, but no session works on it any more
 *   refused   the run's status could not be written: why     why        the last run ended without a result: why
 *   sentback  it is open again after a run that did it (sent back, or opened again by hand)
 */
export function runLineKind(it, run) {
  if (!run) return null;
  if (run.state === 'running') return run.here ? 'working' : 'elsewhere';
  if (it.status === 'review') return 'review';
  if (it.status === 'doing') return 'ended';
  if (run.statusError) return 'refused';
  if (['open', 'waiting'].includes(it.status) && run.state !== 'done' && run.reason) return 'why';
  if (it.status === 'open' && run.state === 'done') return 'sentback';
  return null;
}

/**
 * Under a task a session works on or has done: its session to open, or what it answered with Accept and Send back. A
 * run that ended without a result says why while the task is open again; a status that could not be written says why
 * whatever the status is, and a task left doing by a run that ended offers Do it again.
 */
function runLine(it, ctx, after) {
  const run = ctx.runs && ctx.runs[it.id];
  const kind = runLineKind(it, run);
  if (!kind) return null;
  const runs = h('button.wk-link', { type: 'button', onclick: () => runsSheet(it, after) }, 'Runs');
  const why = (text) => h('span.wk-runline-text.wk-runline-why', icon('alert', { size: 14 }), text);
  const warn = run.statusError ? why(run.statusError) : null;
  if (kind === 'working') {
    // (The line above says "A session works on it" already.)
    return h('div.wk-runline', openable(run) ? h('a.wk-link', { href: sessionLink(run.session) }, 'Open the session') : null, runs);
  }
  if (kind === 'elsewhere') return h('div.wk-runline', h('span.wk-runline-text', icon('cpu', { size: 14 }), 'A session works on it on another computer'), runs);
  if (kind === 'review') {
    return h('div.wk-runline.wk-runline-review',
      warn,
      run.answer ? h('p.wk-answer', run.answer) : null,
      h('div.wk-runline-actions',
        btn('small primary', { icon: 'check', label: 'Accept', onclick: () => accept(it, after) }),
        btn('small secondary', { icon: 'undo', label: 'Send back', onclick: () => sendBack(it, after) }),
        runs));
  }
  if (kind === 'ended') {
    return h('div.wk-runline', why('No session works on it any more: its last run ended'), warn,
      h('div.wk-runline-actions', canDoIt(it, ctx) ? btn('small secondary', { icon: 'play', label: 'Do it again', onclick: () => doItSheet(it).then((r) => r && after()) }) : null, runs));
  }
  if (kind === 'refused') return h('div.wk-runline', warn, runs);
  if (kind === 'why') return h('div.wk-runline', why(`Last run: ${run.reason}`), runs);
  return h('div.wk-runline', h('span.wk-runline-text', icon('undo', { size: 14 }), 'Open again after its last run'), runs);
}

// ---------- the sheet ----------

function segmented(label, options, value, onpick) {
  const buttons = options.map(([v, text]) => h('button.seg', { type: 'button', role: 'radio', dataset: { v }, onclick: () => {
    paint(v);
    onpick(v);
  } }, text));
  function paint(v) {
    for (const b of buttons) b.setAttribute('aria-checked', String(b.dataset.v === v));
  }
  paint(value);
  return h('div.segmented', { role: 'radiogroup', 'aria-label': label }, buttons);
}

/** A new task's project: the filter's, or the only project there is; else none. */
export const newTaskProject = (ctx) => ctx.project || ((ctx.projects || []).length === 1 ? ctx.projects[0] : '');
/** The line under Project and Who does it: with a project chosen and Me, how to have the AI do it. */
export const whoHint = (v) => (v.project && v.by === 'me' ? 'To have the AI do it, choose The AI.' : '');

/**
 * Add (`it` null) or change an item. ctx: { projects, today, project?: the filter's project for a new one }.
 * Resolves true when the server took it.
 */
export function itemSheet(it, ctx) {
  const v = {
    title: it ? it.title : '',
    date: it ? it.date || '' : '',
    project: it ? it.project || '' : newTaskProject(ctx),
    priority: it ? it.priority : 'normal',
    by: it ? it.by : 'me',
    note: it ? it.note : '',
    status: it ? it.status : 'open',
    // A repeat (src/work/repeat.mjs) and "run by AI at" (work.at), as the server keeps them.
    // ctx.repeat: a new task that comes back (the Automation card of What should do the work?): Repeats is on, every day.
    // `every`: the number of days of an every-N-days rule (its `days`), 10 until he types another.
    repeat: it && it.repeat ? { kind: it.repeat.kind, days: Array.isArray(it.repeat.days) ? it.repeat.days : [1], day: it.repeat.day || 1, every: it.repeat.kind === 'every' ? it.repeat.days : 10 } : !it && ctx.repeat ? { kind: 'daily', days: [new Date().getDay()], day: new Date().getDate(), every: 10 } : null,
    // A brief kept on the task (Do it, a send-back): what a run gets instead of its title and note (model.mjs briefOf).
    brief: it && it.work && typeof it.work.brief === 'string' ? it.work.brief : null,
    runAt: it && it.work && it.work.at ? { ...it.work.at } : null,
    // What its run may do without asking: this computer's own record of it (src/work/runmode.mjs), never the Work file.
    mode: it && it.runMode === 'bypass' ? 'bypass' : 'ask',
  };
  const keptMode = v.mode;
  const keptRepeat = it && it.repeat ? JSON.stringify({ kind: it.repeat.kind, ...(it.repeat.days ? { days: it.repeat.days } : {}), ...(it.repeat.day ? { day: it.repeat.day } : {}) }) : 'null';
  const keptRunAt = JSON.stringify(it && it.work && it.work.at ? it.work.at : null);
  return openSheet({ title: it ? 'Change the task' : 'Add a task' }, (close) => {
    const err = h('p.form-error', { role: 'alert' });
    const title = h('input.field', { value: v.title, autofocus: true, maxlength: 200, autocomplete: 'off', placeholder: 'What is to be done, in a few words', oninput: (e) => (v.title = e.target.value) });
    const date = h('input.field.wk-date', { type: 'date', value: v.date, oninput: (e) => (v.date = e.target.value) });
    const noDate = btn('small ghost', { label: 'No date', onclick: () => {
      date.value = '';
      v.date = '';
    } });
    const projects = [...new Set([...(ctx.projects || []), ...(v.project ? [v.project] : [])])];
    // Who does it stays Me (a default that runs nothing); once a project is chosen, one line says how the AI does it.
    const whoLine = h('div.wk-wholine');
    const paintWho = () => fill(whoLine, whoHint(v) ? h('p.hint', whoHint(v)) : null);
    const project = h('select.field', { onchange: (e) => {
      v.project = e.target.value;
      paintRun(shownComputers);
      paintWho();
    } },
      h('option', { value: '' }, 'No project'), projects.map((p) => h('option', { value: p, selected: p === v.project }, p)));
    const whoOptions = [['me', 'Me'], ['ai', 'The AI']];
    // The people of Work → Team, then their roles: a task given to one goes to his chat (src/team).
    const people = (ctx && ctx.people) || [];
    for (const p of people) whoOptions.push([p.id, p.name]);
    for (const r of [...new Set(people.map((p) => p.role).filter(Boolean))]) if (!whoOptions.some(([x]) => x === r)) whoOptions.push([r, `Role: ${r}`]);
    if (!whoOptions.some(([x]) => x === v.by)) whoOptions.push([v.by, whoText(v.by)]);
    const status = it ? h('select.field', { onchange: (e) => (v.status = e.target.value) },
      Object.entries(STATUS_WORDS).map(([s, text]) => h('option', { value: s, selected: s === v.status }, text))) : null;
    // Repeats: never, every day, on some weekdays, every month on a day, every N days from its date.
    const repeatBox = h('div.wk-repeatbox');
    const paintRepeat = () => {
      const r = v.repeat;
      fill(repeatBox,
        segmented('Repeats', [['none', 'No'], ['daily', 'Every day'], ['weekly', 'Some days'], ['monthly', 'Monthly'], ['every', 'Every N days']], r ? r.kind : 'none', (k) => {
          v.repeat = k === 'none' ? null : { kind: k, days: (r && r.days) || [new Date().getDay()], day: (r && r.day) || new Date().getDate(), every: (r && r.every) || 10 };
          paintRepeat();
          if (v.runAt) paintRun(shownComputers); // its hint says what happens when a run ends, which the repeat decides
        }),
        r && r.kind === 'weekly' ? h('div.checks.au-days', { role: 'group', 'aria-label': 'Days' }, DAYS.map((name, i) => h('label.check', h('input', { type: 'checkbox', checked: r.days.includes(i), onchange: (e) => { r.days = e.target.checked ? [...r.days, i].sort() : r.days.filter((x) => x !== i); } }), h('span', name)))) : null,
        r && r.kind === 'monthly' ? h('label.fieldrow.wk-inline', h('span.field-label', 'On day'), h('input.field.au-num', { type: 'number', min: 1, max: 31, value: r.day, oninput: (e) => (r.day = Number(e.target.value)) })) : null,
        r && r.kind === 'every' ? h('label.fieldrow.wk-inline', h('span.field-label', 'Every how many days'), h('input.field.au-num', { type: 'number', min: 2, max: 365, value: r.every, oninput: (e) => (r.every = Number(e.target.value)) })) : null,
        r && r.kind === 'every' ? h('p.hint', 'Counted from its date: the next one comes that many days after it.') : null,
        r ? h('p.hint', 'When it is done, the next one is made with its next date. A day it was not done is kept on it; there is only ever one open.') : null);
    };
    paintRepeat();
    // AI automation (it was Run by AI) at a time: a run that ends by itself, on the computer chosen.
    const runBox = h('div.wk-runbox');
    let shownComputers = [];
    let efforts = ['low', 'medium', 'high', 'xhigh', 'max']; // the computer's own list once /api/settings answers
    // The providers that serve Claude Code here; left at Default the run takes the project's default provider (alone.mjs).
    const providers = () => {
      const list = ((store.data && store.data.profiles) || []).filter((x) => servesTool(x, 'claude')).map((x) => [x.name, x.virtual ? 'Auto mode (the next provider at a limit)' : x.label]);
      const a = v.runAt;
      return a && a.provider && !list.some(([n]) => n === a.provider) ? [...list, [a.provider, a.provider]] : list;
    };
    const keep = (a, k, x) => {
      if (x) a[k] = x;
      else delete a[k];
    };
    const paintRun = (computers) => {
      shownComputers = computers;
      const a = v.runAt;
      fill(runBox,
        h('label.check', h('input', { type: 'checkbox', checked: !!a, onchange: (e) => {
          v.runAt = e.target.checked ? { time: '07:30', computer: (computers.find((c) => c.here) || {}).id || null, minutes: 30 } : null;
          paintRun(computers);
        } }), h('span', 'Let the AI do it by itself at a time')),
        a ? h('div.wk-pair',
          h('label.fieldrow', h('span.field-label', 'At'), h('input.field', { type: 'time', value: a.time, oninput: (e) => (a.time = e.target.value) })),
          h('label.fieldrow', h('span.field-label', 'On the computer'), h('select.field', { onchange: (e) => {
            a.computer = e.target.value || null;
            paintRun(shownComputers);
          } },
            h('option', { value: '', selected: !a.computer }, 'Choose the computer'),
            computers.map((c) => h('option', { value: c.id, selected: c.id === a.computer }, c.here ? `${c.label} (this computer)` : c.label))))) : null,
        a ? h('div.wk-trio',
          h('label.fieldrow', h('span.field-label', 'Provider'), h('select.field', { 'data-key': 'provider', 'aria-label': 'Provider', onchange: (e) => {
            keep(a, 'provider', e.target.value);
            delete a.model; // another provider has its own models
            paintRun(shownComputers);
          } }, [['', "The project's default"], ...providers()].map(([n, t]) => h('option', { value: n, selected: n === (a.provider || '') }, t)))),
          modelPicker({ provider: a.provider || null, tool: 'claude', value: a.model || '', key: 'model', emptyLabel: 'Default', quiet: true, onchange: (x) => keep(a, 'model', x) }),
          h('label.fieldrow', h('span.field-label', 'Effort'), h('select.field', { 'data-key': 'effort', 'aria-label': 'Effort', onchange: (e) => keep(a, 'effort', e.target.value) },
            [['', 'Default'], ...efforts.map((x) => [x, x])].map(([x, t]) => h('option', { value: x, selected: x === (a.effort || '') }, t))))) : null,
        a ? h('p.hint', "Left at Default, the run uses the provider's own default model and effort. For a job that repeats, a smaller model costs less every run.") : null,
        a ? h('label.fieldrow.wk-inline', h('span.field-label', 'Time limit (minutes)'), h('input.field.au-num', { type: 'number', min: 1, max: 240, value: a.minutes || 30, oninput: (e) => (a.minutes = Number(e.target.value)) })) : null,
        a ? modeRow(a, computers) : null,
        // Set with hoprig tasks add|edit --folder (src/work/cli.mjs): shown, kept on a save, not changed here.
        a && a.folder ? h('p.hint.wk-runfolder', `It works in ${a.folder} of the project (set with hoprig tasks edit --folder; "--folder ." takes it off).`) : null,
        a && !v.project ? h('p.wk-waits', icon('alert', { size: 14 }), h('span', 'Choose the project it runs in (above): it runs nowhere until then.')) : null,
        // A task that repeats moves on to its next date when its run ends (alone.mjs moveOn): nothing waits for a review.
        a ? h('p.hint', `${v.brief === null ? 'It gets the task and its note as its brief, works' : 'It works'} in a separate copy of its project and ends by itself at the time limit. ${v.repeat ? 'When it ends, the task moves on to its next date by itself (unless a step needed an OK: then it waits for you); what it committed waits under Today as ready to publish: its brief says not to push, and you publish it.' : 'Its result waits for your review.'} Without a computer it runs nowhere.`) : null);
    };
    // What the run may do without asking: chosen only on the computer that runs it (it keeps it there, never in the file).
    const modeRow = (a, computers) => {
      const here = computers.find((c) => c.here);
      if (!a.computer || !here || a.computer !== here.id) return a.computer ? h('p.hint', 'What it may do without asking is chosen on the computer that runs it; until then a step that needs an OK is refused.') : null;
      return h('div.wk-moderow',
        h('label.fieldrow', h('span.field-label', 'Without asking'), h('select.field', { 'aria-label': 'What it may do without asking', onchange: (e) => {
          v.mode = e.target.value;
          paintRun(shownComputers);
        } },
          [['ask', 'Ask: a step that needs an OK is refused'], ['bypass', 'Everything (bypass)']].map(([x, t]) => h('option', { value: x, selected: x === v.mode }, t)))),
        v.mode === 'bypass' ? h('p.hint', 'It may run anything in its copy of the project, such as tests, ssh and git, but a push, a release, a publish or a pull request is refused before it runs; a program that publishes by itself is not seen.') : null,
        it && it.runModeStale && v.mode === 'ask' ? h('p.wk-waits', icon('alert', { size: 14 }), h('span', 'Bypass was chosen, then the task changed on another computer: it asks again until you choose bypass here once more.')) : null);
    };
    paintRun([]);
    paintWho();
    api('/api/work/computers').then((r) => paintRun(r.computers || []), () => {});
    api('/api/settings').then((r) => {
      const list = r && r.sessionChoices && r.sessionChoices.efforts;
      if (Array.isArray(list) && list.length) efforts = list;
      if (v.runAt) paintRun(shownComputers);
    }, () => {});
    const note = h('textarea.field', { rows: 3, maxlength: 2000, value: v.note, placeholder: 'Anything that helps: a link, a name, the next step', oninput: (e) => (v.note = e.target.value) });
    // Only a task with a kept brief shows it: a run gets that, not the title and note, so it is changed here too.
    const brief = v.brief !== null ? h('textarea.field.wk-brief', { rows: 5, maxlength: 4000, value: v.brief, 'aria-label': 'Brief for the AI', oninput: (e) => (v.brief = e.target.value) }) : null;
    const submit = async (e) => {
      e.preventDefault();
      err.textContent = '';
      const body = { title: v.title, date: v.date || null, project: v.project || null, priority: v.priority, by: v.by, note: v.note || null };
      const r = v.repeat;
      const repeat = r ? (r.kind === 'weekly' ? { kind: 'weekly', days: r.days } : r.kind === 'monthly' ? { kind: 'monthly', day: r.day } : r.kind === 'every' ? { kind: 'every', days: r.every } : { kind: 'daily' }) : null;
      if (JSON.stringify(repeat) !== keptRepeat) body.repeat = repeat;
      const ra = v.runAt;
      const runAt = ra ? { time: ra.time, computer: ra.computer || null, ...Object.fromEntries(['provider', 'model', 'effort', 'minutes', 'tell', 'folder'].filter((k) => ra[k]).map((k) => [k, ra[k]])) } : null;
      if (JSON.stringify(runAt) !== keptRunAt) body.runAt = runAt;
      const runsHere = !!(ra && ra.computer && shownComputers.some((c) => c.here && c.id === ra.computer));
      if (runsHere && v.mode !== keptMode) body.mode = v.mode;
      if (it) {
        if (v.status !== it.status) body.status = v.status;
        // A kept brief changed: kept as written; emptied: taken off, and a run gets the title and note again.
        if (brief && v.brief !== it.work.brief) body.brief = v.brief.trim() ? v.brief : null;
        // Only what changed: a planning tool's file keeps every untouched value exactly as it was.
        const was = { title: it.title, date: it.date, project: it.project, priority: it.priority, by: it.by, note: it.note || null };
        for (const k of Object.keys(was)) if (body[k] === was[k]) delete body[k];
        if (!Object.keys(body).length) return close(false);
      } else {
        if (!body.note) delete body.note;
        if (!body.project) delete body.project;
        if (!body.repeat) delete body.repeat;
        if (!body.runAt) delete body.runAt;
      }
      const b = e.submitter || null;
      if (b) b.disabled = true;
      try {
        await api(it ? `/api/work/items/${enc(it.id)}` : '/api/work/items', it ? { at: it.at, ...body } : body);
        toast(it ? 'Task changed' : 'Task added');
        close(true);
      } catch (x) {
        // Its code's place (a planning tool's file needs his id: Work settings, at the foot of Tasks) is one press away; the sheet closes
        // first, so the place is not opened behind it.
        const way = wayLink(x);
        if (way) way.addEventListener('click', () => close(false));
        fill(err, x.message, way ? [' ', way] : null);
      } finally {
        if (b) b.disabled = false;
      }
    };
    const row = (label, ...input) => h('div.fieldrow', h('span.field-label', label), ...input);
    return h('form.wk-form', { onsubmit: submit },
      h('label.fieldrow', h('span.field-label', 'Task'), title),
      h('div.wk-pair',
        row('Due', h('div.wk-dateline', date, noDate)),
        h('label.fieldrow', h('span.field-label', 'Project'), project)),
      h('div.wk-pair',
        row('Priority', segmented('Priority', [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']], v.priority, (x) => (v.priority = x))),
        row('Who does it', segmented('Who does it', whoOptions, v.by, (x) => {
          v.by = x;
          paintWho();
        }))),
      whoLine,
      status ? h('label.fieldrow', h('span.field-label', 'Status'), status) : null,
      h('div.fieldrow', h('span.field-label', 'Repeats'), repeatBox),
      h('div.fieldrow', h('span.field-label', KINDS.job.name), runBox, h('p.hint', KINDS.job.sentence)),
      h('label.fieldrow', h('span.field-label', 'Note'), note),
      brief ? h('div.fieldrow', h('span.field-label', 'Brief for the AI'), brief, h('p.hint', 'A run gets this, not the task and its note. Empty it and a run gets them again.')) : null,
      err,
      h('div.sheet-actions',
        h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Cancel'),
        h('button.btn.primary', { type: 'submit' }, it ? 'Save changes' : 'Add task')));
  }).then((x) => x === true);
}

// The background tasks of a chat, drawn so they are understood at a glance: the panel's Background tasks section (one
// row per task that runs, one row for the ended ones) and the tasks view it opens (a running workflow as a card with
// its phases and a dot per agent, any other running task as one fold, the ended ones in one fold at the bottom). The
// view is the panel's place on a wide screen (rail.js) and the sheet the line above the box opens elsewhere
// (agents.js). The tasks come with the chat's state (src/chat/tasks.mjs). Both parts keep their nodes across the
// updates of the state (every update paints them), so a focused Stop and a fold that was opened stay as they are.
import { icon } from '../icons.js';
import { add, fill, h } from '../lib.js';
import { place, runFor } from './agents.js';
import { effortName, kilo, modelName } from './words.js';

/** One plain word per kind of task, the same everywhere on the page. */
export const KIND = { shell: 'Command', agent: 'Agent', workflow: 'Workflow', monitor: 'Watcher' };
const KIND_ICON = { shell: 'terminal', agent: 'sparkle', workflow: 'grid', monitor: 'eye' };
export const nameOf = (t) => t.title || KIND[t.type] || 'Task';
const kindIcon = (t) => icon(KIND_ICON[t.type] || 'sparkle', { size: 14 });

/** The one sign of a task or an agent at work, wherever one is shown: a dot that breathes in the accent (tasks.css). */
export const runDot = () => h('span.chat-run-dot.is-running', { 'aria-hidden': 'true' });

// A shell that Claude Code runs in the foreground (background: false) is the step of the turn, not a task beside it.
const beside = (t) => t.background !== false;
export const runningTasks = (tasks) => tasks.filter((t) => beside(t) && t.status === 'running');
/** The ended ones: the failed first, then the newest first. */
export const endedTasks = (tasks) => tasks.filter((t) => beside(t) && t.status !== 'running')
  .sort((a, b) => (b.status === 'failed') - (a.status === 'failed') || (b.updatedAt || 0) - (a.updatedAt || 0));
/** The chat had background tasks at all (else the panel has no section for them). */
export const anyTasks = (tasks) => Array.isArray(tasks) && tasks.some(beside);

/** "35 finished" and "3 failed" for the ended ones, each '' when it is zero. */
export function endedWords(tasks) {
  const ended = endedTasks(tasks);
  const failed = ended.filter((t) => t.status === 'failed').length;
  const rest = ended.length - failed;
  return { finished: rest ? `${rest} finished` : '', failed: failed ? `${failed} failed` : '' };
}

/** How long a task runs (from the chat's clock: skew is this computer's clock against it), or '' when not known. */
export const runningFor = (t, skew = 0, now = Date.now()) => (Number.isFinite(t.startedAt) ? runFor(Math.max(0, now - skew - t.startedAt)) : '');
/** How long an ended task took: what the coding tool reported, else from its start to its last news. */
export function tookFor(t) {
  const ms = t.usage && Number.isFinite(t.usage.ms) && t.usage.ms > 0 ? t.usage.ms : Number.isFinite(t.startedAt) && Number.isFinite(t.updatedAt) ? t.updatedAt - t.startedAt : null;
  return ms !== null && ms >= 0 ? runFor(ms) : '';
}

/** A workflow agent's state in four words the page draws: done, failed, stopped, waiting, running. */
export function agentState(a) {
  const s = String((a && a.state) || '');
  if (['done', 'completed', 'success'].includes(s)) return 'done';
  if (['failed', 'error'].includes(s)) return 'failed';
  if (['stopped', 'killed', 'cancelled', 'canceled'].includes(s)) return 'stopped';
  if (['', 'queued', 'pending', 'waiting'].includes(s)) return 'waiting';
  return 'running';
}

/** "7 agents running · 2 done · 1 waiting" and, apart (drawn in red), "1 failed". */
export function agentWords(agents) {
  const n = { running: 0, done: 0, waiting: 0, failed: 0, stopped: 0 };
  for (const a of agents) n[agentState(a)]++;
  const parts = [['running', n.running], ['done', n.done], ['stopped', n.stopped], ['waiting', n.waiting]].filter(([, x]) => x);
  const said = parts.map(([w, x], i) => (i === 0 ? `${x} agent${x === 1 ? '' : 's'} ${w}` : `${x} ${w}`));
  const failed = n.failed ? (said.length ? `${n.failed} failed` : `${n.failed} agent${n.failed === 1 ? '' : 's'} failed`) : '';
  return { text: said.join(' · '), failed };
}

/** A workflow's phases with their agents: [{ key, title, list, done, runs }]; agents of no known phase go under Other. */
export function phaseGroups(t) {
  const phases = Array.isArray(t.phases) ? t.phases : [];
  const agents = Array.isArray(t.agents) ? t.agents : [];
  const groups = phases.length
    ? phases.map((p) => ({ key: `p${p.index}`, title: p.title || 'Phase', list: agents.filter((a) => a.phase === p.index) }))
    : agents.length ? [{ key: 'all', title: 'Agents', list: agents }] : [];
  const loose = phases.length ? agents.filter((a) => !phases.some((p) => p.index === a.phase)) : [];
  if (loose.length) groups.push({ key: 'other', title: 'Other', list: loose });
  return groups.map((g) => ({ ...g, done: g.list.filter((a) => agentState(a) === 'done').length, runs: g.list.some((a) => agentState(a) === 'running') }));
}

export const DOTS_MAX = 24; // more agents than this: one thin bar instead of a dot each
/** A dot per agent (done filled, running in the accent, failed red, waiting hollow), or one bar for many. */
export function agentDots(list) {
  const n = { done: 0, running: 0, failed: 0, stopped: 0, waiting: 0 };
  for (const a of list) n[agentState(a)]++;
  const label = Object.entries(n).filter(([, x]) => x).map(([k, x]) => `${x} ${k}`).join(', ');
  if (list.length > DOTS_MAX) {
    return h('span.chat-tv-bar', { role: 'img', 'aria-label': label },
      ['done', 'running', 'failed', 'stopped', 'waiting'].filter((k) => n[k]).map((k) => h(`span.is-${k}`, { style: { width: `${(n[k] / list.length) * 100}%` } })));
  }
  return h('span.chat-tv-dots', { role: 'img', 'aria-label': label || 'no agents yet' }, list.map((a) => h(`span.chat-tv-dot.is-${agentState(a)}`)));
}

/** The small print of a task or an agent: its model, effort, tools and tokens where known (one press away). */
export function smallPrint(x) {
  const u = x.usage || x;
  return [
    x.model ? modelName(x.model) : null,
    x.effort ? `effort ${effortName(x.effort).toLowerCase()}` : null,
    Number.isFinite(u.tools) && u.tools ? `${u.tools} tool${u.tools === 1 ? '' : 's'}` : null,
    Number.isFinite(u.tokens) && u.tokens ? `${kilo(u.tokens)} tokens` : null,
  ].filter(Boolean).join(' · ');
}

/**
 * The square Stop of one task: an icon only, named for a screen reader. A stop that did not reach the computer can
 * be tried again: the button stays as long as the task runs, and one that worked goes with the next update.
 */
export function stopSquare(t, stop) {
  const b = h('button.chat-taskstop.chat-tv-stop', { type: 'button', title: 'Stop', 'aria-label': `Stop ${nameOf(t)}`, onclick: async (e) => {
    e.preventDefault(); // inside a fold's head: the press stops the task, it does not open or close the fold
    e.stopPropagation();
    b.disabled = true;
    try {
      await stop(t.taskId);
    } finally {
      b.disabled = false;
    }
  } }, icon('square', { size: 12 }));
  return b;
}

/** `map`'s nodes for `items` by key, made once (make(item) → { el, update(item) }), updated, placed in `parent`. */
function keyed(map, parent, items, key, make) {
  const keys = new Set(items.map(key));
  for (const k of [...map.keys()]) if (!keys.has(k)) map.delete(k);
  place(parent, items.map((x) => {
    let n = map.get(key(x));
    if (!n) map.set(key(x), (n = make(x)));
    n.update(x);
    return n.el;
  }));
}
const setText = (el, text) => {
  if (el.textContent !== text) fill(el, text);
};

/**
 * The panel's Background tasks section. o: { open() (the tasks view), stop() (the Stop of one task, or null where
 * the coding tool cannot stop one), skew() } → { el, paint(tasks), tick() (the running times count up) }
 */
export function tasksSection(o) {
  const head = h('button.chat-rt-head', { type: 'button', onclick: () => o.open() }, h('span', 'Background tasks'), icon('chevronRight', { size: 14 }));
  // The running rows have a box of their own: place() there never takes the ended ones' row out of the page.
  const runRows = h('div.chat-rt-rows');
  const endedText = h('span.chat-rt-title');
  const endedFailed = h('span.chat-rt-failed');
  const endedRow = h('div.chat-rt-row', h('button.chat-rt-open', { type: 'button', onclick: () => o.open() }, icon('check', { size: 14 }), endedText, endedFailed));
  const rows = h('div.chat-rt-rows', runRows, endedRow);
  const el = h('section.chat-rcard.chat-rtasks', { 'aria-label': 'Background tasks' }, h('h2.chat-rcard-head', head), rows);
  el.hidden = true;
  const map = new Map();
  let tasks = [];
  function row(t0) {
    let t = t0;
    const title = h('span.chat-rt-title');
    const time = h('span.chat-rt-time');
    const open = h('button.chat-rt-open', { type: 'button', onclick: () => o.open() }, kindIcon(t0), title, runDot(), time);
    const slot = h('span.chat-rt-stop');
    let stopBtn = null;
    return {
      el: h('div.chat-rt-row', open, slot),
      update(x) {
        t = x;
        setText(title, nameOf(t));
        open.setAttribute('title', nameOf(t));
        open.setAttribute('aria-label', `${KIND[t.type] || 'Task'} ${nameOf(t)}, running${time.textContent ? ` for ${time.textContent}` : ''}: open the background tasks`);
        const stop = o.stop();
        if (stop && !stopBtn) add(slot, (stopBtn = stopSquare(t, (id) => stop(id))));
        else if (!stop && stopBtn) (stopBtn.remove(), (stopBtn = null));
        if (stopBtn) stopBtn.setAttribute('aria-label', `Stop ${nameOf(t)}`);
        setText(time, runningFor(t, o.skew()));
      },
      tick: () => setText(time, runningFor(t, o.skew())),
    };
  }
  return {
    el,
    paint(list) {
      tasks = Array.isArray(list) ? list : [];
      el.hidden = !anyTasks(tasks);
      const w = endedWords(tasks);
      setText(endedText, w.finished || (w.failed ? 'Ended' : ''));
      setText(endedFailed, w.failed);
      keyed(map, runRows, runningTasks(tasks), (t) => t.taskId, row);
      endedRow.hidden = !(w.finished || w.failed);
    },
    tick() {
      for (const n of map.values()) n.tick();
    },
  };
}

/**
 * The tasks view: "Running 2", a card per running workflow, a fold per other running task, and the ended ones in
 * one fold. o: { stop() (as above), show(taskId) (its output) | null, jump(toolId) (its call in the chat) | null,
 * skew() } → { el, paint(tasks), tick() }
 */
export function tasksView(o) {
  const runHead = h('h3.chat-tv-sub');
  const run = h('div.chat-tv-run');
  const doneSaid = h('span.chat-tv-donesaid');
  const doneFailed = h('span.chat-tv-failed');
  const doneHead = h('summary.chat-tv-donehead', icon('chevronRight', { size: 14 }), doneSaid, doneFailed);
  const doneList = h('ul.chat-tv-donelist');
  const done = h('details.chat-tv-done', doneHead, doneList);
  const none = h('p.chat-hint', 'No background tasks in this session yet.');
  const el = h('div.chat-tv', runHead, run, done, none);
  const cards = new Map();
  const ended = new Map();
  let ranBefore = null; // something ran at the last paint: the finished fold opens when nothing runs any more

  // The Stop of a card or a fold: made once, kept while the coding tool can stop a task.
  function stopper(slot) {
    let b = null;
    return (t) => {
      const stop = o.stop();
      if (stop && !b) add(slot, (b = stopSquare(t, (id) => stop(id))));
      else if (!stop && b) (b.remove(), (b = null));
      if (b) b.setAttribute('aria-label', `Stop ${nameOf(t)}`);
    };
  }
  // Output and Show in the chat of a running task (a workflow's card and every other task's fold), drawn again only
  // when its call in the chat changes, so a focused button stays.
  function actions() {
    const el = h('div.chat-task-links');
    let drawnTool;
    return {
      el,
      update(t) {
        if (drawnTool === (t.toolId || null)) return;
        drawnTool = t.toolId || null;
        fill(el,
          o.show ? h('button.btn.small.ghost', { type: 'button', 'aria-label': `Output of ${nameOf(t)}`, onclick: () => o.show(t.taskId) }, 'Output') : null,
          t.toolId && o.jump ? h('button.btn.small.ghost', { type: 'button', onclick: () => o.jump(t.toolId) }, 'Show in the chat') : null);
      },
    };
  }
  function agentRow(a0) {
    const mark = h('span.chat-tv-mark', { 'aria-hidden': 'true' });
    const label = h('span.chat-tv-agentname');
    const end = h('span.chat-tv-end');
    const print = h('p.chat-tv-print');
    const el = h('details.chat-tv-agent', h('summary', mark, label, end), print);
    let was = null;
    return {
      el,
      update(a) {
        const s = agentState(a);
        if (s !== was) {
          was = s;
          el.className = `chat-tv-agent is-${s}`;
          fill(mark, s === 'done' ? icon('check', { size: 12 }) : s === 'failed' ? icon('x', { size: 12 }) : s === 'running' ? runDot() : null);
        }
        setText(label, a.label || a.agentId || 'agent');
        setText(end, s === 'done' ? (Number.isFinite(a.ms) && a.ms ? runFor(a.ms) : 'Done') : s === 'running' ? 'Running' : s === 'failed' ? 'Failed' : s === 'stopped' ? 'Stopped' : 'Waiting');
        setText(print, smallPrint(a) || 'Nothing more is known of this agent.');
      },
    };
  }
  function phaseFold(g0) {
    const title = h('span.chat-tv-phasename');
    const count = h('span.chat-tv-end');
    const dots = h('span.chat-tv-dotslot');
    const list = h('div.chat-tv-agents');
    const el = h('details.chat-tv-phase', h('summary', icon('chevronRight', { size: 14 }), title, count, dots), list);
    const agents = new Map();
    let runs = null;
    return {
      el,
      update(g) {
        // The phase that runs is open, the others closed; one he opened or closed stays so until that changes.
        if (g.runs !== runs) el.open = runs = g.runs;
        setText(title, g.title);
        setText(count, `${g.done}/${g.list.length}`);
        fill(dots, agentDots(g.list));
        keyed(agents, list, g.list, (a) => `a${a.index ?? a.agentId}`, agentRow);
      },
    };
  }
  function workflowCard(t0) {
    let t = t0;
    const title = h('strong.chat-tv-title');
    const time = h('span.chat-tv-time');
    const slot = h('span.chat-tv-stopslot');
    const what = h('p.chat-tv-what');
    const count = h('span');
    const failed = h('span.chat-tv-failed');
    const phases = h('div.chat-tv-phases');
    const stop = stopper(slot);
    const acts = actions();
    const map = new Map();
    return {
      el: h('div.chat-tv-card.chat-tv-wf', h('div.chat-tv-top', icon('grid', { size: 14 }), title, runDot(), time, slot), what, h('p.chat-tv-count', count, failed), acts.el, phases),
      update(x) {
        t = x;
        setText(title, nameOf(t));
        title.setAttribute('title', nameOf(t));
        setText(what, t.now || t.summary || '');
        what.hidden = !(t.now || t.summary);
        const w = agentWords(Array.isArray(t.agents) ? t.agents : []);
        setText(count, w.text);
        setText(failed, w.failed && w.text ? ` · ${w.failed}` : w.failed);
        stop(t);
        acts.update(t);
        setText(time, runningFor(t, o.skew()));
        keyed(map, phases, phaseGroups(t), (g) => g.key, phaseFold);
      },
      tick: () => setText(time, runningFor(t, o.skew())),
    };
  }
  function taskFold(t0) {
    let t = t0;
    const title = h('span.chat-tv-title');
    const time = h('span.chat-tv-time');
    const slot = h('span.chat-tv-stopslot');
    const now = h('p.chat-tv-what.chat-tv-now');
    const print = h('p.chat-tv-print');
    const acts = actions();
    const stop = stopper(slot);
    const el = h('details.chat-tv-card.chat-tv-task', h('summary', icon('chevronRight', { size: 14 }), kindIcon(t0), title, runDot(), time, slot), h('div.chat-tv-body', now, print, acts.el));
    return {
      el,
      update(x) {
        t = x;
        setText(title, nameOf(t));
        title.setAttribute('title', nameOf(t));
        setText(now, t.now || t.summary || '');
        now.hidden = !(t.now || t.summary);
        setText(print, [KIND[t.type] || 'Task', smallPrint(t)].filter(Boolean).join(' · '));
        stop(t);
        setText(time, runningFor(t, o.skew()));
        acts.update(t);
      },
      tick: () => setText(time, runningFor(t, o.skew())),
    };
  }
  function endedRow(t0) {
    const mark = h('span.chat-tv-mark', { 'aria-hidden': 'true' });
    const title = h('span.chat-tv-title');
    const took = h('span.chat-tv-end');
    const err = h('p.chat-tv-err');
    const main = o.show ? h('button.chat-tv-endrow', { type: 'button', onclick: () => o.show(t0.taskId) }, mark, title, took) : h('div.chat-tv-endrow', mark, title, took);
    const el = h('li', main, err);
    return {
      el,
      update(t) {
        const s = t.status === 'completed' ? 'done' : t.status === 'failed' ? 'failed' : 'stopped';
        el.className = `chat-tv-ended is-${s}`;
        fill(mark, s === 'done' ? icon('check', { size: 12 }) : s === 'failed' ? icon('x', { size: 12 }) : icon('square', { size: 10 }));
        setText(title, nameOf(t));
        main.setAttribute('title', nameOf(t));
        if (o.show) main.setAttribute('aria-label', `${nameOf(t)}, ${s === 'done' ? 'finished' : s}${tookFor(t) ? ` after ${tookFor(t)}` : ''}: open its output`);
        setText(took, tookFor(t));
        setText(err, s === 'failed' && t.error ? t.error : '');
        err.hidden = !(s === 'failed' && t.error);
      },
    };
  }
  return {
    el,
    paint(list) {
      const tasks = Array.isArray(list) ? list : [];
      const now = runningTasks(tasks);
      const gone = endedTasks(tasks);
      none.hidden = now.length + gone.length > 0;
      runHead.hidden = !now.length;
      setText(runHead, `Running ${now.length}`);
      keyed(cards, run, now, (t) => `${t.type === 'workflow' ? 'w' : 't'}:${t.taskId}`, (t) => (t.type === 'workflow' ? workflowCard(t) : taskFold(t)));
      done.hidden = !gone.length;
      const failed = gone.filter((t) => t.status === 'failed').length;
      setText(doneSaid, gone.length > failed ? `Finished ${gone.length - failed}` : 'Ended'); // as the panel says
      setText(doneFailed, failed ? ` · ${failed} failed` : '');
      keyed(ended, doneList, gone, (t) => t.taskId, endedRow);
      // Closed while something runs, open when nothing does; what he chose stays until that changes.
      const runs = now.length > 0;
      if (runs !== ranBefore) done.open = !(ranBefore = runs);
    },
    tick() {
      for (const n of cards.values()) n.tick();
    },
  };
}

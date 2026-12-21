// Progress on the page (GET /api/work/progress, src/work/pulse.mjs): the same lines as `hoprig tasks progress`, read
// from the files and never told by a model. Today shows it first ("Progress": what runs, how far, the estimate with
// its basis, what waits for you, what finished and failed in the last 24 hours); a task's runs sheet shows that
// task's part. Every number on it is the server's: nothing is worked out here.
import { kindLine, paintByItself, runningControls } from './byitself.js';
import { icon } from './icons.js';
import { api, btn, fill, h, toast } from './lib.js';
import { groupHead } from './shell.js';
import { store } from './store.js';

const enc = encodeURIComponent;
const STATE_ICON = { running: 'play', waiting: 'clock', done: 'check', failed: 'alert', stopped: 'alert', limit: 'alert' };

/**
 * A unit's title on its row. A session that is a chat of the App is named by the chat's title, as Home names it
 * (the server knows only its folder: "A session in shop"); a unit's id holds its conversation (src/work/pulse.mjs).
 */
export function unitTitle(u, sessions = store.all.flatMap((m) => m.sessions || [])) {
  if (u.type !== 'session' || typeof u.id !== 'string') return u.title;
  const conv = u.id.slice('session:'.length);
  const chat = conv && sessions.find((s) => s.kind === 'chat' && s.sessionId === conv && (s.display || s.title));
  return chat ? chat.display || chat.title : u.title;
}

const chatKey = () => JSON.stringify(store.all.flatMap((m) => m.sessions || []).filter((s) => s.kind === 'chat').map((s) => [s.sessionId, s.display || s.title]));

/** One unit as a row: its title and project, and what the server says of it; a running one its kind and its Stop. */
function unitRow(u, kind, after = () => {}, sheet = false) {
  const steps = u.steps && u.steps.agents ? `Step ${u.steps.phase || 1} of ${u.steps.phases || 1} · ${u.steps.done} of ${u.steps.agents} agents done` : null;
  // A row without a basis says nothing of it: the one line under the count says it once (noEstimateLine).
  const est = kind === 'running' && !noBasis(u) ? (u.eta.past ? u.eta.text : `${u.eta.text} (${u.basis.text})`) : null;
  const sub = kind === 'running' ? [u.sinceText ? cap(u.sinceText) : 'Running', u.model, steps, est].filter(Boolean).join(' · ')
    : kind === 'waiting' ? (u.why === 'store' ? u.reason : u.why === 'review' ? 'Finished: look at it and accept it' : u.why === 'publish' ? `${u.publish.offer === false ? 'Not published from here' : 'Ready to publish'}: ${publishText(u.publish)}` : 'Waits for your answer in its session')
      : kind === 'done' ? (u.type === 'store' ? u.reason : `Finished · used ${u.tokensText}`)
        : `${cap(u.state === 'limit' ? 'hit a usage limit' : u.state)}${u.reason ? `: ${u.reason}` : ''}`;
  return h(`div.row.static.wk-pulse-row.wk-pulse-${kind}`,
    h('span.row-icon', icon(STATE_ICON[kind === 'waiting' ? 'waiting' : kind === 'failed' ? 'failed' : kind] || 'clock')),
    h('span.row-main', h('span.row-title', unitTitle(u), u.type === 'session' ? null : h('span.wk-pulse-project', ` · ${u.project}`)), h('span.row-sub', whole(sub)),
      kind === 'running' && kindLine(u) ? h('span.row-sub.wk-pulse-kind', kindLine(u)) : null),
    kind === 'running' ? runningPart(u, after) : null,
    kind === 'waiting' && u.why === 'publish' ? publishControls(u, after, sheet) : null);
}

/** A running row's Open and Stop (byitself.js), side by side as the publish pair; one control stands alone. */
function runningPart(u, after) {
  const c = runningControls(u, { after }).filter(Boolean);
  return c.length > 1 ? h('span.wk-pulse-actions', c) : c[0] || null;
}

/**
 * "3 commits on work/x": what a run left to publish; with its repositories, each one ("the project: 1 commit on
 * work/x; code/web: 2 commits on work/x"). src/work/pulse.mjs publishWords, the same words.
 */
export function publishText(p) {
  const one = (x) => {
    const parts = [x.commits ? `${x.commits} commit${x.commits === 1 ? '' : 's'}` : null, x.changed ? `${x.changed} file${x.changed === 1 ? '' : 's'} changed` : null];
    const where = x.state === 'published' ? `on ${x.remote || 'the remote main'} already` : null;
    return where || `${parts.filter(Boolean).join(', ')}${x.branch ? ` on ${x.branch}` : ''}${x.state === 'held' && x.why ? `, not offered: ${x.why}` : ''}`;
  };
  return Array.isArray(p.repos) && p.repos.length ? p.repos.map((x) => `${x.repo === '.' ? 'the project' : x.repo}: ${one(x)}`).join('; ') : one(p);
}

/**
 * A run ready to publish (src/work/publish.mjs): its report (the task's runs sheet), and Publish, which opens an App
 * chat in the project's own folder that brings its commits in and publishes them as the project's rules say. In the
 * Report sheet (`sheet`) also Published already: its work went out another way, and it leaves Waits for you.
 */
function publishControls(u, after, sheet = false) {
  const report = btn('small ghost', { label: 'Report', title: 'What the run did: its report, commits and files', onclick: () => {
    import('./workdo.js').then((m) => m.runsSheet({ id: u.item, title: u.title, status: 'done' }, after));
  } });
  const go = btn('small primary', { icon: 'upload', label: 'Publish', title: 'Open a session that brings these commits in and publishes them by the project\'s own rules; it asks before anything hard to undo', onclick: async () => {
    go.disabled = true;
    try {
      const r = await api(`/api/work/runs/${enc(u.run)}/publish`, {});
      toast(r && r.existing && !r.chat ? 'A publish session was started for it already: look under Code' : 'The publish session started');
      if (r && r.chat) location.hash = `#/chat/${encodeURIComponent(r.chat)}`;
      else after();
    } catch (e) {
      go.disabled = false;
      toast(e.message || 'The publish session did not start', { kind: 'error' });
    }
  } });
  const already = sheet ? btn('small ghost', { icon: 'check', label: 'Published already', title: 'Its work went out another way (from a chat, by hand): take it off Waits for you. Nothing is pushed or changed', onclick: async () => {
    already.disabled = true;
    try {
      await api(`/api/work/runs/${enc(u.run)}/published`, {});
      toast('Marked published: it left Waits for you');
      after();
    } catch (e) {
      already.disabled = false;
      toast(e.message || 'It could not be marked published', { kind: 'error' });
    }
  } }) : null;
  // Nothing it can offer (its changes would take commits that are not on the remote main with them): its reason is on
  // the row, and only the report is here (and in the sheet Published already).
  if (sheet) return h('span.wk-pulse-actions', already, u.publish && u.publish.offer === false ? null : go);
  return u.publish && u.publish.offer === false ? report : h('span.wk-pulse-actions', report, go);
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const noBasis = (u) => !u.basis || u.basis.count < 2;

/** The one line under the count for the running ones without an estimate, or null when each has one. */
export function noEstimateLine(running) {
  const none = running.filter(noBasis).length;
  if (!none) return null;
  if (none === running.length) return `No estimate${none === 1 ? '' : 's'} yet: nothing like ${none === 1 ? 'it' : 'these'} has finished here.`;
  return `No estimate yet for ${none} of ${running.length}: nothing like ${none === 1 ? 'it' : 'them'} has finished here.`;
}
// "1 h 10" and "20 min" stay on one line on a phone.
const whole = (s) => s.replace(/(\d) (h|min)\b/g, '$1\u00a0$2').replace(/\bh (\d{2})\b/g, 'h\u00a0$1');

/** The parts of a progress, as sections of rows (running first). `fold`: done and failed folded in a details. */
export function progressParts(p, { title = 'Progress', byItself = null, after = () => {}, sheet = false } = {}) {
  const total = p.counts.running + p.counts.waiting + p.counts.done + p.counts.failed;
  const head = groupHead(title);
  const line = h('p.wk-pulse-line', { role: 'status' }, p.line);
  if (!total) return h('section.wk-section.wk-pulse', head, line, byItself);
  const none = noEstimateLine(p.running);
  const part = (label, list, kind) => (list.length ? h('div.wk-pulse-part', h('h3.wk-pulse-label', label), h('div.rows', list.map((u) => unitRow(u, kind, after, sheet)))) : null);
  const ended = p.done.length + p.failed.length;
  return h('section.wk-section.wk-pulse', head, line,
    none ? h('p.wk-pulse-none', none) : null,
    byItself,
    // The session status words (Home, the Operator): Working, Needs you, Ready for your review.
    part('Working', p.running, 'running'),
    part('Waits for you', p.waiting, 'waiting'),
    ended ? h('details.wk-pulse-ended', h('summary', `Finished and failed in the last 24 hours (${ended})`),
      part('Done', p.done, 'done'), part('Failed or stopped', p.failed, 'failed')) : null);
}

/**
 * Today's progress into `slot` (drawn again on each look of the page). `quiet`: nothing at all is drawn while nothing
 * ran in the last day (a new install: no "Nothing runs" over an empty list). → the progress, or null.
 */
export async function paintProgress(slot, { quiet = false } = {}) {
  try {
    const p = await api('/api/work/progress');
    // "Runs by itself" over the rows (byitself.js): only while something is on; a Stop or a change reads Progress again.
    const byItself = h('div.wk-byitself-slot');
    const after = () => paintProgress(slot, { quiet });
    const none = !(p.counts.running + p.counts.waiting + p.counts.done + p.counts.failed);
    const draw = () => (quiet && none ? fill(slot) : fill(slot, progressParts(p, { byItself, after })));
    draw();
    if (!(quiet && none)) paintByItself(byItself);
    // A chat's row takes its title from the store (unitTitle), which may answer after the progress: drawn again when
    // the chats' titles change, until the slot leaves the page.
    let seen = chatKey();
    let off = null;
    off = store.subscribe(() => {
      if (slot.isConnected === false) return off && off();
      const now = chatKey();
      if (now === seen) return;
      seen = now;
      draw();
    });
    return p;
  } catch {
    fill(slot); // the rest of Today stands without it
    return null;
  }
}

/**
 * Today's "Needs you" when it has nothing of its own: [title, sentence]. `waiting`: what Progress above lists as
 * waiting for him (a finished run to look at, a session's question), so the two never give two answers on one screen.
 */
export function needsNoneWords(waiting = 0) {
  if (waiting) return ['Nothing else needs you', `What waits for you (${waiting}) is under Progress above.`];
  return ['Nothing needs you right now', 'Tasks due in the next seven days, waiting for you or ready for your review show here, and sessions that need an OK.'];
}

/** A task's own progress, for its runs sheet (the Report): only when something of it runs or waits. */
export async function taskProgress(slot, id) {
  try {
    const p = await api(`/api/work/progress?item=${enc(id)}`);
    if (p.counts.running || p.counts.waiting) fill(slot, progressParts(p, { title: 'Now', sheet: true, after: () => taskProgress(slot, id) }));
    else fill(slot);
  } catch {
    /* the runs below stand without it */
  }
}

// The session details beside the chat on a wide screen, as the Claude Code desktop app's panel: one quiet column of
// sections divided by a hairline. Environment (icon rows: the computer, the folder (opens it in the editor), the
// branch (copies its name), the provider (its menu), the coding tool when not Claude Code, plan usage, the cost, the
// folder's instruction file, Hands-off), Context (the percent; opened, what fills it: contextview.js), Background tasks
// (taskview.js: one row per task that runs, one for the ended ones; a press opens the tasks view in the panel's place),
// Changes (+N −M, opens the editor's Changes; the pull request), Connectors (the MCP servers the coding tool named at
// its start, with their state), Who did what last and folded (parts.js). "Hide session rail" / "Show
// session rail" in the title bar and the more menu, remembered in this browser. A section with nothing true to say is
// left out (a coding tool that does not say its context, a folder that is no git repository, a session that never
// ran a task, an older computer that has no route for it). Narrower screens and phones have no panel: the status
// line and the line above the box say these things there.
import { icon } from '../icons.js';
import { api, chooseSheet, confirmSheet, copyText, errorWords, fill, h, link, openApp, toast, worktreeOf } from '../lib.js';
import { BRING_LABEL, BRING_SAID, bringIn } from './bring.js';
import { place } from './agents.js';
import { contextBody } from './contextview.js';
import { CONTEXT_SAID, billed, canCompact, caps, contextPercent, hasPlan, inFolder, limitsLine, money, toolWord } from './words.js';
import { partsCard } from './parts.js';
import { tasksSection, tasksView } from './taskview.js';


const RAIL_KEY = 'chat.rail'; // "off" when the owner hid it
export const RAIL_MIN_PX = 1100; // the width from which the rail shows (rail.css says the same)

/** Whether the owner hid the rail (in this browser). */
export function railHidden() {
  try {
    return localStorage.getItem(RAIL_KEY) === 'off';
  } catch {
    return false;
  }
}
/** The screen is wide enough for the rail (asked each time). */
export const railFits = () => typeof matchMedia !== 'undefined' && matchMedia(`(min-width: ${RAIL_MIN_PX}px)`).matches;

/** "provider" in plain words, said once beside the Provider row (the same words as Get started's). */
export const PROVIDER_SAID = 'What this session runs on: a Claude plan, an API key or a gateway.';

/**
 * The Environment section's rows: [key, text]. The Instructions row only where the server found the folder's
 * instruction file for the coding tool (its name), Hands-off only where the chat's state carries it.
 * o: { computer (its name), view (the transcript view) }
 */
export function environmentRows(v, { computer = 'This computer', view = 'normal' } = {}) {
  const lim = hasPlan(v) ? limitsLine(v.limits) : '';
  return [
    ['Computer', computer],
    v.cwd ? ['Folder', v.short || v.cwd] : null,
    v.engine && v.engine.id && v.engine.id !== 'claude' ? ['Coding tool', v.engine.label || v.engine.id] : null,
    v.profile ? ['Provider', v.profile.label] : null,
    v.branch ? ['Branch', v.branch] : null,
    lim ? ['Plan usage', lim] : null,
    // Dollars only in the Verbose view and only for a provider billed by use (a subscription's mislead).
    view === 'verbose' && billed(v) && Number.isFinite(v.costTotal) && v.costTotal > 0 ? ['Cost so far', money(v.costTotal)] : null,
    v.cwd && typeof v.instructions === 'string' && v.instructions ? ['Instructions', v.instructions] : null,
    v.handsOff ? ['Hands-off', v.handsOff.on ? 'on' : 'off'] : null,
  ].filter(Boolean);
}

/** A connector's state in plain words (Claude Code's own word where it has no other). */
export const CONNECTOR_STATE = { connected: 'Connected', failed: 'Failed', 'needs-auth': 'Needs sign-in', pending: 'Starting', disabled: 'Off' };
/** "2 connected", or how many there are when none is. */
export function connectorWords(list) {
  const n = list.filter((c) => c.status === 'connected').length;
  return n ? `${n} connected` : `${list.length} not connected`;
}

/** A long path with its middle cut ("~/Work…third-party"), so its start and its end both show. */
export function cutMiddle(s, max = 30) {
  const t = String(s || '');
  if (t.length <= max) return t;
  const head = Math.ceil((max - 1) * 0.4);
  return `${t.slice(0, head)}…${t.slice(t.length - (max - 1 - head))}`;
}
/** The folder row's words: its name, and the folder it is in (muted, the middle cut when long). */
export function folderWords(short) {
  const t = String(short || '').replace(/\/+$/, '');
  const at = t.lastIndexOf('/');
  return at <= 0 ? { name: t, where: '' } : { name: t.slice(at + 1), where: cutMiddle(t.slice(0, at)) };
}
/** The folder (and a file in it) in the code editor: the editor's own link, as the header's Files. */
export const openInEditor = (dir, file = '') => openApp('editor', link(`#/code?dir=${encodeURIComponent(dir)}${file ? `&file=${encodeURIComponent(file)}` : ''}`, null));

/** Copy branch name, as the desktop app's branch name does on a click (the rail, the status line, the session menu). */
export async function copyBranch(name) {
  if (await copyText(name)) toast(`Copied: ${name}`);
  else toast(`The browser did not let the page copy. The branch is ${name}`, { kind: 'error', ms: 8000 });
}

// What the Create PR button and Auto-fix say to the coding tool, fixed words (the desktop app's way: the tool commits and pushes, there is no commit box).
export const CREATE_PR_MESSAGE = 'Commit my changes, push the branch, and open a pull request with gh. Tell me its link when it is open.';
export const autoFixMessage = (n) => `The checks of pull request #${n} are failing. Look at them with gh pr checks, fix what fails, commit and push.`;
export const CHECKS_SAID = { passing: 'Checks passing', failing: 'Checks failing', running: 'Checks running' };

const lines = (n) => `${n} line${n === 1 ? '' : 's'}`;
const BACK_MS = 5000; // the tab came back: the changes are asked at most this often

/**
 * What the page's events (stream.js: { reset, events }) tell the rail: 'turn' (a turn ended), 'changed' (the folder
 * may have changed: a tool ran, a notice such as a rewind of files, a reconnect that drew everything again) or null.
 */
export function folderNews(r) {
  const kinds = new Set((r.events || []).map((x) => x.kind));
  if (r.reset) return 'changed';
  if (kinds.has('turn-end')) return 'turn';
  return kinds.has('tool-result') || kinds.has('notice') ? 'changed' : null;
}

/**
 * o: { A (the chat's API path), view() (the transcript view), computer() (the computer's name), changes() (open the
 * editor's Changes), providers() (the provider menu), stop(taskId), canStop(), jump(toolId), output(taskId) (a task's
 * output), handsOff() (turn Hands-off on or off, as the session menu does), compact(), onToggle(hidden), clock() (tests) }
 * → { el, paint(v), hidden(), shows(), toggle(), openTasks(), closeTasks(), changed(), turnEnded(), stop() }
 */
export function createRail(o) {
  const parts = partsCard(o); // Lead model: who did what
  let v = null;
  let hidden = railHidden();
  const env = h('div.chat-env');
  const envCard = h('section.chat-rcard', h('h2.chat-rcard-head', h('span', 'Environment')), env);
  const changesBody = h('div.chat-rcard-body');
  const changesCount = h('span.chat-rcard-end');
  const changesCard = h('section.chat-rcard.hidden', h('h2.chat-rcard-head', h('span', 'Changes'), changesCount), changesBody);
  const ctxPct = h('span.chat-rcard-end');
  const ctxMeter = h('span.chat-ctx-meter', { 'aria-hidden': 'true' }, h('span'));
  const ctxBody = h('div.chat-rcard-body');
  const ctxCard = h('details.chat-rcard.chat-rcard-fold.chat-ctx.hidden', h('summary.chat-rcard-head', { title: CONTEXT_SAID, 'aria-label': CONTEXT_SAID }, h('span', 'Context'), icon('chevronRight', { size: 14 }), ctxPct, ctxMeter), ctxBody);

  // ---------- Background tasks: a section of the panel, and the tasks view in the panel's place ----------
  const canStop = () => (o.stop && (!o.canStop || o.canStop()) ? o.stop : null);
  const skew = () => (v && Number.isFinite(v.skew) ? v.skew : 0);
  const tasks = tasksSection({ open: () => rail.openTasks(), stop: canStop, skew });
  const view = tasksView({ stop: canStop, skew, show: o.output || null, jump: o.jump || null });
  const back = h('button.btn.small.ghost.chat-tv-back', { type: 'button', 'aria-label': 'Back to the session details', title: 'Back (Esc)', onclick: () => rail.closeTasks() }, icon('back', { size: 16 }));
  const tasksPane = h('div.chat-tasksview', { role: 'region', 'aria-label': 'Background tasks', onkeydown: (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); // Esc here goes back to the panel; it does not stop the turn
    rail.closeTasks();
  } }, h('div.chat-tv-head', back, h('h2', 'Background tasks')), view.el);
  tasksPane.hidden = true;
  // ---------- Connectors: the MCP servers the coding tool named at its start, by name and state ----------
  const connEnd = h('span.chat-rcard-end');
  const connList = h('ul.chat-conn-list');
  const connCard = h('details.chat-rcard.chat-rcard-fold.chat-conn', h('summary.chat-rcard-head', h('span', 'Connectors'), icon('chevronRight', { size: 14 }), connEnd), connList);
  connCard.hidden = true;
  function paintConnectors() {
    // Not known, none, or the coding tool not running (the states are those of its last start): no row.
    const list = v && v.running && Array.isArray(v.connectors) ? v.connectors : [];
    connCard.hidden = !list.length;
    if (!list.length) return;
    const w = connectorWords(list);
    fill(connEnd, w);
    // Each name opens its sheet on the Connectors page, with the chat named (the sheet then offers "Turn off in this chat").
    const sheet = (name) => link(`#/connectors/c/${encodeURIComponent(name)}?${new URLSearchParams({ ...(v.cwd ? { project: v.cwd } : {}), chat: String(o.A || '').split('/').pop() })}`);
    fill(connList, list.map((c) => h(`li.is-${c.status === 'connected' ? 'ok' : c.status === 'failed' ? 'failed' : 'other'}`, h('a.chat-env-text', { href: sheet(c.name) }, c.name), h('span.chat-env-end', CONNECTOR_STATE[c.status] || c.status))));
  }
  const panel = h('div.chat-rail-panel', envCard, ctxCard, tasks.el, changesCard, connCard, parts.el);
  const el = h('aside.chat-rail', { 'aria-label': 'Session details' }, panel, tasksPane);
  let viewOpen = false;
  let tick = null;
  // The running times count up once a second, only while the panel shows and a task runs.
  function ticking() {
    const runs = !!(v && Array.isArray(v.tasks) && v.tasks.some((t) => t.status === 'running')) && !hidden && railFits() && !stopped;
    if (runs && !tick) {
      tick = setInterval(() => (viewOpen ? view.tick() : tasks.tick()), 1000);
      tick.unref?.();
    } else if (!runs && tick) {
      clearInterval(tick);
      tick = null;
    }
  }

  // ---------- Changes: asked of the server when the session opens and after each turn or tool ----------
  let lastC = null; // the last Changes answer
  let pr = null; // the last answer of GET /pr: { remote, ahead, gh, pr }; asked after a turn and when the rail opens, never on a timer
  let wantPr = true;
  let changesNone = false; // an older computer without the route: the card stays out for the life of the page
  let loading = null;
  let again = false;
  // One question at a time; news while it is asked asks once more after it.
  function loadChanges() {
    if (stopped || changesNone || hidden || !railFits()) return;
    if (loading) {
      again = true;
      return;
    }
    loading = askChanges().finally(() => {
      loading = null;
      if (again) {
        again = false;
        loadChanges();
      }
    });
  }
  // +N −M as the desktop app's card says it (a new file's lines count as added), and as there a click on it opens
  // the changes; nothing counted (only binary new files): no "+0 −0". Then the pull request: its line when there is
  // one, else Create PR when the folder has a remote and something to send.
  function drawChanges() {
    const c = lastC;
    if (!c) return;
    const open = pr && pr.pr;
    fill(changesCount, c.added || c.removed ? h('button.chat-rcard-count', { type: 'button', title: 'Open the changes', 'aria-label': `${lines(c.added)} added, ${c.removed} removed: open the changes`, onclick: () => o.changes() },
      h('span.chat-plus', `+${c.added}`), ' ', h('span.chat-minus', `−${c.removed}`)) : '');
    const canCreate = o.send && pr && pr.gh && pr.remote && !open && (c.files > 0 || pr.ahead !== 0);
    fill(changesBody, c.files
      ? [h('button.btn.small.ghost.chat-rail-link', { type: 'button', onclick: () => o.changes() }, `${c.files === 1 ? '1 file' : `${c.files} files`} changed${c.untracked ? ` (${c.untracked} new)` : ''}`, icon('chevronRight', { size: 14 })),
        h('ul.chat-rail-files', c.list.slice(0, 6).map((f) => h('li', h('span.chat-rail-file', inFolder(f.path, '')), f.new ? h('span.chat-rail-new', 'new') : h('span.chat-rail-n', `+${f.added} −${f.removed}`))))]
      : h('p.chat-hint', 'No changes yet since the last save point.'),
    open ? prLine(pr.pr) : null,
    // A chat on a branch of its own: Create PR (GitHub) and Bring into project (this computer, no GitHub) side by side.
    canCreate || canBring() ? h('div.chat-rail-btns', canCreate ? createButton() : null, canBring() ? bringButton() : null) : null);
  }
  const canBring = () => !!(v && worktreeOf(v.cwd));
  const bringButton = () => h('button.btn.small.secondary.chat-rail-bring', { type: 'button', title: BRING_SAID, onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await bringIn({ A: o.A, send: o.send || null, done: () => loadChanges() });
    } finally {
      b.disabled = false;
    }
  } }, icon('download', { size: 14 }), h('span', BRING_LABEL));
  const createButton = () => h('button.btn.small.secondary.chat-rail-create', { type: 'button', title: 'Ask the coding tool to commit, push the branch and open a pull request', onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await o.send(CREATE_PR_MESSAGE);
    } catch (err) {
      toast(`The message did not go: ${errorWords(err) || 'try again'}`, { kind: 'error' });
    } finally {
      b.disabled = false;
    }
  } }, icon('git', { size: 14 }), h('span', 'Create PR'));
  function prLine(p) {
    const said = CHECKS_SAID[p.checks] || '';
    const label = `Pull request #${p.number} ${p.title}${said ? `, ${said.toLowerCase()}` : ''}: open its menu`;
    return h('div.chat-rail-pr',
      h('button.btn.small.ghost.chat-rail-link.chat-rail-prtitle', { type: 'button', title: p.title, 'aria-label': label, onclick: () => prMenu(p) },
        h('span.chat-rail-prtext', `#${p.number} ${p.title}`), icon('chevronDown', { size: 12 })),
      said ? h(`p.chat-rail-checks.chat-pr-${p.checks}`, h('span.chat-pr-dot', { 'aria-hidden': 'true' }), said) : null);
  }
  async function prMenu(p) {
    const pick = await chooseSheet({ title: `#${p.number} ${p.title}`, subtitle: CHECKS_SAID[p.checks] || 'Pull request', items: [
      { value: 'open', label: 'Open', sub: 'The pull request on the web, in a new tab', icon: 'external', disabled: !p.url },
      { value: 'fix', label: 'Auto-fix', sub: p.checks === 'failing' ? 'Ask the coding tool to fix the failing checks' : 'For when the checks fail', icon: 'zap', disabled: p.checks !== 'failing' || !o.send },
      { value: 'merge', label: 'Merge when ready', sub: 'Squash and merge as soon as the checks pass', icon: 'git' },
    ] });
    if (pick === 'open' && p.url) window.open(p.url, '_blank', 'noopener');
    else if (pick === 'fix') {
      try {
        await o.send(autoFixMessage(p.number));
      } catch (err) {
        toast(`The message did not go: ${errorWords(err) || 'try again'}`, { kind: 'error' });
      }
    } else if (pick === 'merge') {
      // Others see a merge: it is never one press.
      if (!(await confirmSheet({ title: `Merge #${p.number} when ready?`, text: 'The pull request is squashed into its base branch as soon as its checks pass. Other people who work on this repository will see it.', ok: 'Merge when ready' }))) return;
      try {
        await api(`${o.A}/pr/merge`, { confirm: true, number: p.number });
        toast(`#${p.number} will merge when its checks pass`);
      } catch (err) {
        toast(`Not merged: ${errorWords(err) || 'try again'}`, { kind: 'error', ms: 8000 });
      }
    }
  }
  // The pull request of this branch (gh, on the session's computer). An older computer without the route has none.
  let prAsked = 0; // the last look at the pull request: an older answer that comes back after it is not drawn
  async function askPr() {
    const n = ++prAsked;
    try {
      const r = await api(`${o.A}/pr`);
      if (n !== prAsked) return;
      pr = r && typeof r === 'object' ? r : null;
    } catch {
      if (n !== prAsked) return;
      pr = null;
    }
    drawChanges();
  }
  async function askChanges() {
    try {
      const c = await api(`${o.A}/changes`);
      if (!c || !c.git) {
        changesCard.classList.add('hidden');
        return;
      }
      changesCard.classList.remove('hidden');
      lastC = c;
      drawChanges();
      if (wantPr) {
        wantPr = false;
        askPr(); // not waited for: gh may take seconds, and the next change is drawn meanwhile
      }
    } catch (e) {
      // No such route (the server's own "not found"): the computer is on an older Hoprig, not asked again. Any other
      // failure (this session not open for a moment, the connection) hides the card until the next news.
      if (e && e.status === 404 && e.data && e.data.error === 'not found') changesNone = true;
      changesCard.classList.add('hidden');
    }
  }

  // ---------- Context: the percent; opened, what fills it (asked of the running coding tool) ----------
  async function loadContext() {
    if (!v || !caps(v).usage || !v.running) return paintContext();
    try {
      const r = await api(`${o.A}/usage`);
      if (r && r.usage) v = { ...v, usage: r.usage };
    } catch {
      /* not running any more: what is known stays */
    }
    paintContext();
  }
  ctxCard.addEventListener('toggle', () => ctxCard.open && loadContext());
  // The window grew wide enough (or the rail came back): drawn now, not at the next news. Only while the page is
  // open: stop() removes the listener (a page left behind would ask git again at every change of the width).
  let stopped = false;
  const wide = typeof matchMedia !== 'undefined' ? matchMedia(`(min-width: ${RAIL_MIN_PX}px)`) : null;
  const onWide = (e) => e.matches && v && !stopped && rail.paint(v, true);
  wide?.addEventListener?.('change', onWide);
  // Back to the tab (or the window): what was changed outside a tool (the editor, a terminal) shows, at most every
  // few seconds.
  const clock = o.clock || Date.now;
  let backAt = 0;
  const onBack = () => {
    if (!v || document.visibilityState === 'hidden' || clock() - backAt < BACK_MS) return;
    backAt = clock();
    loadChanges();
  };
  document.addEventListener('visibilitychange', onBack);
  window.addEventListener('focus', onBack);
  function paintContext() {
    const u = (v && v.usage) || {};
    const p = contextPercent(u);
    // A coding tool that does not say how full its context is gets no section (never an empty one).
    ctxCard.classList.toggle('hidden', p === null);
    if (p === null) return;
    fill(ctxPct, p >= 100 ? 'Full' : `${p}%`);
    ctxMeter.firstChild.style.width = `${Math.min(100, p)}%`;
    if (!ctxCard.open) return; // what fills it is drawn when it is opened
    const hint = caps(v).usage ? (v.running ? 'Open again for what fills it.' : `What fills it is known while ${toolWord(v)} runs.`) : '';
    fill(ctxBody, contextBody(u, { hint, compact: o.compact && canCompact(v) ? () => o.compact() : null }));
  }

  // Each Environment row is kept by its key: what changes is written into it, a new one is put in its place, and one
  // that stays is never taken out of the page (every state update paints the panel, and a control taken out loses the
  // keyboard's focus: the Provider link).
  const envRows = new Map(); // key → { node, text, set(text) }
  const ROW_ICON = { Computer: 'monitor', Folder: 'folder', 'Coding tool': 'code', Provider: 'user', Branch: 'git', 'Plan usage': 'clock', 'Cost so far': 'zap', Instructions: 'book', 'Hands-off': 'sparkle' };
  const rowOf = (k, ...kids) => h('div.chat-env-row', { dataset: { k } }, icon(ROW_ICON[k] || 'info', { size: 16 }), ...kids);
  function envRow(k) {
    if (k === 'Provider') {
      // "provider" said in plain words where a newcomer meets it in the chat: in the row's tooltip (not as a block of text).
      // The row keeps its name ("Provider", the one word for it everywhere), with the provider at its right.
      const label = h('span.chat-env-end');
      const btn = h('button.btn.small.ghost.chat-rail-link.chat-env-wide', { type: 'button', title: `${PROVIDER_SAID} Continue on another provider`, onclick: () => o.providers() }, h('span', 'Provider'), label, icon('chevronDown', { size: 12 }));
      return { node: rowOf(k, btn), set: (x) => {
        fill(label, x);
        btn.setAttribute('aria-label', `Provider ${x}: ${PROVIDER_SAID} Continue on another provider`);
      } };
    }
    if (k === 'Branch') {
      let now = '';
      const label = h('span.chat-chip-label');
      const btn = h('button.btn.small.ghost.chat-rail-link.chat-branch', { type: 'button', title: 'Copy branch name', onclick: () => copyBranch(now) }, label, icon('copy', { size: 12 }));
      return { node: rowOf(k, btn), set: (x) => {
        now = x;
        fill(label, x);
        btn.setAttribute('aria-label', `Copy branch name ${x}`);
      } };
    }
    if (k === 'Folder') {
      const name = h('span.chat-env-name');
      const where = h('span.chat-env-where');
      const btn = h('button.btn.small.ghost.chat-rail-link.chat-env-folder', { type: 'button', onclick: () => v && openInEditor(v.cwd) }, name, where);
      return { node: rowOf(k, btn), set: (x) => {
        const w = folderWords(x);
        fill(name, w.name);
        fill(where, w.where ? `\u00a0· ${w.where}` : '');
        btn.setAttribute('title', `${x}: open in the editor`);
        btn.setAttribute('aria-label', `Folder ${x}: open in the editor`);
      } };
    }
    if (k === 'Instructions') {
      let file = '';
      const end = h('span.chat-env-end');
      const btn = h('button.btn.small.ghost.chat-rail-link.chat-env-wide', { type: 'button', onclick: () => v && file && openInEditor(v.cwd, file) }, h('span', 'Instructions'), end);
      return { node: rowOf(k, btn), set: (x) => {
        file = x;
        fill(end, x);
        btn.setAttribute('title', `Open ${x}, what ${toolWord(v)} reads first in this folder`);
        btn.setAttribute('aria-label', `Instructions: open ${x} in the editor`);
      } };
    }
    if (k === 'Hands-off') {
      // The same act as the session menu's Turn on Hands-off / Stop Hands-off (page.js act.handsOff, with its consent
      // sheet); the switch shows the state the chat reports, not the press.
      const sw = h('input.switch', { type: 'checkbox', role: 'switch', 'aria-label': 'Hands-off for this session', onchange: () => {
        sw.checked = !sw.checked;
        o.handsOff?.();
      } });
      return { node: rowOf(k, h('span.chat-env-text', { title: 'Hoprig answers what the tool marks as recommended, or with your note' }, 'Hands-off'), sw), set: (x) => {
        sw.checked = x === 'on';
      } };
    }
    const text = h('span.chat-env-text');
    const end = k === 'Plan usage' || k === 'Cost so far' ? h('span.chat-env-end') : null;
    // A row whose name is only its icon (Computer, Coding tool): the name in a word only a screen reader says.
    return { node: rowOf(k, end ? null : h('span.chat-sr', `${k}: `), text, end), set: (x) => {
      fill(text, end ? k : x);
      if (end) fill(end, x);
      text.setAttribute('title', end ? `${k}: ${x}` : x);
    } };
  }
  function paintEnv() {
    const rows = environmentRows(v, { computer: o.computer(), view: o.view() });
    for (const k of [...envRows.keys()]) if (!rows.some(([name]) => name === k)) envRows.delete(k);
    place(env, rows.map(([k, x]) => {
      let row = envRows.get(k);
      if (!row) envRows.set(k, (row = envRow(k)));
      if (row.text !== x) row.set((row.text = x));
      return row.node;
    }));
  }

  const rail = {
    el,
    hidden: () => hidden,
    /** The panel is on the screen: wide enough, not hidden, not given to the diff or preview pane. */
    shows: () => !hidden && railFits() && !(el.closest && el.closest('.chat-diff-open')),
    /** The tasks view in the panel's place (wider while it is open); the focus goes to its Back. */
    openTasks() {
      viewOpen = true;
      panel.hidden = true;
      tasksPane.hidden = false;
      el.classList.add('chat-rail-tv');
      view.paint((v && v.tasks) || []);
      back.focus();
    },
    closeTasks() {
      if (!viewOpen) return;
      viewOpen = false;
      tasksPane.hidden = true;
      panel.hidden = false;
      el.classList.remove('chat-rail-tv');
      tasks.paint((v && v.tasks) || []);
      // Opened where the session has no task (the more menu): the section is hidden, so the panel's first control.
      (tasks.el.hidden ? panel : tasks.el).querySelector?.(tasks.el.hidden ? 'button' : '.chat-rt-head')?.focus();
    },
    toggle() {
      hidden = !hidden;
      try {
        localStorage.setItem(RAIL_KEY, hidden ? 'off' : 'on');
      } catch {
        /* a private window: for this page only */
      }
      o.onToggle?.(hidden);
      ticking();
      if (!hidden && v) rail.paint(v, true);
    },
    paint(state, force = false) {
      const first = !v;
      v = state;
      ticking();
      if (hidden || !railFits()) return; // nothing drawn that nobody sees; drawn again when it shows
      paintEnv();
      paintContext();
      paintConnectors();
      if (viewOpen) view.paint(v.tasks || []);
      else tasks.paint(v.tasks || []);
      if (first || force) {
        wantPr = true;
        loadChanges();
        parts.load(v);
      }
    },
    /** The page went: nothing more is asked or drawn. */
    stop() {
      stopped = true;
      ticking();
      wide?.removeEventListener?.('change', onWide);
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    },
    /** A tool ran, a notice came, the events were drawn again (folderNews): the folder may have changed. */
    changed: () => v && loadChanges(), // before the first state its paint asks
    /**
     * A turn ended: the folder may have changed, and the Context card, while it is open, asks again what fills the
     * context (the parts it shows were of the size before the turn).
     */
    turnEnded() {
      wantPr = true;
      loadChanges();
      parts.load(v);
      if (ctxCard.open) loadContext();
    },
  };
  return rail;
}

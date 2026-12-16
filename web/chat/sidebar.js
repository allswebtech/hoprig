// The session list at the left of the App on a wide screen, as the Claude Code desktop app's sidebar: "+ New" at its
// top, then the sessions of every computer the dashboard knows (App sessions and terminals): Pinned on top, then by date
// (Today, Yesterday, Last 7 days, Older) by default, every row one line (a dot for its state, the name, its folder's
// name small at the right; a second line only for a session that needs the owner or failed), the one open now marked
// as current. A press on a group's heading folds it (Older starts folded; the open session always stays in view). The
// Group and sort icon shows on hover over the list's heading (always on a touch screen; a sheet on a phone): Group by
// Date, Folder, State, Computer or None, Sort by Recent activity or Name, Archived (this computer's archived App
// sessions, to continue one), Select to delete (several at once), Trash (Put back), Reset to defaults and View all
// (Home, which lists them all). A row's own menu (its ⋯ button on hover or focus, always on a touch screen; a
// right-click; the right arrow): Pin, Open in new window, Archive, Delete. Remembered in this browser (sidegroups.js).
// Search at the top of the list (a search sign on a phone opens it): what is typed keeps the sessions whose name holds
// it (no request); a pause or Enter asks the computer for the conversations whose words hold it (GET
// /api/chats/search, src/chat/search.mjs), each hit with its chat, project, time and one line, the words marked.
// A row's state and time are in its title. Over the chat (below SIDE_MIN_PX) the list has a head: Home and a close
// button. Archive asks nothing (a toast with Undo), only for a session that is working. Below SIDE_MIN_PX the list is not beside the chat: the head's list button opens it over the chat (overlay()). It reads the dashboard's store (store.js), the same list Home draws.
import { icon } from '../icons.js';
import { ago, api, bgCommandNote, chooseSheet, confirmSheet, fill, chatFullTime as fullTime, h, link, needsYou, prefs, stateOf, toast, worktreeOf } from '../lib.js';
import { failText } from './words.js';
import { endPaneShells } from './termpane.js';
import { deleteNow, notPickable, pickToDelete, trashSheet } from './deletes.js';
import { closeMenuOf, openMenu } from '../desktop/menu.js';
import { sessionHref } from '../sessionitem.js';
import { oneCardPerKey } from '../onecard.js';
import { asSheet } from './menu.js';
import { DATE_GROUPS, dateGroupOf, foldKey, getFolds, isOpen, livePins, pinKey, resetFolds, setFold, setPin } from './sidegroups.js';
import { closePreviews } from './previewlist.js';

const FIND_PAUSE_MS = 500; // a pause in typing this long asks for the words of the conversations
export const SIDE_MIN_PX = 900; // the width from which the list shows (sidebar.css says the same)
/** The screen is wide enough for the list (asked each time). */
export const sideFits = () => typeof matchMedia !== 'undefined' && matchMedia(`(min-width: ${SIDE_MIN_PX}px)`).matches;

// Date first: the default for a browser that never chose (one that chose before keeps its choice). None: one list.
export const GROUP_BY = [['date', 'Date'], ['folder', 'Folder'], ['state', 'State'], ['computer', 'Computer'], ['none', 'None']];
export const SORT_BY = [['recent', 'Recent activity'], ['name', 'Name']];
// The state groups, in Home's order (home.js GROUPS): what needs the owner first.
const STATES = [['needs', 'Needs you', ['attention', 'limit']], ['working', 'Working', ['working', 'starting']], ['waiting', 'Waits for your message', ['waiting', 'ended']], ['terminals', 'Terminals', ['shell']]];

const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '') || 'No folder';
const when = (s) => s.statusAt || s.activity || s.created || 0;
/** The branch a session works on when it runs in a chat's own worktree, else null (its group is its project). */
export const branchOf = (s) => (worktreeOf(s.cwd) || {}).branch || null;
export const nameOf = (s) => s.display || s.title || s.name || '';
/** The name of the folder a session works in (a chat on a branch of its own: its project's), or '' with none. */
export const folderOf = (s) => {
  const wt = worktreeOf(s.cwd);
  const dir = wt ? wt.project : s.cwd || '';
  return dir ? base(dir) : '';
};
/**
 * Archive an App session of this computer, as the desktop app does: no question first, a toast "Archived" with Undo (which
 * opens the same conversation again, with its name). It asks only for a session that is working ("Archive anyway"). A
 * session with no message of its own (a fork not written to yet) has nothing to keep: the toast says so, no Undo.
 * o: { chatId, title (its name, given back by Undo), working, refresh() (the list is read again), gone() (the page of
 * this session goes) } → true when it was archived.
 */
export async function archiveSession({ chatId, title = '', working = false, cwd = '', refresh = null, gone = null }) {
  if (working && !(await confirmSheet({ title: 'Archive this session?', text: 'It is working: archiving stops it. The conversation is kept.', ok: 'Archive anyway' }))) return false;
  // Its preview runs: stop it too, or keep it running (it stays under All previews); closing the question keeps the chat.
  const previews = await closePreviews(chatId);
  if (!previews) return false;
  // A session on a branch of its own (its folder is under .claude/worktrees/) with changes not committed: they stay in that
  // folder, but the owner is told first.
  if (/[\\/]\.claude[\\/]worktrees[\\/]/.test(String(cwd))) {
    const c = await api(`/api/chats/${chatId}/changes`).catch(() => null);
    if (c && c.git && c.files > 0 && !(await confirmSheet({ title: 'Archive this session?', text: `Its branch has ${c.files} change${c.files === 1 ? '' : 's'} that are not committed. They stay in its folder; archiving does not remove them.`, ok: 'Archive anyway' }))) return false;
  }
  let r;
  try {
    r = await api(`/api/chats/${chatId}/close`, previews === 'keep' ? { keepPreviews: true } : {});
  } catch (e) {
    toast(failText(e), { from: e, kind: 'error' });
    return false;
  }
  endPaneShells(chatId); // the pane's own shells go with the chat
  refresh?.();
  gone?.();
  const restore = r && r.restore;
  if (!restore) {
    toast('Closed. It had no message of its own, so there is nothing to keep under Archived.', { ms: 8000 });
    return true;
  }
  toast('Archived', { ms: 8000, action: { label: 'Undo', run: async () => {
    try {
      await api('/api/chats', title ? { ...restore, title: String(title).slice(0, 80) } : restore);
      refresh?.();
    } catch (e) {
      toast(failText(e), { from: e, kind: 'error' });
    }
  } } });
  return true;
}

/** An App session of this computer that Delete takes: Claude Code's (another coding tool's is archived). */
export const deletable = (s) => s.kind === 'chat' && (s.machine ?? null) === null && (s.tool || 'claude') === 'claude';

/**
 * The list's groups. machines: the store's (store.all: { machine, machineLabel, status, sessions }); o: { group
 * ('date' | 'folder' | 'state' | 'computer' | 'none'), sort ('recent' | 'name'), multi (several computers: a folder
 * group names its computer), pins (the pinned keys, sidegroups.js pinKey: those sessions are in Pinned, first, and
 * only there), now (the clock of the date groups) } → [{ key, label ('' for None's one group: no heading), sub (a
 * computer's name or ''), title (the folder's path), needs (how many need the owner), sessions }]. A computer that
 * cannot be reached adds nothing (Home says why).
 */
export function sideGroups(machines, { group = 'date', sort = 'recent', multi = false, pins = [], now = Date.now() } = {}) {
  // One row per conversation (onecard.js), as on Home.
  const all = oneCardPerKey((machines || []).filter((m) => m && m.status === 'online').flatMap((m) => (m.sessions || []).map((s) => ({ ...s, machine: s.machine ?? m.machine ?? null, machineLabel: s.machineLabel || m.machineLabel || 'This computer' }))));
  const bySort = sort === 'name' ? (a, b) => nameOf(a).localeCompare(nameOf(b)) || when(b) - when(a) : (a, b) => when(b) - when(a) || nameOf(a).localeCompare(nameOf(b));
  const groups = new Map();
  const put = (key, made, s) => {
    if (!groups.has(key)) groups.set(key, { key, ...made, sessions: [] });
    groups.get(key).sessions.push(s);
  };
  const pinned = new Set(pins);
  for (const s of all) {
    if (pinned.has(pinKey(s))) put('pinned', { label: 'Pinned', sub: '', title: '' }, s);
    else if (group === 'date') {
      const d = dateGroupOf(when(s), now);
      put(d, { label: DATE_GROUPS.find(([k]) => k === d)[1], sub: '', title: '' }, s);
    } else if (group === 'none') put('all', { label: '', sub: '', title: '' }, s);
    else if (group === 'state') {
      const st = stateOf(s).key;
      const g = STATES.find(([, , keys]) => keys.includes(st)) || STATES[2];
      put(g[0], { label: g[1], sub: '', title: '' }, s);
    } else if (group === 'computer') put(`m:${s.machine ?? '~'}`, { label: s.machineLabel, sub: '', title: '' }, s);
    else {
      // A chat in its own worktree is listed under its project, not as a project of its own.
      const wt = worktreeOf(s.cwd);
      const dir = wt ? wt.project : s.cwd || '';
      put(`${s.machine ?? '~'}|${dir}`, { label: base(dir), sub: multi ? s.machineLabel : '', title: (wt ? String(s.short || '').replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '') : s.short) || dir }, s);
    }
  }
  const out = [...groups.values()];
  for (const g of out) {
    g.sessions.sort(bySort);
    g.needs = g.sessions.filter(needsYou).length;
  }
  const pin = out.findIndex((g) => g.key === 'pinned');
  const top = pin < 0 ? [] : out.splice(pin, 1);
  if (group === 'state') out.sort((a, b) => STATES.findIndex((x) => x[0] === a.key) - STATES.findIndex((x) => x[0] === b.key));
  else if (group === 'date') out.sort((a, b) => DATE_GROUPS.findIndex((x) => x[0] === a.key) - DATE_GROUPS.findIndex((x) => x[0] === b.key));
  else if (sort === 'name') out.sort((a, b) => a.label.localeCompare(b.label) || a.sub.localeCompare(b.sub));
  else out.sort((a, b) => when(b.sessions[0]) - when(a.sessions[0]));
  return [...top, ...out];
}

/** What Select to delete offers: Claude Code's App sessions of this computer, newest first (store: store.js). */
export const deletableHere = (store) => ((store.all || []).find((m) => (m.machine ?? null) === null) || { sessions: [] }).sessions
  .map((s) => ({ ...s, machine: s.machine ?? null })).filter(deletable).sort((a, b) => when(b) - when(a));

/** Is `s` the session open now? current: { chat (its id), machine (null: this computer) } */
export const isCurrent = (s, current) => !!current && s.kind === 'chat' && s.chatId === current.chat && (s.machine ?? null) === (current.machine ?? null);

/**
 * The session `d` rows on from the open one (1: the next, -1: the previous) in the list's order as drawn (`groups`:
 * sideGroups, or foldGroups: a folded group's rows are not drawn, so not walked), round at the ends, as the desktop
 * app's Ctrl+Shift+] and [ go. Null with fewer than two sessions.
 */
export function sessionAfter(groups, current, d) {
  const rows = (groups || []).flatMap((g) => g.shown || g.sessions);
  if (rows.length < 2) return null;
  const i = rows.findIndex((s) => isCurrent(s, current));
  if (i < 0) return d > 0 ? rows[0] : rows[rows.length - 1];
  return rows[(i + (d > 0 ? 1 : -1) + rows.length) % rows.length];
}

/**
 * The groups as drawn: each with `fold` (its key among the folds), `open` and `shown` (its rows on the page: all of an
 * open group's; of a folded one only the session open now, which is never hidden). None's one group has no heading,
 * so it never folds. grouping: the Group by choice; folds: sidegroups.js getFolds().
 */
export function foldGroups(groups, grouping, folds, current) {
  return groups.map((g) => {
    const fold = foldKey(grouping, g);
    const open = !g.label || isOpen(folds, fold);
    return { ...g, fold, open, shown: open ? g.sessions : g.sessions.filter((s) => isCurrent(s, current)) };
  });
}

/**
 * o: { store (store.js: all, multi, subscribe), current: { chat, machine }, newSession() (the "+ New" button), onOverlay(on) (the
 * list opened or closed over the chat) }
 * → { el, stop() }
 */
export function createSidebar(o) {
  let group = prefs.get('chat.side.group', 'date');
  let sort = prefs.get('chat.side.sort', 'recent');
  if (!GROUP_BY.some(([k]) => k === group)) group = 'date';
  if (!SORT_BY.some(([k]) => k === sort)) sort = 'recent';
  let menu = null;
  let over = null; // the list opened over the chat below SIDE_MIN_PX: { scrim, off() }
  // One tab stop for the whole list (the open session, else the first), the arrow keys inside it, over the groups'
  // headings and the rows as drawn: with many sessions the keyboard would otherwise tab through every row before it
  // reaches the chat.
  const ITEMS = '.chat-side-gbtn, .chat-side-row';
  const list = h('nav.chat-side-list', { 'aria-label': 'Sessions (arrow keys move between them, right arrow opens a row\'s menu or a group, left arrow closes a group)', onkeydown: (e) => {
    const rows = [...list.querySelectorAll(ITEMS)];
    const i = rows.indexOf(e.target);
    if (i < 0) return;
    const heading = rows[i].classList.contains('chat-side-gbtn');
    // A heading: the right arrow opens its group, the left arrow closes it. A row: the right arrow opens its menu, the
    // ⋯ button's (the menu key opens it as a right-click).
    if (e.key === 'ArrowRight' || (e.key === 'ArrowLeft' && heading)) {
      e.preventDefault();
      if (!heading) return rows[i].parentNode.querySelector('.chat-side-more')?.click();
      if ((rows[i].getAttribute('aria-expanded') === 'true') !== (e.key === 'ArrowRight')) rows[i].click();
      return;
    }
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to === null || !rows[to]) return;
    e.preventDefault();
    for (const r of rows) r.setAttribute('tabindex', r === rows[to] ? '0' : '-1');
    rows[to].focus();
  } });
  function rove() {
    const rows = [...list.querySelectorAll(ITEMS)];
    const stop = rows.find((r) => r.classList.contains('current')) || rows[0];
    for (const r of rows) r.setAttribute('tabindex', r === stop ? '0' : '-1');
  }
  // ---------- search ----------
  const findBox = h('input.field.chat-side-find', { type: 'search', placeholder: 'Search sessions', 'aria-label': 'Search sessions: names as you type, then the words of the conversations', autocomplete: 'off', spellcheck: 'false',
    oninput: () => typed(), onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        findWords(true);
      } else if (e.key === 'Escape' && (findBox.value || el.classList.contains('chat-side-finding'))) {
        e.preventDefault();
        e.stopPropagation(); // the list over the chat stays open: Esc empties the field first
        findBox.value = '';
        el.classList.remove('chat-side-finding');
        typed();
        findBtn.focus();
      }
    } });
  const findBtn = h('button.btn.icon.ghost.chat-side-findbtn', { type: 'button', title: 'Search sessions', 'aria-label': 'Search sessions', onclick: () => {
    el.classList.add('chat-side-finding');
    findBox.focus();
  } }, icon('search', { size: 16 }));
  const found = h('section.chat-side-found.hidden', { 'aria-label': 'Found in the conversations', 'aria-live': 'polite' });
  const findWord = () => String(findBox.value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  let findTimer = null;
  let asked = 0; // the newest search asked: an older answer that comes late is not drawn
  let searched = '';
  function typed() {
    paint();
    clearTimeout(findTimer);
    const q = findWord();
    if (q.length < 2) {
      asked++;
      searched = '';
      found.classList.add('hidden');
      return fill(found);
    }
    findTimer = setTimeout(() => findWords(), FIND_PAUSE_MS);
  }
  async function findWords(now = false) {
    clearTimeout(findTimer);
    const q = findWord();
    if (q.length < 2 || (!now && q === searched)) return;
    searched = q;
    const mine = ++asked;
    found.classList.remove('hidden');
    fill(found, h('p.chat-side-empty', 'Searching the conversations…'));
    let r;
    try {
      r = await api(`/api/chats/search?q=${encodeURIComponent(q)}`);
    } catch (e) {
      if (mine === asked) fill(found, h('p.chat-side-empty', failText(e)));
      return;
    }
    if (mine !== asked) return;
    fill(found, h('h2.chat-side-ghead', h('span.chat-side-glabel', 'In the conversations')),
      r.hits.length ? h('ul', r.hits.map((x) => h('li', h('a.chat-side-hit', { href: link(`#/chat/${x.chat}${x.messageId ? `?at=${encodeURIComponent(x.messageId)}` : ''}`) },
        h('span.chat-side-hit-head', h('span.chat-side-name', x.title), h('span.chat-side-folder', [x.project, ago(x.at)].filter(Boolean).join(' · '))),
        h('span.chat-side-hit-line', x.who === 'you' ? h('span.chat-side-hit-who', 'You: ') : null, x.line.before, h('mark', x.line.match), x.line.after))))) : h('p.chat-side-empty', 'No conversation holds these words.'),
      r.cut ? h('p.chat-side-empty', `These are the newest ${r.hits.length} chats that hold the words. Add a word to find fewer.`) : null);
  }
  const sortBtn = h('button.btn.icon.ghost.chat-side-sort', { type: 'button', title: 'Group and sort', 'aria-label': 'Group and sort', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => sortMenu() }, icon('sort', { size: 15 }));
  const el = h('aside.chat-side', { 'aria-label': 'Session list' },
    // Over the chat only (sidebar.css): the way Home and the way out, as the Claude apps' drawer has them.
    h('div.chat-side-over-head',
      h('a.btn.ghost.chat-side-home', { href: link('#/'), onclick: () => overlay(false) }, icon('home', { size: 18 }), h('span', 'Home')),
      h('button.btn.icon.ghost.chat-side-close', { type: 'button', title: 'Close the list', 'aria-label': 'Close the list', onclick: () => overlay(false) }, icon('x', { size: 18 }))),
    h('div.chat-side-top', h('button.btn.secondary.chat-side-new', { type: 'button', onclick: () => o.newSession() }, icon('plus', { size: 16 }), h('span', 'New'))),
    h('div.chat-side-findrow', findBox), found,
    h('div.chat-side-head', h('span', 'Sessions'), findBtn, sortBtn),
    list);

  // The list's menu, as the desktop app's: Group by and Sort by with the choice now muted at their right, each opening
  // its choices (a check on the one chosen); under a hairline what else the list does. On a phone the same in sheets.
  const choose = (k, x) => {
    if (k === 'group') group = x;
    else sort = x;
    prefs.set(`chat.side.${k}`, x);
    paint();
  };
  const labelOf = (pairs, k) => (pairs.find(([x]) => x === k) || [k, k])[1];
  // Computer only with several computers (or when chosen before); None after a hairline, as the desktop app's.
  const groupChoices = () => GROUP_BY.filter(([k]) => k !== 'computer' || o.store.multi || group === 'computer');
  const others = () => [
    ['archived', 'Archived', 'archive', () => archivedSheet()],
    ['delete', 'Select to delete', 'checkAll', () => pickHere()],
    ['trash', 'Trash', 'trashBack', () => trashSheet({ after: () => o.store.refresh?.() })],
    ['reset', 'Reset to defaults', 'undo', () => resetList()],
    ['all', 'View all', 'home', () => { location.hash = link('#/'); }],
  ];
  // Group, sort and the folds back to how a new browser has them; the pins stay (they are the owner's own picks).
  function resetList() {
    group = 'date';
    sort = 'recent';
    prefs.set('chat.side.group', group);
    prefs.set('chat.side.sort', sort);
    resetFolds();
    last = '';
    paint();
  }
  function sortMenu() {
    if (asSheet()) return sortSheet();
    const r = sortBtn.getBoundingClientRect();
    const radio = (k, pairs, now) => pairs.map(([x, label]) => ({ label, checked: now === x, run: () => choose(k, x) }));
    const g = radio('group', groupChoices(), group);
    const none = g.findIndex((it) => it.label === 'None');
    if (none > 0) g.splice(none, 0, null);
    const rest = others().map(([, label, ic, run]) => ({ label, icon: ic, run }));
    menu = openMenu(r.left, r.bottom + 4, [
      { label: 'Group by', icon: 'grid', note: labelOf(GROUP_BY, group), items: g },
      { label: 'Sort by', icon: 'clock', note: labelOf(SORT_BY, sort), items: radio('sort', SORT_BY, sort) },
      null,
      ...rest.slice(0, 3),
      null,
      ...rest.slice(3),
    ], 'Group and sort', { from: sortBtn });
  }
  // A phone: the menu as a sheet, Group by and Sort by each a second sheet of their choices.
  async function sortSheet() {
    const pick = await chooseSheet({ title: 'Sessions', items: [
      { value: 'group', label: 'Group by', sub: labelOf(GROUP_BY, group), icon: 'grid' },
      { value: 'sort', label: 'Sort by', sub: labelOf(SORT_BY, sort), icon: 'clock' },
      ...others().map(([value, label, ic]) => ({ value, label, icon: ic })),
    ] });
    if (pick === 'group' || pick === 'sort') {
      const pairs = pick === 'group' ? groupChoices() : SORT_BY;
      const now = pick === 'group' ? group : sort;
      const x = await chooseSheet({ title: pick === 'group' ? 'Group by' : 'Sort by', items: pairs.map(([value, label]) => ({ value, label, current: value === now })) });
      if (x !== null && x !== undefined) choose(pick, x);
      return;
    }
    others().find(([value]) => value === pick)?.[3]();
  }

  // The archived App sessions of this computer (GET /api/chats/archived): one is continued in a new App session.
  async function archivedSheet() {
    let list;
    try {
      list = (await api('/api/chats/archived')).list || [];
    } catch (e) {
      return toast(failText(e), { from: e, kind: 'error' });
    }
    const pick = await chooseSheet({
      title: 'Archived sessions',
      subtitle: list.length ? 'Of this computer. Choose one to unarchive it: its conversation goes back to the list.' : 'Nothing archived on this computer yet. Archive is in a session\'s menu.',
      items: list.map((x, i) => ({ value: String(i), label: x.title || 'Untitled session', sub: `${x.short} · ${ago(x.at)}`, icon: 'archive', badge: 'Unarchive' })),
    });
    if (pick === null || pick === undefined || !list[Number(pick)]) return;
    const x = list[Number(pick)];
    try {
      const r = await api('/api/chats', { dir: x.cwd, tool: x.tool, profile: x.profile, sessionId: x.conversationId });
      location.hash = link(`#/chat/${r.id}`);
    } catch (e) {
      toast(failText(e), { from: e, kind: 'error' });
    }
  }

  // Select to delete: the open session among the deleted ones goes Home, as the row's and the session's Delete do.
  async function pickHere() {
    const r = await pickToDelete(mineHere(), nameOf, { after: () => o.store.refresh?.() });
    if (r && o.current && r.deleted.some((x) => x.chat === o.current.chat) && (o.current.machine ?? null) === null) location.hash = link('#/');
  }

  // A row's own menu, as the desktop app's: its ⋯ button (on hover, on the keyboard's focus, always on a touch
  // screen), a right-click or the keyboard's menu key. Open in a new window; Archive and Delete for an App session here.
  function rowMenu(e, s) {
    e.preventDefault();
    e.stopPropagation?.();
    const pinned = livePins(o.store.all || []).includes(pinKey(s));
    const items = [
      { label: pinned ? 'Unpin' : 'Pin', icon: 'pin', run: () => { setPin(s, !pinned); paint(); } },
      { label: 'Open in new window', icon: 'external', run: () => window.open(link(sessionHref(s)), '_blank', 'noopener') },
    ];
    if (s.kind === 'chat' && (s.machine ?? null) === null) {
      items.push({ label: 'Archive', icon: 'archive', run: () => archiveSession({ chatId: s.chatId, title: s.title, cwd: s.cwd, working: ['working', 'starting'].includes(stateOf(s).key), refresh: () => o.store.refresh?.(), gone: () => isCurrent(s, o.current) && (location.hash = link('#/')) }) });
    }
    if (deletable(s)) {
      const why = notPickable(s);
      items.push({ label: 'Delete', icon: 'trash', danger: true, ...(why ? { label: `Delete (${why.charAt(0).toLowerCase()}${why.slice(1)})`, disabled: true } : {}), run: async () => {
        const r = await deleteNow({ chats: [s.chatId] }, [nameOf(s)], { after: () => o.store.refresh?.() });
        if (r && r.deleted.length && isCurrent(s, o.current)) location.hash = link('#/');
      } });
    }
    const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : (() => {
      const r = e.currentTarget.getBoundingClientRect();
      return { x: r.left, y: r.bottom + 4 };
    })();
    menu = openMenu(at.x, at.y, items, nameOf(s), { from: e.currentTarget });
  }

  // The App sessions of this computer in the list, newest first: what Select to delete offers.
  const mineHere = () => deletableHere(o.store);

  // The state, the time, the computer and the branch are in the row's title: the row itself is the name and a dot.
  const rowTitle = (head, at, tail) => `${head}${Number(at) ? ` · ${ago(Number(at))} (${fullTime(Number(at))})` : ''}${tail}`;
  /** The second line: only for a session that needs the owner (an OK, a question, a limit) or failed. */
  const secondLine = (s, st) => (needsYou(s) || s.endedInError ? { text: st.text, bad: !['attention', 'limit'].includes(st.key) } : null);
  let last = '';
  let arrived = false; // the group of the session open now was opened once, when the page came
  // The groups as drawn (foldGroups): the next and previous session keys walk the same.
  function drawn() {
    const all = o.store.all || [];
    const q = findWord();
    // A word in the search field: only the sessions whose name holds it, every group open.
    const machines = q ? all.map((m) => ({ ...m, sessions: (m.sessions || []).filter((s) => nameOf(s).toLowerCase().includes(q)) })) : all;
    const groups = sideGroups(machines, { group, sort, multi: !!o.store.multi, pins: livePins(all) });
    if (q) return groups.map((g) => ({ ...g, fold: foldKey(group, g), open: true, shown: g.sessions }));
    // Coming to a session in a folded group opens that group: the open session is never hidden.
    if (!arrived && o.current) {
      const home = groups.find((g) => g.label && g.sessions.some((s) => isCurrent(s, o.current)));
      if (home) {
        arrived = true;
        if (!isOpen(getFolds(), foldKey(group, home))) setFold(foldKey(group, home), true);
      }
    }
    return foldGroups(groups, group, getFolds(), o.current);
  }
  // A press on a group's heading folds or opens it; the keyboard stays on that heading.
  function fold(g) {
    setFold(g.fold, !g.open);
    paint();
    [...list.querySelectorAll('.chat-side-gbtn')].find((b) => b.dataset.fold === g.fold)?.focus();
  }
  function paint() {
    const multi = !!o.store.multi;
    const groups = drawn();
    // Drawn again only when something it shows changed (the store asks every few seconds); the times are kept fresh.
    const key = JSON.stringify([findWord(), group, sort, multi, groups.map((g) => [g.key, g.label, g.sub, g.open, g.needs, g.shown.map((s) => [s.machine, s.name, nameOf(s), folderOf(s), stateOf(s).key, s.chatId])])]);
    if (key === last) {
      for (const a of list.querySelectorAll('a[data-at]')) a.title = rowTitle(a.dataset.head, a.dataset.at, a.dataset.tail);
      return;
    }
    last = key;
    if (!groups.length) return fill(list, h('p.chat-side-empty', findWord() ? 'No session has these words in its name.' : 'No sessions yet.'));
    fill(list, groups.map((g) => h(`section.chat-side-group${g.label ? '' : '.bare'}`, { 'aria-label': g.label || 'Sessions' },
      // A heading is a button that folds its group (None's one group has none). A folded group says how many of its
      // sessions need the owner; a Folder group always does.
      g.label ? h('h2.chat-side-ghead', { title: `${g.title || g.label}${g.sub ? ` · ${g.sub}` : ''}` }, // both names whole, where either is cut
        h('button.chat-side-gbtn', { type: 'button', 'aria-expanded': String(g.open), dataset: { fold: g.fold }, onclick: () => fold(g) },
          group === 'folder' && g.key !== 'pinned' ? icon('folder', { size: 13 }) : null,
          h('span.chat-side-glabel', g.label), g.sub ? h('span.chat-side-gsub', g.sub) : null,
          icon(g.open ? 'chevronDown' : 'chevronRight', { size: 12 })),
        g.needs && (!g.open || (group === 'folder' && g.key !== 'pinned')) ? h('span.chat-side-gneeds', { title: `${g.needs} need${g.needs === 1 ? 's' : ''} you` }, String(g.needs)) : null) : null,
      g.shown.length ? h('ul', g.shown.map((s) => {
        const st = stateOf(s);
        const cur = isCurrent(s, o.current);
        const needs = needsYou(s);
        const at = when(s);
        const head = `${nameOf(s)}: ${st.text}`;
        const tail = `${multi && (group !== 'computer' || g.key === 'pinned') && !g.sub ? ` · ${s.machineLabel}` : ''}${branchOf(s) ? ` · ${branchOf(s)}` : ''}`;
        const second = secondLine(s, st);
        // Its folder's name at the right, where the heading does not say it (left out when it is the session's name).
        const dir = group !== 'folder' || g.key === 'pinned' ? folderOf(s) : '';
        const folder = dir && dir !== nameOf(s) ? dir : '';
        return h('li.chat-side-item', h(`a.chat-side-row.st-${st.key}${needs ? '.needs' : ''}${cur ? '.current' : ''}`, {
          href: sessionHref(s), ...(cur ? { 'aria-current': 'page' } : {}), oncontextmenu: (e) => rowMenu(e, s),
          title: rowTitle(head, at, tail), dataset: { head, at: at || '', tail },
        },
        h('span.chat-side-dot', { 'aria-hidden': 'true' }),
        // One line: the name. Only what needs the owner or failed says so under it, in words (as Claude Code's rows
        // are only the name and a status circle).
        h('span.chat-side-text',
          h('span.chat-side-name', nameOf(s)),
          second ? h(`span.chat-side-meta${second.bad ? '.bad' : ''}`, { 'aria-hidden': 'true' }, second.text) : null),
        folder ? h('span.chat-side-folder', { 'aria-hidden': 'true' }, folder) : null,
        h('span.chat-sr', `${folder ? `, in ${folder}` : ''}, ${st.text}${bgCommandNote(s) ? `. ${bgCommandNote(s)}` : ''}`), // the folder and the state the dot shows (and a background command, if any), for a screen reader
        s.kind !== 'chat' ? h('span.chat-side-kind', { title: 'A terminal session' }, icon('terminal', { size: 12 })) : null),
        h('button.btn.icon.ghost.chat-side-more', { type: 'button', tabindex: '-1', title: 'More', 'aria-label': `More for ${nameOf(s)}`, 'aria-haspopup': 'menu', onclick: (e) => rowMenu(e, s) }, icon('more', { size: 15 })));
      })) : null)));
    rove();
  }
  const unsubscribe = o.store.subscribe(() => paint());
  el.addEventListener('click', (e) => over && e.target.closest && e.target.closest('a.chat-side-row') && overlay(false)); // a row chosen: the list goes
  // Narrower than SIDE_MIN_PX (a phone, a half-screen window): the list is over the chat; a tap outside it or Escape closes it.
  function overlay(on = !over) {
    const wrap = el.parentNode;
    if (!wrap || on === !!over) return !!over;
    if (!on) {
      over.off();
      return false;
    }
    const scrim = h('div.chat-side-scrim', { onclick: () => overlay(false) });
    // Heard first and taken: the chat's own Escape (keys.js) would also stop the turn under the list.
    const key = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      overlay(false);
    };
    const opener = document.activeElement;
    el.after(scrim);
    wrap.classList.add('chat-side-over');
    o.onOverlay?.(true);
    document.addEventListener('keydown', key, true);
    over = { off() {
      scrim.remove();
      wrap.classList.remove('chat-side-over');
      document.removeEventListener('keydown', key, true);
      over = null;
      o.onOverlay?.(false);
      if (opener && opener.isConnected && opener !== document.body) opener.focus();
    } };
    (list.querySelector('.chat-side-row[tabindex="0"]') || list.querySelector('.chat-side-row') || el.querySelector('button'))?.focus();
    return true;
  }
  return {
    el,
    overlay,
    /** Open the next (1) or the previous (-1) session of the list (the keys Ctrl+Shift+] and [). */
    go(d) {
      const s = sessionAfter(drawn(), o.current, d);
      if (s) location.hash = sessionHref(s);
    },
    stop() {
      over?.off();
      unsubscribe();
      closeMenuOf(menu);
    },
  };
}

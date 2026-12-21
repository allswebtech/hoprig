// Workspace: the projects of the open computer and, under each, its sessions (src/pcsetup/feature.mjs + the session
// poll). The same sessions as Home, seen project by project, drawn by the same part (sessionitem.js).
//   #/workspace                      each project: name, folder, git state in plain words, New session, the way to
//                                    its page; its sessions under it, earlier conversations folded; then "Other
//                                    folders"; "New project" (the main action), "Get an existing project"
//   #/workspace/project/<folder>     one project: its sessions (running, past ones to continue), its repositories
//                                    with Sync and "Add a repository", its skills (installed and suggested)
// (#/projects… addresses from before land here: app.js.)
//   #/new-project          name, brief, kind and scope → what it creates (shown before anything is made), "Start with AI"
//                          → done, "Start a session", or the App session that sets it up from the brief (newproject.js)
//   #/get-project          name or address → what happens → done, "Start a session"
// With several computers the switcher picks whose projects these are (#/m/<computer>/workspace). A "project" is a
// folder in the projects folder: a plain git repository, or a parent repository with its code repositories in
// code/ (docs/PC-SETUP.md).
import { chatTools, startChat } from './chat/start.js';
import { icon } from './icons.js';
import { add, ago, api, btn, chooseSheet, decodePart, fill, h, link, machine, needsYouFirst, openSheet, promptSheet, tildePath, toast, toolBadge } from './lib.js';
import { groupOf } from './home.js';
import { instepBlock, instepList } from './instep.js';
import { sessionRow } from './sessionitem.js';
import { projectBrain } from './brain.js';
import { commandLine, freshFork, missingCard, workspaceStrip } from './workspace.js';
import { asOfWords, computersPanel, dropSheet, groupSheet, lastHereWords, removeGroup } from './wsplaces.js';
import { groupTools } from './workspacetool.js';
import { registerPage } from './registry.js';
import { emptyState, errorBox, fold, groupHead, listRow, okBox, radioCards, skeletonRows as skeleton, stepHeader } from './shell.js';
import { store } from './store.js';
import { canDeleteConversation, deleteConversation } from './chat/deletes.js';
import { editorButton } from './editor/index.js';
import { openNewSession } from './newsession-popup.js';
import { needsBlock } from './projectneeds.js';
import { hostingBlock } from './projecthosting.js';
import { needsAfterGet, restartedWords } from './getneeds.js';
import { aiReady, briefFields, markCards, newBody, optionsPart, previewQuery, startLater, startPart, startSession, willLines } from './newproject.js';
import { projectOutSwitch } from './operator-tia.js';
import { projectNoteBox } from './operator-decide.js';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/**
 * A name as a person types it ("Bakery Website") made into a folder name ("bakery-website"): spaces and other signs
 * become "-", the ends are trimmed. '' when nothing usable is left (then the rule is said).
 */
export function toFolderName(typed) {
  const v = String(typed || '').trim();
  if (NAME_RE.test(v)) return v;
  const f = v.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[^a-z0-9]+|[-._]+$/g, '').slice(0, 100);
  return NAME_RE.test(f) ? f : '';
}
const enc = encodeURIComponent;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const busy = (text) => h('div.empty.compact', h('div.spinner', { 'aria-hidden': 'true' }), h('p', text));

// ---------- the projects and their git state, in words ----------

/** One list of projects from GET /api/pcsetup/projects: parents with their code repositories, and plain ones. */
export function projectsOf(d) {
  const label = (rel, name) => (rel === '.' ? name : rel.replace(/^code\//, ''));
  return [
    ...d.workspaces.map((w) => ({ id: w.id || w.dir.split(/[\\/]/).pop(), name: w.name, place: w.place || '', dir: w.dir, workspace: true, memories: w.memories || {}, repos: w.repos.map((r) => ({ ...r, label: label(r.rel, w.name) })), notFollowed: w.notFollowed || [] })),
    ...d.repos.map((r) => ({ id: r.id || r.rel, name: r.rel, place: r.place || '', dir: r.dir, workspace: false, memories: {}, repos: [{ ...r, rel: '.', label: r.rel }] })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The Check step's first line (the details are folded under "What exactly"): what is made, in one sentence a person
 * who does not know the files can judge. `pv`: the preview (folder, template, files), `st`: the brief typed or not.
 */
export function checkLine(pv, st) {
  const name = String(pv.dir || '').split(/[\\/]/).filter(Boolean).pop() || st.name;
  const brief = st.brief && st.brief.trim() ? 'your brief and ' : '';
  const files = pv.template === 'built-in' ? 'the starting files the AI needs' : 'the files of your own project template';
  const count = Array.isArray(pv.files) && pv.files.length ? ` (${plural(pv.files.length, 'file')})` : '';
  return `A folder ${name} with ${brief}${files}${count}.${st.github ? ' It is uploaded to a private GitHub repository too.' : ''} Nothing else on the computer changes.`;
}

/** "Sign in to GitHub": GitHub's sign-in sheet opens over the step he is on (the same sheet as Setup's Sign in), so
 * what he typed stays; `after()` once he is signed in draws the step again. The address stays Setup's, for a new tab.
 * `onPress(signing)`: told at the press, with the sign-in's promise (true when signed in). A link inside a sheet needs
 * it: the sign-in sheet takes that sheet's place (one sheet at a time), so the sheet opens itself again once it ends. */
export const signInLink = (after, { onPress = null } = {}) => h('a', { href: link('#/computer/setup?show=git'), onclick: async (e) => {
  e.preventDefault();
  const signing = import('./gitsetup.js').then(({ signinSheet }) => signinSheet());
  onPress?.(signing);
  if (await signing) after?.();
} }, 'sign in to GitHub');

/**
 * "Add a repository" of project `p`: the name and where it goes. → { repo, github } or null. "sign in to GitHub" in it
 * opens GitHub's sign-in in this sheet's place; once that ends (signed in or not) this sheet opens again with the name
 * he typed and his choice, now with the GitHub choice when he signed in. `alive()`: the page is still open.
 */
export async function repoSheet(p, { alive = () => true } = {}) {
  const keep = { name: '', github: false };
  for (;;) {
    let gh = { signedIn: false };
    try {
      gh = (await api(`/api/pcsetup/project/preview?name=${enc(p.id)}`)).github || gh;
    } catch {
      /* without GitHub */
    }
    let signing = null;
    const choice = await openSheet({ title: 'Add a repository', subtitle: `A new code repository inside ${p.name}, in its code folder.` }, (close) => {
      const input = h('input.field', { value: keep.name, placeholder: 'web', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', autofocus: true });
      const err = h('p.form-error', { role: 'alert' });
      const shown = h('p.hint');
      const showName = () => {
        keep.name = input.value;
        const v = input.value.trim();
        shown.textContent = v ? `It is called ${v.startsWith(`${p.id}-`) ? v : `${p.id}-${v}`}, in code/.` : 'For example "web", "api" or "app".';
      };
      input.addEventListener('input', showName);
      showName();
      const where = h('div');
      const paintWhere = () => fill(where, gh.signedIn
        ? radioCards('repo-where', [
          { value: 'local', title: 'Only on this computer', sub: 'You can put it on GitHub later.' },
          { value: 'github', title: 'Also on GitHub, private', sub: `A private repository under ${gh.account || 'your account'}, uploaded now.` },
        ], keep.github ? 'github' : 'local', (v) => { keep.github = v === 'github'; paintWhere(); })
        : h('p.hint', 'To also put it on GitHub, ', signInLink(null, { onPress: (x) => (signing = x) }),
          ' first (it opens here, and you come back to this sheet with the name you typed).'));
      paintWhere();
      return h('form', { onsubmit: (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (!NAME_RE.test(v)) err.textContent = 'Letters, digits, ".", "_" and "-"';
        else close({ repo: v, github: gh.signedIn && keep.github });
      } },
      h('label.fieldrow', h('span.field-label', 'Name'), input, shown), err, where,
      h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Cancel'), h('button.btn.primary', { type: 'submit' }, 'Add it')));
    });
    if (choice || !signing) return choice;
    // The sign-in took this sheet's place: once it ends (signed in or not), the sheet opens again with what he typed.
    const ran = await signing.then(() => true, () => false);
    if (!ran || !alive()) return null;
  }
}

/**
 * The words of "This link is mine" (`link`, where it leads `to`, both as the page shows them): what changes on his yes.
 * → { title, lines, ok }.
 */
export function myLinkWords(link, to) {
  return {
    title: 'Is this link yours?',
    lines: [
      `${link} is a link that leads out of the project, to ${to}.`,
      'If you made it yourself (a folder of yours kept on another disk or in another place), Hoprig follows it from now on, on this computer only, as part of the project: it syncs it, installs in it and links memory into it.',
      'If the link came with a repository from a git server and you do not know it, press Cancel: Hoprig keeps leaving it alone. If it is pointed elsewhere later, Hoprig stops following it and says so.',
    ],
    ok: 'Yes, it is mine',
  };
}

/** "This link is mine": where it leads is asked first (nothing saved), then his yes names it as his (the same step as
 * `hoprig workspace mylink add`, POST /api/workspace/mylink). Resolves true when it was named. */
export async function myLinkSheet(linkPath, home) {
  let look;
  try {
    look = await api('/api/workspace/mylink', { path: linkPath, dryRun: true });
  } catch (e) {
    toast(e, { kind: 'error', ms: 7000 });
    return false;
  }
  const w = myLinkWords(tildePath(linkPath, home), look.to);
  return openSheet({ title: w.title }, (close) => {
    const state = h('div', { 'aria-live': 'polite' });
    const yes = btn('primary', { icon: 'check', label: w.ok, onclick: async () => {
      yes.disabled = true;
      try {
        await api('/api/workspace/mylink', { path: linkPath, seen: look.seen });
        toast('Hoprig follows that link now.');
        close(true);
      } catch (e) {
        yes.disabled = false;
        fill(state, errorBox(e));
      }
    } });
    return [...w.lines.map((t, i) => h(i ? 'p.hint' : 'p.sheet-text', t)), state,
      h('div.sheet-actions', h('button.btn.secondary', { type: 'button', autofocus: true, onclick: () => close(false) }, 'Cancel'), yes)];
  }).then((v) => v === true);
}

/** A repository's state as a person says it: "branch main · 2 changes to save · not on GitHub yet". */
export function gitWords(s) {
  if (!s.ok) return s.error === 'not cloned' ? 'not downloaded to this computer yet' : `git could not read it (${s.error})`;
  const parts = [`branch ${s.branch}`];
  if (s.changes) parts.push(`${plural(s.changes, 'change')} to save`);
  if (!s.upstream) parts.push('not on GitHub yet');
  else {
    if (s.ahead) parts.push(`${s.ahead} to upload`);
    if (s.behind) parts.push(`${plural(s.behind, 'new change')} to download`);
    if (!s.changes && !s.ahead && !s.behind) parts.push('up to date');
  }
  return parts.join(' · ');
}

/** The one line under a project in the list: its only repository's state, or a summary of all of them. */
export function projectWords(p) {
  if (p.repos.length === 1) return gitWords(p.repos[0]);
  const ok = p.repos.filter((r) => r.ok);
  const sum = (k) => ok.reduce((n, r) => n + (r[k] || 0), 0);
  const parts = [plural(p.repos.length, 'repository', 'repositories')];
  if (ok.length < p.repos.length) parts.push(`${p.repos.length - ok.length} not readable`);
  if (sum('changes')) parts.push(`${plural(sum('changes'), 'change')} to save`);
  if (sum('ahead')) parts.push(`${sum('ahead')} to upload`);
  if (sum('behind')) parts.push(`${plural(sum('behind'), 'new change')} to download`);
  if (parts.length === 1) parts.push(ok.every((r) => !r.upstream) ? 'not on GitHub yet' : ok.some((r) => !r.upstream) ? 'not all on GitHub yet' : 'all up to date');
  return parts.join(' · ');
}

/** A repository of project `p` has a copy on a git server: only then is there something to sync with. */
export const online = (p) => p.repos.some((r) => r.ok && r.upstream);
/** Advanced, in place of Take it off this computer and the memory Sync, while nothing of the project is on a git server. */
export const ONLY_HERE = 'Put it on a git server first: it is only on this computer.';
export const NO_SYNC = 'Not linked to a copy on a git server yet, so there is nothing to sync. Your coding tool can put it there for you: ask in a session.';

/**
 * What the project's Sync uploads, said before the press (it pushes a branch that is only ahead of its git server, a
 * default branch too): "Sync also uploads 2 saved changes to main." Empty when it uploads nothing.
 */
export function uploadLine(p) {
  const up = p.repos.filter((r) => r.ok && r.upstream && r.ahead > 0 && !r.behind && !r.worktree);
  if (!up.length) return '';
  const one = (r) => `${plural(r.ahead, 'saved change')} to ${r.branch}${up.length > 1 ? ` of ${r.label}` : ''}`;
  return `Sync also uploads ${up.slice(0, -1).map(one).join(', ')}${up.length > 1 ? ' and ' : ''}${one(up.at(-1))}.`;
}

const needsLook = (p) => p.repos.some((r) => !r.ok || r.changes || r.behind || (r.upstream && r.ahead));

/** Sessions of the open computer running in a project's folder (or a folder inside it). */
const inside = (dir, cwd) => !!cwd && (cwd === dir || cwd.startsWith(`${dir}/`) || cwd.startsWith(`${dir}\\`));
/**
 * Work's Do it runs (GET /api/work `runs`): chat id → the project the run works on. Such a chat works in Hoprig's own
 * copy of the project (a branch of its own, in Hoprig's state folder), so its folder does not say where it belongs.
 */
export const doItOf = (work) => new Map(Object.values((work && work.runs) || {}).filter((r) => r && typeof r.session === 'string' && typeof r.project === 'string').map((r) => [r.session, r.project]));
const chatOf = (s) => s.chatId || (/^chat:/.test(String(s.name || '')) ? String(s.name).slice(5) : null);
/** The sessions of project `p`: in its folder, or a Do it run of it (`runs`: doItOf; Do it knows the projects folder only). */
export const sessionsOf = (p, sessions, runs = new Map()) => sessions.filter((s) => {
  const run = runs.get(chatOf(s));
  return run !== undefined ? !p.place && String(p.dir).split(/[\\/]/).pop() === run : inside(p.dir, s.cwd);
});
/** Sessions outside every project (Tia's working folders, `own`, are no folder of the owner's). */
export const otherSessions = (list, sessions, runs = new Map()) => sessions.filter((s) => !s.own && !list.some((p) => sessionsOf(p, [s], runs).length));

// ---------- starting Claude: a chat, as the New session page opens one ----------

// A chat in `dir`, set up as the last chat there (the server keeps that per folder, its coding tool too); `sessionId`
// continues that conversation of coding tool `tool` (the chat that already runs it opens instead), `prompt` is its
// first message. On the computer whose Workspace is open.
const startIn = (dir, { sessionId = null, prompt = null, tool = null } = {}) => startChat(dir, { sessionId, text: prompt, tool }, machine.current);

/** The earlier conversations of `dir` in every coding tool a chat can run here, newest first, each with its tool. */
async function conversationsIn(dir) {
  const tools = await chatTools(); // the open computer's tools, as its folders are
  const lists = await Promise.all(tools.map((t) => api(`/api/folders/sessions?${new URLSearchParams({ path: dir, ...(t.id !== 'claude' ? { tool: t.id } : {}) })}`)
    .then((r) => r.sessions.map((c) => ({ ...c, tool: t.id })), (e) => (t.id === 'claude' ? Promise.reject(e) : []))));
  return lists.flat().sort((a, b) => b.at - a.at);
}

/** A button that opens a chat and says so while it does; an error stays next to it until the next press. */
export function startButton(dir, { cls = 'small secondary', label = 'Start', title = 'Open the App here', ...how } = {}) {
  const b = btn(cls, { icon: 'play', label, title });
  b.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    b.disabled = true;
    fill(b, icon('play', { size: 18 }), h('span', 'Starting…'));
    try {
      await startIn(dir, how);
    } catch (er) {
      toast(er.message, { kind: 'error', ms: 7000 });
      b.disabled = false;
      fill(b, icon('play', { size: 18 }), h('span', label));
    }
  });
  return b;
}

/** "New session" in a project: the popup with the project set; App or Terminal and the coding tool are chosen there. */
const newIn = (dir, name) => openNewSession({ m: machine.current, project: { path: dir, name, short: tildePath(dir) } });
const newSessionButton = (dir, name, { cls = 'small secondary', label = 'New session' } = {}) =>
  btn(cls, { icon: 'plus', label, title: `A new session in ${name}`, onclick: (e) => {
    e.preventDefault();
    e.stopPropagation();
    newIn(dir, name);
  } });

// ---------- background jobs (clone, new, sync): their output, followed until they end ----------

/** A job whose dashboard restarted while it ran: the dashboard keeps no job over a restart, so it has no result. */
export const RESTARTED = 'The dashboard restarted while this was running, so it stopped before the end: go Back and start it again.';
/** The same on a button of the project page: one sentence for every page (getneeds.js). */
export { restartedWords };

/**
 * Start a job with POST `path`, print its lines into `log` (a <pre>), resolve its result { ok, error, data, lines }.
 * `restarted`: the dashboard restarted meanwhile (it knows no job then, so there is no result).
 */
async function runJob(path, body, log, alive) {
  const r = await api(path, body);
  if (log) fill(log);
  const lines = [];
  let from = 0;
  for (;;) {
    await new Promise((res) => setTimeout(res, 700));
    if (!alive()) return null;
    const j = await api(`/api/pcsetup/job?from=${from}`).catch(() => null);
    if (!j) continue;
    if (log && j.lines.length) {
      add(log, `${j.lines.join('\n')}\n`);
      log.scrollTop = log.scrollHeight;
    }
    lines.push(...j.lines);
    from = j.next;
    if (!j.running) return { ...(j.result || { ok: false, restarted: true, error: RESTARTED }), lines, started: r };
  }
}

const logBox = () => h('pre.output.pj-log', { 'aria-live': 'polite' });

/** While "Install what it needs" runs: what it does now, in one line. */
export const installDoing = (label) => `Running ${label}: it downloads the packages this project needs into its folder. This can take a while.`;
/** Why an install did not work, in one sentence from its output (`lines`); what it printed is folded under it. */
export function installWhy(lines, label) {
  const text = (lines || []).join('\n');
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|getaddrinfo/.test(text)) {
    const host = /request to https?:\/\/([^/\s:]+)/.exec(text) || /https?:\/\/([^/\s:]+)/.exec(text);
    return `The packages could not be downloaded: this computer cannot reach ${host ? host[1] : 'the server they come from'}. Check the internet connection, then press Install what it needs again.`;
  }
  return `${label} did not work. What it printed is under Details.`;
}

// ======================= the list: each project with its sessions under it =======================

const RANK = { needs: 0, working: 1, waiting: 2, terminals: 3 };
/** How urgent a project is: a session that needs you, then one working, then the newest use. */
const projectRank = (sessions) => Math.min(4, ...sessions.map((s) => RANK[groupOf(s)] ?? 4));
const lastUse = (sessions) => Math.max(0, ...sessions.map((s) => s.statusAt || s.activity || 0));

/** Which repository of a parent project a session runs in ("web"), or null for the project itself. */
function repoOf(p, s) {
  if (p.repos.length < 2) return null;
  const r = [...p.repos].filter((x) => x.rel !== '.' && inside(x.dir, s.cwd)).sort((a, b) => b.dir.length - a.dir.length)[0];
  return r ? r.label : null;
}

// Earlier conversations per project folder, read once while the page is open (the page is drawn again often). The
// cards drawn together ask in one call (GET /api/folders/sessions/all, at most 100 folders a call); a computer without
// that route is asked per folder and coding tool, as before.
const pastOf = new Map();
const ALL_MAX = 100;
let batch = null; // { m, waits: Map folder → [resolve] }: the folders of the cards being drawn now
export function pastIn(dir) {
  const key = `${machine.current || '~'}:${dir}`;
  if (!pastOf.has(key)) pastOf.set(key, inBatch(dir));
  return pastOf.get(key);
}
function inBatch(dir) {
  const m = machine.current;
  if (!batch || batch.m !== m) {
    const b = { m, waits: new Map() };
    batch = b;
    queueMicrotask(() => {
      if (batch === b) batch = null;
      askAll(b);
    });
  }
  const waits = batch.waits;
  return new Promise((resolve) => waits.set(dir, [...(waits.get(dir) || []), resolve]));
}
async function askAll(b) {
  const dirs = [...b.waits.keys()];
  const got = new Map();
  try {
    for (let i = 0; i < dirs.length; i += ALL_MAX) {
      const r = await api(`/api/folders/sessions/all?${new URLSearchParams(dirs.slice(i, i + ALL_MAX).map((d) => ['path', d]))}`);
      for (const f of r.folders || []) got.set(f.path, Array.isArray(f.sessions) ? f.sessions : []); // { error }: none, as before
    }
  } catch {
    for (const d of dirs) {
      const list = conversationsIn(d).catch(() => []);
      for (const done of b.waits.get(d)) done(list);
    }
    return;
  }
  for (const d of dirs) for (const done of b.waits.get(d)) done(got.get(d) || []);
}

/**
 * Delete beside an ended conversation of Claude Code's (deletes.js deleteConversation, the App's own Delete: the trash,
 * its journal, a conversation someone else writes is never moved). Another coding tool's is not offered. done(): the
 * list changed.
 */
function pastDelete(dir, c, done) {
  if (!canDeleteConversation(c, c.tool)) return null; // another tool's, or open in an App session
  const name = c.title && c.title !== '(untitled)' ? c.title : 'Untitled conversation';
  return h('button.btn.icon.ghost.small.pj-pastdel', { type: 'button', title: `Delete "${name}"`, 'aria-label': `Delete ${name}`, onclick: async (e) => {
    e.preventDefault();
    e.stopPropagation();
    // After the Delete and after its Undo: the list read again (it changed both times).
    await deleteConversation(dir, c.id, name, { after: () => {
      store.refresh();
      done();
    } });
  } }, icon('trash', { size: 16 }));
}

/** "Earlier conversations (n)", folded, only when there are some. */
function earlier(p) {
  const slot = h('div.ws-pastslot');
  const again = () => {
    pastOf.delete(`${machine.current || '~'}:${p.dir}`);
    fill(slot, earlier(p));
  };
  pastIn(p.dir).then((list) => {
    if (!list.length) return fill(slot);
    fill(slot, fold(`ws-past-${p.id}`, `Earlier conversations (${list.length})`,
      h('div.rows.ws-pastrows', list.slice(0, 8).map((c) => h('div.row.static',
        h('span.row-icon', icon('text')),
        h('span.row-main', h('span.row-title', c.title, toolBadge(c.tool)), h('span.row-sub', ago(c.at))),
        startButton(p.dir, { sessionId: c.id, tool: c.tool, label: 'Continue', title: 'Continue this conversation in the App' }),
        pastDelete(p.dir, c, again))))));
  });
  return slot;
}

/** "N changes" on a project: opens Source Control on the repository with the changes (the project when several have). */
function changesButton(p) {
  const changed = p.repos.filter((r) => r.changes > 0);
  if (!changed.length) return null;
  const n = changed.reduce((sum, r) => sum + r.changes, 0);
  return editorButton(changed.length === 1 ? changed[0].dir || p.dir : p.dir, { name: p.name, changes: n });
}

/** One project: its head (name, folder, git state, New session, the way to its page), its sessions under it. */
function projectCard(p, sessions, profiles, home) {
  const page = link(`#/workspace/project/${enc(p.id)}`);
  return h('section.card.ws-project', { 'aria-label': p.name },
    h('div.ws-head',
      h('a.ws-name', { href: page }, h('span.row-icon', icon('folder')),
        h('span.row-main',
          h('span.ws-title', p.name),
          h('span.row-sub', tildePath(p.dir, home)),
          h(`span.row-sub.pj-git${needsLook(p) ? '.attn' : ''}`, projectWords(p)))),
      h('span.ws-tools',
        newSessionButton(p.dir, p.name),
        changesButton(p),
        editorButton(p.dir, { name: p.name, compact: true }),
        h('a.btn.icon.ghost.small', { href: page, title: `Open ${p.name}`, 'aria-label': `Open ${p.name}` }, icon('chevronRight', { size: 18 })))),
    sessions.length
      ? h('div.ws-sessions', [...sessions].sort(needsYouFirst).map((s) => sessionRow(s, profiles, () => store.refresh(), { where: repoOf(p, s) })))
      : h('p.ws-none', 'No session yet'),
    earlier(p));
}

/** Sessions started outside the projects folder, with the advice to make a project of it. */
function otherFolders(sessions, profiles) {
  return h('section.ws-other',
    groupHead('Other folders', sessions.length),
    h('p.hint.ws-advice', 'These run outside the projects folder. Inside a project, your coding tools get its memory, rules and skills: make it a project when you keep working there.'),
    h('div.rows', [...sessions].sort(needsYouFirst).map((s) => sessionRow(s, profiles, () => store.refresh()))));
}

/** The page's own main button (the floating one on a phone, the head's on a desktop) shown or hidden. */
function showPrimary(on) {
  if (!document.querySelectorAll) return;
  for (const b of document.querySelectorAll('.btn.fab, .pagehead-primary')) b.classList.toggle('hidden', !on);
  document.body.classList.toggle('has-fab', on && Boolean(document.querySelector('.btn.fab')));
}

/** Workspace's Add a project: the two ways a project comes in, each to its own page. */
export const ADD_CHOICES = [
  { value: '#/get-project', icon: 'download', label: 'From your git server', sub: 'Get an existing project from GitHub or another git server.' },
  { value: '#/adopt', icon: 'search', label: 'Already on this computer', sub: 'Bring in project folders that are on this computer already.' },
];

function viewList(frame, query = new URLSearchParams()) {
  pastOf.clear();
  // The workspace's state through git (workspace.js): drawn again when its answer arrives.
  const strip = workspaceStrip(() => paint());
  const body = h('div.pj-page', skeleton(4));
  const advanced = h('div');
  frame({
    title: 'Workspace',
    page: 'workspace',
    intro: 'Your projects and the sessions in each. Open a session, or start a new one in a project.',
    primary: { label: 'New project', icon: 'plus', href: link('#/new-project') },
    primaryInHead: true, // on a phone too: a floating button covered the first project card (F38)
    // One way to bring a project in, with its two choices; both pages and their addresses stay.
    actions: [h('button.btn.secondary.pj-add', { type: 'button', onclick: async () => {
      const to = await chooseSheet({ title: 'Add a project', items: ADD_CHOICES });
      if (to) location.hash = link(to);
    } }, icon('download', { size: 16 }), h('span', 'Add a project'))],
    body: [strip.el, body, fold('projects', 'Advanced', advanced)],
  });
  let alive = true;
  let data = null;
  let asked = false;
  const paint = () => {
    if (!data) return;
    const list = projectsOf(data);
    const map = strip.map();
    // Projects of the workspace map that are not on this computer (the normal state; "missing" from an older
    // computer): quiet cards with "Get it" and the computers whose own file says they have it.
    const away = map ? map.entries.filter((e) => e.kind === 'project' && (e.state === 'notHere' || e.state === 'missing')) : [];
    const sessions = (store.data && store.data.sessions) || [];
    const profiles = (store.data && store.data.profiles) || [];
    // A Do it session is under the project its run names (it works in Hoprig's own copy of it).
    const doIt = doItOf(data.work);
    const of = new Map(list.map((p) => [p, sessionsOf(p, sessions, doIt)]));
    const others = otherSessions(list, sessions, doIt);
    const ordered = [...list].sort((a, b) => projectRank(of.get(a)) - projectRank(of.get(b)) || lastUse(of.get(b)) - lastUse(of.get(a)) || a.name.localeCompare(b.name));
    // Which other computer has an entry of the map: the one reader (whohas), else an older computer's own list.
    const whoEntry = (label) => (data.who ? data.who.entries.find((x) => x.name === label) : null);
    // An old file says so on the card too: "box2, as of 6 Nov 2026" (it may have changed since).
    const said = (l) => {
      const c = data.who.computers.find((x) => x.label === l);
      return c && c.old ? `${l}, ${asOfWords(c).replace(/ \(old.*$/, '')}` : l;
    };
    const onOthers = (label) => (data.who ? (whoEntry(label) || { on: [] }).on.filter((l) => l !== data.who.label).map(said) : ((data.computers && data.computers.computers) || []).filter((c) => !c.mine && c.here.includes(label)).map((c) => c.label));
    const cards = (ps, aw) => [...ps.map((p) => projectCard(p, of.get(p), profiles, data.home)), ...aw.map((e) => missingCard(e, onOthers(e.label), { lastHere: lastHereWords(whoEntry(e.label)), unknown: data.who ? data.who.unknown : [] }))];
    // The fresh computer's fork has its own Start a new project: the page's New project is not shown beside it.
    const fresh = !list.length && !away.length && Boolean(map) && !map.exists;
    showPrimary(!fresh);
    fill(body, list.length || away.length
      ? (placesOf(data).length > 1 ? byPlace(placesOf(data), ordered, away, cards) : h('div.ws-list', cards(ordered, away)))
      // A fresh computer (no projects, no map): bring the workspace from git, or start a new project.
      : map && !map.exists ? freshFork(() => { strip.load(); load(); })
      : emptyState('folder', 'No projects yet. A project is a folder with your code: start a new one, or get one you already have on GitHub.',
        h('div.pj-empty-actions',
          h('a.btn.primary', { href: link('#/new-project') }, icon('plus', { size: 16 }), h('span', 'New project')),
          h('a.btn.secondary', { href: link('#/get-project') }, icon('download', { size: 16 }), h('span', 'Get an existing project')))),
    others.length ? otherFolders(others, profiles) : null,
    map && map.exists ? groupsLine(data, map, () => { strip.load(); load(); }) : null,
    computersPanel(data.who));
    // Only when something is not in step: the block on top (nothing is drawn when all is in step).
    const off = instepBlock(data.instep, { reload: load });
    if (off) body.prepend(off);
    fill(advanced, folderLine(data, load));
    // Tia's card (or a link) opens a sheet filled in: the owner answers and presses there himself.
    if (!asked && map) {
      asked = true;
      // Another computer's page: the sheet names it. Closed: the address loses its query (a reload or Back would open
      // the sheet again) and focus goes to the page's heading, as there is no button that opened it.
      const on = machine.current ? (store.data && store.data.machineLabel) || machine.current : null;
      const closed = () => {
        const [path] = location.hash.split('?');
        // replaceState: no hashchange, so the page is not drawn again and its heading can take the focus.
        if (path !== location.hash) history.replaceState(null, '', path);
        const head = document.querySelector('h1.page-title');
        if (head) {
          head.setAttribute('tabindex', '-1');
          head.focus();
        }
      };
      if (query.get('drop')) dropSheet(query.get('drop'), () => { strip.load(); load(); }, { on }).then(closed);
      else if (query.get('group')) groupSheet({ group: query.get('group'), repo: query.get('repo') || '', holds: query.get('holds') || '' }, () => { strip.load(); load(); }).then(closed);
    }
  };
  async function load() {
    try {
      // The parts side by side: the page waits for the slowest one, not for their sum.
      const [projects, computers, who, work, instep] = await Promise.all([
        api('/api/pcsetup/projects'),
        // Which other computer has a project of the map (each computer's own file); an older computer has no answer.
        api('/api/workspace/computers').catch(() => null),
        api('/api/workspace/whohas').catch(() => null),
        api('/api/work').catch(() => null), // Do it runs: their sessions go under their project
        instepList(),
      ]);
      data = Object.assign(projects, { computers, who, work, instep });
    } catch (e) {
      if (alive) fill(body, errorBox(`Could not read the projects: ${e.message}`, () => { fill(body, skeleton(4)); load(); }));
      return;
    }
    if (alive) paint();
  }
  load();
  // The sessions change while the page is open: drawn again when one of them changes.
  let seen = '';
  const unsubscribe = store.subscribe((d) => {
    const now = JSON.stringify(((d && d.sessions) || []).map((s) => [s.name, s.cwd, s.status, s.limit, s.lastMessage, s.profile && s.profile.name]));
    if (now !== seen) {
      seen = now;
      paint();
    }
  });
  return () => {
    alive = false;
    unsubscribe();
  };
}

/** The places of GET /api/pcsetup/projects: the projects folder first, then each group of the workspace map. */
export const placesOf = (d) => (Array.isArray(d.places) && d.places.length ? d.places : [{ id: '', dir: d.projectsDir }]);
/** Where a project of the map is: "<place>/<name>" → "<place>", "<name>" → "" (the projects folder). */
export const placeOfLabel = (label) => (label.includes('/') ? label.slice(0, label.lastIndexOf('/')) : '');

/** With groups in the map: one section per place, the projects folder first, each with its projects (and the ones only in the map). */
function byPlace(places, ordered, away, cards) {
  return h('div.ws-places', places.map((pl) => {
    const ps = ordered.filter((p) => (p.place || '') === pl.id);
    const aw = away.filter((e) => placeOfLabel(e.label) === pl.id);
    return h('section.ws-place', { 'aria-label': pl.id || 'Projects' },
      groupHead(pl.id || 'Projects', ps.length + aw.length),
      pl.id ? h('p.ws-place-sub', pl.members === 'group' ? `In the group ${pl.group}: its projects come with the group's repository` : pl.group && pl.group !== pl.id ? `In the group ${pl.group}` : 'A group of projects') : null,
      ps.length || aw.length ? h('div.ws-list', cards(ps, aw)) : h('p.ws-none', 'No project here yet'));
  }));
}

/** The groups of the map: add one, or take one out of the map (never its folder). */
function groupsLine(d, map, reload) {
  const groups = [...new Set(((map.map && map.map.groups) || []).map((g) => g.dir))];
  return h('section.ws-groups', { 'aria-label': 'Groups' },
    groupHead('Groups', groups.length),
    h('p.ws-place-sub', groups.length ? 'Folders of projects of your own beside the projects folder, kept in the map for every computer.' : 'A group is a folder of projects of your own beside the projects folder, for example one for client work.'),
    groups.length ? h('div.rows', groups.map((g) => h('div.row.static', h('span.row-icon', icon('folder')),
      h('span.row-main', h('span.row-title', g), h('span.row-sub', ((map.map.groups || []).find((x) => x.dir === g) || {}).url || 'a folder of projects')),
      btn('small ghost', { icon: 'minus', label: 'Take out of the map', title: `Take ${g} out of the map; its folder stays`, onclick: () => removeGroup(g, reload) })))) : null,
    groups.length ? groupTools() : null,
    h('div.btnrow', btn('small secondary', { icon: 'plus', label: 'Add a group', onclick: () => groupSheet({}, reload) }),
      btn('small ghost', { icon: 'text', label: 'Text for coding sessions', title: 'The short text about this workspace that your coding tools read: shown first, written on your yes', onclick: () => rulesSheet() })));
}

/** What "Text for coding sessions" is for, in one sentence (the text itself is folded under it). */
export const RULES_WHAT = 'Your Claude Code sessions get a short description of this workspace, so they know where its folders are and how to ask Hoprig about them. Write it puts it into a file of Hoprig\'s own; no file of yours changes.';

/** "Your workspace" for coding sessions: what it is for, the text folded; written into Hoprig's own file only on his press. */
async function rulesSheet() {
  let r;
  try {
    r = await api('/api/workspace/rules');
  } catch (e) {
    return void toast(e, { kind: 'error', ms: 7000 });
  }
  const state = { current: 'It is written and up to date.', older: 'The file is older than this text.', 'not-written': 'It is not written yet.', 'not-ours': 'A file of that name is there that Hoprig did not make: it is left alone.', link: r.why || 'It is not written there.' }[r.state] || '';
  const ok = await openSheet({ title: 'Text for coding sessions', subtitle: state, wide: true }, (close) => [
    h('p.sheet-text', RULES_WHAT),
    h('details.adv', h('summary', 'Show the text'), h('p.hint', `It goes into ${r.file}.`), h('pre.output', r.text)),
    (r.left || []).length ? h('ul.hint', r.left.map((x) => h('li', `${x.name}: ${x.why}`))) : null,
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Close'),
      ['older', 'not-written'].includes(r.state) ? h('button.btn.primary', { type: 'button', autofocus: true, onclick: () => close(true) }, 'Write it') : null),
  ]);
  if (ok !== true) return;
  try {
    await api('/api/workspace/rules', {});
    toast('The text for coding sessions is written');
  } catch (e) {
    toast(e, { kind: 'error', ms: 7000 });
  }
}

/** Advanced: where new projects go, and a way to change it. */
function folderLine(d, reload) {
  const mark = h('span.saved-mark', { role: 'status' });
  return h('div.pj-folder',
    h('span.pj-folder-text', 'Projects folder: ', h('strong', tildePath(d.projectsDir, d.home)), mark),
    btn('small ghost', { icon: 'pencil', label: 'Change', onclick: async () => {
      const v = await promptSheet({ title: 'Projects folder', text: 'New and downloaded projects go into this folder, and the list here shows what is in it. Nothing is moved.', value: tildePath(d.projectsDir, d.home), ok: 'Save', check: (x) => (/^(~|\/|[A-Za-z]:\\)/.test(x.trim()) ? '' : 'A full path, like ~/projects') });
      if (v === null) return;
      try {
        await api('/api/pcsetup/projects-dir', { dir: v.trim() });
        toast('Projects folder changed');
        reload();
      } catch (e) {
        toast(e, { kind: 'error', ms: 6000 });
      }
    } }));
}

// ======================= one project =======================

/**
 * What a sync did and what it left, in words: the server's kinds (src/pcsetup/feature.mjs todoKind; the workspace's
 * sync adds to-push and missing). One wording for a project's Sync and the workspace's.
 */
export const TODO = {
  'to-push': () => 'Changes saved here are not uploaded yet: Sync with "also upload my saved changes" does it.',
  'not-online': () => 'Not linked to a copy on a git server yet, so there is nothing to sync with. Your coding tool can do it for you: ask in a session.',
  diverged: () => 'Changed here and online at the same time. This needs a decision: your coding tool can bring the two together.',
  'kept-back': () => 'The new changes put files where something git does not track is here (a file of your own, or a repository of its own). Nothing was changed: move it away first, then sync again.',
  'pull-blocked': () => 'There are new changes online in the same files you changed here. Save (commit) your changes first, then sync again.',
  uncommitted: (t) => `${(/^(\d+)/.exec(t.why) || [, 'Some'])[1]} change${/^1 /.test(t.why) ? ' is' : 's are'} not saved to git yet; sync leaves ${/^1 /.test(t.why) ? 'it' : 'them'} alone.`,
  'fetch-failed': () => 'Could not reach the online copy. Check the internet connection and the GitHub sign-in.',
  'push-failed': () => 'Could not upload the saved changes. Check the GitHub sign-in and that you may write there.',
  missing: () => 'Not on this computer yet.',
  other: (t) => t.why,
};
const DID = { pulled: (n) => `Downloaded ${plural(n, 'new change')}.`, pushed: (n) => `Uploaded ${plural(n, 'saved change')}.` };

/**
 * The result of a sync, one row per repository: what it did, what it left in words, "Sort it out in the App" where
 * a decision is needed (in `dir`, the repository's folder when known) and the git command under "Show the git
 * command". `items`: [{ label, did: [{ kind, count } | string], todo: [{ kind, why, command }], dir }].
 */
export function syncRows(items) {
  return h('div.rows.pj-sync', items.map((x) => {
    const lines = [...x.did.map((d) => (typeof d === 'string' ? d : DID[d.kind] ? DID[d.kind](d.count) : d.text)), ...x.todo.map((t) => (TODO[t.kind] || TODO.other)(t))];
    const fine = !x.todo.length;
    // Never where something git ignores is in the way: a merge or a rebase would delete it (a repository of its own).
    const decide = x.dir && !x.todo.some((t) => t.kind === 'kept-back') && x.todo.find((t) => t.kind === 'diverged' || t.kind === 'pull-blocked');
    return h('div.row.static.col.mrow',
      h('div.mrow-top',
        h(`span.row-icon.pj-mark${fine ? '.ok' : '.warn'}`, icon(fine ? 'check' : 'alert')),
        h('span.row-main', h('span.row-title', x.label), h('span.row-sub.pj-wrap', lines.length ? lines.join(' ') : 'Already up to date.'))),
      decide ? h('div.mrow-actions', startButton(x.dir, { label: 'Sort it out in the App', prompt: `The repository ${x.label} and its online copy have both changed. Show me what differs, then ask me before you merge or rebase. A folder this repository ignores may be a repository of its own: a merge or a rebase deletes it when the other side's commits put files there, so check that first.` })) : null,
      x.todo.some((t) => t.command) ? h('details.pj-cmd', h('summary', 'Show the git command'), h('code.mono', x.todo.filter((t) => t.command).map((t) => t.command).join('\n'))) : null);
  }));
}

function syncResult(p, data) {
  // Code repositories without an online address are not synced at all: say so instead of leaving them out.
  const skipped = p.repos.filter((r) => !data.repos.some((x) => x.rel === r.rel)).map((r) => ({ rel: r.rel, did: [], todo: [{ kind: r.ok ? 'not-online' : 'missing', why: '', command: '' }] }));
  return syncRows([...data.repos, ...skipped].map((x) => {
    const repo = p.repos.find((r) => r.rel === x.rel);
    return { label: repo ? repo.label : x.rel, did: x.did, todo: x.todo, dir: p.dir };
  }));
}

function viewProject(frame, id) {
  const sessionsBox = h('div.pj-wrapsub', skeleton(1));
  const pastBox = h('div');
  const reposBox = h('div', skeleton(1));
  const resultBox = h('div', { 'aria-live': 'polite' });
  const skillsBox = h('div.pj-wrapsub', skeleton(1));
  const brainBox = h('div.pj-wrapsub', skeleton(1));
  const needsBox = h('div.pj-wrapsub');
  const hostingBox = h('div.pj-wrapsub');
  const advanced = h('div');
  const projectOutBox = h('div');
  const noteBox = h('div.op-note-box');
  const log = logBox();
  let alive = true;
  let p = null;
  let data = null;
  let working = false;

  const draw = (title) => frame({
    title,
    page: 'workspace',
    back: link('#/workspace'),
    backLabel: 'Workspace',
    intro: 'Everything about this project: the sessions in it, its code and the skills used here.',
    primary: { label: 'New session', icon: 'plus', onclick: () => p && newIn(p.dir, p.name) },
    // On a phone too: a floating button covered an earlier conversation's title and squeezed Allow, Allow in this
    // session and Do not allow into a narrow column beside it (F38).
    primaryInHead: true,
    body: [
      groupHead('Sessions'), sessionsBox, pastBox,
      groupHead('Repositories'), h('p.hint.pj-lead', 'Where the code is kept with its history (git). Sync downloads new changes and uploads saved ones; it never merges, rebases or overwrites.'),
      reposBox, resultBox,
      hostingBox,
      needsBox,
      groupHead('Skills'), skillsBox,
      groupHead('AI brain'), brainBox,
      fold('project', 'Advanced', advanced),
    ],
  });
  draw(id);

  // ---- sessions: the same row as Workspace and Home, drawn again only when one of them changes ----
  let seen = null;
  function paintSessions() {
    if (!p) return;
    const list = sessionsOf(p, (store.data && store.data.sessions) || [], doItOf(data && data.work));
    const now = JSON.stringify(list.map((s) => [s.name, s.cwd, s.status, s.limit, s.lastMessage, s.note, s.profile && s.profile.name]));
    if (now === seen) return;
    seen = now;
    const profiles = (store.data && store.data.profiles) || [];
    fill(sessionsBox, list.length
      ? h('div.rows.pj-sessions', [...list].sort(needsYouFirst).map((s) => sessionRow(s, profiles, () => store.refresh(), { where: repoOf(p, s) })))
      : h('div.rows', h('div.row.static.pj-none', h('span.row-sub', 'No session yet'))));
  }
  async function loadPast() {
    let r;
    try {
      r = { sessions: await conversationsIn(p.dir) };
    } catch {
      return fill(pastBox); // a folder outside the dashboard's folders: nothing to continue from here
    }
    if (!alive || !r.sessions.length) return fill(pastBox);
    let all = false;
    const paint = () => fill(pastBox,
      h('p.field-label.pj-sublabel', 'Earlier conversations: continue one where it stopped'),
      h('div.rows', (all ? r.sessions : r.sessions.slice(0, 4)).map((c) => h('div.row.static.pj-past',
        h('span.row-icon', icon('text')),
        h('span.row-main', h('span.row-title', c.title, toolBadge(c.tool)), h('span.row-sub', ago(c.at))),
        startButton(p.dir, { label: 'Continue', title: 'Continue this conversation in the App', sessionId: c.id, tool: c.tool }),
        pastDelete(p.dir, c, () => loadPast())))),
      !all && r.sessions.length > 4 ? h('button.btn.ghost.small.pj-more', { type: 'button', onclick: () => { all = true; paint(); } }, `Show all ${r.sessions.length}`) : null);
    paint();
  }

  // ---- repositories ----
  const installDir = (r) => (p.workspace ? (r.rel === '.' ? p.id : `${p.id}/${r.rel}`) : p.id);
  function paintRepos() {
    fill(reposBox,
      h('div.rows', p.repos.map((r) => h('div.row.static.col.mrow',
        h('div.mrow-top',
          h('span.row-icon', icon(r.rel === '.' ? 'folder' : 'text')),
          h('span.row-main',
            h('span.row-title', r.label, r.rel === '.' && p.workspace ? h('span.badge.soft', 'the project itself') : null, r.worktree ? h('span.badge.soft', { title: 'A second checkout of a repository (git worktree): not an entry of the workspace map' }, 'worktree') : null),
            h(`span.row-sub.pj-wrap${!r.ok || r.changes || r.behind ? '.attn' : ''}`, gitWords(r)))),
        h('div.mrow-actions',
          editorButton(r.dir || p.dir, { name: r.label }),
          r.changes > 0 ? editorButton(r.dir || p.dir, { name: r.label, changes: r.changes }) : null,
          r.ok && r.installs && r.installs.length ? btn('small secondary', { icon: 'download', label: `Install what it needs (${r.installs[0]})`, onclick: (e) => job(e.currentTarget, '/api/pcsetup/install', { dir: installDir(r) }, 'Installing…', { doingLine: installDoing(r.installs[0]), why: (lines) => installWhy(lines, r.installs[0]) }) }) : null))),
        // A folder that leads out of the project through a link: never synced, installed or opened from here.
        ...(p.notFollowed || []).map((x) => h('div.row.static.col.mrow.pj-notfollowed',
          h('div.mrow-top',
            h('span.row-icon', icon('lock')),
            h('span.row-main',
              h('span.row-title', x.rel, h('span.badge.soft', 'not followed')),
              h('span.row-sub.pj-wrap', 'It leads out of the project through a link, so Hoprig does not sync it, install in it or link memory into it.'),
              x.link ? h('span.row-sub.pj-wrap', 'If you made that link yourself (a folder of yours kept elsewhere), say so and Hoprig follows it.') : null)),
          x.link ? h('div.mrow-actions', btn('small secondary', { icon: 'check', label: 'This link is mine', onclick: () => myLinkSheet(x.link, data && data.home).then((ok) => ok && load(true)) })) : null))),
      // Sync only where a repository has a copy on a git server: else there is nothing to sync with.
      online(p) ? null : h('p.hint.pj-nosync', NO_SYNC),
      uploadLine(p) ? h('p.hint.pj-upload', uploadLine(p)) : null,
      h('div.pj-actions',
        online(p) ? btn('secondary', { icon: 'refresh', label: 'Sync', title: 'Download new changes and upload saved ones; never merges, rebases or overwrites', onclick: (e) => sync(e.currentTarget, false) }) : null,
        p.workspace ? btn('ghost', { icon: 'plus', label: 'Add a repository', onclick: addRepo }) : null));
  }

  /**
   * Run a job from a button: the button says what is happening (`doingLine`: one line under it of what it does now),
   * the result shows under the repositories: when it did not work, the reason (`why(lines)`) with the output folded under it.
   */
  async function job(button, path, body, doing, { doingLine = '', why = null } = {}) {
    if (working) return;
    working = true;
    const label = button.textContent;
    button.disabled = true;
    fill(button, h('span.pj-spin', { 'aria-hidden': 'true' }), h('span', doing));
    fill(resultBox, doingLine ? h('p.hint.pj-doing', doingLine) : null);
    try {
      const r = await runJob(path, body, log, () => alive);
      if (!r) return null;
      if (r.restarted) fill(resultBox, errorBox(restartedWords(label)));
      else if (!r.ok && !r.data) fill(resultBox, errorBox((why && why(r.lines)) || r.error || 'That did not work. What it printed is under Details.', null, (r.lines || []).join('\n')));
      else if (!r.data) fill(resultBox, okBox('Done.'));
      return r;
    } catch (e) {
      fill(resultBox, errorBox(e));
      return null;
    } finally {
      working = false;
      if (alive) {
        button.disabled = false;
        button.textContent = label;
        load(true);
      }
    }
  }

  async function sync(button, memory) {
    const r = await job(button, '/api/pcsetup/project/sync', { name: p.id, memory }, 'Syncing…');
    if (!r || !r.data || !alive) return;
    const did = r.data.repos.reduce((n, x) => n + x.did.length, 0);
    fill(resultBox,
      r.ok ? okBox(did ? 'Synced.' : 'Synced: everything was already up to date.') : h('div.banner.warn', icon('alert', { size: 18 }), h('span', did ? 'Synced what could be synced. Some of it needs you:' : 'Nothing was changed. Some of it needs you:')),
      r.data.memory ? h('p.hint', r.data.memory.committed ? 'The AI memory was saved to git.' : `AI memory: ${r.data.memory.why}.`) : null,
      syncResult(p, r.data));
  }

  async function addRepo() {
    const choice = await repoSheet(p, { alive: () => alive });
    if (!choice) return;
    const b = reposBox.querySelector('.pj-actions .btn.ghost') || reposBox.querySelector('.pj-actions .btn');
    const r = await job(b, '/api/pcsetup/project/add', { name: p.id, ...choice }, 'Adding…');
    if (r && r.ok) fill(resultBox, okBox(`Repository added: ${choice.repo.startsWith(`${p.id}-`) ? choice.repo : `${p.id}-${choice.repo}`}, in the code folder.`));
  }

  // ---- skills ----
  async function loadSkills() {
    let installed;
    let suggested;
    try {
      [installed, suggested] = await Promise.all([api(`/api/skillhub?project=${enc(p.dir)}`), api(`/api/skillhub/suggest?project=${enc(p.dir)}`)]);
    } catch (e) {
      if (alive) fill(skillsBox, h('p.hint', `Skills cannot be shown for this folder: ${e.message}`));
      return;
    }
    if (!alive) return;
    const here = (installed.project && installed.project.skills) || [];
    const forYou = installed.user.skills.length;
    const open = suggested.suggestions.filter((s) => !s.installed);
    fill(skillsBox,
      h('div.rows',
        here.map((s) => h('div.row.static', h('span.row-icon', icon('sparkle')), h('span.row-main', h('span.row-title', s.name), h('span.row-sub', s.description || 'no description')))),
        listRow({ href: link(`#/skills/${enc(p.dir)}`), icon: 'book', title: open.length ? `${plural(open.length, 'skill')} suggested for this project` : 'Skills for this project',
          sub: [here.length ? `${here.length} installed here` : 'none installed here yet', forYou ? `${forYou} for you in every project` : ''].filter(Boolean).join(' · ') })));
  }

  // ---- advanced ----
  function paintAdvanced() {
    fill(advanced,
      h('div.pj-adv',
        h('div.inforow', h('div.inforow-top', h('span', 'Folder'), h('strong.pj-wrap', tildePath(p.dir, data.home)))),
        h('div.pj-actions',
          btn('small secondary', { icon: 'terminal', label: 'Open a terminal here', onclick: async () => {
            try {
              const { name } = await api('/api/shells', { dir: p.dir });
              location.hash = link(`#/s/${enc(name)}`);
            } catch (e) {
              toast(e, { kind: 'error' });
            }
          } }),
          online(p) ? btn('small secondary', { icon: 'trash', label: 'Take it off this computer', title: 'Drop: only when all of it is on its git server; Get brings it back', onclick: () => dropSheet(p.place ? `${p.place}/${p.dir.split(/[\\/]/).pop()}` : p.dir.split(/[\\/]/).pop(), () => (location.hash = link('#/workspace'))) }) : null,
          online(p) && p.workspace && Object.keys(p.memories).length ? btn('small secondary', { icon: 'refresh', label: 'Sync and save the AI memory', title: 'Also commits the AI memory folder before syncing', onclick: (e) => sync(e.currentTarget, true) }) : null),
        online(p) ? null : h('p.hint.pj-onlyhere', ONLY_HERE),
        projectOutBox,
        noteBox,
        h('p.field-label', 'Details of the last action'),
        log));
    projectNoteBox(noteBox, p.id); // his standing note for Tia's decisions here
    projectOutSwitch(projectOutBox, p.id); // by its ref, as the server names it (a project in a group: <place>/<name>)
  }

  async function load(again = false) {
    try {
      data = await api('/api/pcsetup/projects');
      // Which other computer has a project of the map (each computer's own file); an older computer has no answer.
      data.computers = await api('/api/workspace/computers').catch(() => null);
      data.work = await api('/api/work').catch(() => null); // Do it runs: their sessions are listed here too
    } catch (e) {
      if (alive) fill(reposBox, errorBox(`Could not read the project: ${e.message}`), btn('secondary', { icon: 'refresh', label: 'Try again', onclick: () => load() }));
      return;
    }
    if (!alive) return;
    const found = projectsOf(data).find((x) => x.id === id);
    if (!found) {
      fill(sessionsBox);
      fill(reposBox, emptyState('folder', `There is no project "${id}" in ${tildePath(data.projectsDir, data.home)} on this computer.`, h('a.btn.secondary', { href: link('#/workspace') }, 'All projects')));
      fill(skillsBox);
      fill(brainBox);
      return;
    }
    const first = !p;
    p = found;
    if (first) {
      if (p.name !== id) draw(p.name); // the frame keeps these boxes: drawing it again with the real name moves nothing
      loadPast();
      loadSkills();
      needsBlock(needsBox, p.dir);
      hostingBlock(hostingBox, p.dir); // only a project with a panel connector shows it
      projectBrain(brainBox, p.name);
    }
    paintSessions();
    paintRepos();
    if (!again || first) paintAdvanced();
  }
  load();
  const unsubscribe = store.subscribe(() => paintSessions());
  return () => {
    alive = false;
    unsubscribe();
  };
}

function viewProjects({ frame, sub, query }) {
  store.viewing = null;
  const one = /^project\/(.+)$/.exec(sub);
  return one ? viewProject(frame, decodePart(one[1])) : viewList(frame, query);
}

// ======================= New project / Get an existing project =======================

const STEPS = ['Name', 'Check', 'Done'];
const stepper = (i, names = STEPS) => stepHeader(names, i);

/**
 * What is wrong with a name and an e-mail for git, per field ('' when right): the server's rule (src/pcsetup/project.mjs
 * pageIdentity), said before anything is sent.
 */
export function identityProblems(name, email) {
  const one = (v) => (typeof v === 'string' && v.trim() && v.trim().length <= 200 && !/[\r\n\0]/.test(v) ? v.trim() : '');
  return {
    name: one(name) ? '' : 'Type your name for commits (one line).',
    email: /^[^\s@<>]+@[^\s@<>]+$/.test(one(email)) ? '' : 'Type an e-mail address such as you@example.com.',
  };
}

/**
 * How a step page's job ended: done | needs-you (not done: the owner runs the job's `fix`, e.g. the mv for a project
 * here under another name) | failed.
 */
export const jobOutcome = (r) => (r && r.data && r.data.fix ? 'needs-you' : r && (r.ok || (r.data && r.data.made)) ? 'done' : 'failed');

/** The step pages' last step: the job's output while it runs, then the result with what to do next. */
async function finish(box, { path, body, doing, done, alive, back, plainError = (e) => e, refused = () => false, then = null, extra = null }) {
  const log = logBox();
  fill(box, stepper(2), busy(doing), fold('project-steps', 'Details', log));
  let r;
  try {
    r = await runJob(path, body, log, alive);
  } catch (e) {
    if (refused(e)) return; // the page asks again for what was refused (a brief with characters nobody can see)
    r = { ok: false, error: e.message };
  }
  if (!r || !alive()) return;
  // The job's own result first: a cloned project's folder is known only once its project.json was read.
  const where = (r.data && r.data.dir) || (r.started && r.started.dir);
  const id = (r.data && r.data.name) || (r.started && r.started.name);
  const outcome = jobOutcome(r);
  // What follows a project that was made (New project's "Start with AI"): when it goes elsewhere, nothing is drawn here.
  let after = null;
  if (outcome === 'done' && r.ok && then) {
    fill(box, stepper(2), busy('Starting the session…'), fold('project-steps', 'Details', log));
    after = await then(where, id); // true: it went to the session; else what to show under the result
    if (after === true || !alive()) return;
  }
  fill(box, stepper(2),
    outcome === 'needs-you'
      ? [h('div.banner.warn', { role: 'status' }, icon('alert', { size: 18 }), h('span', `Not done yet: this needs you. ${String(r.error || '').replace(/^./, (c) => c.toUpperCase())}`)),
        h('p.hint', 'Run this, then try again:'), commandLine(r.data.fix),
        h('div.pj-next', btn('secondary', { icon: 'back', label: 'Back', onclick: back }))]
      : outcome === 'done'
      ? [okBox(done(where)), r.ok ? null : h('p.hint', `Some of it did not work: ${r.error || 'see the details below'}.`), after,
        // Get: what the project needs that is not here, offered as the terminal offers it (getneeds.js).
        extra ? extra(r) : null,
        // One main button: what follows the project's start (after) has its own, then this one is a plain choice.
        h('div.pj-next', newSessionButton(where, id || String(where).split(/[\\/]/).pop(), { cls: after ? 'secondary' : 'primary', label: after ? 'Start a session without the brief' : 'Start a session' }), h('a.btn.secondary', { href: link(`#/workspace/project/${enc(id)}`) }, icon('folder', { size: 18 }), h('span', 'Open the project')))]
      : [errorBox(plainError(r.error || 'That did not work.')), h('div.pj-next', btn('secondary', { icon: 'back', label: 'Back', onclick: back }))],
    fold('project-steps', 'Details', log));
}

/** New project named after a folder picked elsewhere: the folder stays; the page that copies its files in is named. */
export const FROM_FOLDER = 'Named after the folder you picked. A new project starts empty in your projects folder, and that folder stays where it is. To bring its files in, use ';
export const FROM_FOLDER_END = ' instead: it copies them into a project and leaves the folder as it is.';

function viewNewProject({ frame, sub }) {
  store.viewing = null;
  const box = h('div.pj-wizard');
  // "#/new-project/<name>": from New session's "Make it a project", named after the folder that was picked. A project
  // is made new in the projects folder (no route takes in a folder that exists elsewhere), so the page says so.
  let named = '';
  try {
    named = decodeURIComponent(sub || '');
  } catch {}
  if (!NAME_RE.test(named)) named = '';
  frame({ title: 'New project', page: 'new-project', back: link('#/workspace'), backLabel: 'Workspace', intro: 'A new project folder, ready for coding, and if you give a brief an AI session that sets it up from it. You see everything it creates before anything is made.',
    body: [named ? h('p.banner.info.pj-from', icon('folder', { size: 18 }), h('span', FROM_FOLDER, h('a', { href: link('#/adopt') }, 'Projects found on this computer'), FROM_FOLDER_END)) : null, box] });
  let alive = true;
  // brief, kind: as typed (newproject.js); start: "Start with AI"; choices and v: the session's choices and his picks.
  const st = { name: named, github: false, preview: null, brief: '', kind: '', scope: 'product', skill: true, fit: true, start: true, choices: null, v: {} };
  let briefRefused = null; // the server's refusal of the brief, said under it when the first step is drawn again
  // Each step is an entry of the browser's history ("?step=check"), with what was typed in its state: Back goes one
  // step back, Forward and a reload come to the same step with it. Only the plain choices are kept (no e-mail).
  const hist = globalThis.history && globalThis.history.pushState ? globalThis.history : null;
  const base = String(location.hash || '#/new-project').split('?')[0];
  const KEPT = ['name', 'brief', 'kind', 'scope', 'skill', 'fit', 'start', 'github'];
  const snap = () => Object.fromEntries(KEPT.map((k) => [k, st[k]]));
  const saved = hist && hist.state && hist.state.np;
  if (saved && typeof saved === 'object') for (const k of KEPT) if (typeof saved[k] === typeof st[k]) st[k] = saved[k];
  if (!NAME_RE.test(st.name)) st.name = '';
  const toCheck = () => {
    if (hist) {
      hist.replaceState({ np: snap() }, '');
      hist.pushState({ np: snap(), check: true }, '', `${base}?step=check`);
    }
    stepCheck();
  };
  // The page's own Back: the browser's, when step Check is an entry of its own.
  const backToName = () => (hist && hist.state && hist.state.check ? hist.back() : stepName());

  function stepName(error = '') {
    const brief = briefFields(st);
    const options = optionsPart(st);
    brief.el.addEventListener('input', () => options.sync()); // a brief keeps the skill ticked
    const refused = briefRefused;
    if (refused) brief.problem(refused.message, refused.clean);
    briefRefused = null;
    const input = h('input.field', { value: st.name, placeholder: 'my-project', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', autofocus: true, maxlength: 100 });
    const err = h('p.form-error', { role: 'alert' }, error);
    // What the folder will be called, said as he types: a name with spaces is turned, not refused.
    const folderHint = h('span.hint', 'It becomes the folder name.');
    const sayFolder = () => {
      const f = toFolderName(input.value);
      folderHint.textContent = f && f !== input.value.trim() ? `The folder will be called ${f}.` : 'It becomes the folder name.';
    };
    input.addEventListener('input', sayFolder);
    sayFolder();
    const next = h('button.btn.primary', { type: 'submit' }, 'Next');
    fill(box, stepper(0), h('form.pj-form', { onsubmit: async (e) => {
      e.preventDefault();
      const v = toFolderName(input.value);
      if (!v) return void (err.textContent = 'Use letters, digits, ".", "_" and "-", starting with a letter or a digit.');
      if (brief.tooBig()) return void brief.problem('The brief is at most 24 KiB: keep it to what the product is, who uses it and its main features; more can follow in the chat.');
      next.disabled = true;
      next.textContent = 'Checking…';
      try {
        const pv = await api(`/api/pcsetup/project/preview?name=${enc(v)}${previewQuery(st)}`);
        if (pv.exists) throw new Error(`There is already a folder called ${v} in the projects folder: pick another name.`);
        if (st.name !== v) Object.assign(st, { choices: null, v: {} }); // the provider is the new folder's own
        Object.assign(st, { name: v, preview: pv });
        if (alive) toCheck();
      } catch (er) {
        err.textContent = er.message;
        next.disabled = false;
        next.textContent = 'Next';
      }
    } },
    h('label.fieldrow', h('span.field-label', 'Project name'), input, folderHint),
    err,
    brief.el,
    options,
    h('div.pj-next', next)));
    // After a refused brief the brief is what changes (its reason and "Take them out" stand under it), else the name.
    if (refused) brief.focus();
    else input.focus();
  }

  function stepCheck() {
    const pv = st.preview;
    const whereOpts = [
      { value: 'local', title: 'Only on this computer', sub: 'You can put it on GitHub later.' },
      { value: 'github', title: 'Also on GitHub, private', sub: `Makes a private repository ${pv.github.account ? `under ${pv.github.account} ` : ''}and uploads the project to it.` },
    ];
    // Marked in place (markCards): the radio keeps the keyboard's focus.
    const where = pv.github.signedIn
      ? radioCards('new-where', whereOpts, st.github ? 'github' : 'local', (v) => { st.github = v === 'github'; markCards(where, whereOpts, v); })
      : h('p.hint', 'It stays on this computer. To also put it on GitHub, ', signInLink(async () => {
        // Signed in: the step asks again (its GitHub part), keeping the name and the brief he typed.
        try {
          st.preview = await api(`/api/pcsetup/project/preview?name=${enc(st.name)}${previewQuery(st)}`);
        } catch {
          /* the step as it was */
        }
        if (alive) stepCheck();
      }), ' first (it opens here, and you come back to this step); you can do it later.');
    const hasBrief = Boolean(st.brief.trim());
    // git knows no name and e-mail on this computer: the first save needs them. Asked here; the server checks them
    // and keeps them in Hoprig's settings for the next new projects (project.mjs keepIdentity), git is not changed.
    const idName = pv.askIdentity ? h('input.field', { value: st.gitName || '', autocomplete: 'name', maxlength: 200, oninput: (e) => (st.gitName = e.target.value) }) : null;
    const idEmail = pv.askIdentity ? h('input.field', { type: 'email', value: st.gitEmail || '', autocomplete: 'email', maxlength: 200, oninput: (e) => (st.gitEmail = e.target.value) }) : null;
    // Each field says what is wrong under itself, before anything is sent (the server checks the same: pageIdentity).
    const idNameErr = h('p.form-error', { role: 'alert' });
    const idEmailErr = h('p.form-error', { role: 'alert' });
    const identity = pv.askIdentity ? h('div.pj-identity',
      h('p.field-label', 'Your name and e-mail for git'),
      h('p.hint', 'git saves every change with a name and an e-mail, and this computer has none yet. Hoprig keeps them for your next new projects; git itself is not changed.'),
      h('label.fieldrow', h('span.field-label', 'Name'), idName), idNameErr,
      h('label.fieldrow', h('span.field-label', 'E-mail'), idEmail), idEmailErr) : null;
    /** True when the name and e-mail can be sent; else each wrong field is marked with its sentence under it. */
    const identityOk = () => {
      if (!pv.askIdentity) return true;
      const { name, email } = identityProblems(st.gitName, st.gitEmail);
      for (const [f, e, why] of [[idName, idNameErr, name], [idEmail, idEmailErr, email]]) {
        e.textContent = why;
        if (why) f.setAttribute('aria-invalid', 'true');
        else f.removeAttribute('aria-invalid');
      }
      if (name) idName.focus();
      else if (email) idEmail.focus();
      return !name && !email;
    };
    const who = () => (pv.askIdentity ? { gitName: (st.gitName || '').trim(), gitEmail: (st.gitEmail || '').trim() } : {});
    const starts = () => hasBrief && st.start && aiReady(st);
    // "Start with AI": once the project is made, the session opens and the page goes to it; when it cannot start, the
    // project is still made and the reason stands under it, with the button to try again. A project made with a brief
    // but not started (switched off, no provider) gets that button too: its brief and skill wait for a session.
    const then = async () => {
      try {
        await startSession(st, machine.current);
        return true;
      } catch (e) {
        return startLater(st, machine.current, e);
      }
    };
    const later = async () => startLater(st, machine.current);
    // The button says what it will do; a choice of "Start with AI" changes it in place (the focus stays on the choice).
    const createButton = () => btn('primary', { icon: starts() ? 'play' : 'check', label: starts() ? 'Create and start with AI' : 'Create project', onclick: () => identityOk() && made() && finish(box, {
      path: '/api/pcsetup/project/new', body: newBody(st, who()), doing: `Creating ${st.name}…`, alive: () => alive,
      done: (dir) => `${st.name} is ready in ${tildePath(dir, pv.home)}.${st.github ? ' It is on GitHub too.' : ''}`,
      back: stepCheck,
      plainError: (e) => (/git does not know your name/.test(e) ? 'git needs your name and e-mail before it can save anything: go Back, type them in the two fields, then create the project again.' : e),
      refused: (e) => {
        if (!/^brief-/.test(e.code || '') && !/brief/.test(e.message)) return false;
        briefRefused = { message: e.message, clean: e.data && e.data.clean };
        if (hist) hist.replaceState({ np: snap() }, '', base);
        stepName();
        return true;
      },
      then: starts() ? then : hasBrief ? later : null,
    }) });
    // Pressed: a reload of this entry no longer checks it again (the folder is made, or being made): it opens step
    // Name; the browser's Back still leads to step Name with what was typed. The address stays, so Back changes it.
    function made() {
      if (hist && hist.state && hist.state.check) hist.replaceState({ ...hist.state, made: true }, '');
      return true;
    }
    let create = createButton();
    const changed = () => {
      const b = createButton();
      create.replaceWith(b);
      create = b;
    };
    // The step starts at its heading for the keyboard and a screen reader (the step before had the focus).
    const heading = h('h2.panel-title', { tabindex: '-1' }, 'What it creates');
    fill(box, stepper(1),
      h('section.card.panel',
        heading,
        h('p.sheet-text', checkLine(pv, st)),
        fold('new-what', 'What exactly', h('ul.pj-will',
          h('li', 'The folder ', h('strong.pj-wrap', tildePath(pv.dir, pv.home))),
          pv.template === 'built-in'
            ? h('li', 'A small set of starting files: the rules your coding tools read (AGENTS.md), a place for the AI memory and notes (ai_brain), docs and decisions, and a code folder for the project\'s code repositories.')
            : h('li', 'The files of your own project template.'),
          ...willLines(st),
          st.fit !== false ? h('li', 'Skills that fit its technology: Hoprig looks now and once more when it first has code. Those that are only text go in by themselves, with Undo, on the project\'s Skills page; anything else waits for you there.') : null,
          h('li', 'A first save in git, so every later change can be seen and undone.'),
          st.github ? h('li', 'A private GitHub repository, with the project uploaded to it.') : null),
        pv.files ? fold('new-files', `All ${pv.files.length} files`, h('ul.pj-files.mono', pv.files.map((f) => h('li', f)))) : null)),
      identity,
      h('p.field-label', 'Where it is kept'), where,
      hasBrief ? [h('p.field-label', 'After it is made'), startPart(st, changed)] : null,
      h('div.pj-next', btn('secondary', { icon: 'back', label: 'Back', onclick: backToName }), create));
    heading.focus();
  }

  // A reload (or Forward) of step Check: the step again, checked again, with what was typed.
  if (/[?&]step=check\b/.test(String(location.hash || '')) && saved && !hist.state.made && st.name) {
    fill(box, stepper(1), busy('Checking…'));
    api(`/api/pcsetup/project/preview?name=${enc(st.name)}${previewQuery(st)}`).then((pv) => {
      if (!alive) return;
      if (pv.exists) throw new Error(`There is already a folder called ${st.name} in the projects folder: pick another name.`);
      st.preview = pv;
      stepCheck();
    }).catch((e) => {
      if (!alive) return;
      if (hist) hist.replaceState({ np: snap() }, '', base);
      stepName(e.message);
    });
  } else {
    if (hist && /[?&]step=/.test(String(location.hash || ''))) hist.replaceState(saved ? { np: snap() } : null, '', base);
    stepName();
  }
  return () => {
    alive = false;
  };
}

/** The repository name in a project spec (as the server's parseProjectSpec): the last part, without ".git". */
const specName = (s) => s.trim().replace(/\.git$/, '').split(/[/:]/).filter(Boolean).pop() || '';
/** A folder of this computer ("/…", "~/…", "./…", "C:\\…"): Get downloads from a git server only (parseRepo refuses it). */
const folderPath = (s) => /^(\/|~|\.{1,2}([\\/]|$)|[A-Za-z]:[\\/])/.test(s) || s.includes('\\');
export const FOLDER_REFUSED = 'A folder on this computer cannot be got: use its address on GitHub or another git server. For a folder that is here already, use Projects found on this computer on the Workspace page.';
/** The folder it most likely gets (getproject.mjs): without a trailing "-workspace"; the job says the real one. */
const folderName = (s) => specName(s).replace(/(.)-workspace$/, '$1');

function viewGetProject({ frame, sub }) {
  store.viewing = null;
  const box = h('div.pj-wizard');
  frame({ title: 'Get an existing project', page: 'get-project', back: link('#/workspace'), backLabel: 'Workspace', intro: 'Download a project you already have on GitHub (or another git server) to this computer.', body: [box] });
  let alive = true;
  // "#/get-project/<address>": a project of the workspace map that is not on this computer yet ("Get it").
  let spec = '';
  try {
    spec = decodeURIComponent(sub || '').trim().slice(0, 300);
  } catch {}
  // An address in the page's address: step Check (a map's "Get it", a reload, Forward). Without one, step Name with
  // what was typed there (its history entry keeps it): Back from step Check comes to it.
  const fromAddress = Boolean(spec);
  const hist = globalThis.history && globalThis.history.pushState ? globalThis.history : null;
  if (!spec && hist && hist.state && typeof hist.state.get === 'string') spec = hist.state.get.trim().slice(0, 300);
  const toCheck = (v) => {
    spec = v;
    if (hist) {
      hist.replaceState({ get: v }, '');
      hist.pushState({ get: v, check: true }, '', link(`#/get-project/${enc(v)}`));
    }
    stepCheck();
  };
  const backToName = () => {
    if (hist && hist.state && hist.state.check) return void hist.back();
    if (hist) hist.replaceState({ get: spec }, '', link('#/get-project'));
    stepName();
  };
  let folder = null; // GET /api/pcsetup/projects: { projectsDir, home, and what is here }
  let asked = false;
  const known = api('/api/pcsetup/projects').then((d) => (folder = d), () => null).finally(() => (asked = true));
  /** Why `v` cannot be got, said at step Name; '' when it can be tried. */
  const refusal = (v) => (!v ? 'Type its name, owner/name or its address.'
    : folderPath(v) ? FOLDER_REFUSED
    : /^-|\s|^file:/i.test(v) || !NAME_RE.test(specName(v)) ? 'That is not a name or a git address this can use.' : '');

  function stepName(error = '') {
    const input = h('input.field', { value: spec, placeholder: 'owner/project', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', autofocus: true });
    const err = h('p.form-error', { role: 'alert' }, error);
    const mine = h('div', h('p.hint', 'Looking for your GitHub repositories…'));
    fill(box, stepper(0), h('form.pj-form', { onsubmit: (e) => {
      e.preventDefault();
      const v = input.value.trim();
      const no = refusal(v);
      if (no) return void (err.textContent = no);
      toCheck(v);
    } },
    h('label.fieldrow', h('span.field-label', 'Its name on GitHub, owner/name, or its address'), input, h('span.hint', 'For example myname/shop, or https://github.com/myname/shop.')),
    err,
    h('div.pj-next', h('button.btn.primary', { type: 'submit' }, 'Next')),
    mine));
    input.focus();
    api('/api/pcsetup/github').then((gh) => {
      if (!alive) return;
      fill(mine, gh.signedIn && gh.repos.length
        ? [h('p.field-label', `Or pick one of yours (${gh.account})`), h('div.rows.pj-pick', gh.repos.slice(0, 50).map((r) => h('button.row', { type: 'button', onclick: () => { input.value = r.name; toCheck(r.name); } },
          h('span.row-icon', icon('download')), h('span.row-main', h('span.row-title', r.name)), r.private ? h('span.badge.soft', 'private') : null, h('span.row-end', icon('chevronRight', { size: 18 })))))]
        : h('p.hint', gh.signedIn ? 'No repositories found on your GitHub account.' : 'Signed in to GitHub, this page lists your own repositories, and private ones can be downloaded too (Computers → this computer → Setup).'));
    }, () => fill(mine));
  }

  function stepCheck() {
    // What is here already is known first: a project here is opened, never downloaded again.
    if (!asked) return void known.then(() => alive && stepCheck());
    const name = folderName(spec);
    const dest = folder ? tildePath(`${folder.projectsDir}/${name}`, folder.home) : `the projects folder, as ${name}`;
    // An answer without the lists (an older computer) says nothing of what is here: the step is as before.
    const here = folder && Array.isArray(folder.workspaces) && Array.isArray(folder.repos) ? projectsOf(folder).find((p) => !p.place && String(p.dir).split(/[\\/]/).pop() === name) : null;
    if (here) {
      // A parent here with a code repository not downloaded yet: Get brings what is missing, and changes nothing else.
      const missing = here.repos.filter((r) => !r.ok && r.error === 'not cloned').length;
      return void fill(box, stepper(1),
        h('section.card.panel',
          h('h2.panel-title', 'It is here already'),
          h('p.sheet-text', `A project called ${name} is on this computer already, in ${tildePath(here.dir, folder.home)}.`),
          h('p.hint', missing ? `${plural(missing, 'of its code repositories is', 'of its code repositories are')} not downloaded yet: Get what is missing brings ${missing === 1 ? 'it' : 'them'} and changes nothing else.` : 'Nothing needs downloading: open it to start a session there.')),
        h('div.pj-next',
          btn('secondary', { icon: 'back', label: 'Back', onclick: backToName }),
          missing ? btn('secondary', { icon: 'download', label: 'Get what is missing', onclick: () => get() }) : null,
          h('a.btn.primary', { href: link(`#/workspace/project/${enc(here.id)}`) }, icon('folder', { size: 18 }), h('span', 'Open the project'))));
    }
    fill(box, stepper(1),
      h('section.card.panel',
        h('h2.panel-title', 'What happens'),
        h('ul.pj-will',
          h('li', 'It downloads ', h('strong.pj-wrap', spec), ' into ', h('strong.pj-wrap', dest), '.'),
          h('li', 'When it is a project with code repositories in its code folder, those come down too, and its AI memory is linked.'),
          h('li', 'Nothing is installed or run: the project\'s page offers to install what it needs.'))),
      h('div.pj-next',
        btn('secondary', { icon: 'back', label: 'Back', onclick: backToName }),
        btn('primary', { icon: 'download', label: 'Get it', onclick: () => get() })));
  }

  function get() {
    const name = folderName(spec);
    finish(box, {
          path: '/api/pcsetup/project/clone', body: { spec }, doing: `Downloading ${name}…`, alive: () => alive,
          done: (dir) => `${String(dir).split(/[\\/]/).pop() || name} is on this computer now, in ${folder ? tildePath(dir, folder.home) : dir}.`,
          back: stepCheck,
          extra: (r) => (r.data && r.data.name ? needsAfterGet(r.data.place ? `${r.data.place}/${r.data.name}` : r.data.name, { alive: () => alive }) : null),
          plainError: (e) => (/clone failed|no repository|needs the GitHub sign-in/.test(e)
            ? `${name} could not be downloaded. Check its name; a private project needs the GitHub sign-in first (Computers → this computer → Setup). The details below say what git answered.`
            : e),
        });
  }

  // An address from the map ("Get it") goes straight to step Check; one that cannot be used is said at step Name.
  if (fromAddress && !refusal(spec)) stepCheck();
  else stepName(fromAddress ? refusal(spec) : '');
  return () => {
    alive = false;
  };
}

registerPage({ id: 'workspace', title: 'Workspace', icon: 'folder', group: 'main', order: 10, perComputer: true, render: viewProjects });
registerPage({ id: 'new-project', title: 'New project', icon: 'plus', navAs: 'workspace', perComputer: true, render: viewNewProject });
registerPage({ id: 'get-project', title: 'Get an existing project', icon: 'download', navAs: 'workspace', perComputer: true, render: viewGetProject });

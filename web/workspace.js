// The workspace kept through git (src/workspace/feature.mjs, docs/WORKSPACE.md): the status strip and Sync on the
// Workspace page, the projects of the map that are not on this computer, the fork a fresh computer needs ("Bring my
// workspace from git" or a new project), and Settings → Workspace (where things are, the folders, the map, syncing
// with another computer, keeping it in step by itself). Every route answers for the open computer.
import { icon } from './icons.js';
import { kindBadge } from './kinds.js';
import { add, api, btn, confirmSheet, copyText, fill, h, link, openSheet, promptSheet, tildePath, toast } from './lib.js';
import { workspaceFolders } from './brain.js';
import { syncRows } from './projects.js';
import { registerSettingsPage } from './registry.js';
import { NO_CHANGE, errorBox, fold, okBox, panel, toggle } from './shell.js';
import { saveSheet } from './gitsetup.js';
import { computerPanel, githubPath } from './wscomputer.js';
import { mapExtras } from './workspacemap.js';
import { findPlaces } from './workspacefind.js';
import { credsIsRepo, credsToggle } from './wscredsauto.js';
import { looksToggles } from './wslooks.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const busyLine = (text) => h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', text));

/** A command to copy, with its copy button (a long one wraps). */
export const commandLine = (cmd) => h('div.cmdline', h('code', cmd), btn('icon ghost', { icon: 'copy', title: 'Copy', onclick: async () => toast((await copyText(cmd)) ? 'Copied' : 'Select and copy it by hand') }));

/**
 * A command the server wrote with a full path, for a person to copy: the home folder as ~ outside the quotes, so the
 * line still works when pasted (`git -C ~/"Workspace/ai_brain" …`), as the server's own tildeText does.
 */
export function homeCommand(cmd, home = (typeof window !== 'undefined' && window.__home) || '') {
  if (!home) return cmd;
  // A path is printed in double quotes, in single quotes (showCommand) or bare: each keeps working with ~ in front.
  const bare = new RegExp(`(^|\\s)${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=/|\\s|$)`, 'g');
  return cmd.split(`"${home}/`).join('~/"').split(`"${home}"`).join('~').split(`'${home}/`).join("~/'").split(`'${home}'`).join('~').replace(bare, '$1~');
}

/** Follow the workspace's background job into `out` until it ends; resolves its answer. */
async function followJob(out, isAlive = () => true, seen = () => {}) {
  let from = 0;
  for (;;) {
    const r = await api(`/api/workspace/job?from=${from}`);
    if (r.lines.length) {
      seen(r.lines);
      add(out, `${r.lines.join('\n')}\n`);
      out.scrollTop = out.scrollHeight;
    }
    from = r.next;
    if (!r.running || !isAlive()) return r;
    await sleep(700);
  }
}

// ======================= the state of the workspace =======================

/**
 * The one line under the Workspace page's head, from the map (GET /api/workspace/map) and the last job: { text, warn,
 * missing, todo }. A project of the map that is not here (notHere; `missing` from an older computer) is the normal
 * state, never a warning: a project comes to a computer when its owner gets it. The last sync's open points (not the
 * ones that are only "not here") are todo.
 */
export function workspaceLine(map, job) {
  const entries = (map && map.entries) || [];
  const missing = entries.filter((e) => e.kind === 'project' && (e.state === 'notHere' || e.state === 'missing'));
  const sync = job && job.kind === 'sync' && job.result && job.result.data && Array.isArray(job.result.data.repos) ? job.result.data : null;
  const { open, local } = sync ? sortRepos(sync.repos) : { open: [], local: [] };
  const todo = open.filter((r) => r.todo.some((t) => t.kind !== 'missing')).length;
  const only = local.length ? ` · ${local.length} only on this computer` : '';
  const gettable = missing.filter((e) => e.url).length;
  const elsewhere = missing.length - gettable;
  const away = `${gettable ? ` · ${plural(gettable, 'more project')} in your map, not on this computer` : ''}${elsewhere ? ` · ${plural(elsewhere, 'project')} of your map ${elsewhere === 1 ? 'is' : 'are'} only on another computer` : ''}`;
  if (todo) return { text: `${plural(todo, 'repository', 'repositories')} ${todo === 1 ? 'has' : 'have'} changes to look at${only}${away}`, warn: true, missing, todo };
  // No workspace at all (no map, no brain in git): nothing about a map yet; the page's fork says what to do.
  if ((!map || !map.exists) && !entries.some((e) => e.kind === 'brain')) return { text: '', warn: false, missing, todo, noMap: true, hidden: true };
  if (!map || !map.exists) return { text: 'No workspace map yet: Settings → Workspace makes one', warn: false, missing, todo, noMap: true };
  if (map.saved && map.saved.unsaved) return { text: `${UNSAVED}${away}`, warn: false, missing, todo, unsaved: true };
  if (sync && !open.length) return { text: `In step with git${only}${away}`, warn: false, missing, todo };
  return { text: `Not synced from here yet${away}`, warn: false, missing, todo };
}

/**
 * A sync's repositories in the two kinds a person reads: `open`, the ones with something to do or look at, and
 * `local`, the ones whose only point is that they have no git server (only on this computer): nothing on the page can
 * give them one, so they are said in one quiet line and never counted as a warning.
 */
export function sortRepos(repos) {
  const isLocal = (r) => r.todo.length > 0 && r.todo.every((t) => t.kind === 'not-online');
  return { open: repos.filter((r) => r.todo.length && !isLocal(r)), local: repos.filter(isLocal) };
}

/** git's "pulled 2" and "pushed 1" as the kinds the result rows say in words ("Uploaded 1 saved change."). */
const didKind = (d) => {
  const m = typeof d === 'string' ? /^(pulled|pushed) (\d+)$/.exec(d) : null;
  return m ? { kind: m[1], count: Number(m[2]) } : d;
};

const UNSAVED = 'The map changed and is not saved in the AI brain\'s history yet';

/** The label → folder of each repository the map knows (for "Sort it out in the App"). */
const dirsOf = (map) => new Map(((map && map.entries) || []).map((e) => [e.label, e.path]));

/** The sync sheet: the choices, the progress, the result per repository. `after` runs when it is closed. */
export function syncSheet(map, after = () => {}) {
  let alive = true;
  openSheet({ title: 'Sync the workspace', subtitle: 'Every repository of your map', wide: true }, (close) => {
    const memory = h('input', { type: 'checkbox' });
    const push = h('input', { type: 'checkbox' });
    const out = h('pre.output');
    // git's own lines, with their commands: kept for the rare look, under a fold that starts closed, after the rows.
    const log = fold('workspace-sync-log', 'Details', out);
    log.classList.add('hidden');
    const result = h('div', { 'aria-live': 'polite' });
    const go = btn('primary', { icon: 'refresh', label: 'Sync', onclick: async () => {
      go.disabled = true;
      log.classList.remove('hidden');
      fill(out);
      fill(result, busyLine('Syncing…'));
      try {
        await api('/api/workspace/sync', { memory: memory.checked, push: push.checked });
      } catch (e) {
        go.disabled = false;
        return fill(result, errorBox(e));
      }
      const j = await followJob(out, () => alive);
      if (!alive) return;
      const r = j.result || {};
      if (!r.data) return fill(result, errorBox(r.error || 'The sync stopped without an answer.'));
      const dirs = dirsOf(map);
      const { local } = sortRepos(r.data.repos);
      const items = r.data.repos.filter((x) => !local.includes(x)).map((x) => ({ label: x.label, did: x.did.map(didKind), todo: x.todo, dir: dirs.get(x.label) || null }));
      const open = items.filter((x) => x.todo.length).length;
      const rest = local.length ? '.' : '; the rest is in step.';
      fill(result,
        open ? h('div.banner.warn', icon('alert', { size: 18 }), h('span', `${plural(open, 'repository', 'repositories')} need${open === 1 ? 's' : ''} you${rest}`)) : okBox(local.length ? 'Everything with a git server is in step.' : 'Everything is in step.'),
        syncRows(items),
        items.some((x) => x.todo.some((t) => t.kind === 'no-history')) ? historyButton() : null,
        // No git server: nothing here can give them one, so one quiet line names them instead of a row each.
        local.length ? h('p.hint', `${plural(local.length, 'repository is', 'repositories are')} only on this computer, with no git server yet: ${local.map((x) => x.label).join(', ')}.`) : null,
        // Tools (SDK checkouts) are never synced: one quiet line, not a row each.
        r.data.tools && r.data.tools.length ? h('p.hint', `${plural(r.data.tools.length, 'tool')} left alone: tools are never synced.`) : null);
      go.disabled = false;
    } });
    return [
      h('p.sheet-text', 'Gets what is new from the git server for every repository of your map, and moves one forward only when nothing here is in the way. It never merges, overwrites or deletes anything.'),
      h('label.toggle-line', memory, h('span', 'Also save the AI memory (commits only the memory folders)')),
      h('label.toggle-line', push, h('span', 'Also upload my saved changes')),
      h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close() }, 'Close'), go),
      result, log,
    ];
  }).then(() => {
    alive = false;
    after();
  });
}

/**
 * "Put it in git" where the AI brain is here with no history yet: its first commit, no git server needed (POST
 * /api/workspace/git/brain { history: true }); then it can be kept on a git server (Settings → Workspace).
 */
function historyButton(done = () => {}) {
  const res = h('div', { 'aria-live': 'polite' });
  const b = btn('secondary', { icon: 'git', label: 'Put it in git', onclick: async () => {
    b.disabled = true;
    try {
      await api('/api/workspace/git/brain', { history: true });
      fill(res, okBox('The AI brain is in git now: it has its first save point.'));
      b.remove();
      done();
    } catch (e) {
      b.disabled = false;
      fill(res, errorBox(e));
    }
  } });
  return h('div', h('div.savebar.start', b), res);
}

/**
 * The strip under the Workspace page's head. Returns { el, load(), map() }: load() asks again (after a sync, a new
 * project); map() is the last map answer (null until there is one, or on an older computer).
 */
export function workspaceStrip(onMap = () => {}) {
  const el = h('div.ws-strip.hidden', { role: 'status' });
  let map = null;
  async function load() {
    let job = null;
    try {
      [map, job] = await Promise.all([api('/api/workspace/map'), api('/api/workspace/job').catch(() => null)]);
    } catch {
      map = null; // an older computer: no strip
      el.classList.add('hidden');
      onMap(null);
      return;
    }
    const s = workspaceLine(map, job);
    if (s.hidden) {
      el.classList.add('hidden');
      onMap(map);
      return;
    }
    el.classList.remove('hidden');
    el.classList.toggle('warn', s.warn);
    fill(el,
      h('span.ws-strip-icon', icon(s.warn ? 'alert' : s.noMap ? 'info' : 'check', { size: 16 })),
      h('span.ws-strip-text', s.noMap ? h('a', { href: link('#/settings/workspace') }, s.text) : s.text),
      stripActions(map, s, load));
    onMap(map);
  }
  load();
  return { el, load, map: () => map };
}

/**
 * The strip's buttons, each named for what it does. Only a project of the map with an address can be got: one is "Get
 * invoices" (what its card's Get it does); more are "Get 3 projects", which opens the restore's plan with every
 * project (as "Also get every project of the map" does), so the person sees what comes before anything is cloned.
 * Without the brain's address in the map the plan cannot be asked for: "Show them" leads to their cards. Sync stays
 * beside it: it brings what is here up to date and gets nothing that is not.
 */
export function stripActions(map, s, load = () => {}) {
  if (!map || !map.exists) return null;
  const can = (s.missing || []).filter((e) => e.url);
  const brainUrl = map.map && map.map.brain && map.map.brain.url;
  const get = can.length === 1
    ? h('a.btn.small.secondary', { href: link(`#/get-project/${encodeURIComponent(can[0].url)}`) }, icon('download', { size: 16 }), h('span', `Get ${can[0].label}`))
    : can.length && brainUrl
      ? btn('small secondary', { icon: 'download', label: `Get ${plural(can.length, 'project')}`, onclick: async () => restoreSheet(await api('/api/workspace/git').catch(() => null), load, { url: brainUrl, withProjects: true }) })
      : can.length
        ? btn('small secondary', { icon: 'download', label: 'Show them', onclick: () => document.querySelector('.ws-missing')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) })
        : null;
  const sync = btn('small secondary', { icon: 'refresh', label: 'Sync', title: 'Bring the repositories on this computer up to date', onclick: () => syncSheet(map, load) });
  return h('span.ws-strip-actions', get, sync);
}

/**
 * A project of the map that is not on this computer: a quiet card with "Get it here" under its name. `on`: the computers whose own file
 * says they have it (GET /api/workspace/computers).
 */
export function missingCard(e, on = [], { lastHere = '', unknown = [] } = {}) {
  return h('section.card.ws-project.ws-missing', { 'aria-label': `${e.label}: not on this computer` },
    h('div.ws-head',
      h('span.ws-name', h('span.row-icon', icon('download')),
        h('span.row-main',
          h('span.ws-title', e.label),
          h('span.row-sub', e.url || 'No address in the map: it is not on a git server yet'),
          h('span.row-sub', on.length ? `On ${on.join(', ')}; not on this computer` : unknown.length ? `On none of the computers that wrote their file; ${unknown.join(', ')} ${unknown.length === 1 ? 'has' : 'have'} written no file, so ${unknown.length === 1 ? 'it' : 'they'} may have it` : 'In your map, not on this computer'),
          lastHere ? h('span.row-sub', lastHere) : null)),
      e.url ? h('span.ws-tools', h('a.btn.small.secondary', { href: link(`#/get-project/${encodeURIComponent(e.url)}`) }, icon('download', { size: 16 }), h('span', 'Get it here'))) : null));
}

// ======================= a fresh computer =======================

const ACTION = {
  clone: () => 'will be cloned',
  here: () => 'already here',
  notHere: () => 'stays in the map: get it when you need it',
  different: (e) => `left alone: ${e.why || 'something else is in that folder'}`,
  'no-address': (e) => `skipped: ${e.why || 'no address in the map'}`,
  misnamed: (e) => `left alone: ${e.why || 'it is here under another name'}`,
};

/**
 * After a restore, while this computer has no name in the workspace: one line to Settings → Workspace, where a name
 * another computer's file holds asks whether this IS that computer, set up again (`hoprig workspace label --again`).
 */
export function nameLine(close = () => {}) {
  const box = h('div');
  api('/api/workspace/computers').then((d) => {
    if (d && !d.label) fill(box, h('p.hint', 'This computer has no name in your workspace yet. Give it one, or the name it had before a format, in ', h('a', { href: link('#/settings/workspace'), onclick: () => close() }, 'Settings → Workspace'), '.'));
  }, () => null);
  return box;
}

const NOTHING_THERE = 'Nothing was found at that address. Check it, and sign in to GitHub first when the brain is private.';

/**
 * The brain's clone refused, in words a person reads: { text, details }. Nothing at the address (git's "does not appear
 * to be a git repository", "Repository not found", which GitHub also says for a private one without a sign-in) is
 * said plainly, git's own words kept for Details; any other reason is said as the server said it.
 */
export function cloneWords(message) {
  const m = /^the brain could not be cloned: ([\s\S]*)$/i.exec(String(message || ''));
  if (m && /does not appear to be a git repository|repository not found|not found|could not read from remote/i.test(m[1])) return { text: NOTHING_THERE, details: m[1] };
  return { text: String(message || ''), details: '' };
}
const detailsOf = (text) => (text ? h('details.adv', h('summary', 'Details'), h('pre.output', text)) : null);

/**
 * A restore's result as a person reads it: `came` ("the AI brain and 3 projects are here"), each project counted once
 * however many code repositories it has; `away`, the projects with no git server yet (only on the other computer:
 * nothing failed, nothing here can get them), with their code repositories left out; `bad`, what failed or was left
 * alone for another reason.
 */
export function awayLine(away) {
  if (!away.length) return '';
  const one = away.length === 1;
  return `${plural(away.length, 'project')} ${one ? 'is' : 'are'} only on your other computer (not on a git server yet): ${away.join(', ')}. To get ${one ? 'it' : 'them'} here, put ${one ? 'it' : 'each'} on a git server on that computer first (your coding tool can do it: ask in a session there).`;
}

/** The rows a restore's plan shows: one per project (its code repositories with it), none for a project with no git server. */
export function planRows(plan) {
  const { awayProjects } = splitAway(plan);
  const shownProjects = new Set(plan.filter((e) => e.kind === 'project' && e.action !== 'notHere' && !awayProjects.has(e.label)).map((e) => e.label));
  return plan.filter((e) => e.action !== 'notHere' && e.action !== 'no-address' && !(e.kind === 'repo' && awayProjects.has(e.project))
    && !(e.kind === 'repo' && shownProjects.has(e.project) && ['clone', 'here'].includes(e.action)));
}

const splitAway = (plan) => {
  const awayProjects = new Set(plan.filter((e) => e.kind === 'project' && e.action === 'no-address').map((e) => e.label));
  const ofAway = (e) => e.kind === 'repo' && awayProjects.has(e.project);
  return { awayProjects, ofAway, away: plan.filter((e) => e.action === 'no-address' && !ofAway(e)).map((e) => e.label) };
};

/**
 * The projects whose dependencies restore left for later (finish.mjs says so per project in the log, a page asks no
 * question), said once: "Dependencies are not installed yet in app1 and both: open a project and press Install what it
 * needs." Empty when there is none.
 */
export function depsLine(lines) {
  const names = [...new Set(lines.map((l) => /^\s*· (.+?): its dependencies are not installed yet/.exec(l)).filter(Boolean).map((m) => m[1]))];
  if (!names.length) return '';
  const list = `${names.slice(0, -1).join(', ')}${names.length > 1 ? ' and ' : ''}${names.at(-1)}`;
  return `Dependencies are not installed yet in ${list}: open ${names.length === 1 ? 'the project' : 'a project'} and press Install what it needs.`;
}

export function restoreResult(plan) {
  const noServer = (e) => e.action === 'no-address';
  const { ofAway, away } = splitAway(plan);
  const bad = plan.filter((e) => !noServer(e) && !ofAway(e) && /^(failed|skipped|left alone)/.test(String(e.result || '')));
  const cloned = (kind) => plan.filter((e) => e.kind === kind && e.result === 'cloned').length;
  const projects = cloned('project');
  const others = cloned('group') + cloned('other') + plan.filter((e) => e.kind === 'repo' && e.result === 'cloned' && !plan.some((p) => p.kind === 'project' && p.label === e.project && p.result === 'cloned')).length;
  const parts = [
    cloned('brain') ? 'the AI brain' : '',
    cloned('credentials') ? 'your credentials' : '',
    projects ? plural(projects, 'project') : '',
    others ? plural(others, projects ? 'other repository' : 'repository', projects ? 'other repositories' : 'repositories') : '',
  ].filter(Boolean);
  const one = parts.length === 1 && /^(the AI brain|1 )/.test(parts[0]);
  const came = parts.length ? `${parts.slice(0, -1).join(', ')}${parts.length > 1 ? ' and ' : ''}${parts.at(-1)} ${one ? 'is' : 'are'} here` : '';
  return { came, away, bad };
}

/**
 * "Bring my workspace from git": the brain's address → the plan → the job → what came and what did not. `start`
 * { url, withProjects }: open on the plan of that brain (the strip's "Get 3 projects": every project of the map).
 */
export function restoreSheet(git, after = () => {}, start = null) {
  let alive = true;
  openSheet({ title: 'Bring my workspace from git', subtitle: 'Your AI brain with its map, your credentials and groups; projects when you get one', wide: true }, (close) => {
    let withProjects = !!(start && start.withProjects);
    let running = false; // one restore per sheet: a second press of Get starts nothing
    const panelBox = h('div');
    const signed = git && git.gh && git.gh.signedIn;
    function stepAddress(value = '', error = '') {
      const input = h('input.field.mono', { value, placeholder: signed ? `${git.gh.account}/ai_brain` : 'https://github.com/you/ai_brain', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
      const first = cloneWords(error);
      const err = h('p.form-error', { role: 'alert' }, first.text);
      const more = h('div', detailsOf(first.details));
      const look = btn('primary', { icon: 'chevronRight', label: 'Look at the plan', onclick: async () => {
        const url = input.value.trim();
        fill(more);
        if (!url) return void fill(err, 'Type the address of your AI brain.');
        look.disabled = true;
        fill(err, busyLine('Reading its map…'));
        try {
          const plan = await api('/api/workspace/restore', { url, dryRun: true, ...(withProjects ? { withProjects } : {}) });
          if (alive) stepPlan(url, plan);
        } catch (e) {
          look.disabled = false;
          const w = cloneWords(e.message);
          fill(err, w.text);
          fill(more, detailsOf(w.details));
        }
      } });
      fill(panelBox,
        h('label.fieldrow', h('span.field-label', 'The address of your AI brain'), input,
          h('span.hint', signed ? `Signed in to GitHub as ${git.gh.account}: its name is enough (owner/name).` : 'Its git address on GitHub or another git server. Sign in to GitHub first (Computers → this computer → Setup) when it is private.')),
        err, more, h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close() }, 'Cancel'), look));
      input.focus();
    }
    function stepPlan(url, r) {
      const get = r.plan.filter((e) => e.action === 'clone').length;
      const away = r.notHere || [];
      // Every project too: the one choice for an owner who wants them on every computer (asked again with it).
      const all = h('input', { type: 'checkbox', checked: withProjects, onchange: async () => {
        withProjects = all.checked;
        all.disabled = true;
        try {
          stepPlan(url, await api('/api/workspace/restore', { url, dryRun: true, ...(withProjects ? { withProjects } : {}) }));
        } catch (e) {
          toast(e, { kind: 'error' });
          all.disabled = false;
        }
      } });
      fill(panelBox,
        h('p.sheet-text', get ? `${plural(get, 'repository', 'repositories')} will be cloned. What is here already is left as it is; nothing is overwritten.` : 'Everything is here already.'),
        away.length ? h('p.hint', `${plural(away.length, 'project')} of your map stay${away.length === 1 ? 's' : ''} there until you get ${away.length === 1 ? 'it' : 'one'}: ${away.join(', ')}.`) : null,
        h('label.toggle-line', all, h('span', 'Also get every project of the map on this computer')),
        h('div.rows', planRows(r.plan).map((e) => h('div.row.static',
          h(`span.row-icon.pj-mark${e.action === 'clone' || e.action === 'here' ? '.ok' : '.warn'}`, icon(e.action === 'clone' ? 'download' : e.action === 'here' ? 'check' : 'alert')),
          h('span.row-main', h('span.row-title', e.label), h('span.row-sub', `${tildePath(e.dest)} · ${(ACTION[e.action] || ((x) => x.action))(e)}`))))),
        splitAway(r.plan).away.length ? h('p.hint', awayLine(splitAway(r.plan).away)) : null,
        r.notes && r.notes.length ? h('ul.hint', r.notes.map((n) => h('li', n))) : null,
        h('div.sheet-actions', btn('secondary', { icon: 'back', label: 'Back', onclick: () => stepAddress(url) }),
          get ? btn('primary', { icon: 'download', label: `Get ${get === 1 ? 'it' : `these ${get}`}`, onclick: (e) => {
            e.currentTarget.disabled = true;
            run(url);
          } }) : null));
    }
    async function run(url) {
      if (running) return;
      running = true;
      const out = h('pre.output');
      const result = h('div', { 'aria-live': 'polite' }, busyLine('Cloning…'));
      fill(panelBox, out, result);
      try {
        await api('/api/workspace/restore', { url, ...(withProjects ? { withProjects } : {}) });
      } catch (e) {
        running = false;
        return fill(result, errorBox(e), h('div.sheet-actions', btn('secondary', { icon: 'back', label: 'Back', onclick: () => stepAddress(url) })));
      }
      const said = [];
      const j = await followJob(out, () => alive, (lines) => said.push(...lines));
      if (!alive) return;
      const r = j.result || {};
      // The run's own lines stay, folded under Details once it has ended: the result says what they mean.
      fill(panelBox, h('details.adv', h('summary', 'Details'), out), result);
      if (!r.data) {
        const w = cloneWords(r.error || 'It stopped without an answer.');
        return fill(result, errorBox(w.text, null, w.details), h('div.sheet-actions', btn('secondary', { icon: 'back', label: 'Back', onclick: () => { running = false; stepAddress(url); } })));
      }
      const { came, away, bad } = restoreResult(r.data.plan);
      fill(result,
        bad.length
          ? h('div.banner.warn', icon('alert', { size: 18 }), h('span', `${came ? `${came[0].toUpperCase()}${came.slice(1)}; ` : ''}${bad.length} could not be got:`))
          : okBox(came ? `Done: ${came}.` : 'Done: everything was here already.'),
        bad.length ? h('div.rows', bad.map((e) => h('div.row.static', h('span.row-icon.pj-mark.warn', icon('alert')), h('span.row-main', h('span.row-title', e.label), h('span.row-sub.pj-wrap', e.result))))) : null,
        away.length ? h('p.hint', awayLine(away)) : null,
        depsLine(said) ? h('p.hint', depsLine(said)) : null,
        r.data.notHere && r.data.notHere.length ? h('p.hint', `In your map, not on this computer: ${r.data.notHere.join(', ')}. Get one on `, h('a', { href: link('#/workspace'), onclick: () => close() }, 'the Workspace page'), ' when you need it.') : null,
        r.data.projectsDir ? h('p.hint', `Projects are in ${tildePath(r.data.projectsDir)}.`) : null,
        nameLine(close),
        h('div.sheet-actions', btn('primary', { label: 'To the workspace', onclick: () => close() })));
    }
    if (start && start.url) {
      fill(panelBox, busyLine('Reading its map…'));
      api('/api/workspace/restore', { url: start.url, dryRun: true, ...(withProjects ? { withProjects } : {}) })
        .then((plan) => alive && stepPlan(start.url, plan), (e) => alive && stepAddress(start.url, e.message));
    } else stepAddress();
    return [panelBox];
  }).then(() => {
    alive = false;
    after();
  });
}

/** The empty Workspace page of a fresh computer: bring the workspace from git, or start a new project. */
export function freshFork(after) {
  const git = api('/api/workspace/git').catch(() => null);
  const card = (ic, title, sub, onclick) => h('button.choice', { type: 'button', onclick },
    h('span.choice-icon', icon(ic)), h('span.choice-main', h('span.choice-label', title), h('span.choice-sub', sub)), h('span.choice-end', icon('chevronRight')));
  return h('div.ws-fresh',
    h('p.ws-fresh-lead', 'No projects on this computer yet.'),
    githubPath(after),
    h('div.choice-list',
      card('git', 'Bring my workspace from git', 'Your AI brain with its map, your credentials and groups. Projects stay in the map until you get one. For a new computer of yours.', async () => restoreSheet(await git, after)),
      card('plus', 'Start a new project', 'An empty project folder, ready for coding.', () => (location.hash = link('#/new-project')))));
}

// ======================= Settings → Workspace =======================

const GROUPS = [
  ['brain', 'AI brain'],
  ['project', 'Projects and their code repositories'],
  ['other', 'Other repositories'],
  ['tool', 'Tools: restored on a fresh computer, never synced'],
];
const STATE = {
  here: ['here', 'On this computer'],
  notHere: ['nothere', 'In the map, not on this computer: get it when you need it'],
  missing: ['missing', 'Not on this computer yet'],
  notFollowed: ['notfollowed', 'Not followed: it is behind a link that leads out'],
  different: ['different', 'Something else is in its folder'],
  unmapped: ['unmapped', 'Here, not in the map yet: Update the map adds it'],
};

/** The map's entries in the groups a person reads: [{ id, title, rows: [entry + { repos }] }]. */
export function mapGroups(m) {
  const entries = (m && m.entries) || [];
  const tools = new Set((((m && m.map) || {}).others || []).filter((o) => o.sync === false).map((o) => o.dir));
  const isTool = (e) => e.tool === true || (e.kind === 'other' && (tools.has(e.label) || e.sync === false));
  const out = GROUPS.map(([id, title]) => ({ id, title, rows: [] }));
  const of = (id) => out.find((g) => g.id === id).rows;
  for (const e of entries) {
    if (e.kind === 'brain') of('brain').push(e);
    else if (e.kind === 'project') of('project').push({ ...e, repos: entries.filter((r) => r.kind === 'repo' && r.label.startsWith(`${e.label}/`)) });
    else if (e.kind === 'repo') {
      if (!entries.some((p) => p.kind === 'project' && e.label.startsWith(`${p.label}/`))) of('other').push(e);
    } else of(isTool(e) ? 'tool' : 'other').push(e);
  }
  return out.filter((g) => g.rows.length);
}

function mapRow(e, refresh, sub = false) {
  const [key, words] = STATE[e.state] || [e.state, e.state];
  const forget = !sub && (e.kind === 'project' || e.kind === 'other')
    ? btn('small ghost', { icon: 'minus', label: 'Forget', title: 'Take it out of the map', onclick: async () => {
      const ok = await confirmSheet({ title: `Forget ${e.label}?`, text: 'It is taken out of the map, and "Update the map" does not add it back. No file is deleted: the folder stays on every computer that has it.', ok: 'Forget it' });
      if (!ok) return;
      try {
        await api('/api/workspace/forget', { name: e.label });
        toast(`${e.label} is out of the map`);
        refresh();
      } catch (er) {
        toast(er.message, { kind: 'error', ms: 7000 });
      }
    } })
    : null;
  return h(`div.row.static.map-row.ms-${key}${sub ? '.map-sub' : ''}`,
    h('span.row-icon', icon(e.kind === 'brain' ? 'brain' : e.kind === 'project' ? 'folder' : e.kind === 'repo' ? 'git' : 'git')),
    h('span.row-main',
      h('span.row-title', sub ? e.label.slice(e.label.indexOf('/') + 1) : e.label, h(`span.badge.soft.map-state.ms-${key}`, words.split(':')[0])),
      h('span.row-sub.pj-wrap', e.url || 'No address: not on a git server yet'),
      e.state === 'unmapped' ? h('span.row-sub', words) : null,
      e.fix ? h('span.row-sub.pj-wrap', e.fix) : null),
    forget);
}

/**
 * What stays in the map though it is not on this computer (the map is every computer's; only Forget removes): one
 * quiet line, with "Get it" for each project (its code repositories come with it; another repository is restored with
 * the workspace).
 */
export function notHereLine(r) {
  const labels = r.notHere || [];
  const m = r.map || { projects: [], others: [] };
  const top = labels.filter((l) => !labels.some((o) => o !== l && l.startsWith(`${o}/`)));
  if (!top.length) return null;
  const urlOf = (l) => ((m.projects || []).find((p) => p.name === l) || {}).url || null;
  return h('div.map-nothere',
    h('p.hint', `Stays in the map, not on this computer: ${top.join(', ')}`),
    h('div.btnrow', top.filter(urlOf).map((l) => h('a.btn.small.secondary', { href: link(`#/get-project/${encodeURIComponent(urlOf(l))}`) }, icon('download', { size: 16 }), h('span', `Get ${l}`)))));
}

/** "Update the map": what would change, then write it; then the commit to run in the brain. */
function updateMapSheet(refresh) {
  // Not a wide sheet: those keep a fixed height for output that grows, and this one is a few lines.
  openSheet({ title: 'Update the map', subtitle: 'From what is on this computer' }, (close) => {
    const box = h('div', busyLine('Looking at every repository…'));
    const list = (title, items) => (items.length ? [h('p.field-label', title), h('ul.map-diff', items.map((x) => h('li', x)))] : []);
    api('/api/workspace/map', { dryRun: true }).then((r) => {
      const d = r.diff;
      // Only its settings changed (the projects folder, memory links, which entries are tools): still worth writing.
      const nothing = d.same && !d.created && !r.otherChanges;
      fill(box,
        nothing ? okBox('The map already matches this computer.')
          : h('p.sheet-text', d.created ? 'There is no map yet: this writes the first one.' : d.same ? 'Settings changed (the projects folder, memory links or which entries are tools); no repository did.' : 'This changes the map:'),
        list('Added', d.added),
        list('A changed address', d.changed.map((c) => `${c.label}: ${c.from || 'none'} → ${c.to || 'none'}`)),
        // Only a present project's own project.json takes a code repository out; nothing else is ever removed.
        (r.takenOut || []).length ? list('Taken out by its project\'s project.json', r.takenOut.map((t) => `${t.project}: ${t.dir}`)) : null,
        notHereLine(r),
        r.notes && r.notes.length ? h('ul.hint', r.notes.map((n) => h('li', n))) : null,
        h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close() }, nothing ? 'Close' : 'Cancel'),
          nothing ? null : btn('primary', { icon: 'check', label: 'Write the map', onclick: write })));
    }, (e) => fill(box, errorBox(e)));
    async function write() {
      fill(box, busyLine('Writing the map…'));
      try {
        const r = await api('/api/workspace/map', {});
        const res = h('div', { 'aria-live': 'polite' });
        fill(box,
          okBox('The map is written. Save it in the AI brain\'s history and upload it, so your other computers get it:'),
          saveMapButtons(() => { close(); refresh(); }, res),
          res,
          r.commit ? fold('workspace-unsaved', 'Advanced', h('p.hint', 'The same, to run yourself:'), commandLine(homeCommand(r.commit))) : null,
          h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close() }, 'Done')));
        refresh();
      } catch (e) {
        fill(box, errorBox(e));
      }
    }
    return [box];
  });
}

/** "Sync with another computer": computers added by SSH only; pull only. */
function peerPanel() {
  const box = h('div', busyLine('Looking for computers added by SSH…'));
  api('/api/machines').then((d) => {
    const ssh = (d.machines || []).filter((m) => m.via === 'ssh');
    if (!ssh.length) return fill(box, h('p.hint', 'Only a computer added by SSH can be used (', h('a', { href: link('#/computers/add') }, 'Computers → Add a computer'), ' → "I can reach it by SSH").'));
    fill(box, h('div.rows', ssh.map((m) => {
      const out = h('pre.output.hidden');
      const res = h('div');
      return h('div.row.static.col.mrow',
        h('div.mrow-top', h('span.row-icon', icon('cpu')), h('span.row-main', h('span.row-title', m.label), h('span.row-sub', 'Gets its commits for the repositories both have'))),
        h('div.mrow-actions', btn('small secondary', { icon: 'download', label: 'Get its commits', onclick: async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          out.classList.remove('hidden');
          fill(out);
          fill(res, busyLine(`Getting the commits of ${m.label}…`));
          try {
            await api('/api/workspace/sync', { with: m.name });
            const j = await followJob(out);
            const r = j.result || {};
            fill(res, r.data ? syncRows(r.data.repos.map((x) => ({ label: x.label, did: x.did, todo: x.todo, dir: null }))) : errorBox(r.error || 'It stopped without an answer.'));
          } catch (er) {
            fill(res, errorBox(er.message));
          }
          b.disabled = false;
        } })),
        out, res);
    })));
  }, (e) => fill(box, errorBox(e)));
  return panel({ icon: 'swap', title: 'Sync with another computer', desc: 'For a repository without a git server, or one this computer cannot reach. Pull only: this computer gets the other one\'s commits; nothing is written there.' }, box);
}

/**
 * By itself: the automation setting workspace { map, commitMap, sync, push, everyHours }. Saving the map in the
 * brain's history needs the map kept up to date; uploading applies to that commit and to the sync. onMap(on): "Keep
 * the map up to date" was switched and saved.
 */
function autoPanel(onMap = () => {}) {
  const box = h('div', busyLine('…'));
  let w = null;
  let why = null; // "save a change of the map" never chosen: { on, github } from the brain's address
  const put = async (patch) => {
    try {
      await api('/api/automation/settings', { workspace: patch });
      Object.assign(w, patch);
      if ('commitMap' in patch) why = null;
      return true;
    } catch (e) {
      toast(`${e.message}. Nothing was changed.`, { kind: 'error', ms: 6000 });
      return false;
    }
  };
  // A switch's save: refused, the switch goes back (shell.js keepSwitch); the toast of put() said why.
  const save = async (patch) => {
    if (!(await put(patch))) throw NO_CHANGE;
    return true;
  };
  const paint = () => {
    const hours = h('input.field', { type: 'number', min: 1, max: 168, value: String(w.everyHours || 6), style: { maxWidth: '110px' } });
    const commit = toggle('Save a change of the map in the AI brain\'s history', !!w.commitMap, (v) => save({ commitMap: v }),
      !w.map ? 'Needs the map kept up to date (above).' : why ? commitMapWhy(why) : 'Commits the map and this computer\'s own file when they changed; nothing else in the brain.');
    commit.querySelector('input').disabled = !w.map;
    commit.classList.toggle('is-off', !w.map);
    // Four switches open; the rest (saving the map's history, the credentials, the daily and weekly looks, pushing
    // other branches, how often) under a More.
    fill(box,
      toggle('Keep the map up to date', !!w.map, async (v) => {
        await save({ map: v });
        paint();
        onMap(v); // the map's own card offers "Update the map" first again, or tucks it away
      },
        { line: 'Adds what is new on this computer to the map.', more: 'Written only when something changed, and only where a map exists.' }),
      toggle('Save the AI memory by itself', !!w.memory, (v) => save({ memory: v }),
        'Commits the memory folders of the AI brain and of your groups\' own repositories, and only them, when they changed.'),
      toggle('Keep the workspace in step', !!w.sync, (v) => save({ sync: v }),
        { line: 'Gets what is new for the AI brain, your groups\' own repositories and the other repositories.',
          more: ['It moves a repository forward only when nothing is in the way. A project is never moved by itself: Sync on ', h('a', { href: link('#/workspace') }, 'the Workspace page'), ' does that when you ask.'] }),
      toggle('Also upload', !!w.push, (v) => save({ push: v }),
        { line: 'Off: nothing leaves this computer by itself.',
          more: 'On: uploads what is only ahead here, the map\'s commit and, with keeping in step, those repositories. With the map saved too, a map another computer changed is brought in step by itself.' }),
      fold('workspace-auto-more', 'More',
        commit,
        credsToggle(w, save),
        ...looksToggles(w, save),
        branchToggles(w, save),
        ...ffToggles(w, save),
        h('label.fieldrow', h('span.field-label', 'Every how many hours'), h('div.inlineform', hours, btn('small secondary', { label: 'Save', onclick: async () => {
          const n = Number(hours.value);
          if (!Number.isInteger(n) || n < 1 || n > 168) return toast('A whole number of hours, 1 to 168.', { kind: 'error' });
          if (await put({ everyHours: n })) toast('Saved');
        } })))));
  };
  api('/api/automation').then(async (st) => {
    w = { map: true, commitMap: false, memory: false, sync: false, push: false, pushBranches: {}, ffProjects: { projects: true }, everyHours: 6, credentials: false, onlyHere: false, servers: false, ...((st.settings && st.settings.workspace) || {}) };
    w.credsRepo = await credsIsRepo(api);
    w.places = await api('/api/pcsetup/projects').then((d) => (Array.isArray(d.places) && d.places.length ? d.places : [{ id: '' }]).filter((p) => p.members !== 'group'), () => [{ id: '' }]);
    why = st.commitMap && st.commitMap.chosen === false ? st.commitMap : null;
    paint();
  }, (e) => fill(box, errorBox(e)));
  return panel({ icon: 'clock', title: ['By itself', kindBadge('rule')], desc: 'What the computer does with the workspace on its own.' }, box);
}

/**
 * One switch per place that holds projects: push committed work on branches that are not the default branch (the
 * default branch never). The setting's key for the projects folder is "projects".
 */
function branchToggles(w, save) {
  const key = (id) => id || 'projects';
  return (w.places || [{ id: '' }]).map((pl) => toggle(`Push my other branches in ${pl.id || 'Projects'}`, !!(w.pushBranches || {})[key(pl.id)], (v) => save({ pushBranches: { ...(w.pushBranches || {}), [key(pl.id)]: v } }),
    'Committed work on a branch that is not the default branch goes to the git server by itself, so a lost computer costs nothing of it. The default branch is never pushed by itself (a push there can be a release).'));
}

/**
 * One switch per place that holds projects: a repository that is only behind, with nothing changed and nothing open in
 * it, is moved forward by itself (git fast-forward only; never a merge, never a push). On for the projects folder.
 */
function ffToggles(w, save) {
  const key = (id) => id || 'projects';
  return (w.places || [{ id: '' }]).map((pl) => toggle(`Move projects that are only behind in ${pl.id || 'Projects'}`, !!(w.ffProjects || {})[key(pl.id)], (v) => save({ ffProjects: { ...(w.ffProjects || {}), [key(pl.id)]: v } }),
    'A repository that only has new commits to download, with nothing changed here and no session open in it, is brought forward by itself. Nothing is merged or uploaded.'));
}

/** Why "save a change of the map" is on or off when the owner never chose: the brain's git server address. */
export const commitMapWhy = (c) => (c.on
  ? `On: the AI brain has a ${c.github ? 'GitHub' : 'git server'} address. It commits the map and this computer's own file when they changed.`
  : 'Off: the AI brain has no git server address yet. Turn it on to commit the map and this computer\'s own file when they changed.');

/**
 * The AI brain with no git server yet: put it in git (its first commit, no server needed) and keep it on any git
 * server by its address (GitLab, your own SSH server, a folder): POST /api/workspace/git/brain { history: true } and
 * { url }, the second a job. Nothing is shown once the brain has a git server, or while there is no brain.
 */
export function brainServerPanel(refresh = () => {}) {
  const box = h('div');
  api('/api/workspace/git').then((g) => {
    const b = (g && g.brain) || {};
    if (!b.exists || b.remote) return;
    const named = !!(g.identity && g.identity.set);
    const res = h('div', { 'aria-live': 'polite' });
    const history = h('div');
    if (!b.git) {
      const put = btn('secondary', { icon: 'git', label: 'Put it in git', disabled: !named, onclick: async () => {
        put.disabled = true;
        try {
          await api('/api/workspace/git/brain', { history: true });
          fill(history, okBox('The AI brain is in git now: it has its first save point.'));
        } catch (e) {
          put.disabled = false;
          fill(res, errorBox(e));
        }
      } });
      fill(history, h('p.hint', named ? 'The AI brain has no history yet. Put it in git, then it can be kept on a git server.' : ['The AI brain has no history yet. Set your name and e-mail first (', h('a', { href: link('#/computer/setup') }, 'Computers → this computer → Setup'), '): each save carries them.']), h('div.savebar.start', put));
    }
    const input = h('input.field.mono', { placeholder: 'git@git.example.com:you/ai_brain.git', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const out = h('pre.output');
    const log = fold('workspace-brain-server', 'Details', out);
    log.classList.add('hidden');
    const keep = btn('primary', { icon: 'git', label: 'Upload it', disabled: !named, onclick: async () => {
      const url = input.value.trim();
      if (!url) return void fill(res, h('p.form-error', { role: 'alert' }, 'Type the address of an empty repository on your git server.'));
      keep.disabled = true;
      log.classList.remove('hidden');
      fill(out);
      fill(res, busyLine('Uploading the AI brain…'));
      try {
        await api('/api/workspace/git/brain', { url });
        const j = await followJob(out);
        if (!j.result || !j.result.ok) throw new Error((j.result && j.result.error) || 'It did not work: the details say why.');
        const done = 'Done: the AI brain is on your git server. On your next computer: Bring my workspace from git, with this address.';
        fill(res, okBox(done));
        // The page is drawn again, and this panel has nothing to show once the brain has a git server: said in a toast too.
        toast(done, { ms: 9000 });
        refresh();
      } catch (e) {
        keep.disabled = false;
        fill(res, errorBox(e));
      }
    } });
    fill(box, panel({ icon: 'git', title: 'The AI brain\'s git server', desc: 'Where the AI brain and its map are kept, so your other computers get them.' },
      history,
      h('label.fieldrow', h('span.field-label', 'Its address'), input,
        h('span.hint', 'The address your git server shows for cloning, of an empty repository there. This computer must be allowed to upload to it (its SSH key, or git\'s own sign-in).')),
      h('div.savebar.start', keep), res, log));
  }, () => null);
  return box;
}

/** Where the workspace and the projects folder are; changing it moves nothing. */
function placesPanel(st, refresh) {
  const res = h('div', { 'aria-live': 'polite' });
  const change = (key, title, now) => btn('small ghost', { icon: 'pencil', label: 'Change', onclick: async () => {
    const v = await promptSheet({ title, text: 'For everything from now on. Nothing is moved: the command that would move the files is shown, to run yourself.', value: now, ok: 'Save', check: (x) => (/^(~|\/|[A-Za-z]:\\)/.test(x.trim()) ? '' : 'A full path, like ~/Workspace') });
    if (v === null) return;
    try {
      const r = await api('/api/workspace/settings', { [key]: v.trim() });
      fill(res,
        okBox(r.changed ? 'Saved. Nothing was moved.' : 'That is where it is already.'),
        r.moves && r.moves.length ? [h('p.field-label', 'To move the files there yourself:'), r.moves.map((m) => commandLine(homeCommand(m)))] : null,
        r.notes && r.notes.length ? h('ul.hint', r.notes.map((n) => h('li', n))) : null);
      refresh();
    } catch (e) {
      fill(res, errorBox(e));
    }
  } });
  return panel({ icon: 'folder', title: 'Where things are', desc: 'The workspace holds the AI brain, your projects and your tools; the same tree on every computer.' },
    h('div.rows',
      h('div.row.static', h('span.row-main', h('span.row-title', 'Workspace'), h('span.row-sub.mono', st.short)), change('dir', 'Workspace folder', st.short)),
      h('div.row.static', h('span.row-main', h('span.row-title', 'Projects folder'), h('span.row-sub.mono', st.projectsShort)), change('projects', 'Projects folder', st.projectsShort))),
    res,
    computerPanel());
}

/**
 * Save the map in the brain's history now, the way the "Save a change of the map" switch would (only workspace.json);
 * with `always`, that switch is turned on as well, so the warning does not come back.
 */
export async function saveMapNow({ always = false } = {}) {
  await api('/api/workspace/map/commit', {});
  if (always) await api('/api/automation/settings', { workspace: { map: true, commitMap: true } });
  // Then up to the brain's git server, the way Work's "Keep a copy and upload" does (POST /api/workspace/git/brain
  // { save: true, seen }), but only when the map's save is all there is: other changed files of the brain, newer ones
  // on the server or a branch not linked yet wait for the person's own look in the save sheet.
  let c;
  try {
    c = await api('/api/workspace/git/brain');
  } catch {
    return { uploaded: false, server: false };
  }
  if (!c || !c.repo) return { uploaded: false, server: false };
  if (c.count || c.behind || !c.upstream || (c.secret || []).length || !c.ahead) return { uploaded: false, server: true };
  try {
    await api('/api/workspace/git/brain', { save: true, seen: c.seen });
    for (let i = 0; i < 400; i++) {
      const j = await api('/api/workspace/job?from=0');
      if (!j.running) return j.result && j.result.ok ? { uploaded: true, server: true } : { uploaded: false, server: true, error: (j.result && j.result.error) || 'it stopped without an answer' };
      await sleep(700);
    }
  } catch (e) {
    return { uploaded: false, server: true, error: e.message };
  }
  return { uploaded: false, server: true, error: 'it is still uploading' };
}

/** What the map's save did, in one sentence (saveMapNow's answer). */
export function savedWords(r) {
  if (r && r.uploaded) return 'Saved and uploaded: your other computers get it.';
  if (r && r.error) return `Saved on this computer, not uploaded: ${String(r.error).replace(/\.$/, '')}.`;
  if (r && r.server) return 'Saved on this computer. Your other computers get it once the AI brain is uploaded.';
  return 'Saved on this computer. Give the AI brain a git server (below) so your other computers get it.';
}

/** "Save it now" and "Always do this": the buttons under the warning and after writing the map. */
function saveMapButtons(refresh, res) {
  const run = (always) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await saveMapNow({ always });
      // Not uploaded while the brain has a git server: the toast keeps the way to upload (the save sheet).
      toast(`${savedWords(r)}${always ? ' From now on a change of the map is saved by itself.' : ''}`, { ms: 9000, ...(r.server && !r.uploaded ? { action: { label: 'Upload', run: () => saveSheet() } } : {}) });
      refresh();
    } catch (er) {
      fill(res, errorBox(er.message));
      b.disabled = false;
    }
  };
  return h('div.btnrow',
    btn('small primary', { icon: 'check', label: 'Save it now', onclick: run(false) }),
    btn('small secondary', { label: 'Always do this', title: 'Turns on "Save a change of the map in the AI brain\'s history" (below)', onclick: run(true) }));
}

/** The map changed and is not committed in the brain: save it with one tap; the command only under Advanced. */
function unsavedBox(m, refresh) {
  if (!m.saved || !m.saved.unsaved) return null;
  const res = h('div', { 'aria-live': 'polite' });
  return h('div.map-unsaved',
    h('div.banner.warn', icon('alert', { size: 18 }), h('span', `${UNSAVED}.`)),
    saveMapButtons(refresh, res),
    res,
    m.saved.command ? fold('workspace-unsaved', 'Advanced', h('p.hint', 'The same, to run yourself:'), commandLine(homeCommand(m.saved.command))) : null);
}

/**
 * The map: how many repositories are where, a change to save, Sync. Every repository with its Forget is a long list
 * kept for the rare look, under Advanced; so is "Update the map" while the map is kept up to date by itself (`kept`).
 */
export function mapPanel(m, refresh, kept = false) {
  const groups = mapGroups(m);
  const counts = m.counts || {};
  const rare = kept && m.exists; // the upkeep adds what is new: writing it by hand is the rare case
  let firstUpdate = null; // demoted when the page offers the workspace from GitHub instead
  const update = () => (firstUpdate = btn(rare ? 'secondary' : 'primary', { icon: 'refresh', label: 'Update the map', onclick: () => updateMapSheet(refresh) }));
  const said = [counts.here ? `${counts.here} here` : '', counts.notHere ? `${counts.notHere} only in the map (not on this computer)` : '', counts.missing ? `${counts.missing} not on this computer` : '', counts.notFollowed ? `${counts.notFollowed} behind a link, not followed` : '', counts.different ? `${counts.different} with something else in the folder` : '', counts.unmapped ? `${counts.unmapped} not in the map yet` : ''].filter(Boolean).join(' · ');
  return panel({ icon: 'git', title: 'The map', desc: 'Every repository of your workspace by its address, kept in the AI brain. A new computer gets everything it names.' },
    m.errors ? errorBox(`The map cannot be used: ${m.errors.join('; ')}`) : null,
    !m.exists ? h('p.hint', 'No map yet. Update the map writes the first one from what is on this computer.') : said ? h('p.hint', said) : null,
    mapExtras(m, refresh),
    // No map here: set-up's one path, when GitHub is signed in (your workspace found there, or a new one kept there).
    !m.exists && !m.errors ? githubPath(refresh, { onOffer: () => firstUpdate && firstUpdate.classList.replace('primary', 'secondary') }) : null,
    unsavedBox(m, refresh),
    h('div.savebar.start', rare ? null : update(),
      m.exists ? btn(rare ? 'primary' : 'secondary', { icon: 'refresh', label: 'Sync', onclick: () => syncSheet(m, refresh) })
        // No map here: a workspace kept on a git server comes from there, before a new one is started beside it.
        : m.errors ? null : btn('secondary', { icon: 'git', label: 'Bring my workspace from git', onclick: async () => restoreSheet(await api('/api/workspace/git').catch(() => null), refresh) })),
    m.exists && !m.errors ? findPlaces(m, refresh) : null,
    groups.length || rare ? fold('settings-map-list', 'Advanced',
      groups.length ? h('p.hint', 'Every repository of the map. Forget takes one out of it; no file is deleted.') : null,
      groups.map((g) => [h('p.field-label.map-group', g.title), h('div.rows', g.rows.flatMap((e) => [mapRow(e, refresh), ...(e.repos || []).map((r) => mapRow(r, refresh, true))]))]),
      rare ? [h('p.hint', 'The map is kept up to date by itself (By itself, below). To write it now:'), h('div.savebar.start', update())] : null) : null);
}

/**
 * The map keeps itself up to date: "Keep the map up to date" (By itself) is on, its automation's own default, and
 * the automations are not paused (then the upkeep does not run). `map`: the switch as just saved on this page.
 */
export function mapKept(auto, map) {
  if (!auto || !auto.settings) return false;
  if (auto.settings.paused) return false;
  const on = map === undefined ? (auto.settings.workspace || {}).map : map;
  return on !== false;
}

function settingsRender() {
  const box = h('div', busyLine('Reading the workspace…'));
  const draw = async () => {
    try {
      const [st, m, auto] = await Promise.all([api('/api/workspace'), api('/api/workspace/map'), api('/api/automation').catch(() => null)]);
      const mapSlot = h('div');
      const paintMap = (map) => fill(mapSlot, mapPanel(m, draw, mapKept(auto, map)));
      paintMap();
      fill(box, placesPanel(st, draw), workspaceFolders(), brainServerPanel(draw), mapSlot, peerPanel(), autoPanel(paintMap));
    } catch (e) {
      fill(box, errorBox(`The workspace could not be read: ${e.message}`, draw));
    }
  };
  draw();
  return [box];
}

/** The line in the Settings list: "~/Workspace · 4 projects · in step". */
export async function settingsSummary() {
  const [st, m, job] = await Promise.all([api('/api/workspace'), api('/api/workspace/map').catch(() => null), api('/api/workspace/job').catch(() => null)]);
  const s = workspaceLine(m, job);
  // The doctor's count and words (src/workspace/doctor.mjs "Workspace map"): the map's repositories that should be
  // here and are not (restore gets them). A project that lies only on another computer is the normal state, not
  // counted (it said "11 not here" where the doctor said "4 not on this computer", 11 Dec 2026).
  const away = (m && m.counts && m.counts.missing) || 0;
  const tail = s.todo ? `${s.todo} to look at` : away ? `${away} not on this computer` : s.noMap ? 'no map yet' : /In step/.test(s.text) ? 'in step' : 'mapped';
  // Under the home folder it is ~/…; elsewhere only its own name, so the line stays short on a phone.
  const where = /^~([\\/]|$)/.test(st.short) ? st.short : String(st.short).split(/[\\/]/).filter(Boolean).pop() || st.short;
  return `${where} · ${plural(st.projects.length, 'project')} · ${tail}`;
}

registerSettingsPage({ id: 'workspace', title: 'Workspace', icon: 'folder', order: 15, desc: 'Where your workspace is, its map of every repository, and keeping it in step through git.', summary: settingsSummary, render: settingsRender });


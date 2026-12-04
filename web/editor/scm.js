// Source Control: the repository's branch, what is staged and what is not (with counts), a press shows a file's
// changes in the diff editor; stage, unstage, discard (confirmed, naming the files), the commit box, and the newest
// commits. A folder that is not in a repository says so, and repositories inside it can be opened on their own.
import { ago, btn, chooseSheet, confirmSheet, fill, h, link, toast } from '../lib.js';
import { icon } from '../icons.js';
import { fold } from '../shell.js';
import { identitySheet } from '../gitsetup.js';
import { holdWhilePressed } from './press.js';

const base = (p) => p.split('/').pop();
/** A folder inside `root` (relative, with "/") as a full path of that computer, Windows ("C:\\x") or not. */
export function inside(root, rel) {
  const win = /^[A-Za-z]:\\/.test(root);
  return `${root.replace(/[\\/]+$/, '')}${win ? '\\' : '/'}${win ? rel.split('/').join('\\') : rel}`;
}
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
// What git's letters mean, in words, for a row's title. The page shows U for a new file and ! for a conflict.
const WORDS = { M: 'Changed', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed', U: 'New, not in git yet', '!': 'In conflict' };
/** The colour class of a letter, for the lists and the Explorer. */
export const markClass = (l) => ({ A: 'new', U: 'new', D: 'del', '!': 'conflict' })[l] || 'mod';
/** path → the letter the Explorer shows, from a status (conflicts first, then what is not staged, then staged). */
export function marksOf(st) {
  const m = new Map();
  if (!st || !st.repo) return m;
  for (const x of st.staged) m.set(x.path, x.x);
  for (const x of st.changes) m.set(x.path, x.y);
  for (const x of st.untracked) m.set(x.path, 'U');
  for (const x of st.conflicts) m.set(x.path, '!');
  return m;
}

/**
 * The number on Source Control's icon, as VS Code's git counts it (git.countBadge 'all', the default): every entry of
 * its groups, so a file staged and changed again counts twice, once in Staged Changes and once in Changes.
 */
export function changeCount(st) {
  if (!st || !st.repo) return 0;
  return st.staged.length + st.changes.length + st.untracked.length + st.conflicts.length;
}

/**
 * The line above the conflicts while a merge is going on ('' when none): which branch comes into which, and what to
 * do next; once every conflict is resolved, that a commit finishes it.
 */
export function mergeLine(st) {
  if (!st || !st.repo || !st.merging) return '';
  const what = `Merging ${st.merging.branch ? `${st.merging.branch} ` : ''}into ${st.branch || 'this branch'}`;
  return st.conflicts.length
    ? `${what}. In each file under Merge conflicts, keep what should stay between the <<<<<<< and >>>>>>> lines and delete the marker lines; then Mark as resolved and Commit.`
    : `${what}: every conflict is resolved. Commit to finish the merge.`;
}

/**
 * A branch that is not published: { title, text } for the sheet that says how to publish it (the editor does not push:
 * a push can ask for a sign-in, which the Terminal shows), naming the remote; null when published or no branch.
 */
export function publishWords(st) {
  if (!st || !st.repo || st.upstream || st.detached || !st.branch) return null;
  const b = st.branch;
  const r = st.remotes || [];
  const text = !r.length
    ? `This repository has no remote yet. In the Terminal, add one (git remote add origin followed by its address), then run git push -u origin ${b}.`
    : `${b} is not on ${r.length === 1 ? r[0] : `${r.slice(0, -1).join(', ')} or ${r[r.length - 1]}`} yet. To publish it, run git push -u ${r[0]} ${b} in the Terminal${r.length > 1 ? ` (or ${r.slice(1).join(', ')} for the other remote)` : ''}.`;
  return { title: `Publish ${b}`, text };
}

/**
 * The discard sheet's words for `items` (rows of Changes): what happens to each file (a tracked one goes back to its
 * staged or committed version, a new one is deleted); the names only for more than one file, the title has the one.
 */
export function discardWords(items) {
  const fresh = items.filter((x) => x.x === '?').length;
  if (items.length === 1) {
    const name = base(items[0].path);
    return {
      title: `Discard the changes to ${name}?`,
      text: fresh ? `${name} is a new file, not in git: it is deleted.` : `${name} goes back to its staged or committed version; your changes to it are lost.`,
    };
  }
  const names = items.slice(0, 6).map((x) => x.path).join(', ') + (items.length > 6 ? ` and ${items.length - 6} more` : '');
  const what = !fresh ? 'The files go back to their staged or committed version; your changes to them are lost.'
    : fresh === items.length ? 'These new files are deleted.'
      : `${fresh} new file${fresh === 1 ? ' is' : 's are'} deleted; the others go back to their staged or committed version, and your changes to them are lost.`;
  return { title: `Discard ${items.length} changes?`, text: `${names}. ${what}` };
}

/** wb: { get, post, root, tabs, onStatus(status) }. */
export function createScm(wb) {
  let st = null;
  const keyboard = !(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const message = h('textarea.field.ed-commit-msg', { rows: 3, placeholder: keyboard ? 'Message (Ctrl+Enter commits)' : 'Commit message', 'aria-label': 'Commit message' });
  const commitBtn = btn('primary small', { icon: 'check', label: 'Commit', onclick: () => commit() });
  // Amend: the last commit takes what is staged (nothing staged is fine) and the message in the box, which the tick
  // fills with the last commit's own message when the box is empty.
  const amendBox = h('input', { type: 'checkbox', onchange: () => amending(amendBox.checked) });
  const amendLine = h('label.toggle-line.ed-amend', amendBox, h('span', 'Amend the last commit'));
  let lastMessage = '';
  const branch = h('div.ed-branch');
  const groups = h('div.ed-groups');
  const log = h('div.ed-log');
  const logFold = fold('editor-log', 'Commits', log);
  const repos = h('div.ed-repos');
  const box = h('div.ed-commit', message, amendLine, h('div.ed-commit-row', commitBtn));
  const el = h('div.ed-panel.ed-scm',
    h('div.ed-panelhead', h('h2.ed-paneltitle', 'Source Control'),
      h('div.ed-paneltools', btn('icon ghost small', { icon: 'refresh', title: 'Look again', onclick: () => refresh() }))),
    branch, box, groups, logFold, repos);
  message.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commit();
    }
  });
  logFold.addEventListener('toggle', () => logFold.open && loadLog());

  async function refresh() {
    try {
      st = await wb.get('git/status', {});
    } catch (e) {
      // Only the reason: no commit box or log for a repository that could not be read.
      st = null;
      fill(branch);
      box.classList.add('hidden');
      logFold.classList.add('hidden');
      fill(groups, h('p.ed-panelnote', e.message));
      wb.onStatus(null);
      return;
    }
    paintSoon();
    wb.onStatus(st);
    if (logFold.open) loadLog();
  }

  const paintSoon = holdWhilePressed(el, () => paint());
  function paint() {
    fill(repos, st.repos && st.repos.length ? [
      h('p.ed-group-title', 'Repositories inside this folder'),
      st.repos.map((r) => h('a.ed-reporow', { href: link(`#/code?dir=${encodeURIComponent(inside(wb.root, r))}&view=changes`) }, icon('git', { size: 14 }), h('span', r), icon('chevronRight', { size: 14 }))),
    ] : null);
    if (!st.repo) {
      fill(branch);
      box.classList.add('hidden');
      logFold.classList.add('hidden');
      fill(groups, h('p.ed-panelnote', 'This folder is not in a git repository.'));
      return;
    }
    box.classList.remove('hidden');
    logFold.classList.remove('hidden');
    fill(branch, icon('git', { size: 14 }),
      h('span.ed-branch-name', st.detached ? 'Detached' : st.branch || '(no branch)'),
      st.upstream ? h('span.ed-branch-sync', { title: `Compared with ${st.upstream}` }, `↑${st.ahead || 0} ↓${st.behind || 0}`)
        : publishWords(st) ? btn('ghost small ed-branch-sync', { label: 'Not published: how to publish', onclick: () => publish() })
          : h('span.ed-branch-sync', 'not published'));
    const changes = [...st.changes, ...st.untracked];
    // A merge: git's own message for its commit, as VS Code puts it in the box (only into an empty box).
    if (st.merging && st.merging.message && !message.value.trim()) message.value = st.merging.message;
    fill(groups,
      st.merging ? h('div.ed-commit.ed-merge', h('p.ed-panelnote', mergeLine(st)),
        h('div.ed-commit-row', btn('secondary small', { icon: 'x', label: 'Stop the merge', onclick: () => stopMerge() }))) : null,
      st.conflicts.length ? group('Merge conflicts', st.conflicts, 'conflict') : null,
      group('Staged changes', st.staged, 'staged'),
      group('Changes', changes, 'changes'),
      !st.conflicts.length && !st.staged.length && !changes.length ? h('p.ed-panelnote', 'No changes: everything is committed.') : null);
  }

  function group(title, items, kind) {
    if (!items.length && kind !== 'changes' && kind !== 'staged') return null;
    const all = items.map((x) => x.path);
    const tools = kind === 'staged'
      ? [btn('icon ghost small', { icon: 'minus', title: 'Unstage all', disabled: !items.length, onclick: () => act('unstage', all) })]
      : kind === 'changes'
        ? [btn('icon ghost small', { icon: 'undo', title: 'Discard all changes', disabled: !items.length, onclick: () => discard(items) }),
          btn('icon ghost small', { icon: 'plus', title: 'Stage all', disabled: !items.length, onclick: () => act('stage', all) })]
        : [];
    return h('div.ed-group',
      h('div.ed-group-head', h('span.ed-group-title', title), h('span.ed-count', String(items.length)), h('span.ed-group-tools', tools)),
      items.map((x) => row(x, kind)));
  }

  function row(x, kind) {
    const letter = kind === 'conflict' ? '!' : x.x === '?' ? 'U' : kind === 'staged' ? x.x : x.y;
    const word = WORDS[letter] || letter;
    const deleted = letter === 'D';
    return h(`div.ed-change.git-${markClass(letter)}`, {
      tabindex: '0', title: `${x.from ? `${x.from} → ` : ''}${x.path} · ${word}`,
      onclick: () => (kind === 'conflict' ? wb.tabs.open(x.path, { preview: false }) : wb.tabs.openDiff(x.path, { staged: kind === 'staged' })),
      onkeydown: (e) => e.key === 'Enter' && e.currentTarget.click(),
    },
    h('span.ed-change-name', base(x.path)), h('span.ed-change-dir', h('bdi', dirOf(x.path))),
    // A phone: one button for the row's actions (three small ones side by side are too easy to miss).
    btn('icon ghost small ed-change-more', { icon: 'more', title: 'Actions', onclick: (e) => {
      e.stopPropagation();
      rowMenu(x, kind, deleted);
    } }),
    h('span.ed-change-tools',
      deleted ? null : btn('icon ghost small', { icon: 'text', title: 'Open the file', onclick: (e) => {
        e.stopPropagation();
        wb.tabs.open(x.path, { preview: false });
      } }),
      kind === 'changes' ? btn('icon ghost small', { icon: 'undo', title: 'Discard changes', onclick: (e) => {
        e.stopPropagation();
        discard([x]);
      } }) : null,
      kind === 'staged'
        ? btn('icon ghost small', { icon: 'minus', title: 'Unstage', onclick: (e) => {
          e.stopPropagation();
          act('unstage', [x.path]);
        } })
        : btn('icon ghost small', { icon: 'plus', title: kind === 'conflict' ? 'Mark as resolved (stage)' : 'Stage', onclick: (e) => {
          e.stopPropagation();
          act('stage', [x.path]);
        } })),
    h('span.ed-row-mark', { 'aria-label': word }, letter));
  }

  async function rowMenu(x, kind, deleted) {
    const what = await chooseSheet({
      title: base(x.path),
      subtitle: x.path,
      items: [
        kind === 'conflict' ? null : { value: 'diff', label: 'Show the changes', icon: 'git' },
        deleted ? null : { value: 'open', label: 'Open the file', icon: 'text' },
        kind === 'staged' ? { value: 'unstage', label: 'Unstage', icon: 'minus' } : { value: 'stage', label: kind === 'conflict' ? 'Mark as resolved (stage)' : 'Stage', icon: 'plus' },
        kind === 'changes' ? { value: 'discard', label: 'Discard changes', sub: x.x === '?' ? 'The new file is deleted' : 'Back to the staged or committed version', icon: 'undo', danger: true } : null,
      ].filter(Boolean),
    });
    if (what === 'diff') wb.tabs.openDiff(x.path, { staged: kind === 'staged' });
    else if (what === 'open') wb.tabs.open(x.path, { preview: false });
    else if (what === 'stage' || what === 'unstage') act(what, [x.path]);
    else if (what === 'discard') discard([x]);
  }

  async function act(what, paths) {
    try {
      await wb.post(`git/${what}`, { paths });
    } catch (e) {
      toast(e, { kind: 'error' });
    }
    await refresh();
    wb.tabs.refreshDiffs();
  }

  async function discard(items) {
    const ok = await confirmSheet({ ...discardWords(items), ok: 'Discard', danger: true });
    if (!ok) return;
    try {
      await wb.post('git/discard', { paths: items.map((x) => x.path), confirm: true });
      toast(items.length === 1 ? 'Changes discarded' : `${items.length} changes discarded`);
    } catch (e) {
      toast(e, { kind: 'error' });
    }
    await refresh();
    wb.onDiscarded(items.map((x) => x.path));
  }

  async function amending(on) {
    amendBox.checked = on;
    commitBtn.querySelector('span').textContent = on ? 'Amend the last commit' : 'Commit';
    if (!on) {
      if (lastMessage && message.value === lastMessage) message.value = '';
      return;
    }
    if (message.value.trim()) return;
    try {
      const r = await wb.get('git/log', { n: '1' });
      lastMessage = r.commits.length ? r.commits[0].message || r.commits[0].subject : '';
    } catch {
      lastMessage = '';
    }
    if (amendBox.checked && !message.value.trim()) message.value = lastMessage;
  }

  /** The palette's Git: Commit (Amend): the box ticked and filled, the keyboard in the message. */
  async function amend() {
    if (!st || !st.repo) return;
    await amending(true);
    message.focus();
  }

  async function publish() {
    const w = publishWords(st);
    if (w && await confirmSheet({ ...w, ok: 'Open the Terminal' })) wb.showTerminal();
  }

  async function stopMerge() {
    const ok = await confirmSheet({
      title: 'Stop the merge?',
      text: `Every file goes back to how it was before the merge${st.merging.branch ? ` of ${st.merging.branch}` : ''}; what you chose in the marked blocks is lost.`,
      ok: 'Stop the merge', danger: true,
    });
    if (!ok) return;
    const touched = st.conflicts.map((x) => x.path);
    try {
      await wb.post('git/merge-abort', { confirm: true });
      if (message.value.trim() === (st.merging.message || '').trim()) message.value = '';
      toast('The merge was stopped');
    } catch (e) {
      toast(e, { kind: 'error' });
    }
    await refresh();
    wb.onDiscarded(touched);
  }

  async function commit() {
    const text = message.value.trim();
    if (!text) {
      toast('Write a message for the commit first.', { kind: 'error' });
      return message.focus();
    }
    commitBtn.disabled = true;
    const amend = amendBox.checked;
    try {
      const r = await wb.post('git/commit', { message: text, amend });
      message.value = '';
      if (amend) amending(false);
      toast(amend ? `The last commit is now ${r.commit} as ${r.author}: ${r.subject}` : `Committed ${r.commit} as ${r.author}: ${r.subject}`);
    } catch (e) {
      if (e.code === 'nothing-staged') {
        const all = st ? [...st.changes, ...st.untracked].map((x) => x.path) : [];
        if (all.length && await confirmSheet({ title: 'Nothing is staged', text: `Stage all ${all.length} change${all.length === 1 ? '' : 's'} and commit them?`, ok: 'Stage all and commit' })) {
          try {
            await wb.post('git/stage', { paths: all });
            commitBtn.disabled = false;
            return commit();
          } catch (e2) {
            toast(e2.message, { kind: 'error' });
          }
        } else if (!all.length) toast('There is nothing to commit.', { kind: 'error' });
      } else if (e.code === 'no-identity') {
        // git would have made a name up: the dashboard's own form (Setup's name and e-mail) asks, then it commits.
        if (await identitySheet({})) {
          commitBtn.disabled = false;
          return commit();
        }
        toast('Not committed: git needs your name and e-mail first.', { kind: 'error' });
      } else toast(e, { kind: 'error', ms: 9000 });
    } finally {
      commitBtn.disabled = false;
    }
    await refresh();
    wb.tabs.refreshDiffs();
  }

  async function loadLog() {
    let r;
    try {
      r = await wb.get('git/log', { n: '30' });
    } catch (e) {
      fill(log, h('p.ed-panelnote', e.message));
      return;
    }
    fill(log, r.commits.length
      ? r.commits.map((c) => h('div.ed-commitrow', { title: `${c.hash}\n${c.author}` },
        h('span.ed-commit-subject', c.subject), h('span.ed-commit-meta', `${c.short} · ${c.author} · ${ago(c.at)}`)))
      : h('p.ed-panelnote', 'No commits yet.'));
  }

  return { el, refresh, amend, get status() {
    return st;
  }, focus: () => message.focus() };
}

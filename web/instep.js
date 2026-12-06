// "Not in step": the block on the Workspace page that lists what is NOT in step between this
// computer and its git servers, and shows nothing at all when everything is. One row and one button each (src/workspace/
// instep.mjs, GET /api/workspace/instep): Get it brings what the git server has, Sort it out in the App opens a session
// in the repository where a decision is needed, Upload sends commits only here up (asked once first); a row of an
// older look without its folder opens the project (Show).
//   instepList()                       the list from the server (the last look; no network on the computer)
//   instepBlock(list, { reload })      the block, or null when the list is empty (nothing is drawn)
import { api, btn, confirmSheet, h, link, machine, toast } from './lib.js';

/** The list from this computer (or the open one), or an empty one when it cannot be read: a look that fails shows nothing. */
export const instepList = () => api('/api/workspace/instep').catch(() => ({ at: 0, items: [] }));

// The next step of each state, and its button. The App and Upload need the repository's folder: a row from an older
// computer has none, and opens the project (Show).
const NEXT = { dirty: ['app', 'Sort it out in the App'], diverged: ['app', 'Sort it out in the App'], unpushed: ['upload', 'Upload'] };

/** One row per item: { id, text, action: 'get' | 'app' | 'upload' | 'show' | 'credentials', project }. Nothing for an empty list. */
export function instepRows(list) {
  return ((list && list.items) || []).map((i) => {
    const next = i.dir && NEXT[i.state];
    const action = i.state === 'credentials' ? 'credentials' : i.button === 'Get it' ? 'get' : next ? next[0] : 'show';
    return {
      id: i.id,
      text: i.state === 'credentials' ? i.why : `${i.label}: ${i.why}`,
      action,
      button: action === 'show' ? 'Show' : next ? next[1] : i.button || 'Show',
      project: i.project || '',
      label: i.label || '',
      dir: i.dir || '',
      state: i.state,
      branch: i.branch || '',
      ahead: Number(i.ahead) || 0,
    };
  });
}

/** The first message of the session that sorts a row out: what differs, and nothing merged or rebased without a yes. */
export function appPrompt(r) {
  const what = r.state === 'dirty'
    ? `The online copy of the repository ${r.label} has new commits that touch files changed here.`
    : `The repository ${r.label} and its online copy have both changed.`;
  return `${what} Show me what differs, then ask me before you merge or rebase. A folder this repository ignores may be a repository of its own: a merge or a rebase deletes it when the other side's commits put files there, so check that first.`;
}

/** Wait for the background job of a sync (the same one the project's own Sync starts) to end. */
async function waitJob() {
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const j = await api('/api/pcsetup/job?from=0').catch(() => null);
    if (j && !j.running) return j.result || { ok: false };
  }
  return { ok: false };
}

/**
 * What a project's sync did, in one sentence for the toast (its job's data: per repository { did, todo }): the new
 * changes brought in, the person's own changes that stay, or what is left to look at.
 */
export function pressWords(name, result) {
  const repos = (result && result.data && result.data.repos) || [];
  const did = repos.flatMap((x) => x.did || []).map((d) => (typeof d === 'string' ? d : d.kind === 'other' ? d.text : `${d.kind} ${d.count}`));
  const count = (kind) => did.reduce((n, d) => n + Number((new RegExp(`^${kind} (\\d+)`).exec(String(d)) || [, 0])[1]), 0);
  const pulled = count('pulled');
  const pushed = count('pushed');
  const kept = did.some((d) => /uncommitted change/.test(String(d)));
  // The person's own uncommitted change is said as staying, never as something left to look at.
  const left = repos.some((x) => (x.todo || []).some((t) => t.kind !== 'uncommitted'));
  const up = pushed ? `${pushed} saved change${pushed === 1 ? '' : 's'} uploaded.` : '';
  if (!pulled && up) return `${name}: ${up}${left ? ' Something is left: open the project to see it.' : ''}`;
  if (!pulled) return `${name}: nothing was brought in${left ? ': open the project to see why' : ''}.`;
  return `${name}: ${pulled} new change${pulled === 1 ? '' : 's'} brought in.${up ? ` ${up}` : ''}${kept ? ' Your own changes stay as they were.' : ''}${left ? ' Something is left: open the project to see it.' : ''}`;
}

const commitsWords = (n) => `${n} commit${n === 1 ? '' : 's'}`;

async function press(row, reload) {
  let said;
  if (row.action === 'app') {
    const { startChat } = await import('./chat/start.js');
    return void (await startChat(row.dir, { text: appPrompt(row) }, machine.current)); // on the computer whose page this is
  }
  if (row.action === 'upload') {
    const yes = await confirmSheet({
      title: `Upload ${row.project}?`,
      text: `Sync sends the saved changes of ${row.project} to its git server (${commitsWords(row.ahead)} on ${row.branch} of ${row.label}) and brings in what is new there. When a site or a server follows ${row.branch}, this upload is a release.`,
      ok: 'Upload',
    });
    if (!yes) return false; // nothing was done: the button is usable again
  }
  if (row.action === 'credentials') {
    const r = await api('/api/workspace/instep/credentials', {});
    said = r && r.already ? 'The credentials repository was here already.' : 'The credentials repository was got; the folder that was there is kept aside.';
  } else {
    await api('/api/pcsetup/project/sync', { name: row.project });
    said = pressWords(row.project, await waitJob());
    await api('/api/workspace/instep/look', { project: row.project });
  }
  toast(said);
  await reload();
}

/** The button's name for a screen reader and for the one-door rule: its words and its project, so rows do not repeat. */
const named = (r) => (r.project ? `${r.button} ${r.project}` : r.button);

/** The block, or null when everything is in step. `reload()` draws the page again after a press. */
export function instepBlock(list, { reload = async () => {} } = {}) {
  const rows = instepRows(list);
  if (!rows.length) return null;
  return h('section.instep', { 'aria-label': 'Not in step' },
    h('div.instep-head', h('strong', 'Not in step'),
      btn('ghost small', { label: 'Look now', onclick: async () => {
        await api('/api/workspace/instep/look', {}).catch((e) => toast(e.message));
        await reload();
      } })),
    h('ul.instep-list', rows.map((r) => h('li.instep-row', { dataset: { id: r.id } },
      h('span.instep-text', r.text),
      r.action === 'show'
        ? h('a.btn.small', { href: link(`#/workspace/project/${encodeURIComponent(r.project)}`), 'aria-label': named(r) }, r.button)
        : btn('small', { label: r.button, 'aria-label': named(r), onclick: async (e) => {
          const b = e.currentTarget; // kept: after an await the event no longer has it
          b.disabled = true;
          try {
            if ((await press(r, reload)) === false) b.disabled = false;
          } catch (err) {
            toast(err.message);
            b.disabled = false;
          }
        } })))));
}

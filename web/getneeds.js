// What a project needs, on the page's Get once the project is here (POST /api/pcsetup/project/needs, getneeds.mjs):
// the terminal's own lines and question (`hoprig get`), with one press "Get them too" doing what its yes does (each
// need by the same get; a need's own setup questions are never answered, as --yes never answers them) and "Not now".
// What a need just got names in its turn comes back as a new offer, never got without another press. Below it, the
// install of the project's dependencies, the one its page offers: Get itself installs nothing.
import { api, btn, fill, h } from './lib.js';
import { errorBox, okBox } from './shell.js';

/** A job cut by a restart of the dashboard, on a button (`label`: the button's words, without what is in brackets). */
export const restartedWords = (label) => `The dashboard restarted while this was running, so it stopped. Press ${String(label).replace(/\s*\(.*\)$/, '')} again.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const busyLine = (text) => h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', text));

/** The offer `v` (the route's dry run) in `box`; `alive()`: the page is still open. */
export function needsOffer(box, v, { alive = () => true } = {}) {
  const out = h('pre.output.pj-log.hidden', { 'aria-live': 'polite' });
  const res = h('div', { role: 'status' });
  // Only needs that are here and not allowed yet: the press allows them, it gets nothing.
  const yesLabel = v.missing.length ? `Get ${v.missing.length === 1 ? 'it' : 'them'} too` : 'Allow';
  const yes = btn('primary', { icon: v.missing.length ? 'download' : 'check', label: yesLabel, onclick: async () => {
    yes.disabled = true;
    no.disabled = true;
    out.classList.remove('hidden');
    fill(res, busyLine(v.missing.length ? 'Getting them…' : 'Allowing…'));
    let r;
    try {
      await api('/api/pcsetup/project/needs', { name: v.project, seen: v.seen });
      r = await follow(out, alive);
    } catch (e) {
      yes.disabled = false;
      no.disabled = false;
      return void fill(res, errorBox(e));
    }
    if (!r || !alive()) return;
    if (!r.result) {
      // The dashboard keeps no job over a restart: no result, so it stopped; the press can be made again.
      yes.disabled = false;
      no.disabled = false;
      return void fill(res, errorBox(restartedWords(yesLabel)));
    }
    const d = r.result.data || null;
    const bad = d ? d.got.filter((x) => !x.ok) : [];
    fill(res,
      d && !bad.length ? okBox(d.got.length ? `Got ${d.got.map((x) => x.name).join(', ')}. Its sessions read ${d.got.length === 1 ? 'it' : 'them'}.` : `Allowed on this computer: ${d.allowed}.`) : errorBox(r.result.error || (bad.length ? `${bad.map((x) => x.name).join(', ')} could not be got: see the details.` : 'That did not work: see the details.')),
      ...(d ? d.more : []).map((m) => { const b = h('div'); needsOffer(b, m, { alive }); return b; }));
  } });
  const no = btn('secondary', { label: 'Not now', onclick: () => fill(box, h('p.hint', `Nothing more was got. Later:  ${v.later}`)) });
  fill(box, h('section.card.panel.pj-needs',
    h('h2.panel-title', `What ${v.project} needs`),
    h('ul.pj-will', v.lines.map((l) => h('li', l))),
    v.ask ? [h('p.sheet-text', v.question), h('p.hint', 'Each one comes the way Get brings a project. What a project asks before it installs anything is left for you on its own page.'), h('div.pj-next', no, yes)] : null,
    out, res));
}

/** The workspace-wide setup job until it ends. */
async function follow(out, alive) {
  let from = 0;
  for (;;) {
    await sleep(700);
    if (!alive()) return null;
    const j = await api(`/api/pcsetup/job?from=${from}`).catch(() => null);
    if (!j) continue;
    if (j.lines.length) out.textContent += `${j.lines.join('\n')}\n`;
    from = j.next;
    if (!j.running) return j;
  }
}

/**
 * The installs a project's page offers (GET /api/pcsetup/projects), on Get's Done step too: Get installs nothing, so
 * each repository that needs one gets its button here, as on the project's page (POST /api/pcsetup/install).
 */
function installOffer(box, ref, d, { alive }) {
  const w = d.workspaces.find((x) => x.id === ref);
  const r = w ? null : d.repos.find((x) => (x.id || x.rel) === ref);
  const rows = (w ? w.repos : r ? [{ ...r, rel: '.' }] : []).filter((x) => x.ok && x.installs && x.installs.length);
  if (!rows.length) return;
  const out = h('pre.output.pj-log.hidden', { 'aria-live': 'polite' });
  const res = h('div', { role: 'status' });
  const hint = h('p.hint', 'Get installs nothing: its dependencies are not installed yet.');
  let left = rows.length; // buttons still to press
  const buttons = rows.map((x) => {
    const name = x.rel === '.' ? 'it' : x.rel.replace(/^code\//, '');
    const b = btn('secondary', { icon: 'download', label: `Install what ${name} needs (${x.installs[0]})`, onclick: async () => {
      buttons.forEach((y) => (y.disabled = true));
      out.classList.remove('hidden');
      fill(res, busyLine('Installing…'));
      let j;
      try {
        await api('/api/pcsetup/install', { dir: x.rel === '.' ? ref : `${ref}/${x.rel}` });
        j = await follow(out, alive);
      } catch (e) {
        buttons.forEach((y) => (y.disabled = false));
        return void fill(res, errorBox(e));
      }
      if (!j || !alive()) return;
      if (!(j.result && j.result.ok)) {
        buttons.forEach((y) => (y.disabled = false));
        return void fill(res, errorBox((j.result && j.result.error) || 'The install did not work: see the lines above.'));
      }
      // Installed: the line that said it was not, and its button, go (another repository's button stays).
      b.remove();
      if (--left === 0) hint.remove();
      fill(res, okBox('Installed.'));
    } });
    return b;
  });
  fill(box, h('div.pj-install', hint, h('div.pj-next', buttons), out, res));
}

/**
 * After Get: the offer for project `ref` (<name> or <place>/<name>), or nothing when it names no need; and the install
 * of its dependencies when it has any to install.
 */
export function needsAfterGet(ref, { alive = () => true } = {}) {
  const box = h('div');
  // Each part goes in once it has something to say, the offer first: a project with neither leaves the box empty.
  const parts = { offer: null, install: null };
  const paint = () => fill(box, parts.offer, parts.install);
  api('/api/pcsetup/project/needs', { name: ref, dryRun: true }).then((v) => {
    if (!alive() || !v.lines || !v.lines.length) return;
    parts.offer = h('div');
    needsOffer(parts.offer, v, { alive });
    paint();
  }, () => null); // an older computer has no such route: Get is done all the same
  api('/api/pcsetup/projects').then((d) => {
    if (!alive()) return;
    const el = h('div');
    installOffer(el, ref, d, { alive });
    if (el.children.length) (parts.install = el), paint();
  }, () => null);
  return box;
}

// A project's Hosting block on its page (web/projects.js): the panel it is linked with, its site there, live or a
// staging copy, and the last deploy (GET /api/connectors/hosting, src/connectors/hosting.mjs). Shown only for a
// project with a panel connector on; anything else draws nothing, also an older computer without the route.
import { icon } from './icons.js';
import { api, fill, h, link } from './lib.js';
import { groupHead } from './shell.js';

export const NO_SITE = 'No site on this panel is this project\'s yet. Ask in a session to put it live: a new site is deployed, a live one gets a staging copy first.';
export const STATE_WORDS = {
  key: 'Its key is not kept on this computer: open Connectors to link it again.',
  renew: 'Its key ended: make a new code on the panel\'s Connect Hoprig card, then press Link again in Connectors.',
  unreached: 'The panel did not answer just now, so its site cannot be shown.',
};

/** One site in words: [its name and address, live or not with the last deploy]. `copy`: a staging copy of it. */
export function siteLines(s, copy = false) {
  const where = [s.name, s.domain].filter(Boolean).join(' · ');
  const state = copy ? 'Staging copy' : s.live ? 'Live' : 'Not live yet';
  return [where, [state, s.lastDeploy ? `last deploy ${s.lastDeploy}` : null].filter(Boolean).join(', ')];
}

/** The block's rows for the answer's panels: [{ title, lines, attn }]. Exported for tests. */
export function hostingRows(panels) {
  return panels.map((p) => {
    const title = `${p.title} · ${p.host}`;
    if (p.state !== 'ok') return { title, lines: [STATE_WORDS[p.state] || STATE_WORDS.unreached], attn: true };
    if (!p.site) return { title, lines: [NO_SITE], attn: false };
    return { title, lines: [...siteLines(p.site), ...(p.copies || []).flatMap((c) => siteLines(c, true))], attn: false };
  });
}

/** Fill `box` with the block for project folder `dir`; nothing when it has no panel. */
export async function hostingBlock(box, dir) {
  let d;
  try {
    d = await api(`/api/connectors/hosting?${new URLSearchParams({ project: dir })}`);
  } catch {
    return fill(box);
  }
  const rows = hostingRows((d && d.panels) || []);
  if (!rows.length) return fill(box);
  fill(box,
    groupHead('Hosting'),
    h('div.rows', rows.map((r) => h('a.row.col.mrow.pj-hosting', { href: link(`#/connectors?project=${encodeURIComponent(dir)}`) },
      h('div.mrow-top',
        h('span.row-icon', icon(r.attn ? 'alert' : 'upload')),
        h('span.row-main', h('span.row-title', r.title),
          r.lines.map((l) => h(`span.row-sub.pj-wrap${r.attn ? '.attn' : ''}`, l))))))));
}

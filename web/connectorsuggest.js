// Connectors, the part Suggested (#/connectors/suggested): what fits the picked project (with why), what is useful in
// every project, your own list (Yours), and the well-known ones; each with Review, which opens the same review card as
// Add connector. The public registry is asked only on a press. Nothing here adds anything by itself.
//
// GET /api/connectors/suggest?project=&q= → { fits, every, yours, known, note }; a row: { id, name, for, kind, needs,
// why, added, yours?, several? }. POST /api/connectors/registry { q } → { results: [rows of the same shape], note }.
import { btn, fill, h } from './lib.js';
import { emptyState, fold, groupHead } from './shell.js';

const NEEDS = { key: 'Needs a key', signin: 'Needs a sign-in', code: 'Needs a code from your panel', none: 'Needs nothing' };
const KIND = { program: 'A program', address: 'An address' };

/** The groups of Suggested in their order, only those that hold something: [{ key, title, folded, rows }]. */
export function suggestGroups(d, projectName) {
  return [
    { key: 'fits', title: `Fits ${projectName || 'your projects'}`, rows: d.fits || [] },
    { key: 'every', title: 'For every project', rows: d.every || [] },
    { key: 'yours', title: 'Yours', rows: d.yours || [] },
    { key: 'known', title: 'Well known', rows: d.known || [] },
  ].filter((g) => g.rows.length).map((g) => ({ ...g, folded: g.key === 'known' && g.rows.length > 6 }));
}

/** A row's lines under its name: the sentence, the why, then what it needs and what it is. */
export const pickLines = (x) => [x.for, x.why, `${NEEDS[x.needs] || NEEDS.none} · ${KIND[x.kind] || KIND.program}`, x.authors ? 'Made by the authors of Hoprig' : null].filter(Boolean);

export const registryWords = (q) => `Asks registry.modelcontextprotocol.io for ${q ? q : 'connectors that fit what you type above'}.`;

/** The button of a row: Review, or Add another for one added whose vendor takes several accounts (catalog `several`). */
export const pickLabel = (x) => (x.added && x.several ? 'Add another' : 'Review');

/** One row: name, lines, Review or the badge Added (an entry that takes several accounts keeps a button). */
export const pickRow = (x, review) => h('div.row.static.col.mrow.cn-pick',
  h('div.mrow-top',
    h('span.row-main', h('span.row-title', x.name), pickLines(x).map((l) => h('span.row-sub.cn-wrap', l))),
    x.added && !x.several ? h('span.badge.sk-done', 'Added') : h('span.cn-act', btn('small primary', { label: pickLabel(x), onclick: (e) => review(x, e.currentTarget) }))));

/** The part Suggested. ctx: { projectName, q, review(x, button), registry(button) }. */
export function suggestedPart(d, ctx) {
  const groups = suggestGroups(d, ctx.projectName);
  const reg = h('div.cn-registry',
    h('p.hint', registryWords(ctx.q || '')),
    btn('secondary', { icon: 'search', label: 'Search the public registry', onclick: (e) => ctx.registry(e.currentTarget) }));
  return h('div.cn-suggested',
    d.note ? h('p.hint.cn-note', `Your own list could not be read: ${d.note}`) : null,
    groups.length ? groups.map((g) => {
      const rows = h('div.rows', g.rows.map((x) => pickRow(x, ctx.review)));
      return g.folded ? fold(`connectors.${g.key}`, `${g.title} (${g.rows.length})`, rows) : h('section.cn-group', groupHead(g.title), rows);
    }) : emptyState('plug', `Nothing to suggest for ${ctx.projectName || 'your projects'} yet. Search the public registry, or add your own with Add connector.`),
    reg);
}

/** The registry's answer under its button. */
export function registryResults(box, r, review) {
  const list = (r && r.results) || [];
  fill(box, list.length
    ? [h('p.field-label', 'From the public registry'), h('div.rows', list.map((x) => pickRow(x, review)))]
    : h('p.hint', (r && r.note) || 'Nothing found there.'));
}

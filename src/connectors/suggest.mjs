// Suggested: the catalog's entries and the person's own, in four lists, nothing run (signals.mjs reads the project
// as text). GET /api/connectors/suggest → { fits, every, yours, known, note }:
//   fits   at most five entries whose signal holds in the project, each with its why; a file, a package or a remote
//          before a stack (a stack says less)
//   every  entries meant for every project (scope "all") that do not fit by a sign
//   yours  the person's own list (catalog.mjs loadYours), each with its why when it fits
//   known  the rest of the shipped catalog (the page folds it above six)
//   note   one sentence when the person's own list could not be read
// A row: { id, name, for, kind, needs, why, added, yours?, requires?, caution?, host?, authors?, several? } (host:
// "yours" when he gives the panel's address; authors: made by the authors of Hoprig; several: another account of it
// can be added). `q` keeps only the entries whose name, id or sentence holds every word; an entry shown only for a
// search (catalog.mjs `shown`) is in no list without one.
import { loadCatalog, loadYours } from './catalog.mjs';
import { connectorEvidence, readProject } from './signals.mjs';

export const MAX_FITS = 5;
/** How much a kind of sign says: lower first. */
const WEIGHT = { has: 0, npm: 1, pub: 1, pypi: 1, go: 1, cargo: 1, remote: 2, project: 2, stack: 3 };
const weightOf = (s) => WEIGHT[String(s).split(':')[0]] ?? 4;

/** The strongest sign of `entry` that holds in project `p`: { why, weight } or null. */
export function fitOf(p, entry) {
  if (!p) return null;
  let best = null;
  for (const s of [...(entry.signals || [])].sort((a, b) => weightOf(a) - weightOf(b))) {
    const why = connectorEvidence(p, s);
    if (why) {
      best = { why, weight: weightOf(s) };
      break;
    }
  }
  return best;
}

const wordsOf = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
const matches = (e, q) => {
  const words = wordsOf(q);
  if (e.shown === 'search' && !words.length) return false;
  const text = `${e.id} ${e.name} ${e.for}`.toLowerCase();
  return words.every((w) => text.includes(w));
};

/**
 * The four lists for `project` (a folder, or null: every project). `o`: { q, added(entry) → bool, yours (loadYours's
 * answer, tests), catalog (tests) }.
 */
export function suggest(project, o = {}) {
  const cat = o.catalog || loadCatalog();
  const own = o.yours || loadYours();
  let p = null;
  try {
    p = project ? readProject(project) : null;
  } catch {
    p = null; // a folder that cannot be read: nothing fits, the rest is listed
  }
  const added = typeof o.added === 'function' ? o.added : () => false;
  const row = (e, why = '') => ({
    id: e.id, name: e.name, for: e.for, kind: e.kind, needs: e.needs, why, added: added(e) === true,
    ...(e.yours ? { yours: true } : {}), ...(e.requires ? { requires: e.requires } : {}), ...(e.caution ? { caution: e.caution } : {}),
    ...(e.host === 'yours' ? { host: 'yours' } : {}), ...(e.authors === true ? { authors: true } : {}), ...(e.several === true ? { several: true } : {}),
  });
  const shipped = cat.entries.filter((e) => matches(e, o.q));
  const fitting = shipped.map((e, i) => ({ e, i, f: fitOf(p, e) })).filter((x) => x.f).sort((a, b) => a.f.weight - b.f.weight || a.i - b.i).slice(0, MAX_FITS);
  const fitIds = new Set(fitting.map((x) => x.e.id));
  const every = shipped.filter((e) => !fitIds.has(e.id) && e.scope === 'all');
  const known = shipped.filter((e) => !fitIds.has(e.id) && e.scope !== 'all');
  const yours = own.entries.filter((e) => matches(e, o.q)).map((e) => {
    const f = fitOf(p, e);
    return row(e, f ? f.why : '');
  });
  return { fits: fitting.map((x) => row(x.e, x.f.why)), every: every.map((e) => row(e)), yours, known: known.map((e) => row(e)), note: own.note || null };
}

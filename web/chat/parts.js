// "Who did what" on a chat's page (Lead model): per part its kind, model and tokens, and one totals line per tier,
// from GET /api/chats/<id>/parts (Claude Code's own records). Shown only for a chat with Lead on, once a part ran.
import { icon } from '../icons.js';
import { api, fill, h, openSheet, prefs } from '../lib.js';

const TIER_WORD = { fast: 'Fast', strong: 'Strong', strongest: 'Strongest', other: 'Other' };
const num = (n) => Number(n || 0).toLocaleString();
const KIND_WORD = { runner: 'running and recording', coder: 'writing and reviewing code', thinker: 'hard thinking' };
const any = (r) => !!(r && ((r.parts && r.parts.length) || (r.others && r.others.length)));
/**
 * What a part used, the tokens first: new input, output, and cache reads apart (a cache read costs about a tenth of new
 * input, so one sum would make every tier look the same). An older computer sends one number only.
 */
const useWords = (x) => {
  if (!x.use) return `${num(x.tokens)} tokens`;
  // A gateway answers with 0 for both cache numbers: that is "not reported", not "not used".
  const none = !x.use.cached && x.cacheWrite === 0;
  return `${num(x.use.in)} new · ${num(x.use.out)} written · ${none ? 'cache not reported by this provider' : `${num(x.use.cached)} cached`}`;
};

/** The runs of one kind on one model as one part: sums, and how many runs. */
function byKind(parts) {
  const rows = new Map();
  for (const p of parts) {
    const key = `${p.kind || 'Other part'}\n${p.model || ''}`;
    const r = rows.get(key);
    if (!r) {
      rows.set(key, { ...p, runs: 1, use: p.use && { ...p.use }, cacheWrite: p.cacheWrite });
      continue;
    }
    r.runs++;
    r.tokens = (r.tokens || 0) + (p.tokens || 0);
    if (r.use && p.use) for (const k of ['in', 'out', 'cached']) r.use[k] += p.use[k] || 0;
    if (r.cacheWrite !== undefined) r.cacheWrite = p.cacheWrite === undefined ? undefined : r.cacheWrite + p.cacheWrite;
  }
  return [...rows.values()];
}

/** The card's rows from the route's answer: pure, for the tests. → [[label, text]] */
export function partRows(r) {
  const rows = [];
  // ` · on <provider>` after the model where the server names it (helpers on another provider than the lead's).
  const on = (x) => (x && typeof x.on === 'string' && x.on ? ` · on ${x.on}` : '');
  if (r.lead) rows.push(['Lead', `${useWords(r.lead)} · ${r.lead.model || '?'}${on(r.lead)}`]);
  // The same kind and model on two providers are two rows: the runs are summed per provider.
  const wheres = [...new Set(r.parts.map((p) => p.on || ''))];
  for (const w of wheres) for (const p of byKind(r.parts.filter((x) => (x.on || '') === w))) rows.push([p.kind || 'Other part', `${useWords(p)}${p.runs > 1 ? ` · ${p.runs} runs` : ''} · ${p.model || '?'}${on(p)}`]);
  for (const p of r.others || []) rows.push([`On ${p.provider}${p.kind ? ` (${KIND_WORD[p.kind] || p.kind})` : ''}`, `${p.use ? useWords(p) : `${num(p.tokens)} tokens`} · ${p.model || 'not started yet'}`]);
  for (const t of r.tiers) rows.push([`${TIER_WORD[t.tier] || t.tier}, in all`, `${t.parts} part${t.parts === 1 ? '' : 's'} · ${useWords(t)} · ${t.models.join(', ') || '?'}`]);
  return rows;
}

/**
 * The rows drawn: the kind, then its tokens and model on a line that wraps (a dated model id is long), with the whole
 * text as its title. The rail is narrow: nothing of it is cut off.
 */
export const drawRows = (rows) => rows.flatMap(([k, x]) => [h('dt', k), h('dd', { title: `${k}: ${x}` }, x)]);

/** "Who did what" in a sheet: the same rows, at any width (below the rail's width the rail is not drawn). */
export async function partsSheet(A) {
  let rows = [];
  let failed = false;
  try {
    const r = await api(`${A}/parts`);
    rows = any(r) ? partRows(r) : [];
  } catch {
    failed = true;
  }
  openSheet({ title: 'Who did what', subtitle: 'Which model did each part of this session, with its tokens: new, written and read from the cache.' }, (close) => [
    rows.length ? h('dl.chat-rail-rows.chat-parts-rows', drawRows(rows)) : h('p.sheet-text', failed ? 'This computer cannot say it yet.' : 'No part was handed to a helper yet.'),
    h('div.sheet-actions', h('button.btn.primary', { type: 'button', onclick: () => close() }, 'Close')),
  ]);
}

const PARTS_OPEN = 'chat.parts.open'; // true once the person opened the card

/** o: { A (the chat's address) } → { el, load(state) } */
export function partsCard(o) {
  const body = h('dl.chat-rail-rows.chat-parts-rows');
  // The panel's last part, folded until the person opens it; open or closed is kept in this browser.
  const el = h('details.chat-rcard.chat-rcard-fold.chat-parts.hidden', h('summary.chat-rcard-head', h('span', 'Who did what'), icon('chevronRight', { size: 14 })), body);
  el.open = prefs.get(PARTS_OPEN, false) === true;
  el.addEventListener('toggle', () => prefs.set(PARTS_OPEN, !!el.open));
  let asking = false;
  let again = null; // asked while a question runs (a turn ended meanwhile): asked once more after it, as the Changes card
  async function load(v) {
    if (!v || !v.lead) return void (v && el.classList.add('hidden'));
    if (asking) return void (again = v);
    asking = true;
    try {
      const r = await api(`${o.A}/parts`);
      const rows = any(r) ? partRows(r) : [];
      el.classList.toggle('hidden', !rows.length);
      fill(body, drawRows(rows));
    } catch {
      el.classList.add('hidden'); // an older computer without the route
    } finally {
      asking = false;
      const next = again;
      again = null;
      if (next) load(next);
    }
  }
  return { el, load };
}

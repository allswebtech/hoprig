// The Preview sheet's list (docs/PREVIEW.md "What can be previewed"): the candidates of a chat, read from
// GET /api/preview/candidates?chat=, and the list of every preview of this computer (GET /api/previews).
// With several candidates and none picked the sheet is this list: per row "<name> · <label>", its state and branch, and
// Start or Open, which picks it for this chat and opens its sheet (preview.js).
import { icon } from '../icons.js';
import { ago, api, at, copyText, fill, h, link, machine, openSheet, qrSvg, toast } from '../lib.js';
import { ALL_TITLE, CLOSE_ASK, CLOSE_KEEP, CLOSE_STOP, DELETED_STOPPED, LIST_HEAD, NO_CHAT, NONE_RUNS, PHONE_SCAN, WHO_PRIVATE, WHO_PUBLIC, candidateName, idleWords, localAddress, rowState, runningLine, stopAllAsk } from './previewwords.js';
import { failText } from './words.js';

/** The chat's candidates: { show, project, picked, standing, list }. */
export const readCandidates = (chat, m = machine.current ?? null) => api(at(m, `/api/preview/candidates?chat=${encodeURIComponent(chat)}`));
/** Every preview of this computer: { list }. */
export const readAll = (m = machine.current ?? null) => api(at(m, '/api/previews'));
/** The rows of the candidates `c` ([] for an answer without them, as from an older dashboard). */
export const listOf = (c) => (c && Array.isArray(c.list) ? c.list : []);

/** The list's elements, or null when there is nothing to list. ctx: { pick(row) }. */
export function previewList(c, ctx) {
  const rows = listOf(c);
  if (!rows.length) return null;
  const row = (x) => h('div.pv-dev.pv-row', { dataset: { state: x.state || 'none' } },
    h('div.pv-devtext',
      h('p.pv-devname', candidateName(x)),
      h('p.pv-line', [rowState(x), x.branch].filter(Boolean).join(' · '))),
    h(`button.btn.${x.state === 'running' ? 'primary' : 'secondary'}`, { type: 'button', onclick: () => ctx.pick(x) }, x.state === 'running' ? 'Open' : 'Start'));
  return [h('p.pv-state', LIST_HEAD), ...rows.map(row)];
}

// The sheet This session offers "Set up a preview" while a chat's Preview button is hidden (nothing to preview yet):
// each chat's button keeps here how to open its form.
const setUps = new Map();
/** Kept by a chat's Preview button: `fn` opens its form "How do I start it?"; null while the button shows. */
export const keepSetUp = (chat, fn) => (fn ? setUps.set(chat, fn) : setUps.delete(chat));
/** What "Set up a preview" of chat `chat` does, or null when the row is not offered. */
export const previewSetUp = (chat) => setUps.get(chat) || null;

// All previews of this computer (docs/PREVIEW.md "All previews"): one sheet, whatever chat, session or project started
// each (also one whose chat is gone, and one that failed). Per row: Open, Copy link, QR, Restart, Stop; Stop all while
// two or more run, asked once. Restart and QR go through the chat that started it (the routes of one chat).
const LIVE = new Set(['running', 'starting']);
export function allPreviews(m = machine.current ?? null) {
  const body = h('div.pv.pv-allsheet');
  let rows = null;
  let asking = false; // Stop all asks once
  let qrOf = null; // the row whose QR code is shown: { id, qr }
  const run = async (fn) => {
    try {
      await fn();
    } catch (e) {
      toast(failText(e), { from: e, kind: 'error' });
    }
    paint();
  };
  const reread = async () => {
    rows = (await readAll(m)).list || [];
  };
  const row = (x) => {
    const live = x.state === 'running' && !!x.address;
    const kids = [
      h('p.pv-devname', candidateName(x)),
      h('p.pv-note', [x.project, x.rel].filter(Boolean).join(' · ')),
      h('p.pv-line', { dataset: { tone: x.state === 'failed' ? 'bad' : '' } }, rowState(x)),
    ];
    if (x.state === 'failed' && x.reason) kids.push(h('p.pv-line', x.reason));
    // A preview of another computer that cannot be opened from here (not linked by SSH): its one line, no link.
    if (x.state === 'running' && !x.address && x.need && x.need.words) kids.push(h('p.pv-line', x.need.words));
    if (x.state === 'failed' && x.tail && x.tail.length) kids.push(h('pre.pv-tail', x.tail.slice(-12).join('\n')));
    if (live) {
      kids.push(h('div.pv-addr', h('code.pv-url', x.address)), h('p.pv-note', x.public ? WHO_PUBLIC : WHO_PRIVATE));
      const idle = localAddress(x.address) ? '' : idleWords(x.idleMinutes ?? 120);
      if (idle) kids.push(h('p.pv-note', idle));
    }
    const when = [x.startedAt ? `Started ${ago(x.startedAt)}` : '', x.lastVisit ? `last visit ${ago(x.lastVisit)}` : ''].filter(Boolean).join(', ');
    if (when) kids.push(h('p.pv-note', when));
    kids.push(x.chat ? h('a.pv-allchat', { href: link(`#/chat/${encodeURIComponent(x.chat)}`) }, x.chatTitle || 'Open its chat') : h('p.pv-note', NO_CHAT));
    const actions = [];
    if (live) {
      // A private one opens by its sign-in link (/preview/go/…); a public one at its address.
      actions.push(h('a.btn.primary', { href: x.open || x.address, target: '_blank', rel: 'noopener' }, icon('external', { size: 15 }), 'Open'));
      actions.push(h('button.btn.secondary', { type: 'button', onclick: async () => toast(await copyText(x.address) ? 'Copied' : 'The browser did not let the page copy', { kind: 'info' }) }, 'Copy link'));
      if (x.chat) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => run(async () => { qrOf = { id: x.id, ...(await api(at(m, '/api/preview/phone'), { chat: x.chat, at: x.at })) }; }) }, 'QR'));
    }
    if (x.chat && x.state !== 'starting') actions.push(h('button.btn.secondary', { type: 'button', onclick: () => run(async () => { await api(at(m, '/api/preview/restart'), { chat: x.chat, at: x.at }); await reread(); }) }, 'Restart'));
    if (LIVE.has(x.state)) actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { rows = (await api(at(m, '/api/previews/stop'), { at: x.id })).list || []; }) }, 'Stop'));
    // A failed one has nothing running any more (its program and tunnel ended): Remove takes its row away.
    else if (x.state === 'failed') actions.push(h('button.btn.secondary', { type: 'button', onclick: () => run(async () => { rows = (await api(at(m, '/api/previews/stop'), { at: x.id })).list || []; }) }, 'Remove'));
    kids.push(h('div.pv-actions', actions));
    if (qrOf && qrOf.id === x.id && qrOf.qr) kids.push(h('div.pv-qr', h('div.qrbox', qrSvg(qrOf.qr, 180))), h('p.pv-note', PHONE_SCAN));
    return h('div.pv-allrow', { dataset: { state: x.state } }, kids);
  };
  const paint = () => {
    if (!rows) return fill(body, h('p.pv-line', 'Looking…'));
    if (!rows.length) return fill(body, h('p.pv-line', NONE_RUNS));
    const n = rows.filter((x) => LIVE.has(x.state)).length;
    const top = [];
    if (n >= 2 && !asking) top.push(h('div.pv-actions', h('button.btn.ghost.danger-text', { type: 'button', onclick: () => { asking = true; paint(); } }, 'Stop all')));
    if (n >= 2 && asking) {
      top.push(h('p.pv-line', { role: 'status' }, stopAllAsk(n)), h('div.pv-actions',
        h('button.btn.danger', { type: 'button', onclick: () => run(async () => { asking = false; rows = (await api(at(m, '/api/previews/stop-all'), {})).list || []; }) }, 'Stop all'),
        h('button.btn.secondary', { type: 'button', onclick: () => { asking = false; paint(); } }, 'Cancel')));
    }
    fill(body, ...top, ...rows.map(row));
  };
  paint();
  run(reread);
  return openSheet({ title: ALL_TITLE }, () => body);
}

// A chat never keeps a preview out of sight (docs/PREVIEW.md "All previews"): the live previews chat `chat` started.
const liveOf = async (chat) => ((await readAll().catch(() => ({ list: [] }))).list || []).filter((x) => x.chat === chat && LIVE.has(x.state));
const stopEach = (rows) => Promise.all(rows.map((x) => api('/api/previews/stop', { at: x.id }).catch(() => null)));
/** Before chat `chat` is archived: with a preview of it running, asks once whether to stop it too. → false: he closed the
 *  question, so the chat stays; true: go on (its preview stopped, or kept running). */
export async function closePreviews(chat) {
  const rows = await liveOf(chat);
  if (!rows.length) return true;
  const said = await openSheet({ title: 'Archive this session?' }, (close) => [
    h('p.sheet-text', CLOSE_ASK),
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', autofocus: true, onclick: () => close('keep') }, CLOSE_KEEP),
      h('button.btn.danger', { type: 'button', onclick: () => close('stop') }, CLOSE_STOP)),
  ]);
  if (said === 'stop') await stopEach(rows);
  return said === 'stop' || said === 'keep' ? said : false; // 'keep': the close leaves its preview's terminal
}
/** After chat `chat` was deleted: its running previews stop. → the words that say so, or '' when none ran. */
export async function deletePreviews(chat) {
  const rows = await liveOf(chat);
  if (!rows.length) return '';
  await stopEach(rows);
  return DELETED_STOPPED;
}
/** Home's one quiet line while at least one preview of this computer runs ("2 previews are running"), which opens All
 *  previews; empty while none runs. Read again every 15 s while it is on the page. */
export function homeLine() {
  const el = h('div.pv-home');
  let seen = false;
  const look = async () => {
    const n = ((await readAll().catch(() => ({ list: [] }))).list || []).filter((x) => LIVE.has(x.state)).length;
    fill(el, n ? h('button.pv-homeline', { type: 'button', onclick: () => allPreviews() }, runningLine(n)) : null);
  };
  const again = () => {
    if (el.isConnected) seen = true; // on the page after its first look: a Home left within 15 s stops it too
    const t = setTimeout(() => {
      if (el.isConnected) seen = true;
      else if (seen) return;
      look().then(again);
    }, 15_000);
    if (t && typeof t.unref === 'function') t.unref();
  };
  look().then(again);
  return el;
}

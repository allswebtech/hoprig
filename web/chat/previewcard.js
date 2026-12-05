// The preview's cards in a chat (docs/PREVIEW.md "From a chat"): the question before a start (preview-ask), its end
// (preview-ask-closed) and the live card (preview-card). The timeline (timeline.js) hands each such event here.
//
// preview-ask: { id, at, name, label, rel, run (the words, one line), needs ([{ kind, steps, … }] as the view's),
//   address ('temporary' | 'host' | 'local'), host } → Start it / Not now, answered by
//   POST /api/chat-preview/<id>/answer { start: true, ok: [kinds shown], standing } | { start: false }.
// preview-ask-closed: { id, text } ("Not started." | "Replaced by a newer question.").
// preview-card: { id, at, name } → it reads GET /api/preview?chat=&at= and says the state as the sheet does; it looks
//   again while the preview starts (each second) or runs (each 5 s), and stops looking once the card left the page.
import { icon } from '../icons.js';
import { api, copyText, fill, h, qrSvg, toast } from '../lib.js';
import { PHONE_PRESS, PHONE_SCAN, WHO_PUBLIC, WHO_PRIVATE, askLines, dataWords, failedMessage, idleWords, localAddress, stateWords } from './previewwords.js';
import { failText } from './words.js';

// "Ask the chat to fix it" puts words into the chat's message box: the chat's Preview button (preview.js) keeps how.
const puts = new Map();
/** Kept by a chat's Preview button: `fn(text)` puts words into its message box (never sends); null forgets it. */
export const keepPut = (chat, fn) => (fn ? puts.set(chat, fn) : puts.delete(chat));

const chatOf = (ctx) => String(ctx.chat || '').replace(/^\/api\/chats\//, '');
const putOf = (ctx) => ctx.put || puts.get(chatOf(ctx)) || null;

/** The element for event `ev` ({ kind, id, … }), or null. ctx: { chat (the chat's API path), cwd, put? }. */
// The ask cards still open, by their id: an answer (preview-ask-closed) takes their presses away and says how it ended,
// in the card itself, so an answered question never shows Start it again (the set-up card's pattern).
const openAsks = new Map();
const ENDED = { yes: 'Started.', no: 'Not started.' };
export function previewEvent(ev, ctx) {
  if (ev.kind === 'preview-ask') return askCard(ev, ctx);
  if (ev.kind === 'preview-card') return liveCard(ev, ctx);
  const text = typeof ev.text === 'string' && ev.text ? ev.text : ENDED[ev.outcome] || '';
  const card = ev.kind === 'preview-ask-closed' ? openAsks.get(ev.id) : null;
  if (card) openAsks.delete(ev.id);
  if (card && card.isConnected) { // its card is on the page: it says it there; else a note of its own
    for (const b of card.querySelectorAll('button')) b.remove();
    for (const t of card.querySelectorAll('.pv-choice')) t.remove();
    fill(card.querySelector('.chat-ask-status'), text);
    return null;
  }
  return text ? h('p.chat-item.chat-note', text) : null;
}

function askCard(ev, ctx) {
  const needs = Array.isArray(ev.needs) ? ev.needs : [];
  const status = h('p.chat-ask-status', { role: 'status', tabindex: '-1' });
  const tick = h('input.pv-tick', { type: 'checkbox' });
  const say = async (start) => {
    fill(status, start ? 'Starting…' : 'Leaving it…');
    for (const b of card.querySelectorAll('button')) b.disabled = true;
    try {
      await api(`/api/chat-preview/${ev.id}/answer`, start ? { start: true, ok: needs.map((n) => n.kind), standing: !!tick.checked } : { start: false });
    } catch (e) {
      for (const b of card.querySelectorAll('button')) b.disabled = false;
      fill(status);
      toast(failText(e), { from: e, kind: 'error' });
    }
  };
  const lines = askLines(ev);
  const data = needs.find((n) => n.kind === 'data');
  const card = h('section.chat-item.chat-ask.pv-chatcard', { 'aria-label': 'Start a preview?', tabindex: '-1' },
    h('div.chat-ask-head', icon('play', { size: 18 }), h('strong', 'Start a preview?')),
    ...lines.map((t) => h('p.chat-hint', t)),
    data && dataWords(data) ? h('p.chat-hint', dataWords(data)) : null,
    h('label.pv-choice', tick, 'Do not ask again for previews of this project'),
    h('div.chat-ask-actions',
      h('button.btn.small.primary', { type: 'button', onclick: () => say(true) }, 'Start it'),
      h('button.btn.small.secondary', { type: 'button', onclick: () => say(false) }, 'Not now')),
    status);
  openAsks.set(ev.id, card);
  if (openAsks.size > 100) openAsks.delete(openAsks.keys().next().value);
  return card;
}

function liveCard(ev, ctx) {
  const chat = chatOf(ctx);
  const who = () => ({ chat, ...(ev.at ? { at: ev.at } : {}) });
  const q = () => `chat=${encodeURIComponent(chat)}${ev.at ? `&at=${encodeURIComponent(ev.at)}` : ''}`;
  const body = h('div.pv.pv-cardbody');
  const card = h('section.chat-item.chat-ask.pv-chatcard', { 'aria-label': `${ev.name || 'Preview'} · preview` },
    h('div.chat-ask-head', icon('play', { size: 18 }), h('strong', `${ev.name || 'Preview'} · preview`)), body);
  let s = null;
  let phone = null;
  let mine = false; // he pressed Stop on this card: "Stopped."
  let asked = 0; // the last look or press: a look's answer that comes back after a press is not drawn over it
  const run = async (fn) => {
    asked += 1;
    try {
      await fn();
    } catch (e) {
      toast(failText(e), { from: e, kind: 'error' });
    }
    paint();
  };
  const paint = () => {
    if (!s) return fill(body, h('p.pv-line', 'Looking…'));
    const w = stateWords(s);
    const kids = [];
    if (s.state === 'stopped' || s.state === 'none') kids.push(h('p.pv-line', mine || !s.reason ? 'Stopped.' : s.reason));
    else kids.push(h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', w.line) : null);
    const live = s.state === 'running' && !!s.address;
    if (live) {
      kids.push(h('div.pv-addr', h('code.pv-url', s.address),
        h('button.btn.icon.ghost', { type: 'button', title: 'Copy', 'aria-label': 'Copy the address', onclick: async () => toast(await copyText(s.address) ? 'Copied' : 'The browser did not let the page copy', { kind: 'info' }) }, icon('copy', { size: 16 }))));
      kids.push(h('p.pv-note', s.public ? WHO_PUBLIC : WHO_PRIVATE));
      const idle = localAddress(s.address) ? '' : idleWords(s.idleMinutes);
      if (idle) kids.push(h('p.pv-note', idle));
    }
    if (s.state === 'failed' && s.tail && s.tail.length) kids.push(h('pre.pv-tail', s.tail.slice(-12).join('\n')));
    const actions = [];
    if (live) {
      if (s.open) actions.push(h('a.btn.primary', { href: s.open, target: '_blank', rel: 'noopener' }, icon('external', { size: 15 }), 'Open'));
      actions.push(h('button.btn.secondary', { type: 'button', onclick: () => run(async () => { phone = await api('/api/preview/phone', who()); }) }, PHONE_PRESS));
    }
    if (s.state === 'running' || s.state === 'starting') {
      actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => {
        s = await api('/api/preview/stop', who());
        mine = true;
        phone = null;
      }) }, 'Stop'));
    } else {
      const put = putOf(ctx);
      if (s.state === 'failed' && put && !s.retry) actions.push(h('button.btn.primary', { type: 'button', onclick: () => put(failedMessage(s)) }, 'Ask the chat to fix it'));
      actions.push(h('button.btn.secondary', { type: 'button', onclick: () => run(async () => {
        s = await api('/api/preview/start', who());
        mine = false;
        look();
      }) }, s.state === 'failed' && s.retry ? 'Try again' : 'Start again'));
    }
    kids.push(h('div.pv-actions', actions));
    if (live && phone) {
      kids.push(h('div.pv-apk.pv-phone', phone.qr ? h('div.pv-qr', h('div.qrbox', qrSvg(phone.qr, 180))) : null, h('p.pv-note', PHONE_SCAN)));
    }
    fill(body, kids);
  };
  // It looks again while the preview starts or runs, and stops once the card left the page (or never came on it).
  let seen = false;
  let ticks = 0;
  let timer = null;
  const look = () => {
    clearTimeout(timer);
    // Stopped or failed: it still looks, more slowly, so a preview started again from the sheet shows here too.
    const wait = !s ? 0 : s.state === 'starting' ? 1000 : s.state === 'running' ? 5000 : 15_000;
    if (!wait) return;
    timer = setTimeout(async () => {
      ticks += 1;
      if (card.isConnected) seen = true;
      else if (seen || ticks > 10) return;
      const n = ++asked;
      try {
        const now = await api(`/api/preview?${q()}`);
        if (n === asked) s = now;
      } catch { /* the next look tries again */ }
      paint();
      look();
    }, wait);
    if (timer && typeof timer.unref === 'function') timer.unref();
  };
  paint();
  api(`/api/preview?${q()}`).then((v) => {
    s = v;
    paint();
    look();
  }, () => fill(body, h('p.pv-line', 'This preview is not known on this computer any more.')));
  return card;
}

// Assist: Tia's help in one chat (a summary card with the next step, translate, write or rewrite), the category of a
// chat, and the words of a voice note. A card, a translation and a written text come only when a person presses for
// them; nothing here sends a message, and Tia has no tools (tiacall.mjs).
//
// Kept in chat_assist, per chat (so they go with the chat, a deleted contact's included): 'card', 'category',
// 'voice:<message>' (its words) and 'tr:<message>:<lang>'.
//
// Voice notes: a live one of a direct chat is written down by this computer's Speech to text tool, asked of the
// dashboard (Desk may start no program). No model is called and nothing leaves the computer.
//
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import fs from 'node:fs';
import path from 'node:path';
import { setting } from '../assign.mjs';
import { withBlanks } from '../assist/blanks.mjs';
import { categoryOf } from '../assist/category.mjs';
import { parseAssist } from '../assist/parse.mjs';
import { checkBody } from '../localapi.mjs';
import { mediaDir } from '../paths.mjs';
import { chatSeen, DeskError, no, notFound } from '../routes.mjs';
import { askTia, chatLines } from '../tia.mjs';
import { SYSTEM, SEEN_CHAT } from '../store.mjs';

const LANG_WORDS = { en: 'English', hi: 'Hindi, in Devanagari', hinglish: 'Hinglish: Hindi in Latin letters' };
const HOW_WORDS = {
  reply: 'Write a short, polite reply to the customer\'s last message.',
  polite: 'Rewrite this draft so it is polite and clear. Keep its meaning.',
  shorter: 'Rewrite this draft shorter. Keep its meaning.',
  en: 'Rewrite this draft in English.',
  hi: 'Rewrite this draft in Hindi, in Devanagari.',
  hinglish: 'Rewrite this draft in Hinglish: Hindi in Latin letters.',
  own: 'Write the message that says this:',
};
const KEPT_MAX = 200;

const keep = (view, chatId, kind, body, data, at) => view.run(
  `INSERT INTO chat_assist (chat_id, kind, body, data, at) SELECT ?, ?, ?, ?, ? WHERE ? IN (${SEEN_CHAT})
   ON CONFLICT (chat_id, kind) DO UPDATE SET body = excluded.body, data = excluded.data, at = excluded.at`,
  chatId, kind, body, data == null ? null : JSON.stringify(data), at, chatId,
);
const kept = (view, chatId, kind) => view.get(`SELECT body, data, at FROM chat_assist WHERE chat_id = ? AND kind = ? AND chat_id IN (${SEEN_CHAT})`, chatId, kind);
const dataOf = (row) => (row?.data ? JSON.parse(row.data) : {});

const newestId = (view, chatId) => view.get(`SELECT id FROM message WHERE chat_id = ? AND chat_id IN (${SEEN_CHAT}) ORDER BY at DESC, rowid DESC LIMIT 1`, chatId)?.id ?? null;

/** The category by rules, kept over one Tia gave; no rule fits: what stands stays. */
function byRule(view, chatId, text, at) {
  const c = categoryOf(text);
  if (c) keep(view, chatId, 'category', c, { by: 'rule' }, at);
  return !!c;
}

/** Comment threads and direct chats only: in a group, what is kept of a person could outlive his contact. */
function oneChat(view, id) {
  const chat = chatSeen(view, id);
  if (chat.kind === 'group') no(409, 'group');
  return chat;
}

/** One call at an Assist door. → her parsed answer; refused when she rests, is off or answered out of shape. */
async function ask(ctx, chat, door, { lines = null, request = null } = {}) {
  const { desk } = ctx;
  const sys = desk.store.view(SYSTEM);
  const body = checkBody('POST /api/desk/tia', {
    door, business: String(setting(desk.store, 'business', '') || '').slice(0, 8000), answers: [],
    chat: lines ?? chatLines(sys, chat.id), ...(request ? { ask: request.slice(0, 4000) } : {}),
  });
  const { state, result } = await askTia(desk.store, { call: desk.dashboard, now: desk.now() }, body, { chatId: chat.id, numberId: chat.number_id, parse: parseAssist });
  if (state === 'resting') throw new DeskError(409, 'tia-resting');
  if (state !== 'ok' || result.kind !== door) throw new DeskError(502, 'tia-failed');
  return { result, body };
}

/** A message of this chat's contact as the viewer sees it: its text, or the words of its voice note. */
function textOf(view, messageId) {
  const m = view.get('SELECT message.id, message.chat_id, message.body, message.author, message.at, chat.kind FROM message JOIN chat ON chat.id = message.chat_id WHERE message.id = ? AND chat.number_id IN (SELECT id FROM seen)', messageId);
  if (!m) notFound();
  return { ...m, text: m.body || kept(view, m.chat_id, `voice:${m.id}`)?.body || null };
}

const handlers = {
  async 'assist-card'(ctx) {
    const { view, desk } = ctx;
    const chat = oneChat(view, ctx.params.chat);
    const upTo = newestId(view, chat.id);
    if (!upTo) no(400, 'empty');
    const { result } = await ask(ctx, chat, 'card');
    const { about, wants, next, tone, category } = result;
    keep(view, chat.id, 'card', about, { wants, next, tone, upTo }, desk.now());
    if (category && dataOf(kept(view, chat.id, 'category')).by !== 'rule') keep(view, chat.id, 'category', category, { by: 'tia' }, desk.now());
    desk.changed({ kind: 'chat', id: chat.id }, chat.number_id);
    return { ok: true };
  },

  async 'assist-translate'(ctx) {
    const { view, body, desk } = ctx;
    const chat = chatSeen(view, ctx.params.chat);
    const m = textOf(view, body.message);
    // A timeline holds every direct chat of the contact: the message must be one of them.
    const theirs = chatSeen(view, m.chat_id);
    if (theirs.id !== chat.id && !(chat.kind === 'direct' && theirs.kind === 'direct' && theirs.contact_id === chat.contact_id)) notFound();
    if (!m.text) no(400, 'empty');
    const key = `tr:${m.id}:${body.lang}`;
    const have = kept(view, m.chat_id, key);
    if (have) return { text: have.body };
    const { result } = await ask(ctx, theirs, 'translate', { lines: [{ who: m.author === 'system' ? 'person' : m.author, at: Number(m.at), text: m.text.slice(0, 4000) }], request: LANG_WORDS[body.lang] });
    // Not kept for a group: what is kept of a person goes with his own chats.
    if (theirs.kind !== 'group') keep(view, m.chat_id, key, result.text, { lang: body.lang }, desk.now());
    desk.changed({ kind: 'chat', id: chat.id }, chat.number_id);
    return { text: result.text };
  },

  async 'assist-write'(ctx) {
    const { view, body } = ctx;
    const chat = oneChat(view, ctx.params.chat);
    const draft = (body.draft || '').trim();
    const own = (body.ask || '').trim();
    if (body.how === 'own' ? !own : body.how !== 'reply' && !draft) no(400, 'empty');
    const request = [HOW_WORDS[body.how], body.how === 'own' ? own : '', draft ? `Draft:\n${draft}` : ''].filter(Boolean).join('\n');
    const { result, body: sent } = await ask(ctx, chat, 'write', { request });
    const ours = sent.chat.filter((l) => l.who !== 'contact').map((l) => l.text);
    return withBlanks(result.text, [sent.business, draft, own, ...ours]);
  },

  async 'assist-transcribe'(ctx) {
    const { view, desk } = ctx;
    const m = view.get('SELECT message.id, message.chat_id, message.media, chat.kind, chat.number_id FROM message JOIN chat ON chat.id = message.chat_id WHERE message.id = ? AND chat.number_id IN (SELECT id FROM seen)', ctx.params.message);
    if (!m || !isAudio(m.media)) notFound();
    if (m.kind === 'group') no(409, 'group');
    const have = kept(view, m.chat_id, `voice:${m.id}`);
    if (have) return { text: have.body };
    if (!fs.existsSync(path.join(mediaDir(), m.id))) await desk.fetchMedia(m.id, m.number_id, m.media);
    const text = await writeDown(desk, m.id, m.chat_id, m.number_id);
    return { text };
  },
};

function isAudio(json) {
  try {
    return String(JSON.parse(json).type).startsWith('audio/');
  } catch {
    return false;
  }
}

/** The words of a fetched voice note, kept. → them; refused when Speech to text is not added, failed or heard nothing. */
async function writeDown(desk, messageId, chatId, numberId) {
  let a;
  try {
    a = await desk.dashboard('POST /api/desk/transcribe', { message: messageId });
  } catch {
    a = { state: 'failed' };
  }
  if (a?.state === 'off') throw new DeskError(409, 'stt-off');
  if (a?.state !== 'ok') throw new DeskError(502, 'stt-failed');
  const text = String(a.text || '').trim();
  if (!text) throw new DeskError(409, 'no-speech');
  const sys = desk.store.view(SYSTEM);
  keep(sys, chatId, `voice:${messageId}`, text, { lang: a.lang ?? null }, desk.now());
  byRule(sys, chatId, text, desk.now());
  desk.changed({ kind: 'message', id: chatId }, numberId);
  return text;
}

/** A new message of the customer: its category now; a voice note's words when its file is here, off the queue. */
function onIngest(result, event, desk) {
  if (result.type !== 'message' || !result.stored || result.history || result.kind !== 'direct' || event.message.direction !== 'in') return;
  const sys = desk.store.view(SYSTEM);
  if (byRule(sys, result.chatId, event.message.body, desk.now())) desk.changed({ kind: 'inbox', id: result.chatId }, null);
  if (!String(event.message.media?.type || '').startsWith('audio/')) return;
  const number = sys.get('SELECT number_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', result.chatId)?.number_id;
  // Not awaited: a long recording must not hold the rules of the next message. Not added or no speech: nothing is
  // kept, and the page offers the step.
  Promise.resolve(result.fetched).then(() => writeDown(desk, result.messageId, result.chatId, number)).catch(() => {});
}

function decorateInbox(rows, ctx) {
  const byChat = new Map(ctx.view.all(
    `SELECT chat_id, body FROM chat_assist WHERE kind = 'category' AND chat_id IN (SELECT value FROM json_each(?)) AND chat_id IN (${SEEN_CHAT})`,
    JSON.stringify(rows.map((r) => r.chat)),
  ).map((r) => [r.chat_id, r.body]));
  for (const r of rows) if (byChat.has(r.chat)) r.extra = { ...r.extra, assist: { category: byChat.get(r.chat) } };
}

function decorateChat(chat, ctx) {
  const { view } = ctx;
  const card = kept(view, chat.id, 'card');
  const out = { category: kept(view, chat.id, 'category')?.body ?? null, card: null, voice: {}, translations: {} };
  if (card) {
    const { wants, next, tone, upTo } = dataOf(card);
    out.card = { about: card.body, wants, next, tone, at: card.at, stale: upTo !== newestId(view, chat.id) };
  }
  const rows = view.all(
    `SELECT kind, body FROM chat_assist WHERE (kind LIKE 'voice:%' OR kind LIKE 'tr:%') AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen) AND (id = ? OR (kind = 'direct' AND contact_id = ?)))
     ORDER BY at DESC LIMIT ?`,
    chat.id, chat.kind === 'direct' ? chat.contact : null, KEPT_MAX,
  );
  for (const r of rows) {
    const [what, message] = r.kind.split(':');
    if (what === 'voice') out.voice[message] = r.body;
    else out.translations[message] ??= r.body;
  }
  chat.extra = { ...chat.extra, assist: out };
}

export default { HANDLERS: handlers, onIngest, decorateInbox, decorateChat };

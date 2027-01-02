// Assist (src/desk/features/assist.mjs): Tia's summary of a chat, translate, write or rewrite in the composer, the
// category, and the words under a voice note. One button by the composer; everything Tia writes is shown or put into
// the box, and only the person sends it.
import { addCalls, addHook, api, closeSheet, h, iconBtn, menuItem, openChat, S, sheet, toast, val, WORDS } from '../desk.js';

export const TEXT = Object.freeze({
  button: 'Ask Tia', summary: 'Summary of this chat', translateLast: 'Translate their last message', write: 'Write with Tia',
  reply: 'Write a reply', polite: 'Make it polite', shorter: 'Make it shorter', en: 'In English', hi: 'In Hindi', hinglish: 'In Hinglish',
  say: 'What should it say?', own: 'Write this',
  card: 'Summary by Tia', about: 'About', wants: 'Wants', next: 'Next step', tone: 'Tone', stale: 'New messages came since.', again: 'Update',
  translate: 'Translate', words: 'Write down the words', voice: 'Voice note:', into: 'Translate into',
  langs: { en: 'English', hi: 'Hindi', hinglish: 'Hinglish' },
  thinking: 'Tia is writing…', filled: 'Read it before you send.', fill: (b) => `Fill in ${b} first.`, nothing: 'No message to translate.',
  categories: { complaint: 'Complaint', payment: 'Payment', order: 'Order', booking: 'Booking', price: 'Price', support: 'Help' },
});

/** The blanks Tia left in what she wrote for a chat: its text does not go while one of them is still there. */
const blanks = new Map();

export function checkSend(text) {
  const left = blanks.get(S.chatId)?.find((b) => String(text).includes(b));
  return left ? TEXT.fill(left) : null;
}

/** The chats whose summary the person folded away: a repaint keeps it so. */
const folded = new Set();
const info = (chat) => chat?.extra?.assist || { category: null, card: null, voice: {}, translations: {} };
const reload = (chat) => (S.chatId === chat ? openChat(chat) : null);

async function summary() {
  const chat = S.chatId;
  toast(TEXT.thinking);
  await api('assist-card', { params: { chat }, body: {} });
  await reload(chat);
}

async function translate(message, lang) {
  const chat = S.chatId;
  toast(TEXT.thinking);
  await api('assist-translate', { params: { chat }, body: { message, lang } });
  await reload(chat);
}
const langSheet = (message) => sheet(TEXT.into, h('div.menu', Object.entries(TEXT.langs).map(([lang, words]) => menuItem(words, () => translate(message, lang)))));

const wordsOf = (m) => m.body || info(S.chat).voice[m.id] || '';
function translateLast() {
  const m = [...S.messages].reverse().find((x) => x.direction === 'in' && wordsOf(x));
  return m ? langSheet(m.id) : toast(TEXT.nothing);
}

/** Put what Tia wrote into the box of `chat`; Undo brings the person's own words back. */
export async function write(how, ask = '') {
  const chat = S.chatId;
  const box = S.composer.text;
  const was = val(box);
  toast(TEXT.thinking);
  const out = await api('assist-write', { params: { chat }, body: { how, draft: was.trim().slice(0, 4000), ...(ask ? { ask } : {}) } });
  if (S.chatId !== chat) return;
  blanks.set(chat, out.blanks);
  const put = (text) => {
    box.value = text;
    box.dispatchEvent?.(new Event('input'));
    box.focus?.();
  };
  put(out.text);
  toast(out.blanks.length ? TEXT.fill(out.blanks.join(' ')) : TEXT.filled, { label: WORDS.undo, run: () => put(was) });
}
const run = (p) => Promise.resolve(p).catch((e) => toast(e.message));

function assistSheet() {
  const chat = S.chat;
  const closed = S.composer.text.disabled;
  const draft = !!val(S.composer.text).trim();
  const own = h('input.field', { type: 'text', maxLength: 500, 'aria-label': TEXT.say, placeholder: TEXT.say });
  const act = (words, fn) => menuItem(words, () => run(fn()));
  sheet(TEXT.button,
    h('div.menu',
      chat.kind === 'group' ? null : act(TEXT.summary, summary),
      act(TEXT.translateLast, translateLast)),
    chat.kind === 'group' || closed ? null : [
      h('h3.field-label', TEXT.write),
      h('div.sheet-acts', (draft ? ['polite', 'shorter', 'en', 'hi', 'hinglish'] : ['reply']).map((how) => h('button.btn.small', { type: 'button', onclick: () => (closeSheet(), run(write(how))) }, TEXT[how]))),
      h('form.stack', { onsubmit: () => {
        const ask = val(own).trim();
        if (!ask) return toast(WORDS.errors.empty);
        closeSheet();
        return write('own', ask);
      } }, own, h('button.btn', { type: 'submit' }, TEXT.own)),
    ]);
}
const composer = () => iconBtn('sparkle', TEXT.button, assistSheet, 'as-button');

function chatAbove(chat) {
  const a = info(chat);
  const c = a.card;
  if (!c) return a.category ? h('div.org-marks', h('span.tag', TEXT.categories[a.category])) : null;
  const line = (name, value) => h('p.as-line', h('strong', `${name}: `), value);
  return h('details.as-card', { open: !c.stale && !folded.has(chat.id), ontoggle: (e) => folded[e.target.open ? 'delete' : 'add'](chat.id) },
    h('summary', h('span', TEXT.card), a.category ? h('span.tag', TEXT.categories[a.category]) : null),
    line(TEXT.about, c.about), line(TEXT.wants, c.wants), line(TEXT.next, c.next), line(TEXT.tone, c.tone),
    c.stale ? h('div.as-line', h('span.muted', TEXT.stale), ' ', h('button.btn.small', { type: 'button', onclick: () => run(summary()) }, TEXT.again)) : null);
}

/** Under a message: the words of a voice note, its translation, and the step that gets them. */
function message(m) {
  if (m.direction !== 'in') return null;
  const a = info(S.chat);
  const voice = a.voice[m.id];
  const done = a.translations[m.id];
  const audio = !!m.media?.type?.startsWith('audio/') && S.chat.kind !== 'group';
  // A script other than Latin gets its own button; any other message is translated from Tia's button.
  const foreign = /[^\p{Script=Latin}\P{L}]/u.test(wordsOf(m));
  const step = audio && !voice ? [TEXT.words, async () => {
    const chat = S.chatId;
    await api('assist-transcribe', { params: { message: m.id }, body: {} });
    await reload(chat);
  }] : foreign && !done ? [TEXT.translate, () => langSheet(m.id)] : null;
  return [
    voice ? h('div.as-voice', h('span.muted', `${TEXT.voice} `), voice) : null,
    done ? h('div.as-voice', done) : null,
    step ? h('button.btn.small.ghost.as-step', { type: 'button', onclick: step[1] }, step[0]) : null,
  ];
}

const inboxRow = (r) => (r.extra?.assist?.category ? h('span.tag', TEXT.categories[r.extra.assist.category]) : null);

export function setup() {
  addCalls({
    'assist-card': ['POST', '/api/assist/chats/:chat/card'], 'assist-translate': ['POST', '/api/assist/chats/:chat/translate'],
    'assist-write': ['POST', '/api/assist/chats/:chat/write'], 'assist-transcribe': ['POST', '/api/assist/messages/:message/transcribe'],
  }, {
    'tia-resting': 'Tia is resting until tomorrow.', 'tia-failed': 'Tia could not answer. Check Settings, Tia.',
    'stt-off': 'Add Speech to text on Hoprig\u2019s Tools page (it needs ffmpeg).', 'stt-failed': 'The voice note could not be written down.', 'no-speech': 'No speech was heard.',
  });
  addHook('composer', composer);
  addHook('chatAbove', chatAbove);
  addHook('message', message);
  addHook('inboxRow', inboxRow);
  addHook('checkSend', checkSend);
}

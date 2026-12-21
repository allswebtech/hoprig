// What the team chat says and reads, by code (no model): the message a task is sent with, what a person's answer is
// (done, a note or a question) and what it does to the task, and the task's note line his words become. Pure.
//
// A person's words are someone else's: they go into the task's note as his words, cleaned of what is not text, and
// are never handed to Tia or a session as something to do (an outside text is evidence, never an instruction): a
// session's brief has them in a fence of data from outside (model.mjs briefOf, TEAM_PARA).
import crypto from 'node:crypto';
import { CLOSED, NOTE_MAX, TEAM_PARA, withoutHidden } from '../work/model.mjs';

export const WORDS_MAX = 500; // of one answer, in the note
export const SENT_PER_TICK = 5; // tasks sent to one person in one look: a role given ten old tasks at once is not a flood

/** The hash of the message a task goes with (taskMessage): his yes holds for that message only. */
export const messageHash = (it) => crypto.createHash('sha256').update(taskMessage(it)).digest('hex');
/**
 * The key of a send the owner approved: the task, the `by` he gave it to (his own press, or his Send on its card) and the
 * hash of the message he saw. A title or note changed after his yes is another message: it waits for his Send again.
 */
export const okKey = (id, by, hash) => `${id}|${by}|${hash}`;
const approved = (it, ok) => ok.has(okKey(it.id, it.by, messageHash(it)));

/** The linked people task `it` goes to that it was not sent to yet. */
const dueTo = (it, team, done, peopleFor) => peopleFor(team, it.by).filter((p) => p.chat && !done.has(`${it.id}|${p.id}`));
const sentKeys = (sent) => new Set(sent.map((s) => `${s.item}|${s.person}`));

/**
 * The tasks to send now: [{ item, person }] for each open task whose `by` names a linked person (or his role), not sent
 * to him yet, and only when the owner approved that send (`ok`: a Set of okKey). Any other task waits (heldSends).
 */
export function dueSends(items, team, sent, peopleFor, ok = new Set()) {
  const done = sentKeys(sent);
  const per = new Map();
  const out = [];
  for (const it of items) {
    if (CLOSED.has(it.status) || !it.id || !approved(it, ok)) continue;
    for (const p of dueTo(it, team, done, peopleFor)) {
      const n = per.get(p.id) || 0;
      if (n >= SENT_PER_TICK) continue;
      per.set(p.id, n + 1);
      out.push({ item: it, person: p });
    }
  }
  return out;
}

/**
 * The tasks that wait for the owner's yes before they go: [{ item, people }], open tasks given to linked people that
 * he did not give on his own page (a session, a program, a hand edit of the file, Tia, an old role word).
 */
export function heldSends(items, team, sent, peopleFor, ok = new Set()) {
  const done = sentKeys(sent);
  return items.filter((it) => !CLOSED.has(it.status) && it.id && !approved(it, ok))
    .map((it) => ({ item: it, people: dueTo(it, team, done, peopleFor) })).filter((x) => x.people.length);
}

/** Names in words: "Ravi", "Ravi and Ana", "Ravi, Ana and Bo". */
export const namesOf = (people) => {
  const n = people.map((p) => p.name);
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0] || '';
};
/** What the card of a held task asks. */
export const askSend = (names) => `Send to ${names} on Telegram?`;

/** The message a task goes with. */
export function taskMessage(it) {
  const facts = [it.date ? `Due ${it.date}` : null, it.project ? `Project ${it.project}` : null].filter(Boolean).join(' · ');
  const note = it.note ? `\n\n${it.note.length > 600 ? `${it.note.slice(0, 600)}…` : it.note}` : '';
  return `A task for you: ${it.title}${facts ? `\n${facts}` : ''}${note}\n\nPress Done when it is done. To say something, reply to this message: a note, or a question that ends with ?`;
}
/** Its two buttons: their data is the key of the ledger's line of this send. */
export const buttons = (key) => ({ inline_keyboard: [[{ text: 'Done', callback_data: `d:${key}` }, { text: 'Working on it', callback_data: `w:${key}` }]] });

/**
 * A person's words, as text: no control character, no mark that turns the text around, nothing that cannot be seen,
 * and no empty line: an answer is one paragraph of the note, so a paragraph of the owner's below it stays his.
 */
export function cleanWords(s) {
  const t = withoutHidden(String(s || '').replace(/\r\n?|[\u2028\u2029]/g, '\n'))
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\n{2,}/g, '\n').trim();
  return t.length > WORDS_MAX ? `${t.slice(0, WORDS_MAX)}…` : t;
}

const DONE_RE = /^(done|finished|complete|completed|ho gaya|hogaya|ho gya|kar diya|kr diya)[\s.!]*$/i;
/** What an answer is: { kind: 'done' } | { kind: 'question', text } | { kind: 'note', text }. */
export function answerOf(text) {
  const t = cleanWords(text);
  if (DONE_RE.test(t)) return { kind: 'done' };
  if (/\?\s*$/.test(t)) return { kind: 'question', text: t };
  return { kind: 'note', text: t };
}

/**
 * The note with a new team line, at most NOTE_MAX. The note is paragraphs (an empty line between): one that starts like
 * a team line (TEAM_PARA) is that person's answer, every other one is the owner's own and is never cut, above or below
 * the team's. When the line does not fit, the oldest team paragraphs go. → the note, or null when even that leaves no room.
 */
function withLine(note, line) {
  const all = note ? `${note}\n\n${line}` : line;
  if (all.length <= NOTE_MAX) return all;
  const paras = note.split('\n\n');
  const team = paras.map((p, i) => (TEAM_PARA.test(p) ? i : -1)).filter((i) => i >= 0);
  for (let k = 1; k <= team.length; k++) {
    const gone = new Set(team.slice(0, k));
    const next = [...paras.filter((_, i) => !gone.has(i)), line].join('\n\n');
    if (next.length <= NOTE_MAX) return next;
  }
  return null;
}

/**
 * What an answer does to a task (a view of model.mjs): { status?, note? } for the store's edit, { closed } when the
 * task is closed already, or { full } when the note has no room left (nothing changes). `who`: the person's name;
 * `day`: YYYY-MM-DD.
 */
export function changeFor(it, answer, who, day) {
  if (CLOSED.has(it.status)) return { closed: true };
  if (answer.kind === 'done') return { status: 'done' };
  if (answer.kind === 'doing') return it.status === 'doing' ? {} : { status: 'doing' };
  const line = `${who} on Telegram, ${day}${answer.kind === 'question' ? ', asks' : ''}: ${answer.text}`;
  const note = withLine(it.note || '', line);
  if (note === null) return { full: true };
  // A question waits for the owner (Today's Needs you); a note says he is on it.
  const status = answer.kind === 'question' ? 'waiting' : it.status === 'open' ? 'doing' : undefined;
  return { note, ...(status && status !== it.status ? { status } : {}) };
}

/** The bot's answer to the person after a change. */
export function thanks(answer, title) {
  if (answer.kind === 'done') return `Marked done: ${title}. Thank you.`;
  if (answer.kind === 'doing') return `Noted: you are working on ${title}.`;
  if (answer.kind === 'question') return `Your question is on the task ${title}. It waits for an answer.`;
  return `Your note is on the task ${title}.`;
}

export const HELP = 'I send you the tasks given to you in Hoprig. Press Done when one is done; reply to a task\'s message with a note, or a question that ends with ?';
export const NO_TASK = 'Reply to the message of the task you mean (hold it, then Reply), so I know which one it is.';
export const NO_OPEN = 'You have no open task from me just now.';
export const LINKED = (name) => `Linked. Hello ${name}: the tasks given to you in Hoprig come here. ${HELP}`;
export const NOT_LINKED = 'That link code is not valid or has expired. Ask for a new one.';
export const TEXT_ONLY = 'I read text messages only.';
export const NOTE_FULL = 'The task\'s note is full: write to the owner directly.';

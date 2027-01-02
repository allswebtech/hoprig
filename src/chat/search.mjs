// Search over the words of the App's conversations (GET /api/chats/search?q=): the open chats of this computer, the
// list the session list shows, read as they are in memory (each chat keeps the last EVENTS_MAX steps of its
// conversation, timeline.mjs). Nothing is indexed: every search reads them again, and it is bounded: one hit per chat
// (its newest message that holds every word), at most HITS_MAX chats; past that the answer says so (cut).
import path from 'node:path';
import { withoutNotes } from './events.mjs';

export const HITS_MAX = 30;
const WORDS_MAX = 8;
const BEFORE = 40; // letters before the marked words in the line shown
const AFTER = 80;

/** The words of a search, lower case: 2 to 200 letters in all, at most WORDS_MAX words; null when it is not one. */
export function searchWords(q) {
  const t = typeof q === 'string' ? q.replace(/\s+/g, ' ').trim() : '';
  if (t.length < 2 || t.length > 200) return null;
  return t.toLowerCase().split(' ').slice(0, WORDS_MAX);
}

/** One line around the first word: { before, match, after }, each plain text on one line. */
function lineAround(text, word) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const low = flat.toLowerCase();
  // A letter can be longer in lower case ('İ' is 'i' and a dot): the place of a lower-case letter in the line itself.
  const own = (n) => {
    if (low.length === flat.length) return n;
    let k = 0;
    for (let seen = 0; k < flat.length; k++) {
      seen += flat[k].toLowerCase().length;
      if (seen > n) break;
    }
    return k;
  };
  const at = low.indexOf(word);
  const i = own(at);
  const end = own(at + word.length - 1) + 1;
  const from = Math.max(0, i - BEFORE);
  const to = Math.min(flat.length, end + AFTER);
  return { before: `${from > 0 ? '…' : ''}${flat.slice(from, i)}`, match: flat.slice(i, end), after: `${flat.slice(end, to)}${to < flat.length ? '…' : ''}` };
}

/**
 * chats: the open chats (chat.mjs: id, cwd, events, statusAt, currentTitle()); words: searchWords' → { hits: [{ chat,
 * title, project, at, who ('you' | 'tool'), messageId (the person's message of that turn, null before any), line }],
 * cut (more chats matched than HITS_MAX), searched (how many chats were read) }. Newest chats first.
 */
export function searchChats(chats, words, { max = HITS_MAX } = {}) {
  const list = [...chats].sort((a, b) => (b.statusAt || 0) - (a.statusAt || 0));
  const hits = [];
  let cut = false;
  for (const c of list) {
    let hit = null;
    let turn = null;
    for (const e of (c.searchable ? c.searchable() : c.events) || []) {
      if (e.agent) continue; // a helper's own steps: its call and result are the conversation's
      if (e.kind === 'user') turn = e.messageId || null;
      if (e.kind !== 'user' && e.kind !== 'text') continue;
      const text = e.kind === 'user' ? withoutNotes(String(e.text || '')) : String(e.text || '');
      const low = text.toLowerCase();
      if (words.every((w) => low.includes(w))) hit = { at: e.at || null, who: e.kind === 'user' ? 'you' : 'tool', messageId: turn, line: lineAround(text, words[0]) };
    }
    if (!hit) continue;
    if (hits.length >= max) {
      cut = true;
      break;
    }
    hits.push({ chat: c.id, title: c.currentTitle() || 'New session', project: path.basename(c.cwd || '') || '', ...hit });
  }
  return { hits, cut, searched: list.length };
}

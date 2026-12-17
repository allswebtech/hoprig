// Share to Hoprig: a text or a link shared from any app of a phone where the dashboard is on the Home screen (the
// manifest's share_target: GET ./?title=&text=&url=), or the link #/new?text=<words>[&dir=<folder>] from anywhere.
// app.js turns the shared values into #/new?text=… once and takes them out of the address; New session opens with
// them, and the chat it starts has them in its box as a draft. Nothing is sent by itself: the owner picks the project
// and presses Send. The words are data: hidden characters are taken out, at most SHARE_MAX characters are kept, and a
// text that would start as a command ("!" a shell line, "/" a slash command) is put in as a quote.
import { prefs } from './lib.js';

export const SHARE_PARAMS = ['title', 'text', 'url'];
export const SHARE_MAX = 4000;

// Controls (a line break and a tab stay), direction marks and overrides, zero-width spaces, the byte order mark and the
// tag characters (invisible letters a model still reads). The zero-width joiner stays: emoji are made with it.
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu;
const clean = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(HIDDEN, '').trim();
const cap = (s) => {
  const chars = [...s];
  return chars.length > SHARE_MAX ? chars.slice(0, SHARE_MAX).join('').trimEnd() : s;
};

/** Shared words as they go into a chat's box: cleaned, never a command, at most SHARE_MAX characters. */
export function sharedText(s) {
  const t = clean(s);
  if (!/^[!/]/.test(t)) return cap(t);
  return cap(t.split('\n').map((l) => `> ${l}`).join('\n'));
}

/**
 * The address a share opens: `search` is the page's location.search. → '#/new?text=…' (the title, the text and the
 * link in that order, each once), '#/new' for a share with nothing in it, null when the address is no share. Every
 * other part of the address is dropped.
 */
export function shareToNew(search) {
  const q = new URLSearchParams(search || '');
  if (!SHARE_PARAMS.some((k) => q.has(k))) return null;
  const [title, text, url] = SHARE_PARAMS.map((k) => clean(q.get(k)));
  const parts = [];
  if (title && !text.includes(title) && title !== url) parts.push(title);
  if (text) parts.push(text);
  if (url && !text.includes(url)) parts.push(url);
  const words = sharedText(parts.join('\n'));
  return words ? `#/new?${new URLSearchParams({ text: words })}` : '#/new';
}

/**
 * Once, as the page loads (app.js): a share in the address (`loc`, the page's location) becomes New session's address
 * in its place (`hist`, the page's history), so a reload or Back never reads it again. → whether it was a share.
 */
export function takeShare(loc, hist) {
  const to = shareToNew(loc.search);
  if (!to) return false;
  hist.replaceState(null, '', `${loc.pathname}${to}`);
  return true;
}

/** Put shared words into chat `id`'s box (its saved draft, web/chat/composer.js), after what is already there. */
export function putDraft(id, text) {
  const words = sharedText(text);
  if (!id || !words) return;
  const key = `chat.draft.${id}`;
  const had = String(prefs.get(key, '') || '');
  prefs.set(key, had.trim() ? `${had}\n\n${words}` : words);
}

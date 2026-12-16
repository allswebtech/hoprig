// `code <file>` typed in a terminal Hoprig started (src/editor/codecmd.mjs): the dashboard sends the page that shows
// the terminal a binary frame { t: "open", opens: [{ dir, file?, line?, col?, also? }] } (src/editor/codeopen.mjs),
// and the editor opens there: a window of the desktop beside the terminal (the one of that folder when it is open),
// or this page goes to the editor (a phone, a page outside the desktop). The terminal's output is always text.
import { openApp } from './lib.js';

const MAX_HASH = 2000; // what the desktop takes from a window (web/desktop/wm.js)
const num = (n) => (Number.isInteger(n) && n > 0 ? n : 0);
const relOk = (f) => typeof f === 'string' && f && f.length <= 4096 && !f.startsWith('/') && !f.includes('\0');

/** The opens a binary frame asks for, or null when it is no such message. */
export function openMessage(data) {
  try {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    const m = JSON.parse(text);
    if (!m || m.t !== 'open' || !Array.isArray(m.opens)) return null;
    const opens = m.opens.filter((o) => o && typeof o.dir === 'string' && /^(\/|[A-Za-z]:[\\/])/.test(o.dir) && (o.file === undefined || relOk(o.file)));
    return opens.length ? opens : null;
  } catch {
    return null;
  }
}

/**
 * The editor's address for one open: the folder, the file shown (at its line and column) and the files opened as
 * tabs before it (also=<line>:<column>:<path>), as many as fit the address.
 */
export function editorHash(o) {
  const q = [['dir', o.dir]];
  if (o.file) {
    q.push(['file', o.file]);
    if (num(o.line)) q.push(['line', String(o.line)]);
    if (num(o.col)) q.push(['col', String(o.col)]);
  }
  const hash = (pairs) => `#/code?${new URLSearchParams(pairs)}`;
  for (const a of Array.isArray(o.also) ? o.also : []) {
    if (!a || !relOk(a.file)) continue;
    const next = [...q, ['also', `${num(a.line)}:${num(a.col)}:${a.file}`]];
    if (hash(next).length > MAX_HASH) break;
    q.splice(0, q.length, ...next);
  }
  return hash(q);
}

/** Open them: each folder's address in the editor app. */
export function openOpens(opens, open = openApp) {
  for (const o of opens) open('editor', editorHash(o));
}

/** "<line>:<column>:<path>" → { file, line, col } or null (the editor's openFrom). */
export function alsoOf(s) {
  const m = /^(\d+):(\d+):([^]+)$/.exec(String(s || ''));
  return m && relOk(m[3]) ? { file: m[3], line: Number(m[1]) || 0, col: Number(m[2]) || 0 } : null;
}

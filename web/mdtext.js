// Markdown from a file shown as plain, safe formatting: headings, lists, quotes, code blocks, small tables, `code` and
// **bold**.
// Every piece of the file is set as text through h(); nothing in it is ever read as HTML or an image. Links only in a reply (rich), http and https only;
// a picture there only as the caller's own button (onImage: the chat's popup, web/chat/imageview.js).
import { add, h } from './lib.js';

/** A web address that may be a link: http and https only (a text that is anything else stays text). */
export function webUrl(u) {
  try {
    const x = new URL(String(u));
    return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null;
  } catch {
    return null;
  }
}
const link = (href, kids) => h('a.md-link', { href, target: '_blank', rel: 'noopener noreferrer' }, kids);

// A reply's inline parts (rich): `code`, **bold**, [words](url) and ![words](src), a bare http(s) address, *italic*;
// with pictures (o.onImage) also a bare picture path, from where a word starts ("shots/cart.png", "./a.JPG").
const RICH = '`([^`\\n]+)`|\\*\\*([^*\\n]+)\\*\\*|(!?)\\[([^\\]\\n]*)\\]\\(([^)\\s]+)\\)|(https?:\\/\\/[^\\s<>"\'`]+)|(?<![*\\w])\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*(?![*\\w])';
const EXT = '(?:png|PNG|jpe?g|JPE?G|gif|GIF|webp|WEBP)';
const BARE = `|(?<![\\w@.+~/:-])((?:\\.{1,2}\\/|\\/)?[\\w@+~-][\\w@.+~-]*(?:\\/[\\w@.+~-]+)*\\.${EXT})(?![\\w/-]|\\.\\w)`;
const NAMES_PICTURE = new RegExp(`\\.${EXT}\\b`);
/**
 * `code` and **bold** inside one line, as nodes. o.rich (a reply in the chat; a file view has none): also [text](url),
 * a bare http(s) address (a full stop or bracket at its end is not part of it) and *italic*. o.onCode(text): a node for
 * a `code` span (a path as a button), or null to leave it code. o.onImage(src, words) (rich only): a node for a
 * Markdown image ![words](src), a link [words](src) that is no web address, or a bare picture path (words null), or
 * null. o.onLink(href, text): a node for a [text](href) that is no web address and no picture (a file of the folder as
 * a button), or null to leave it text. A link tries the picture first, then onLink, then a web link; a Markdown image
 * of a web address is a link with its words.
 */
export function inline(line, { rich = false, onCode = null, onImage = null, onLink = null } = {}) {
  const out = [];
  const img = rich && typeof onImage === 'function';
  // The bare path's part only in a line that names a picture file.
  const re = rich ? new RegExp(RICH + (img && NAMES_PICTURE.test(line) ? BARE : ''), 'g') : /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let last = 0;
  for (let m; (m = re.exec(line));) {
    let end = re.lastIndex;
    let start = m.index;
    let node;
    if (m[1] !== undefined) node = (onCode && onCode(m[1])) || h('code', m[1]);
    else if (m[2] !== undefined) node = h('strong', m[2]);
    else if (m[4] !== undefined) {
      const u = webUrl(m[5]);
      const bang = m[3] === '!';
      if (bang && !img) start++; // without pictures the "!" stays the text it was
      node = img && (bang || !u) ? onImage(m[5], m[4]) : null; // 1. a picture
      if (!node && !u && m[4] && onLink) node = onLink(m[5], m[4]) || null; // 2. a file link (a button to the editor)
      if (!node && u && (m[4] || (bang && img))) node = link(u, m[4] || u); // 3. a web link
    } else if (m[6] !== undefined) {
      const bareUrl = m[6].replace(/[.,;:!?)\]]+$/, '');
      const u = webUrl(bareUrl);
      end = m.index + bareUrl.length;
      node = u ? link(u, bareUrl) : null;
    } else if (m[7] !== undefined) node = h('em', m[7]);
    else node = onImage(m[8], null);
    if (!node) continue; // not a link we make: left as the text it was
    if (start > last) out.push(line.slice(last, start));
    out.push(node);
    last = end;
    re.lastIndex = end;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

/**
 * The nodes of a Markdown text, in a div.md. `code(text)`: how a code block is drawn (default: a pre of its text).
 * `rich`, `onCode`, `onImage`, `onLink`: see inline(). `breaks`: a single line break inside a paragraph stays a line break (a chat message), not a space (a file).
 */
export function mdView(text, { code: block = null, breaks = false, rich = false, onCode = null, onImage = null, onLink = null } = {}) {
  const inl = (l) => inline(l, { rich, onCode, onImage, onLink });
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null; // { el, ordered }
  let para = [];
  const endPara = () => {
    if (para.length) out.push(h('p', breaks ? para.flatMap((l, k) => (k ? [h('br'), ...inl(l)] : inl(l))) : inl(para.join(' '))));
    para = [];
  };
  const endList = () => {
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      endPara();
      endList();
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
      out.push(block ? block(code.join('\n')) : h('pre.md-code', code.join('\n')));
      continue;
    }
    // A line that is only an HTML comment (a marker such as Hoprig's around the Memory section) is not shown, as in
    // any rendered Markdown. Nothing else in the file is treated as markup. One comment only: words between two comments
    // on one line ("<!-- a --> words <!-- b -->") are shown, so nothing of a plan the owner approves is hidden.
    if (/^\s*<!--(?:(?!-->).)*-->\s*$/.test(line)) continue;
    // A small table ("| a | b |" over "|---|---|"): every cell is text. Its header row is the first.
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[i + 1] || '')) {
      endPara();
      endList();
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]) && rows.length < 50; i++) rows.push(cells(lines[i]));
      i--;
      out.push(h('div.md-tablewrap', h('table.md-table', h('thead', h('tr', head.map((c) => h('th', { scope: 'col' }, inl(c))))),
        h('tbody', rows.map((r) => h('tr', head.map((_, k) => h('td', inl(r[k] || '')))))))));
      continue;
    }
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    if (head) {
      endPara();
      endList();
      // The closing #s go ("## Title ##"). Trimmed first: a pattern with a run of blanks before the #s took time in
      // the square of the blanks on a heading of a session's text.
      out.push(h(`h${Math.min(4, head[1].length + 1)}`, inl(head[2].trimEnd().replace(/\s#+$/, '').trimEnd())));
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      endPara();
      const ordered = /\d/.test(item[2]);
      if (!list || list.ordered !== ordered) {
        // A list that goes on after a paragraph or a code block keeps its own numbers ("3." stays 3).
        const n = ordered ? Number.parseInt(item[2], 10) : 1;
        list = { el: h(ordered ? 'ol' : 'ul', ordered && n !== 1 && Number.isSafeInteger(n) ? { start: String(n) } : {}), ordered };
        out.push(list.el);
      }
      add(list.el, h('li', inl(item[3])));
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      endPara();
      endList();
      out.push(h('blockquote', inl(line.replace(/^\s*>\s?/, ''))));
      continue;
    }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      endPara();
      endList();
      out.push(h('hr'));
      continue;
    }
    if (!line.trim()) {
      endPara();
      endList();
      continue;
    }
    if (list && /^\s+\S/.test(line)) {
      add(list.el.lastChild, ` ${line.trim()}`);
      continue;
    }
    endList();
    para.push(line.trim());
  }
  endPara();
  return h('div.md', out);
}

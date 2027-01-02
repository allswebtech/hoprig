// A mail's HTML is a stranger's. It is never passed on: it is read once, tag by tag, and a new document is written from
// it out of a short list of tags, with no attribute but a link's http(s) or mailto address and a cell's spans. Whatever
// this reader gets wrong about the input, the output holds only what this file writes itself. No script, style, image,
// form, frame or remote address is ever written (no tracking pixel). The page shows it in a sandboxed frame besides.
// Only node: imports (none), so Desk's process loads it under its permissions.

const KEEP = new Set(['a', 'p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'hr', 'sub', 'sup', 'small', 'center']);
const VOID = new Set(['br', 'hr']);
// Their content is not text of the mail: skipped to their end tag.
const SKIP = new Set(['script', 'style', 'title', 'template', 'noscript', 'iframe', 'object', 'svg', 'math', 'textarea', 'select', 'xmp', 'noembed', 'noframes']);
const BLOCK = new Set(['p', 'br', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'ul', 'ol', 'hr']);
const DEPTH_MAX = 60;
export const HTML_MAX = 500_000;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', sol: '/', tab: '\t', newline: '\n' };

const decode = (s) => s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,31});?/g, (all, e) => {
  if (e[0] !== '#') return Object.hasOwn(NAMED, e.toLowerCase()) ? NAMED[e.toLowerCase()] : all;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '';
});
// Text keeps its own character references (they cannot make a tag); everything else that could is written out.
const text = (s) => s.replace(/\u0000/g, '').replace(/&(?!(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,31});)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The input as tokens: { text } and { name, end, attrs }. Read once, left to right. */
function* tokens(s) {
  let i = 0;
  const n = s.length;
  const space = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
  while (i < n) {
    const lt = s.indexOf('<', i);
    if (lt < 0) return yield { text: s.slice(i) };
    if (lt > i) yield { text: s.slice(i, lt) };
    i = lt;
    if (s.startsWith('<!--', i)) {
      const e = s.indexOf('-->', i + 4);
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (s[i + 1] === '!' || s[i + 1] === '?') {
      const e = s.indexOf('>', i + 2);
      i = e < 0 ? n : e + 1;
      continue;
    }
    const end = s[i + 1] === '/';
    let j = i + (end ? 2 : 1);
    if (!/[a-zA-Z]/.test(s[j] ?? '')) {
      yield { text: '<' };
      i += 1;
      continue;
    }
    let k = j;
    while (k < n && !space(s[k]) && s[k] !== '/' && s[k] !== '>') k += 1;
    const name = s.slice(j, k).toLowerCase();
    const attrs = {};
    j = k;
    while (j < n && s[j] !== '>') {
      if (space(s[j]) || s[j] === '/') {
        j += 1;
        continue;
      }
      let a = j + 1;
      while (a < n && !space(s[a]) && !'/>='.includes(s[a])) a += 1;
      const key = s.slice(j, a).toLowerCase();
      while (a < n && space(s[a])) a += 1;
      let value = '';
      if (s[a] === '=') {
        a += 1;
        while (a < n && space(s[a])) a += 1;
        if (s[a] === '"' || s[a] === "'") {
          const q = s.indexOf(s[a], a + 1);
          value = s.slice(a + 1, q < 0 ? n : q);
          a = q < 0 ? n : q + 1;
        } else {
          let b = a;
          while (b < n && !space(s[b]) && s[b] !== '>') b += 1;
          value = s.slice(a, b);
          a = b;
        }
      }
      if (!Object.hasOwn(attrs, key)) attrs[key] = value;
      j = a;
    }
    i = j + 1;
    yield { name, end, attrs };
    if (!end && SKIP.has(name)) {
      const close = new RegExp(`</${name}(?![a-z0-9])`, 'gi');
      close.lastIndex = i;
      const m = close.exec(s);
      i = m ? m.index : n;
    }
  }
}

/** A link's address when it is an http(s) or mailto one, else null. */
export function safeHref(raw) {
  try {
    const u = new URL(decode(String(raw ?? '')).trim());
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) && u.href.length <= 2000 ? u : null;
  } catch {
    return null;
  }
}

/** The mail's HTML written anew (see the header). At most HTML_MAX characters, every tag closed. */
export function cleanHtml(input) {
  let out = '';
  const open = [];
  let link = null;
  const closeTo = (at) => {
    while (open.length > at) {
      const name = open.pop();
      // Where a link goes, beside its words, when they do not say it.
      if (name === 'a' && link) {
        if (link.host && !out.slice(link.from).toLowerCase().includes(link.host)) out += `</a> <small>[${attr(link.host)}]</small>`;
        else out += '</a>';
        link = null;
      } else out += `</${name}>`;
    }
  };
  for (const t of tokens(String(input ?? ''))) {
    if (out.length >= HTML_MAX) break;
    if (t.text !== undefined) {
      // Written out, a character can grow to six: cut until it fits.
      let part = t.text.slice(0, HTML_MAX - out.length);
      let piece = text(part);
      while (out.length + piece.length > HTML_MAX) {
        part = part.slice(0, part.length >> 1);
        piece = text(part);
      }
      out += piece;
      continue;
    }
    const { name, end, attrs } = t;
    if (name === 'img' && !end) {
      const alt = decode(attrs.alt ?? '').trim().slice(0, 200);
      if (alt) out += `<small>[image: ${attr(alt)}]</small>`;
      continue;
    }
    if (!KEEP.has(name)) continue;
    if (end) {
      const at = open.lastIndexOf(name);
      if (at >= 0) closeTo(at);
      continue;
    }
    if (VOID.has(name)) {
      out += `<${name}>`;
      continue;
    }
    if (open.length >= DEPTH_MAX) continue;
    if (name === 'a') {
      const u = safeHref(attrs.href);
      if (!u || link) continue;
      out += `<a href="${attr(u.href)}" title="${attr(u.href)}" target="_blank" rel="noopener noreferrer">`;
      link = { host: u.host.toLowerCase(), from: out.length };
    } else {
      const spans = name === 'td' || name === 'th' ? ['colspan', 'rowspan'].filter((k) => /^\d{1,2}$/.test(attrs[k] ?? '')).map((k) => ` ${k}="${attrs[k]}"`).join('') : '';
      out += `<${name}${spans}>`;
    }
    open.push(name);
  }
  closeTo(0);
  return out;
}

/** The words of an HTML mail that has no plain text part. */
export function textOfHtml(input) {
  let out = '';
  for (const t of tokens(String(input ?? ''))) {
    if (out.length >= 65_000) break;
    if (t.text !== undefined) out += decode(t.text).replace(/[ \t\r\n]+/g, ' ');
    else if (BLOCK.has(t.name)) out += '\n';
  }
  return out.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

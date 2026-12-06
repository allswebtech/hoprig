// The rows of `hoprig check` that only read what a change added: leftovers, secrets, copies and new dependencies. Pure
// functions over text: they run no program and start nothing, so they run anywhere, and with no model. A place is a file
// and a line; a value that looks like a secret is never part of an answer, only its place.
//
// parseDiff(text) → [{ file, lines: [{ n, text }] }] the lines a unified diff (git diff --unified=0) adds
// leftovers(parsed) → [{ file, line, what }]    secrets(parsed) → [{ file, line, what }]
// copies(parsed, files) → [{ file, line, also }] files: iterable of { file, text } (the project's text files)
// dependencies({ files, before, after, parsed }) → [{ name, from, to, file }]
//
// A line that carries the words "hoprig-check-ok" is left alone by leftovers and secrets: the way to say that a debug
// line is the program's own output.
import { SHAPES } from '../assistant/secrets.mjs';

export const OK_MARK = 'hoprig-check-ok';
export const COPY_LINES = 8; // a block of this many significant lines (about 50 tokens) that stands elsewhere
const COPY_CHARS = 120;
const COPY_WINDOWS_MAX = 5000;

// git quotes a name with non-ASCII or control characters ("caf\303\251.js"): back to the real name.
const ESC = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };
export const unquote = (s) => {
  if (s.length < 2 || !s.startsWith('"') || !s.endsWith('"')) return s;
  const body = s.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') {
      bytes.push(...Buffer.from(body[i]));
      continue;
    }
    const c = body[++i] || '';
    if (/[0-7]/.test(c)) {
      let o = c;
      while (o.length < 3 && /[0-7]/.test(body[i + 1] || '')) o += body[++i];
      bytes.push(parseInt(o, 8) & 255);
    } else bytes.push(ESC[c] ?? (c.charCodeAt(0) & 255));
  }
  return Buffer.from(bytes).toString('utf8');
};

/** The lines a unified diff adds, by file. A binary or deleted file has none. */
export function parseDiff(text) {
  const out = [];
  let cur = null;
  let n = 0;
  // The lines of the hunk still to come, as its header counts them: an added line "++ x" is written "+++ x" and a
  // removed "-- x" is "--- x", so a file's header is read only after the hunk has ended.
  let adds = 0;
  let dels = 0;
  for (const line of String(text || '').split('\n')) {
    if (adds > 0 || dels > 0) {
      if (line.startsWith('+') && adds > 0) {
        adds--;
        if (cur) cur.lines.push({ n: n++, text: line.slice(1) });
        continue;
      }
      if (line.startsWith('-') && dels > 0) {
        dels--;
        continue;
      }
      if (line.startsWith(' ')) {
        adds--;
        dels--;
        n++;
        continue;
      }
    }
    if (line.startsWith('diff --git ')) {
      cur = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      let f = line.slice(4).replace(/\t$/, ''); // git ends the line of a name with a space in it with a tab
      if (f === '/dev/null') cur = null;
      else {
        f = unquote(f); // by its real name, as the project's files are listed (change.mjs)
        cur = { file: f.replace(/^b\//, ''), lines: [] };
        out.push(cur);
      }
      continue;
    }
    if (line.startsWith('--- ')) continue;
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      n = Number(h[2]);
      dels = h[1] === undefined ? 1 : Number(h[1]);
      adds = h[3] === undefined ? 1 : Number(h[3]);
      continue;
    }
    if (cur && line.startsWith('+')) cur.lines.push({ n: n++, text: line.slice(1) });
  }
  return out.filter((f) => f.lines.length);
}

const ext = (f) => (/\.([A-Za-z0-9]+)$/.exec(f) || [, ''])[1].toLowerCase();
const DOCS = new Set(['md', 'markdown', 'txt', 'rst', 'adoc']);
const SCRIPT = new Set(['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte']);
const LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|Gemfile\.lock|poetry\.lock|pubspec\.lock|go\.sum)$|\.min\.(js|css)$|\.map$/;

// What a person leaves behind. Built from parts, so that this file holds no such mark itself.
const MARKS = ['TO' + 'DO', 'FIX' + 'ME', 'XX' + 'X', 'HA' + 'CK'];
const MARK_RE = new RegExp(`\\b(${MARKS.join('|')})\\b`);
const LOG_RE = /\bconsole\.(log|debug|trace)\s*\(/;
const DEBUGGER_RE = /(^\s*|[;{})]\s*)debugger\b\s*;?\s*(\/\/.*)?$/;
const ONLY_RE = /\.only\s*\(/;
const SKIP_RE = /\b(it|test|describe|context)\.skip\s*\(|\bx(it|describe)\s*\(|@pytest\.mark\.skip|\{\s*skip:\s*true/;
const PRINT_RE = /^\s*print\s*\(/;
const VARDUMP_RE = /\b(var_dump|dd)\s*\(/;

/** Added lines with a to-do mark, a debug line, a focused or a skipped test. */
export function leftovers(parsed) {
  const out = [];
  for (const f of parsed) {
    const e = ext(f.file);
    const doc = DOCS.has(e);
    for (const { n, text } of f.lines) {
      if (text.includes(OK_MARK)) continue;
      let what = '';
      if (MARK_RE.test(text)) what = `a ${MARK_RE.exec(text)[1]} mark`;
      else if (!doc) {
        if (LOG_RE.test(text) && !['py', 'dart', 'php'].includes(e)) what = 'a console debug line';
        else if (SCRIPT.has(e) && DEBUGGER_RE.test(text)) what = 'a debugger line';
        else if (SCRIPT.has(e) && ONLY_RE.test(text)) what = 'a focused test (only)';
        else if ((SCRIPT.has(e) || e === 'py') && SKIP_RE.test(text)) what = 'a skipped test';
        else if (['py', 'dart'].includes(e) && PRINT_RE.test(text)) what = 'a print line';
        else if (e === 'php' && VARDUMP_RE.test(text)) what = 'a debug dump';
      }
      if (what) out.push({ file: f.file, line: n, what });
    }
  }
  return out;
}

const NAMED_LITERAL = /(?:token|api[-_]?key|secret|passw(?:or)?d|credential)[\w-]*["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i;
const PLACEHOLDER = /^(\$\{|\$\(|<|%|\{\{|your[-_ ]|my[-_ ]|example|changeme|change-me|replace|placeholder|dummy|test|xxx|\*{3}|\.{3})|(here|placeholder)$|^(.)\3+$/i;
const shapeOnce = SHAPES.map((re) => new RegExp(re.source, re.flags.replace('g', '')));

/** Added lines with a key, token or password shape, or a secret-sounding name given a quoted literal. Never prints it. */
export function secrets(parsed) {
  const out = [];
  for (const f of parsed) {
    if (LOCK.test(f.file)) continue;
    for (const { n, text } of f.lines) {
      if (text.includes(OK_MARK)) continue;
      let what = '';
      if (shapeOnce.some((re) => re.test(text))) what = 'a key or token';
      else {
        const m = NAMED_LITERAL.exec(text);
        if (m && !PLACEHOLDER.test(m[1]) && !/process\.env|os\.environ|getenv/.test(text)) what = 'a secret written into the file';
      }
      if (what) out.push({ file: f.file, line: n, what });
    }
  }
  return out;
}

// A line that is not worth counting in a copied block: braces, a comment, an import.
const trivial = (s) => s.length < 4 || /^(\/\/|#|\*|\/\*|<!--|--)/.test(s) || /^(import |export \* |export \{[^}]*\} from|from \S+ import |#include|using |use |require\()/.test(s) || /^\} ?from /.test(s);
const norm = (s) => s.trim().replace(/\s+/g, ' ');
const SKIP_COPY = /\.(md|markdown|txt|rst|adoc|png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|woff2?|ttf|otf|mp[34]|mov|wasm|svg|json|lock|map|csv)$/i;

/** The significant lines of `rows` ([{ n, text }], in order) as [{ n, s }], keeping each hunk (consecutive numbers) apart. */
function hunksOf(rows) {
  const hunks = [];
  let cur = null;
  let last = -2;
  for (const { n, text } of rows) {
    if (n !== last + 1) {
      cur = [];
      hunks.push(cur);
    }
    last = n;
    const s = norm(text);
    if (!trivial(s)) cur.push({ n, s });
  }
  return hunks;
}

function* windows(list) {
  for (let i = 0; i + COPY_LINES <= list.length; i++) {
    const w = list.slice(i, i + COPY_LINES);
    const key = w.map((x) => x.s).join('\n');
    if (key.length >= COPY_CHARS) yield { n: list[i].n, first: list[i].s, key };
  }
}

/**
 * Blocks the change added (COPY_LINES significant lines in a row, at least COPY_CHARS characters) that stand elsewhere:
 * in another file, or in the same file apart from the block itself. One row per block, with the other place.
 */
export function copies(parsed, files) {
  const wanted = new Map(); // key → [{ file, n }]
  const firsts = new Set();
  let count = 0;
  for (const f of parsed) {
    if (SKIP_COPY.test(f.file) || LOCK.test(f.file)) continue;
    for (const hunk of hunksOf(f.lines)) {
      for (const w of windows(hunk)) {
        if (count++ >= COPY_WINDOWS_MAX) break;
        if (!wanted.has(w.key)) wanted.set(w.key, []);
        wanted.get(w.key).push({ file: f.file, n: w.n });
        firsts.add(w.first);
      }
    }
  }
  if (!wanted.size) return [];
  const found = new Map(); // `${file}:${n}` of a change window → where else it stands
  for (const f of files) {
    if (SKIP_COPY.test(f.file) || LOCK.test(f.file)) continue;
    const rows = String(f.text).split('\n').map((text, i) => ({ n: i + 1, text }));
    const list = rows.map((r) => ({ n: r.n, s: norm(r.text) })).filter((x) => !trivial(x.s));
    for (let i = 0; i + COPY_LINES <= list.length; i++) {
      if (!firsts.has(list[i].s)) continue;
      const key = list.slice(i, i + COPY_LINES).map((x) => x.s).join('\n');
      const here = wanted.get(key);
      if (!here) continue;
      for (const c of here) {
        if (c.file === f.file && Math.abs(c.n - list[i].n) < COPY_LINES) continue;
        const id = `${c.file}:${c.n}`;
        if (!found.has(id)) found.set(id, `${f.file}:${list[i].n}`);
      }
    }
  }
  // One row per block: a match that starts inside the one before it (the next window of the same block) is dropped.
  const hits = [];
  for (const here of wanted.values()) for (const c of here) if (found.has(`${c.file}:${c.n}`)) hits.push({ file: c.file, line: c.n, also: found.get(`${c.file}:${c.n}`) });
  hits.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line));
  const out = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (!last || last.file !== h.file || h.line >= last.line + COPY_LINES) out.push(h);
  }
  return out;
}

const base = (f) => f.split('/').pop();
const JSON_MANIFESTS = {
  'package.json': ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'],
  'composer.json': ['require', 'require-dev'],
};
const jsonOf = (t) => {
  try {
    const v = JSON.parse(t);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};
const strMap = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => typeof v === 'string'));

// A text manifest: a line added to it that reads as a name with a version.
const TEXT = [
  [/^requirements[\w.-]*\.txt$/, (l) => { const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*((?:[=<>~!]=?|@)\s*\S.*)?$/.exec(l.trim()); return m && !l.trim().startsWith('#') && !l.trim().startsWith('-') ? [m[1], (m[2] || '').replace(/\s+/g, '')] : null; }],
  [/^pubspec\.yaml$/, (l) => { const m = /^ {2}([a-z_][a-z0-9_]*):\s*(["']?[\^<>=~]*\d[^\s"']*)/.exec(l); return m ? [m[1], m[2]] : null; }],
  [/^go\.mod$/, (l) => { const m = /^\s*(?:require\s+)?([\w.-]+\.[\w./-]+)\s+(v\d\S*)/.exec(l); return m ? [m[1], m[2]] : null; }],
  [/^Cargo\.toml$/, (l) => { const m = /^([A-Za-z0-9_-]+)\s*=\s*"([\^~=<>]*\d[^"]*)"/.exec(l); return m && !['version', 'edition', 'rust-version'].includes(m[1]) ? [m[1], m[2]] : null; }],
  [/^Gemfile$/, (l) => { const m = /^\s*gem\s+['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/.exec(l); return m ? [m[1], m[2] || ''] : null; }],
  [/^pyproject\.toml$/, (l) => { const m = /^\s*"([A-Za-z0-9][A-Za-z0-9_.-]*)\s*([<>=~!][^"]*)?",?\s*$/.exec(l); return m ? [m[1], (m[2] || '').replace(/\s+/g, '')] : null; }],
];

/**
 * Dependencies added or changed: by the manifests (package.json, composer.json) and the npm lock file, compared before
 * and after, and by the added lines of the text manifests. files: the changed paths; before(file) and after(file): the
 * file's text then and now (null when not there); parsed: parseDiff of the change. A name is listed once, its manifest
 * first.
 */
export function dependencies({ files, before, after, parsed }) {
  const out = [];
  const seen = new Set();
  const add = (x) => {
    if (seen.has(x.name)) return;
    seen.add(x.name);
    out.push(x);
  };
  const ordered = [...files].sort((a, b) => Number(base(a) === 'package-lock.json') - Number(base(b) === 'package-lock.json'));
  for (const file of ordered) {
    const b = base(file);
    if (JSON_MANIFESTS[b]) {
      const was = jsonOf(before(file) || '') || {};
      const now = jsonOf(after(file) || '') || {};
      for (const key of JSON_MANIFESTS[b]) {
        const w = strMap(was[key]);
        const x = strMap(now[key]);
        for (const name of Object.keys(x)) if (w[name] !== x[name]) add({ name, from: w[name] || '', to: x[name], file });
      }
    } else if (b === 'package-lock.json' || b === 'npm-shrinkwrap.json') {
      const pk = (t) => {
        const j = jsonOf(t || '');
        return j && j.packages && typeof j.packages === 'object' ? j.packages : {};
      };
      const w = pk(before(file));
      const x = pk(after(file));
      for (const key of Object.keys(x)) {
        if (!key) continue;
        const to = x[key] && typeof x[key].version === 'string' ? x[key].version : '';
        const from = w[key] && typeof w[key].version === 'string' ? w[key].version : '';
        if (to && to !== from) add({ name: key.split('node_modules/').pop(), from, to, file });
      }
    }
  }
  for (const f of parsed || []) {
    const rule = TEXT.find(([re]) => re.test(base(f.file)));
    if (!rule) continue;
    for (const { text } of f.lines) {
      const hit = rule[1](text);
      if (hit) add({ name: hit[0], from: '', to: hit[1], file: f.file });
    }
  }
  return out;
}

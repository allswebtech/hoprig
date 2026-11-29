// What `hoprig check` and the Work gate read of a change, and the four rows that only read it (diffrows.mjs). Git is read
// through the one reader of Hoprig (src/gitread.mjs: no program of the folder's own settings starts); files are only
// read, never run; no model. Each row ends as passed, failed (with places) or not checked (with why).
//
// changeRows({ dir, tree, base, branch, run }) → [{ id, state, places?, note?, why? }]
//   dir: the folder git is read in; tree: the folder the files are read from (default dir); base: the commit the change
//   starts from; branch: given, the change is base...refs/heads/<branch> (a task's branch); not given, it is the working
//   tree against base, with the files git does not know yet.
import fs from 'node:fs';
import path from 'node:path';
import { redact } from '../assistant/secrets.mjs';
import { gitRead } from '../gitread.mjs';
import { capture } from '../setup/system.mjs';
import { copies, dependencies, leftovers, parseDiff, secrets } from './diffrows.mjs';

export const FILE_MAX = 300_000; // a file larger than this is not read for copies
export const FILES_MAX = 4000; // the project's text files read for copies
const NEW_MAX = 200; // files git does not know yet that are read as added
const JSON_MANIFEST = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|composer\.json)$/;
const MANIFEST = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|composer\.json|requirements[\w.-]*\.txt|pubspec\.yaml|go\.mod|Cargo\.toml|Gemfile|pyproject\.toml)$/;

// → the text, or null when the file is not text, is over `max` bytes or cannot be read; `miss` (when given) learns
// which of the three it was ('binary' is no fault: git's own diff skips binary files too).
const readText = (file, max = FILE_MAX, miss = null) => {
  try {
    if (fs.statSync(file).size > max) {
      if (miss) miss.why = 'big';
      return null;
    }
    const buf = fs.readFileSync(file);
    if (buf.subarray(0, 4096).includes(0)) {
      if (miss) miss.why = 'binary';
      return null;
    }
    return buf.toString('utf8');
  } catch {
    if (miss) miss.why = 'unreadable';
    return null;
  }
};

// git quotes a name with non-ASCII or control characters ("caf\303\251.js"): back to the real name.
const ESC = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };
const unquote = (s) => {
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
const lines = (s) => String(s || '').split('\n').filter(Boolean).map(unquote);

/**
 * The change: { parsed, names, before(file), after(file), files (the project's text files: { files: [{ file, text }],
 * total }), unread (new files not read: [names]), badManifests (manifests that did not parse) } or { why }.
 */
export async function changeOf({ dir, tree = dir, base, branch = null, run = capture }) {
  const range = branch ? `${base}...refs/heads/${branch}` : base;
  const d = await gitRead(dir, ['diff', '--unified=0', '--no-color', range, '--'], { run, timeout: 60_000 });
  if (!d.ok) return { why: 'the change could not be read with git' };
  const n = await gitRead(dir, ['diff', '--name-only', range, '--'], { run });
  if (!n.ok) return { why: 'the changed files could not be listed with git' };
  const parsed = parseDiff(d.stdout);
  const names = lines(n.stdout);
  const unread = [];
  if (!branch) {
    const u = await gitRead(dir, ['ls-files', '--others', '--exclude-standard'], { run });
    const fresh = u.ok ? lines(u.stdout) : [];
    unread.push(...fresh.slice(NEW_MAX));
    for (const f of fresh.slice(0, NEW_MAX)) {
      names.push(f);
      const miss = {};
      const text = readText(path.join(tree, f), FILE_MAX, miss);
      if (text === null && miss.why !== 'binary') unread.push(f);
      if (text !== null && text) parsed.push({ file: f, lines: text.replace(/\n$/, '').split('\n').map((t, i) => ({ n: i + 1, text: t })) });
    }
  }
  // The manifests, then and now, read before the rows ask for them (the rows are synchronous).
  const was = new Map();
  const now = new Map();
  const badManifests = [];
  for (const f of names.filter((x) => MANIFEST.test(x))) {
    const b = await gitRead(dir, ['show', `${base}:${f}`], { run });
    was.set(f, b.ok ? b.stdout : null);
    if (branch) {
      const a = await gitRead(dir, ['show', `refs/heads/${branch}:${f}`], { run });
      now.set(f, a.ok ? a.stdout : null);
    } else {
      const miss = {};
      const t = readText(path.join(tree, f), Infinity, miss);
      now.set(f, t);
      if (t === null && miss.why === 'unreadable' && fs.existsSync(path.join(tree, f))) badManifests.push(f);
    }
    if (JSON_MANIFEST.test(f)) {
      for (const t of [was.get(f), now.get(f)]) {
        if (!t) continue;
        try {
          JSON.parse(t);
        } catch {
          if (!badManifests.includes(f)) badManifests.push(f);
        }
      }
    }
  }
  return {
    parsed,
    names,
    unread,
    badManifests,
    before: (f) => was.get(f) ?? null,
    after: (f) => now.get(f) ?? null,
    // Read when the copies row asks: the project's own files, as git lists them (kept ones, and new ones not ignored).
    files: async () => {
      const l = await gitRead(tree, ['ls-files', '--cached', '--others', '--exclude-standard'], { run, timeout: 30_000 });
      if (!l.ok) return null;
      const all = lines(l.stdout);
      const out = [];
      for (const f of all.slice(0, FILES_MAX)) {
        const text = readText(path.join(tree, f));
        if (text !== null) out.push({ file: f, text });
      }
      return { files: out, total: all.length };
    },
  };
}

const place = (x) => `${x.file}:${x.line} ${x.what}`;
const no = (id, why) => ({ id, state: 'notchecked', why });
const row = (id, found, note = '') => (found.length ? { id, state: 'failed', places: found.map(place) } : { id, state: 'passed', ...(note ? { note } : {}) });

// A version that is an address with a user name or a token in it, or that looks like a secret, is never printed.
const hidden = (v) => /\/\/[^/@\s]+@/.test(v) || redact(v) !== v;
const versionWords = (d) => (hidden(d.to) || hidden(d.from) ? `${d.name} (an address, not shown)` : `${d.name} ${d.to}${d.from ? ` (was ${d.from})` : ''}`);
const unreadWhy = (c) => `${c.unread.length} new file${c.unread.length === 1 ? '' : 's'} not read (e.g. ${c.unread[0]})`;
/** A row that passed over files it did not read is not a pass. */
const unlessUnread = (r, c) => (r.state === 'passed' && c.unread.length ? no(r.id, unreadWhy(c)) : r);

/** The four rows that read the change. */
export async function changeRows(o) {
  const c = await changeOf(o);
  if (c.why) return ['leftovers', 'secrets', 'copies', 'dependencies'].map((id) => no(id, c.why));
  const out = [unlessUnread(row('leftovers', leftovers(c.parsed)), c), unlessUnread(row('secrets', secrets(c.parsed)), c)];
  let files = null;
  try {
    files = await c.files();
  } catch {
    files = null;
  }
  if (!files) out.push(no('copies', 'the project\'s files could not be listed'));
  else {
    out.push(row('copies', copies(c.parsed, files.files).map((x) => ({ file: x.file, line: x.line, what: `also in ${x.also}` })), files.total > FILES_MAX ? `read ${FILES_MAX} of ${files.total} files` : ''));
  }
  const deps = dependencies({ files: c.names, before: c.before, after: c.after, parsed: c.parsed });
  if (c.badManifests.length) out.push(no('dependencies', `${c.badManifests.slice(0, 3).join(', ')} could not be read`));
  else out.push(deps.length ? { id: 'dependencies', state: 'passed', note: `new or changed: ${deps.slice(0, 5).map(versionWords).join(', ')}${deps.length > 5 ? ` and ${deps.length - 5} more` : ''}` } : { id: 'dependencies', state: 'passed' });
  return out;
}

/** "Check: 9 passed, 1 failed (copies), 1 not checked (no box on this computer)": the line for a task's card. */
export function summary(rows) {
  const of = (s) => rows.filter((r) => r.state === s);
  const ok = of('passed');
  const bad = of('failed');
  const not = of('notchecked');
  const parts = [`${ok.length} passed`];
  if (bad.length) parts.push(`${bad.length} failed (${bad.map((r) => r.id).join(', ')})`);
  if (not.length) parts.push(`${not.length} not checked (${not.length === 1 ? not[0].why : not.map((r) => r.id).join(', ')})`);
  return `Check: ${parts.join(', ')}`.slice(0, 300);
}


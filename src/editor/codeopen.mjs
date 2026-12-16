// POST /api/local/code-open: the `code` command of a terminal Hoprig started (./codecmd.mjs) asks to open files and
// folders in the editor. Reached only from this computer with the key of the dashboard file (server.mjs localRoutes).
// Body { term (the terminal's id: HOPRIG_TERM_ID or tmux's TMUX_PANE), cwd, items: [{ path (absolute), line, col }] }.
// Every path is held to the editor's own rules (./paths.mjs: never Hoprig's own folders, a private folder, git's own,
// a sign-in file). The terminal is the owner's own, on this computer: as on his own page (./reach.mjs), any folder
// this user can open opens, as the terminal itself can read it. What passes goes to the page that shows the terminal and was typed into last
// (src/server/termpages.mjs) as { t: "open", opens: [{ dir, file?, line?, col?, also? }] }.
// The folder the editor opens a file on: the repository it is in, else the shell's folder when the file is in it,
// else the file's own folder (the first of these the editor may open).
// → { term: false } (not a terminal of this dashboard) | { page, refused: [{ i, why }], shown }.
import fs from 'node:fs';
import path from 'node:path';
import { diskRoots, within } from '../server/folders.mjs';
import { pageKey } from '../server/termpages.mjs';
import { fail, locate, resolveIn, rootOf } from './paths.mjs';
import { MAX_ITEMS } from './codecmd.mjs';

const TERM_RE = /^[\w%$@.:-]{1,100}$/;
const OUTSIDE = 'outside the folders Hoprig\'s editor may open (Settings → Security and sign-in → Folders Hoprig may open)';

/** The words for a path the editor does not open. */
export function whyNot(e) {
  const m = String((e && e.message) || '');
  if (e && e.status === 404) return 'there is no such file or folder';
  if (e && e.status === 403 && /not one the dashboard may show|leads out/.test(m)) return OUTSIDE;
  return m || 'it cannot be opened in the editor';
}

/** The nearest folder above `file` (inside `top`) that holds a .git: the repository's top, or null. */
function repoTop(file, top) {
  let at = path.dirname(file);
  while (within(at, top)) {
    if (fs.existsSync(path.join(at, '.git'))) return at;
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  return null;
}

const rel = (dir, abs) => path.relative(dir, abs).split(path.sep).join('/');

/** One path → { dir } (a folder), { dir, file, line, col } or throws the editor's refusal. */
export function planItem(item, cwd, roots) {
  const loc = locate(item.path, roots);
  const st = fs.statSync(loc.abs);
  if (st.isDirectory()) return { dir: rootOf(loc.abs, roots) };
  if (!st.isFile()) throw fail(400, 'only files and folders open in the editor');
  let here = null;
  try {
    here = typeof cwd === 'string' && path.isAbsolute(cwd) ? fs.realpathSync(cwd) : null;
  } catch {
    /* the shell's folder is gone */
  }
  const top = roots.filter((r) => within(loc.abs, r)).sort((a, b) => b.length - a.length)[0] || loc.root;
  const ways = [repoTop(loc.abs, top), here && within(loc.abs, here) && here !== loc.abs ? here : null, path.dirname(loc.abs)];
  let last = null;
  for (const d of ways) {
    if (!d) continue;
    try {
      const r = resolveIn(d, rel(d, loc.abs), roots);
      return { dir: r.root, file: r.rel, line: item.line, col: item.col };
    } catch (e) {
      last = e;
    }
  }
  throw last || fail(403, 'that path leads out of the opened folder');
}

/** Opens of one folder go together: its last file is the one shown, the others open as tabs before it. */
export function groupOpens(plans) {
  const out = [];
  for (const p of plans) {
    let g = out.find((x) => x.dir === p.dir);
    if (!g) out.push((g = { dir: p.dir, files: [] }));
    if (p.file) g.files.push({ file: p.file, line: p.line || 0, col: p.col || 0 });
  }
  return out.map((g) => {
    if (!g.files.length) return { dir: g.dir };
    const last = g.files[g.files.length - 1];
    return { dir: g.dir, ...last, ...(g.files.length > 1 ? { also: g.files.slice(0, -1) } : {}) };
  });
}

const cleanNum = (n) => (Number.isInteger(n) && n > 0 && n < 1e9 ? n : 0);

/** ctx: the server's (config, backend, readJson); pages: the server's termPages(). */
export function codeOpenFeature(ctx, { pages }) {
  const roots = () => diskRoots();
  async function open(b) {
    if (!b || typeof b.term !== 'string' || !TERM_RE.test(b.term)) throw fail(400, 'name the terminal');
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > MAX_ITEMS) throw fail(400, `send 1 to ${MAX_ITEMS} paths`);
    const items = b.items.map((x) => ({ path: x && typeof x.path === 'string' ? x.path : '', line: cleanNum(x && x.line), col: cleanNum(x && x.col) }));
    const list = await ctx.backend.list({ fresh: true });
    const t = list.find((x) => x.id === b.term);
    if (!t) return { term: false };
    const refused = [];
    const plans = [];
    const r = roots();
    items.forEach((x, i) => {
      try {
        plans.push(planItem(x, b.cwd, r));
      } catch (e) {
        refused.push({ i, why: whyNot(e) });
      }
    });
    if (!plans.length) return { page: true, refused, shown: 0 };
    const ws = pages.latest(pageKey(t));
    if (!ws) return { page: false, refused, shown: 0 };
    const opens = groupOpens(plans);
    if (!pages.send(ws, { t: 'open', opens })) return { page: false, refused, shown: 0 };
    return { page: true, refused, shown: plans.length };
  }
  return {
    name: 'code-open',
    localRoutes: [['POST', /^\/api\/local\/code-open$/, async (req) => open(await ctx.readJson(req))]],
  };
}

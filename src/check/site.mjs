// The two rows of `hoprig check` for a project that is a public website: the basics a search engine and an AI search
// read ("site"), and the weight of each page ("page weight"). Built-in: it reads the built pages (out, dist, build, …)
// or the running preview of this computer, and runs nothing of the project. No model.
//
// Whether a project is a public website is found from its files (a robots.txt or sitemap.xml, a site framework's
// config, a pages folder) and shown once for his yes (`hoprig check --confirm`, the yes kept like every yes for a
// project's words: src/ship/allow.mjs). Before his answer the site row is not checked and says so; after his no the
// project takes only the light rows.
//
//   site         per page: a title (60 characters at most), a description (160 at most), one h1, lang on <html>, a
//                canonical address, no noindex (on a staging address it is said, not counted), structured data
//                (JSON-LD) that parses, images with alt and with width and height, internal links that answer; for the
//                site: robots.txt and sitemap.xml answer; no llms.txt is said as advice, not counted
//   page weight  per page: bytes of HTML, scripts, styles and images against BOUNDS, and a script in the head that
//                blocks the first paint (no async, defer or module). Assets on another address are not counted.
import fs from 'node:fs';
import path from 'node:path';
import { isAllowed } from '../ship/allow.mjs';

/** Bytes per page (1 KB = 1,000 bytes). The design names 200 KB of script; the other three are this module's own bounds. */
export const BOUNDS = Object.freeze({ html: 100_000, script: 200_000, style: 100_000, image: 1_000_000 });
export const PAGES_MAX = 50; // pages read from a built folder
export const CRAWL_MAX = 20; // pages read over a preview address
const LINKS_MAX = 200; // internal links asked per run
const FILE_MAX = 2_000_000; // a built page larger than this is not read
const FETCH_MS = 8000;
const NOT_BUILT = 'no built pages and no running preview (build the site, or start it with Preview)';
export const BUILT = ['out', 'dist', 'build', '_site', 'public', path.join('.output', 'public')];
const SIGNS = [
  'next.config.js', 'next.config.mjs', 'next.config.ts', 'astro.config.mjs', 'astro.config.ts', 'astro.config.js', 'nuxt.config.ts',
  'nuxt.config.js', 'gatsby-config.js', 'gatsby-config.ts', 'docusaurus.config.js', 'docusaurus.config.ts', 'svelte.config.js',
  'hugo.toml', 'hugo.yaml', '_config.yml', 'eleventy.config.js', '.eleventy.js',
  'robots.txt', 'sitemap.xml', 'public/robots.txt', 'public/sitemap.xml', 'static/robots.txt', 'pages', 'src/pages',
];
const STAGING = /(^|[.-])(staging|stage|preview|dev|test|qa|uat)([.-]|$)|\.(vercel\.app|netlify\.app|pages\.dev)$/i;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const kb = (n) => Math.ceil(n / 1000);

/** → { public, from }: the first file that says the project is a website, or none. */
export function looksPublic(dir) {
  const from = SIGNS.find((f) => fs.existsSync(path.join(dir, f)));
  return { public: !!from, from: from || null };
}

/** His answer for the project at `dir`: 'yes', 'no' or null (not asked yet). */
export function siteChoice(dir, cfg) {
  let real;
  try {
    real = fs.realpathSync(dir);
  } catch {
    return null;
  }
  if (isAllowed(real, 'site', { public: true }, cfg)) return 'yes';
  if (isAllowed(real, 'site', { public: false }, cfg)) return 'no';
  return null;
}

/** The folder of built pages: the first of BUILT with an index.html, or null. */
export function builtFolder(dir) {
  for (const b of BUILT) if (fs.existsSync(path.join(dir, b, 'index.html'))) return path.join(dir, b);
  return null;
}

/** The address of this folder's running preview, from what Hoprig keeps about previews (src/preview/store.mjs). */
export function previewAddress(dir, { records } = {}) {
  let real;
  try {
    real = fs.realpathSync(dir);
  } catch {
    return null;
  }
  let list = [];
  try {
    list = records();
  } catch {
    return null;
  }
  const r = list.find((x) => x && x.dir === real && x.state === 'running' && Number.isInteger(x.port) && x.port > 0 && x.port < 65536);
  return r ? `http://127.0.0.1:${r.port}/` : null;
}

// --- reading a page ---------------------------------------------------------------------------------------------

const attrsOf = (s) => {
  const out = {};
  for (const m of s.matchAll(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
};
const textOf = (s) => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

/** The parts of a page this module reads. */
export function readPage(html) {
  // An end tag may carry spaces or words before its ">" (a browser ends a script at "</script >" and at
  // "</script foo>" too: code scan alerts 158 and 177), never at "</scripts>" or "</script-x>".
  const ld = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi)].filter((m) => /application\/ld\+json/i.test(m[1])).map((m) => m[2]);
  let inline = 0;
  // Comments go in the same pass as scripts and styles, as a browser reads them: a "<!--" inside a script is
  // script text, and a comment never closed runs to the end of the page (code scan alert 187).
  const bare = html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b([^>]*)>([\s\S]*?)<\/\1(?=[\s/>])[^>]*>/gi, (all, tag, a, body) => {
    if (!tag) return '';
    if (!/application\/ld\+json/i.test(a)) inline += Buffer.byteLength(body);
    return `<${tag}${a}></${tag}>`;
  });
  const tags = (name, part = bare) => [...part.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))].map((m) => attrsOf(m[1]));
  const end = bare.search(/<\/head>|<body\b/i);
  const head = end < 0 ? bare : bare.slice(0, end);
  const metas = tags('meta');
  const meta = (n) => metas.find((m) => (m.name || '').toLowerCase() === n);
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(bare);
  return {
    title: title ? textOf(title[1]) : null,
    description: meta('description') ? (meta('description').content || '').trim() : null,
    robots: meta('robots') ? meta('robots').content || '' : '',
    lang: (tags('html')[0] || {}).lang || '',
    canonical: (tags('link').find((l) => /(^|\s)canonical(\s|$)/i.test(l.rel || '')) || {}).href || '',
    h1: (bare.match(/<h1\b/gi) || []).length,
    ld,
    images: tags('img'),
    links: tags('a').map((a) => a.href).filter((h) => typeof h === 'string' && h),
    scripts: tags('script').filter((s) => s.src),
    blocking: tags('script', head).filter((s) => s.src && !('async' in s) && !('defer' in s) && (s.type || '').toLowerCase() !== 'module').map((s) => s.src),
    styles: tags('link').filter((l) => /(^|\s)stylesheet(\s|$)/i.test(l.rel || '') && l.href).map((l) => l.href),
    inline,
  };
}

/** A link of the page that stays on the site: its path (no query, no fragment), or null. */
export function internal(href, base) {
  if (/^(#|mailto:|tel:|javascript:|data:)/i.test(href)) return null;
  let u;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (u.origin !== new URL(base).origin) return null;
  try {
    return decodeURI(u.pathname);
  } catch {
    return u.pathname; // a broken %-escape: asked as written
  }
}

const hostOf = (a) => {
  try {
    return new URL(a).hostname;
  } catch {
    return '';
  }
};

/**
 * The search-basics faults of one page. o: { page (its name in a line), address (where it was read; a loopback one does not
 * name the site), headers (of its answer), exists (path → whether an internal link answers), base (to resolve links) }.
 * → { faults, notes, parts }
 */
export function pageFaults(html, { page, address = '', headers = {}, exists = () => true, base = 'http://site.invalid/' } = {}) {
  const p = readPage(html);
  const faults = [];
  const notes = [];
  const f = (t) => faults.push(`${page}: ${t}`);
  if (!p.title) f('no title');
  else if (p.title.length > 60) f(`title is ${p.title.length} characters (60 at most)`);
  if (!p.description) f('no description');
  else if (p.description.length > 160) f(`description is ${p.description.length} characters (160 at most)`);
  if (p.h1 !== 1) f(p.h1 ? `${p.h1} h1 headings (one)` : 'no h1');
  if (!p.lang) f('no lang on <html>');
  if (!p.canonical) f('no canonical address');
  if (/noindex/i.test(`${p.robots} ${headers['x-robots-tag'] || ''}`)) {
    const named = LOOPBACK.has(hostOf(address)) ? '' : hostOf(address);
    const host = named || hostOf(p.canonical);
    if (host && STAGING.test(host)) notes.push(`${page}: noindex on a staging address (said, not counted)`);
    else f('noindex on an address that is not a staging one');
  }
  for (const j of p.ld) {
    try {
      JSON.parse(j);
    } catch {
      f('structured data that does not parse');
      break;
    }
  }
  for (const i of p.images) {
    const name = String(i.src || '(no src)').slice(0, 80);
    if (!('alt' in i)) f(`image ${name} has no alt`);
    if (!i.width || !i.height) f(`image ${name} has no width and height`);
  }
  for (const href of new Set(p.links)) {
    const at = internal(href, base);
    if (at !== null && !exists(at)) f(`link ${href.slice(0, 80)} does not answer`);
  }
  return { faults, notes, parts: p };
}

/** The weight faults of one page: sizes(url) → bytes or null (not counted). */
export function weightFaults(parts, htmlBytes, { page, size = () => null }) {
  const sum = (list) => list.reduce((n, u) => n + (size(u) || 0), 0);
  const got = { html: htmlBytes, script: sum(parts.scripts.map((s) => s.src)) + parts.inline, style: sum(parts.styles), image: sum(parts.images.map((i) => i.src).filter(Boolean)) };
  const words = { html: 'HTML', script: 'scripts', style: 'styles', image: 'images' };
  const out = [];
  for (const k of Object.keys(BOUNDS)) if (got[k] > BOUNDS[k]) out.push(`${page}: ${words[k]} ${kb(got[k])} KB (${kb(BOUNDS[k])} KB at most)`);
  for (const s of parts.blocking) out.push(`${page}: render-blocking script ${String(s).slice(0, 80)}`);
  return out;
}

// --- where the pages come from ----------------------------------------------------------------------------------

/** A folder of built pages. */
function folderSource(out) {
  const pages = [];
  const walk = (d, rel) => {
    let names = [];
    try {
      names = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const e of names) {
      if (pages.length >= PAGES_MAX) return;
      if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) walk(path.join(d, e.name), path.posix.join(rel, e.name));
      else if (e.isFile() && e.name.endsWith('.html') && !/^(404|500)\.html$/.test(e.name)) pages.push(path.posix.join(rel, e.name));
    }
  };
  walk(out, '');
  const fileOf = (p) => path.join(out, ...p.split('/').filter((x) => x && x !== '..'));
  const found = (p) => {
    const f = fileOf(p);
    for (const c of [f, `${f}.html`, path.join(f, 'index.html')]) {
      try {
        if (fs.statSync(c).isFile()) return c;
      } catch { /* the next */ }
    }
    return null;
  };
  return {
    async pages() {
      return pages.map((p) => {
        let html = null;
        try {
          if (fs.statSync(path.join(out, p)).size <= FILE_MAX) html = fs.readFileSync(path.join(out, p), 'utf8');
        } catch { /* not read */ }
        return { page: p, html, base: `http://site.invalid/${p}` };
      }).filter((x) => x.html !== null);
    },
    async exists(p) {
      return !!found(p);
    },
    async size(p) {
      const f = found(p);
      return f ? fs.statSync(f).size : null;
    },
  };
}

/** A running preview on this computer, read over its address: the start page and the pages it links to. */
function addressSource(address, fetchImpl = fetch) {
  const origin = new URL(address).origin;
  const answers = new Map();
  const get = async (p) => {
    if (answers.has(p)) return answers.get(p);
    let a;
    try {
      const res = await fetchImpl(origin + encodeURI(p), { redirect: 'manual', signal: AbortSignal.timeout(FETCH_MS) });
      const buf = Buffer.from(await res.arrayBuffer());
      a = { status: res.status, type: res.headers.get('content-type') || '', robots: res.headers.get('x-robots-tag') || '', buf };
    } catch {
      a = { status: 0, type: '', robots: '', buf: Buffer.alloc(0) };
    }
    answers.set(p, a);
    return a;
  };
  const ok = (a) => a.status >= 200 && a.status < 400;
  return {
    async pages() {
      const out = [];
      const queue = [new URL(address).pathname || '/'];
      const seen = new Set(queue);
      while (queue.length && out.length < CRAWL_MAX) {
        const p = queue.shift();
        const a = await get(p);
        if (!ok(a) || a.status >= 300 || !/html/i.test(a.type)) continue;
        const html = a.buf.toString('utf8');
        const base = origin + encodeURI(p);
        out.push({ page: p, html, base, headers: { 'x-robots-tag': a.robots } });
        for (const href of readPage(html).links) {
          const at = internal(href, base);
          if (at !== null && !seen.has(at) && seen.size < LINKS_MAX) {
            seen.add(at);
            queue.push(at);
          }
        }
      }
      return out;
    },
    async exists(p) {
      return ok(await get(p));
    },
    async size(p) {
      const a = await get(p);
      return ok(a) ? a.buf.length : null;
    },
  };
}

// --- the rows -----------------------------------------------------------------------------------------------------

const no = (id, why) => ({ id, state: 'notchecked', why });
const row = (id, places, note) => (places.length ? { id, state: 'failed', places } : { id, state: 'passed', ...(note ? { note } : {}) });

/**
 * The site rows of the project at `dir`. o: { address (a running preview of this computer), choice (dir → 'yes' | 'no'
 * | null; default his kept answer), fetchImpl }. → [] for a project that is not a public website.
 */
export async function siteRows({ dir, address = null, choice = siteChoice, fetchImpl } = {}) {
  const said = choice(dir);
  if (said === 'no') return [];
  if (said !== 'yes') {
    const l = looksPublic(dir);
    return l.public ? [no('site', `this looks like a public website (${l.from}); say once whether it is: hoprig check --confirm`)] : [];
  }
  let src;
  let named = '';
  if (address) {
    let u = null;
    try {
      u = new URL(address);
    } catch { /* below */ }
    if (!u || u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return ['site', 'page weight'].map((id) => no(id, 'only a preview on this computer is read'));
    src = addressSource(u.href, fetchImpl);
    named = u.href;
  } else {
    const out = builtFolder(dir);
    if (!out) return ['site', 'page weight'].map((id) => no(id, NOT_BUILT));
    src = folderSource(out);
  }
  const pages = await src.pages();
  if (!pages.length) return ['site', 'page weight'].map((id) => no(id, address ? 'the preview gave no page' : NOT_BUILT));
  const basics = [];
  const notes = [];
  const weight = [];
  for (const exact of ['/robots.txt', '/sitemap.xml']) if (!(await src.exists(exact))) basics.push(`${exact.slice(1)} not found`);
  if (!(await src.exists('/llms.txt'))) notes.push('no llms.txt (advice)');
  let asked = 0;
  for (const pg of pages) {
    // Links are asked before the page is judged, so the judgement stays a plain function.
    const linkOk = new Map();
    for (const href of new Set(readPage(pg.html).links)) {
      const at = internal(href, pg.base);
      if (at === null || linkOk.has(at) || asked >= LINKS_MAX) continue;
      asked++;
      linkOk.set(at, await src.exists(at));
    }
    const r = pageFaults(pg.html, { page: pg.page, address: named, headers: pg.headers || {}, base: pg.base, exists: (at) => linkOk.get(at) !== false });
    basics.push(...r.faults);
    notes.push(...r.notes);
    const sizes = new Map();
    const assets = [...r.parts.scripts.map((s) => s.src), ...r.parts.styles, ...r.parts.images.map((i) => i.src).filter(Boolean)];
    for (const a of new Set(assets)) {
      const at = internal(a, pg.base);
      sizes.set(a, at === null ? null : await src.size(at));
    }
    weight.push(...weightFaults(r.parts, Buffer.byteLength(pg.html), { page: pg.page, size: (u) => sizes.get(u) }));
  }
  const read = `${pages.length} page${pages.length === 1 ? '' : 's'} read`;
  return [row('site', basics, [read, ...notes].join('; ')), row('page weight', weight, read)];
}

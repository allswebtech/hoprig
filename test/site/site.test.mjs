// hoprig.com: a Next.js app in site/, exported to plain files; site/scripts/after-build.mjs adds the Markdown twins,
// llms.txt and the other files Next does not make, and every page's content security policy. What it promises:
//  - from the content layer alone (site/lib, no install needed, so the product's own test job checks it too): every
//    address of today, llms.txt and the README name every use case, the tools page names every command the CLI knows,
//    raw HTML in a doc cannot put code into a page, copy buttons copy only what can be run as it stands, the licence
//    is Apache-2.0 (never MIT for Hoprig), and no file holds a home path, an e-mail address or this computer's names;
//  - from the Next build (when site/node_modules is installed; site.yml installs it): every internal link and anchor
//    leads somewhere, every page is built in the frame with its schema.org data, title, description and policy, the
//    docs pages show the docs' own text, nothing is asked of another origin, and nothing of a paid version shows.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

const { SITE, describe } = await import('../../site/lib/sources.mjs');
const { loadPages } = await import('../../site/lib/pages.mjs');
const { siteFiles } = await import('../../site/scripts/after-build.mjs');
// Every page, and every file the step after the build writes (twins, llms.txt, sitemap, robots, CNAME, the skill).
const { pages, files: written } = await siteFiles(root);
const readWritten = (f) => {
  assert.ok(written.has(f), `the build writes ${f}`);
  return String(written.get(f));
};
const pageOf = (url) => pages.find((p) => p.url === url);

// ---------- the Next build: needs site/node_modules (site.yml installs it; the product's own test job does not) ----------

const nextBin = path.join(root, 'site/node_modules/next/dist/bin/next');
const needsBuild = fs.existsSync(nextBin) ? false : 'site/node_modules is not installed (npm ci --ignore-scripts in site/ installs it)';
let nextOut = null;
async function nextBuild() {
  if (nextOut) return nextOut;
  // The site's own build (site/scripts/build.mjs, what npm run build runs), every step of it: site/public/ is
  // git-ignored, so a fresh clone has none until the build's first step makes it. Next builds only into a folder inside
  // the app's own folder: one of the test's own, removed afterwards.
  const { buildSite } = await import('../../site/scripts/build.mjs');
  // The stars: the kept number (site/content/index.md), so a build in a test never asks the network.
  nextOut = await buildSite({ root, dist: `.test-out-${process.pid}`, quiet: true, stars: null });
  return nextOut;
}
// Removed once, after the whole file (a hook added inside a test would run when that test ends).
test.after(() => { if (nextOut) fs.rmSync(nextOut, { recursive: true, force: true }); });

const builtFiles = (out) => fs.readdirSync(out, { recursive: true }).map((f) => String(f).split(path.sep).join('/')).filter((f) => fs.statSync(path.join(out, f)).isFile());
const fileOfUrl = (url) => (url === '/' ? 'index.html' : url === '/404.html' ? '404.html' : `${url.slice(1)}index.html`);
const unescape = (s) => s.replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// Next repeats each page's HTML as data inside it (its flight data): "<" and ">" there are < and >.
const unflight = (s) => s.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&').replace(/\\"/g, '"');

/** What a home path, an e-mail address or a private word in a file is called, if the file holds one. */
const generic = new Set(['runner', 'root', 'user', 'node', 'ubuntu', 'admin', 'build', 'test', 'dev', 'app', 'vscode', 'codespace', 'localhost']);
const me = os.userInfo();
// What this checks: this computer's user name, host name and home folder (on CI those are the runner's, so it proves
// little there), and the words a maintainer hands in through SITE_PRIVATE_WORDS (comma-separated). The owner's own
// list of private words is checked before a release outside this repository, since that list cannot be public.
const privateWords = [me.username, os.hostname().split('.')[0], ...(process.env.SITE_PRIVATE_WORDS || '').split(',')]
  .map((w) => w.trim()).filter((w) => w.length >= 3 && !generic.has(w.toLowerCase()));
function privateIn(name, body) {
  const found = [];
  if (body.includes(me.homedir)) found.push(`${name}: this computer's home folder`);
  // `box`: /home/box is the box's own fixed home (docs/BOX.md), a path that names no person.
  for (const m of body.matchAll(/(?:\/home\/|\/Users\/|[A-Z]:\\Users\\)([A-Za-z][\w.-]*)/g)) if (!['you', 'me', 'name', 'user', 'alex', 'box'].includes(m[1])) found.push(`${name}: a home path (${m[0]})`);
  for (const m of body.matchAll(/\b[\w.+-]+@([\w-]+\.)+[a-z]{2,}\b/gi)) {
    if (/^git@/.test(m[0]) || /@([\w-]+\.)*(example\.(com|org|net)|example|invalid|test)$/i.test(m[0]) || /@\d+\.\d+\.\d+/.test(m[0])) continue;
    found.push(`${name}: an e-mail address (${m[0]})`);
  }
  for (const w of privateWords) if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(body)) found.push(`${name}: a private name`);
  return found;
}

// ---------- the pages and the files beside them, from the content layer: no build needed ----------


test('a page\'s description skips a leading note blockquote and uses the first real paragraph', () => {
  const md = '# A page\n\n> **A note at the top.** It is a callout, not the summary of the page, so it is not the description.\n\nThis first real paragraph is what a search result should show, and what the description is made from.\n';
  const d = describe(md);
  assert.doesNotMatch(d, /^>|note at the top/, 'the blockquote is not the description');
  assert.match(d, /^This first real paragraph/);
});

test('the site has the pages SITE.md names, and the files beside them', () => {
  for (const url of ['/', '/use-cases/', '/docs/', '/docs/install/', '/skill/', '/tools/', '/compare/', '/changelog/', '/404.html']) assert.ok(pageOf(url), `no page ${url}`);
  assert.equal(pages.filter((p) => p.kind === 'compare').length, 4, 'four comparison pages');
  assert.equal(pages.filter((p) => p.kind === 'usecase').length, 23, 'twenty-three use cases');
  assert.ok(pages.filter((p) => p.kind === 'doc').length >= fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).length, 'every docs/*.md is a page');
  for (const f of ['llms.txt', 'llms-full.txt', 'sitemap.xml', 'robots.txt', 'CNAME', '.nojekyll', 'skill/SKILL.md']) assert.ok(written.has(f), `no ${f}`);
  assert.equal(SITE, 'https://www.hoprig.com', 'the site\'s one address has www (GitHub Pages sends the address without www to it)');
  assert.equal(readWritten('CNAME').trim(), 'www.hoprig.com');
  assert.match(readWritten('robots.txt'), /^User-agent: \*\nAllow: \//);
  assert.match(readWritten('robots.txt'), /User-agent: ClaudeBot\nAllow: \//);
  assert.ok(readWritten('robots.txt').includes(`Sitemap: ${SITE}/sitemap.xml`));
});

test('a line that is an HTML comment is a note for the editor: no page shows it as text', () => {
  for (const p of pages) assert.doesNotMatch(p.body, /&lt;!--/, p.url);
});

test('only a line that is one HTML comment is a note: words between two comments on a line are not hidden', async () => {
  const { renderMarkdown } = await import('../../site/lib/markdown.mjs');
  assert.match(renderMarkdown('<!-- a --> words <!-- b -->').html, /words/);
  assert.equal(renderMarkdown('<!-- a note -->').html, '');
  assert.equal(renderMarkdown('  <!-- a note -- with dashes -->  ').html, '');
  assert.equal(renderMarkdown('<!-- a --> <!-- b -->').html, '', 'a line of notes only is still a note');
});

test('raw HTML in a doc keeps only the README\'s tags: a script or an onerror builds to text, not markup', async () => {
  // A copy of the repository whose docs hold one more file, with what a careless or hostile change could bring.
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'site-evil-'));
  try {
    for (const e of fs.readdirSync(root)) if (!['docs', 'site', 'node_modules', '.git'].includes(e)) fs.symlinkSync(path.join(root, e), path.join(fake, e));
    fs.mkdirSync(path.join(fake, 'docs'));
    for (const e of fs.readdirSync(path.join(root, 'docs'))) fs.symlinkSync(path.join(root, 'docs', e), path.join(fake, 'docs', e));
    fs.mkdirSync(path.join(fake, 'site'));
    fs.symlinkSync(path.join(root, 'site/content'), path.join(fake, 'site/content'));
    fs.writeFileSync(path.join(fake, 'docs', 'EVIL.md'), [
      '# Evil', '',
      '<p align="center"><img src="x.png" onerror="alert(1)" alt="x"><script>alert(2)</script></p>', '',
      '<div><iframe src="https://example.com"></iframe><a href="javascript:alert(3)">x</a></div>', '',
      '<p><a href="/docs/" onclick="alert(4)" style="color:red">ok</a></p>', '',
      'A [link](https://en.wikipedia.org/wiki/Tmux_(software)) with parentheses.', '',
    ].join('\n'));
    const evil = (await loadPages(fake)).find((p) => p.url === '/docs/evil/');
    assert.ok(evil, 'the new doc is a page');
    const main = evil.body;
    assert.doesNotMatch(main, /<script|<iframe|\son[a-z]+=|javascript:|\sstyle=/i);
    assert.match(main, /&lt;script&gt;alert\(2\)&lt;\/script&gt;/, 'the script tag is shown as text');
    assert.match(main, /<img src="\/docs\/evil\/x\.png" alt="x"|<img src="[^"]*x\.png" alt="x"/, 'the image stays, without its onerror');
    assert.match(main, /<a href="\/docs\/">ok<\/a>/, 'an allowed link stays, without its handler and style');
    assert.match(main, /<a href="https:\/\/en\.wikipedia\.org\/wiki\/Tmux_\(software\)">link<\/a> with parentheses/);
    // The page shows the body as the content layer made it: the Next page puts it in as it stands.
    assert.match(fs.readFileSync(path.join(root, 'site/app/(site)/Content.tsx'), 'utf8'), /dangerouslySetInnerHTML=\{\{ __html: sized\(html\) \}\}/);
  } finally {
    fs.rmSync(fake, { recursive: true, force: true });
  }
});

test('copy buttons only on one command or a sequence to run as it stands: never a placeholder, never alternatives', async () => {
  const copyable = (url) => [...pageOf(url).body.matchAll(/<pre data-copyable><code[^>]*>([\s\S]*?)<\/code><\/pre>/g)].map((m) => unescape(m[1]));
  const lines = (block) => block.split('\n').map((l) => l.replace(/(^|\s+)#(\s.*)?$/, '')).filter((l) => l.trim());
  for (const p of pages) {
    const ownDocs = p.kind === 'doc' || p.kind === 'tools';
    for (const block of copyable(p.url)) {
      assert.doesNotMatch(block, /<[^<>\s][^<>]*>/, `${p.url}: a block with a placeholder has a copy button`);
      if (ownDocs) assert.equal(lines(block).length, 1, `${p.url}: a block of several lines from the product's docs has a copy button: ${block}`);
    }
  }
  assert.deepEqual(copyable('/use-cases/production-ready/'), [], 'hop skills add <id> is not copied');
  assert.ok(copyable('/docs/install/').every((b) => lines(b).length === 1), 'the install page copies single commands only');
  // Seen 20 Nov 2026: the curl block had Copy and the PowerShell block under it had none.
  assert.ok(copyable('/docs/install/').some((b) => /^irm https:\/\/\S+\/install\.ps1 \| iex$/.test(b.trim())), 'the Windows install line is copied like the curl one');
  const { renderMarkdown } = await import('../../site/lib/markdown.mjs');
  assert.match(renderMarkdown('```pwsh\nhoprig doctor\n```').html, /<pre data-copyable>/);
  assert.doesNotMatch(renderMarkdown('```powershell\nhoprig get <name>\n```').html, /data-copyable/, 'a placeholder is never copied, in PowerShell too');
  assert.equal(copyable('/use-cases/two-computers-one-workspace/').length, 1, 'only the first computer\'s commands are copied');
  assert.doesNotMatch(copyable('/use-cases/two-computers-one-workspace/')[0], /restore/);
});

test('llms.txt and the README list every use case, and the sitemap every page', () => {
  const llms = readWritten('llms.txt');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const sitemap = readWritten('sitemap.xml');
  const cases = fs.readdirSync(path.join(root, 'site/content/use-cases')).filter((f) => f.endsWith('.md') && f !== 'index.md');
  assert.equal(cases.length, 23);
  for (const c of cases) {
    assert.ok(llms.includes(`${SITE}/use-cases/${c.replace(/\.md$/, '')}.md`), `llms.txt does not list ${c}`);
    assert.ok(readme.includes(`(${SITE}/use-cases/${c.replace(/\.md$/, '')}/)`), `the README's "Who it is for" does not list ${c}`);
  }
  for (const p of pages.filter((x) => x.url !== '/404.html')) assert.ok(sitemap.includes(`<loc>${SITE}${p.url}</loc>`), `the sitemap lacks ${p.url}`);
  assert.ok(readWritten('llms-full.txt').length > llms.length * 5, 'llms-full.txt holds the pages themselves');
});

test('the site\'s own words name the lowest Node.js as 24.13.1 or newer', () => {
  // The lowest supported Node.js is 24.13.1; the content's own words are another file's (site/content, docs, README).
  assert.match(readWritten('llms.txt'), /Needs Node\.js 24\.13\.1 or newer/);
  assert.doesNotMatch(readWritten('llms.txt'), /Node\.js 22/);
  for (const f of siteSources().filter((x) => !x.startsWith('site/content/'))) assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /Node(\.js)? 22 or newer/, f);
});

test('llms.txt says what Hoprig does not do', () => {
  const part = /^## What it does not do\n\n((?:- .*\n)+)/m.exec(readWritten('llms.txt'));
  assert.ok(part, 'llms.txt has a "What it does not do" list');
  for (const word of [/no cloud/i, /does not replace the coding tools/i, /OpenCode never runs on a Claude subscription/, /Auto mode is Claude Code's only/, /Codex is not offered/, /macOS/, /Windows is new/, /stand-ins/, /One dashboard password and no user accounts or roles/, /Remote Control does not work/, /No triggers from outside/]) {
    assert.match(part[1], word);
  }
});

test('the tools page\'s JSON table: each row is a usage line with what it gives, never a comment\'s prose', async () => {
  // Seen 22 Nov 2026 at 390 px: the row "hoprig move-to-user ..." said "What it gives: —" (its usage text puts the words
  // on the lines under it), and a row "hoprig version }; proc: its identity ..." was a header comment's prose that
  // starts with the word "version".
  const { jsonCommands } = await import('../../site/lib/reference.mjs');
  const rows = jsonCommands(root);
  assert.ok(rows.length >= 20, 'the commands that answer in JSON are found');
  for (const r of rows) {
    assert.match(r.usage, /^hoprig [a-z][a-z-]*(?: (?:[a-z][a-z-]*|[[<(-]\S*|\||NAME\]*|[A-Z]+\]*|[^\s;`{}]+))*$/, `${r.usage}: a usage line`);
    assert.doesNotMatch(r.usage, /[;`{}]|\.\s/, `${r.usage}: no prose in the command`);
    assert.ok(r.text.length > 10, `${r.usage}: says what it gives`);
  }
  const move = rows.find((r) => r.usage.startsWith('hoprig move-to-user '));
  assert.match(move?.text || '', /^move Hoprig from root to an ordinary user/);
});

test('the tools page\'s JSON table never shows a note for the code\'s readers', async () => {
  // A header comment's usage line said "= hoprig get (getproject.mjs)": a shorthand and a source file's name, which a
  // visitor cannot read. The row says the command's own line in hoprig help instead.
  const { jsonCommands } = await import('../../site/lib/reference.mjs');
  const rows = jsonCommands(root);
  for (const r of rows) assert.doesNotMatch(r.text, /^=|\b[\w-]+\.mjs\b/, `${r.usage}: plain words, no shorthand or file name`);
  const clone = rows.find((r) => r.usage.startsWith('hoprig project clone '));
  assert.match(clone?.text || '', /^get an existing project/);
});

test('the tools page lists every command in the order of hoprig help, so "the same" and "as above" point at the right line', async () => {
  // The rows were grouped by the switch's order: "hoprig get: the same, short" came under "hoprig pc status", and
  // "hoprig opencode: -c, --resume ID ... as above" had no row above it that names them.
  const { toolsPage } = await import('../../site/lib/reference.mjs');
  const { markdown } = await toolsPage(root);
  const every = markdown.split('## Every command')[1].split('###')[0];
  const rows = every.split('\n').filter((l) => l.startsWith('| `hoprig'));
  const at = (re) => rows.findIndex((l) => re.test(l));
  assert.equal(at(/^\| `hoprig get /), at(/^\| `hoprig project clone /) + 1, 'hoprig get comes right under hoprig project clone');
  const opencode = at(/^\| `hoprig opencode /);
  const resume = at(/^\| `hoprig <profile> \[args\]` \|.*--resume ID/);
  assert.ok(resume !== -1 && resume < opencode, 'the -c and --resume ID examples stand above hoprig opencode');
});

test('the tools page lists every command the CLI knows, and Tia\'s tools', async () => {
  // Read here from bin/hoprig.mjs on its own, not through the content layer, so a mistake there cannot hide itself.
  const bin = fs.readFileSync(path.join(root, 'bin/hoprig.mjs'), 'utf8');
  const commands = [...bin.slice(bin.indexOf('async function main(')).matchAll(/^\s*case '([a-z][a-z-]*)':/gm)].map((m) => m[1]);
  assert.ok(commands.length > 20, 'the switch in bin/hoprig.mjs was found');
  // A code word with a hyphen is wrapped in a span in a table cell (kept whole on a phone): the text is what is read.
  const page = pageOf('/tools/').body.replace(/<\/?span[^>]*>/g, '');
  for (const c of commands) assert.ok(page.includes(`<code>hoprig ${c}`), `the tools page lacks hoprig ${c}`);
  for (const c of ['doctor', 'pc status', 'workspace status', 'profiles']) assert.match(page, new RegExp(`<code>hoprig ${c}[^<]*--json`), `--json of hoprig ${c}`);
  const { TOOLS } = await import('../../src/assistant/tools.mjs');
  for (const t of TOOLS) assert.ok(page.includes(`<code>${t.name}</code>`), `the tools page lacks Tia's tool ${t.name}`);
});

const LICENCE = 'https://github.com/allswebtech/hoprig/blob/main/LICENSE';
test('the licence is Apache-2.0 in the answer to "Is Hoprig free?" and in llms.txt, and links to the licence', () => {
  assert.ok(pageOf('/').body.includes(`open source under the <a href="${LICENCE}">Apache License 2.0</a>`), 'the answer to "Is Hoprig free?"');
  assert.ok(readWritten('llms.txt').includes(`- Licence: open source (Apache-2.0): ${LICENCE}`), 'llms.txt');
});

// The Happy page names Happy's own licence, as a bullet of its facts and in the licence row, where Hoprig's cell says
// Apache-2.0. Versions up to 0.2.1 were MIT; the site speaks of the current one.
const HAPPY_MIT = [
  'MIT licence, and about',
  '| Licence | Open source (Apache-2.0) | Open source (MIT) |',
  '<tr><th scope="row">Licence</th><td data-label="Hoprig">Open source (Apache-2.0)</td><td data-label="Happy">Open source (MIT)</td></tr>',
];
const saysMit = (body) => /\bMIT\b/.test(HAPPY_MIT.reduce((b, ok) => b.split(ok).join(''), unflight(body)));

test('no page says Hoprig is under MIT: only Happy\'s licence is MIT, on its comparison page', () => {
  for (const p of pages) assert.ok(!saysMit(p.body), p.url);
  for (const [f, body] of written) assert.ok(!saysMit(String(body)), f);
  assert.ok(pageOf('/compare/happy/').body.includes(HAPPY_MIT[2]), 'the licence row of the Happy page');
  for (const f of fs.readdirSync(path.join(root, 'site'), { recursive: true }).map(String)) {
    const full = path.join(root, 'site', f);
    // Build output, installed tools and the licence check's allow-list (which names the licence on purpose) are not
    // the site's words.
    if (f.split(path.sep).some((part, n) => ['node_modules', 'dist', '.next', 'out', '.measure'].includes(part) || (n === 0 && (part === 'public' || part.startsWith('.test-out-')))) || !fs.statSync(full).isFile() || f.endsWith('package-lock.json') || f === path.join('scripts', 'licences.mjs') || /\.(webp|avif|png|ico)$/.test(f)) continue; // pictures are bytes, not words
    assert.ok(!saysMit(fs.readFileSync(full, 'utf8')), `site/${f}`);
  }
});

// The site's own source: the content layer, the scripts, the Next app and the design system, and the content.
const siteSources = () => ['site/next.config.mjs', 'site/package.json', ...['lib', 'scripts', 'app', 'design', 'content'].flatMap((d) => fs.readdirSync(path.join(root, 'site', d), { recursive: true }).map((f) => `site/${d}/${String(f).split(path.sep).join('/')}`))]
  .filter((f) => /\.(mjs|mts|ts|tsx|css|md|json)$/.test(f) && fs.statSync(path.join(root, f)).isFile());

test('no file of the site holds a home path, an e-mail address, this computer\'s user, host or home folder, or a word a maintainer lists', () => {
  const found = [];
  for (const f of siteSources()) found.push(...privateIn(f, fs.readFileSync(path.join(root, f), 'utf8')));
  for (const [f, body] of written) found.push(...privateIn(f, String(body)));
  assert.deepEqual(found, []);
});

// ---------- the built pages: every link leads somewhere, every page is described for search (needs the build) ----------

/** The file a site address is served from, as GitHub Pages does it (a folder serves its index.html). */
function target(out, address) {
  const p = decodeURIComponent(address.split(/[?#]/)[0]);
  const full = path.join(out, p);
  if (p.endsWith('/')) return fs.existsSync(path.join(full, 'index.html')) ? path.join(full, 'index.html') : null;
  if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  return fs.existsSync(path.join(full, 'index.html')) ? path.join(full, 'index.html') : null;
}
const ids = new Map();
const idsOf = (file) => {
  if (!ids.has(file)) ids.set(file, new Set([...fs.readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))));
  return ids.get(file);
};

test('the test builds the site as npm run build does: every file of the build\'s first step is in the built site', { skip: needsBuild }, async () => {
  // Seen 22 Nov 2026 in a fresh worktree (no site/public/, which is git-ignored): the test's build ran next build and
  // the step after it but not scripts/public.mjs, so /favicon.ico, /icon.svg and the story's pictures were missing
  // and four tests failed, while every worktree that had built once passed on its old site/public/.
  const { STEPS } = await import('../../site/scripts/build.mjs');
  assert.deepEqual(STEPS, ['stars', 'public', 'next', 'after'], 'the stars read first (the proof line), then site/public is filled, then next build, then the step after it');
  const out = await nextBuild();
  // What the first step would make, asked of it in a folder of the test's own (the worktree's site/public is not read).
  const { fillPublic } = await import('../../site/scripts/public.mjs');
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'site-public-'));
  try {
    const made = builtFiles(fillPublic({ root, out: path.join(own, 'public') }));
    assert.ok(made.length > 50 && made.includes('favicon.ico') && made.some((f) => f.startsWith('story/')), 'the step makes the icons and the story\'s pictures');
    const missing = made.filter((f) => !fs.existsSync(path.join(out, f)));
    assert.deepEqual(missing, [], 'every file of site/public is in the built site');
  } finally {
    fs.rmSync(own, { recursive: true, force: true });
  }
});

test('every internal link and image leads to a file, and every anchor to a heading', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const broken = [];
  for (const f of builtFiles(out).filter((x) => x.endsWith('.html'))) {
    for (const m of fs.readFileSync(path.join(out, f), 'utf8').matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const v = m[1].replace(/&amp;/g, '&');
      if (/^(https?:|mailto:|data:)/.test(v) || v.startsWith('//')) continue;
      if (!v.startsWith('/') && !v.startsWith('#')) {
        broken.push(`${f}: ${v} (relative: a 404 page is served at every address, so links must start with /)`);
        continue;
      }
      const file = v.startsWith('#') ? path.join(out, f) : target(out, v);
      if (!file) {
        broken.push(`${f}: ${v}`);
        continue;
      }
      const hash = v.split('#')[1];
      if (hash && file.endsWith('.html') && !idsOf(file).has(decodeURIComponent(hash))) broken.push(`${f}: ${v} (no such heading)`);
    }
  }
  assert.deepEqual(broken, []);
});

const text1 = (v) => typeof v === 'string' && v.trim().length > 0;

test('every page carries schema.org data with the properties its kind requires, a description and Open Graph tags', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  const ldOf = (f) => {
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read(f));
    return ld ? JSON.parse(ld[1]) : null;
  };
  const kinds = new Map();
  for (const f of pages.filter((p) => p.url !== '/404.html').map((p) => fileOfUrl(p.url))) {
    const page = read(f);
    const data = ldOf(f);
    assert.ok(data, `${f} has no schema.org data`);
    assert.equal(data['@context'], 'https://schema.org');
    assert.ok(data['@graph'].length, f);
    for (const x of data['@graph']) {
      kinds.set(x['@type'], (kinds.get(x['@type']) || 0) + 1);
      if (x['@type'] === 'SoftwareApplication') {
        for (const k of ['name', 'operatingSystem', 'applicationCategory']) assert.ok(text1(x[k]), `${f}: the software has no ${k}`);
        assert.equal(x.offers?.['@type'], 'Offer', `${f}: the software has no offer`);
        assert.ok(x.offers.price !== undefined && text1(x.offers.priceCurrency), `${f}: the offer has no price and currency`);
      } else if (x['@type'] === 'FAQPage') {
        assert.ok(x.mainEntity.length, `${f}: questions and answers without a question`);
        for (const q of x.mainEntity) {
          assert.equal(q['@type'], 'Question', f);
          assert.ok(text1(q.name), `${f}: a question without its text`);
          assert.ok(q.acceptedAnswer?.['@type'] === 'Answer' && text1(q.acceptedAnswer.text), `${f}: "${q.name}" has no accepted answer`);
        }
      } else if (x['@type'] === 'HowTo') {
        assert.ok(text1(x.name), `${f}: a how-to without a name`);
        assert.ok(x.step.length, `${f}: a how-to without steps`);
        for (const st of x.step) {
          const list = st['@type'] === 'HowToSection' ? (assert.ok(text1(st.name), `${f}: a section without a name`), st.itemListElement) : [st];
          assert.ok(list.length, `${f}: an empty section`);
          for (const one of list) assert.ok(one['@type'] === 'HowToStep' && text1(one.text), `${f}: a step without text`);
        }
      } else if (x['@type'] === 'BreadcrumbList') {
        assert.ok(x.itemListElement.every((c) => text1(c.name) && text1(c.item)), `${f}: a breadcrumb without name or address`);
      } else {
        assert.ok(text1(x.name || x.headline), `${f}: ${x['@type']} has no name`);
      }
    }
    assert.match(page, /<meta name="description" content="[^"]{20,}"\/>/, `${f} has no description`);
    assert.ok(page.includes(`<meta property="og:image" content="${SITE}/social-preview.png"/>`), f);
  }
  assert.equal(kinds.get('SoftwareApplication'), 1, 'the home page describes the software');
  assert.ok(ldOf('index.html')['@graph'].some((x) => x['@type'] === 'FAQPage' && x.mainEntity.length >= 3), 'the home page has its questions and answers');
  const usecase = ldOf('use-cases/usage-limit/index.html')['@graph'];
  assert.ok(usecase.some((x) => x['@type'] === 'HowTo' && x.step.length >= 3), 'a use case has its how-to steps');
  // Two phases (before, on the new computer) stay apart.
  const restore = ldOf('use-cases/new-computer/index.html')['@graph'].find((x) => x['@type'] === 'HowTo');
  assert.deepEqual(restore.step.map((x) => [x['@type'], x.itemListElement.length]), [['HowToSection', 2], ['HowToSection', 6]]);
  assert.match(restore.step[1].name, /new computer/);
});

test('titles fit a search result, descriptions are 70 to 160 characters, and the 404 page is not indexed', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  for (const p of pages) {
    const f = fileOfUrl(p.url);
    const page = read(f);
    const title = unescape(/<title>([^<]*)<\/title>/.exec(page)[1]);
    // A use case's question is kept whole; the suffix goes where it would be cut.
    assert.ok(title.length <= 60 || title === p.title, `${f}: the title "${title}" is ${title.length} characters, with a suffix`);
    const d = unescape(/<meta name="description" content="([^"]*)"\/>/.exec(page)[1]);
    assert.ok(d.length >= 70 && d.length <= 160, `${f}: the description is ${d.length} characters: ${d}`);
  }
  const missing = read('404.html');
  assert.match(missing, /<meta name="robots" content="noindex"\/>/);
  assert.doesNotMatch(missing, /rel="canonical"/);
  assert.doesNotMatch(missing, /application\/ld\+json/);
  for (const p of pages.filter((x) => x.url !== '/404.html')) assert.ok(read(fileOfUrl(p.url)).includes(`<link rel="canonical" href="${SITE}${p.url}"/>`), p.url);
});

test('the licence is Apache-2.0 on the built landing page and in every footer, and links to the licence', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(home, /<ul class="pills"[^>]*>[\s\S]*?Open source<\/li>/, 'the first screen says open source');
  assert.ok(home.includes(`open source under the <a href="${LICENCE}">Apache License 2.0</a>`), 'the answer to "Is Hoprig free?"');
  for (const f of builtFiles(out).filter((x) => x.endsWith('.html'))) {
    const page = fs.readFileSync(path.join(out, f), 'utf8');
    const foot = page.match(/<footer class="foot">[\s\S]*?<\/footer>/);
    assert.ok(foot, `${f} has the footer`);
    assert.ok(foot[0].includes(`open source (<a href="${LICENCE}">Apache-2.0</a>)`), `${f}: the footer names the licence and links to it`);
  }
  for (const f of builtFiles(out).filter((x) => /\.(html|txt|md|xml|css|js)$/.test(x))) assert.ok(!saysMit(fs.readFileSync(path.join(out, f), 'utf8')), `${f} says MIT`);
});

// ---------- the Next.js app's tools (site/package.json, its lock): checks that need no install, so they always run ----------

const sitePkg = JSON.parse(fs.readFileSync(path.join(root, 'site/package.json'), 'utf8'));
const siteLock = JSON.parse(fs.readFileSync(path.join(root, 'site/package-lock.json'), 'utf8'));

test('the site\'s tools are pinned to exact versions, and the lock holds those versions', () => {
  const all = { ...sitePkg.dependencies, ...sitePkg.devDependencies };
  assert.ok(all.next && all.react && all['react-dom'], 'the site is a Next.js app');
  for (const [name, v] of Object.entries(all)) {
    if (v.startsWith('file:./stubs/')) continue; // a stand-in of the site's own (see site/stubs/)
    assert.match(v, /^\d+\.\d+\.\d+$/, `${name}: an exact version, not a range (${v})`);
    assert.equal(siteLock.packages[`node_modules/${name}`]?.version, v, `${name}: the lock holds ${v}`);
  }
});

test('every package of the site\'s lock is under a licence the repository may ship with', async () => {
  const { refused, allowed } = await import('../../site/scripts/licences.mjs');
  assert.deepEqual(refused(siteLock), []);
  // The rule itself: copyleft and a missing licence fail; an OR passes on one allowed side, an AND needs both.
  assert.equal(allowed('MIT'), true);
  assert.equal(allowed('(MIT OR GPL-3.0-only)'), true);
  assert.equal(allowed('Apache-2.0 AND LGPL-3.0-or-later'), false);
  assert.equal(allowed('LGPL-3.0-or-later'), false);
  assert.equal(allowed(undefined), false);
  assert.deepEqual(refused({ packages: { '': {}, 'node_modules/x': { license: 'GPL-2.0-only' }, 'node_modules/y': {} } }).map((p) => p.name), ['x', 'y']);
  // sharp's image binaries (LGPL) are kept out: Next's optional sharp is the site's own stand-in.
  assert.ok(!Object.keys(siteLock.packages).some((k) => /sharp-libvips|@img\//.test(k)), 'no sharp binaries in the lock');
});

test('Next\'s telemetry is off in every build the site\'s package runs', () => {
  for (const [name, cmd] of Object.entries(sitePkg.scripts)) if (/\bnext\s+build\b/.test(cmd)) assert.match(cmd, /NEXT_TELEMETRY_DISABLED=1/, `site script "${name}"`);
});

test('the publishing workflow builds the Next site with the same care: pinned actions, no install scripts, checks first', () => {
  // The workflow without its comments (one of them says why there is no pull_request trigger).
  const wf = fs.readFileSync(path.join(root, '.github/workflows/site.yml'), 'utf8').replace(/^\s*#.*\n/gm, '').replace(/\s+# .*$/gm, '');
  // The same triggers: a push to main of this repository, or by hand. Never a pull request (a fork's code would run
  // with the rights to publish).
  const on = /^on:\n([\s\S]*?)^\S/m.exec(wf)[1];
  assert.match(on, /^ {2}push:\n {4}branches: \[main\]/m);
  assert.match(on, /^ {2}workflow_dispatch:/m);
  assert.doesNotMatch(wf, /pull_request/);
  assert.match(wf, /if: github\.repository == 'allswebtech\/hoprig'/);
  // Every action pinned by its full hash.
  const uses = [...wf.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 5, 'the actions are found');
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, `${u}: pinned by its hash`);
  // The site's tools exactly as locked, with no install scripts, in site/ only.
  assert.match(wf, /run: npm ci --ignore-scripts --no-audit --no-fund\n\s+working-directory: site/);
  assert.doesNotMatch(wf.replace(/npm ci --ignore-scripts[^\n]*/, ''), /npm (ci|install|i)\b/, 'one install, the site\'s');
  assert.match(wf, /NEXT_TELEMETRY_DISABLED: '1'/, 'Next sends no usage data');
  // The order: the checks, the build (the site's own script: next build, then the step after it), the npx check on the
  // built folder, then the upload of that folder.
  const at = (s) => wf.indexOf(s);
  const steps = ['run: node tools/test.mjs test/site/site.test.mjs test/skill/site.test.mjs', 'run: npm run build', 'run: node tools/npx-held.mjs site/out', 'upload-pages-artifact'];
  for (const st of steps) assert.ok(at(st) > 0, `site.yml: ${st}`);
  for (let i = 1; i < steps.length; i++) assert.ok(at(steps[i - 1]) < at(steps[i]), `${steps[i - 1]} comes before ${steps[i]}`);
  assert.match(wf, /upload-pages-artifact@\S+[^\n]*\n\s+with:\n\s+path: site\/out\n/, 'the folder checked is the folder published');
  assert.equal(sitePkg.scripts.build, 'node scripts/build.mjs', 'the build is the one list of steps in scripts/build.mjs');
  assert.ok(!fs.existsSync(path.join(root, 'site/build.mjs')), 'the old generator is gone');
});

// ---------- the design system (site/design/) and the public frame (site/app/(site)/): no build needed ----------

const siteFile = (f) => fs.readFileSync(path.join(root, 'site', f), 'utf8');
const tokenNames = (block) => [...block.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
// A rule of a stylesheet of the site, comments taken out: the declarations of `sel` anywhere in the file, in every
// block of one @media query, or (media 'top') outside every @media block. A block is matched one level deep (an @media
// block holds rules, a rule holds none), on one line or many.
const BLOCK = '\\{((?:[^{}]|\\{[^{}]*\\})*)\\}';
const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cssRule = (f, sel, media = null) => {
  let css = siteFile(f).replace(/\/\*[\s\S]*?\*\//g, '');
  if (media === 'top') css = css.replace(new RegExp(`@media[^{]*${BLOCK}`, 'g'), '');
  else if (media) css = [...css.matchAll(new RegExp(`@media ${reEsc(media)} ${BLOCK}`, 'g'))].map((m) => m[1]).join('\n');
  return new RegExp(`(^|\\n)\\s*${reEsc(sel)} \\{([^}]*)\\}`).exec(css)?.[2] || '';
};

test('the design system\'s colours are tokens with a light and a dark value, dark both by the system and by choice', () => {
  const css = siteFile('design/tokens.css');
  const light = /^:root \{([\s\S]*?)^\}/m.exec(css)[1];
  const bySystem = /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme='light'\]\) \{([\s\S]*?)\}\s*\}/.exec(css)?.[1];
  const byChoice = /:root\[data-theme='dark'\] \{([\s\S]*?)\}/.exec(css)?.[1];
  assert.ok(bySystem && byChoice, 'a dark block for the system\'s preference (unless light is chosen) and one for a chosen dark');
  const colours = tokenNames(light).filter((n) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(new RegExp(`${n}\\s*:([^;]*);`).exec(light)[1]) && !/^--(shadow|grid)/.test(n));
  assert.ok(colours.length >= 15, 'the colour tokens are found');
  // The install line is a dark console in both themes: its text colours are one pair for both, on purpose.
  const SAME_IN_BOTH = ['--console-text', '--console-muted'];
  for (const n of colours) {
    if (SAME_IN_BOTH.includes(n)) continue;
    assert.ok(tokenNames(bySystem).includes(n), `${n} has a dark value by the system's preference`);
    assert.ok(tokenNames(byChoice).includes(n), `${n} has a dark value when dark is chosen`);
  }
  assert.deepEqual(tokenNames(bySystem), tokenNames(byChoice), 'both dark blocks set the same tokens');
});

test('the site\'s pages take every colour from the design system\'s tokens', () => {
  // A colour written into a page's own styles is a second design system; the logo is the brand mark and keeps its own.
  const files = fs.readdirSync(path.join(root, 'site/app'), { recursive: true }).map(String).filter((f) => /\.(css|tsx?)$/.test(f));
  files.push(...fs.readdirSync(path.join(root, 'site/design')).filter((f) => f.endsWith('.css') && f !== 'tokens.css').map((f) => `../design/${f}`));
  const found = [];
  for (const f of files) {
    // A mask uses only the alpha of its colour (the story's floor fades out by one): not a colour of the page.
    const body = fs.readFileSync(path.join(root, 'site/app', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(-webkit-)?mask-image:[^;]*;/g, '');
    for (const m of body.matchAll(/#[0-9a-f]{3,8}\b(?![\w-])|rgba?\([^)]*\)/gi)) if (!/^#(fff|ffffff)$/i.test(m[0]) || f.endsWith('.css')) found.push(`${f}: ${m[0]}`);
  }
  // White is the kit's focus ring on the dark install line, a fixed pair in both themes. The browser bar's colour
  // (layout.tsx, themeColor) is a meta tag, which cannot read a token: it must equal --bg of each theme.
  const tokens = siteFile('design/tokens.css');
  const bg = [/^:root \{[\s\S]*?--bg: (#[0-9a-f]+)/m.exec(tokens)[1], /:root\[data-theme='dark'\] \{[\s\S]*?--bg: (#[0-9a-f]+)/.exec(tokens)[1]];
  assert.match(siteFile('app/layout.tsx'), new RegExp(`light\\)', color: '${bg[0]}'[\\s\\S]*dark\\)', color: '${bg[1]}'`), 'the browser bar takes --bg of each theme');
  assert.deepEqual(found.filter((x) => !/kit\.css: #fff$/.test(x) && !bg.some((c) => x === `layout.tsx: ${c}`)), []);
});

test('the theme is set from the saved choice before the first paint, by the same key the switch saves', () => {
  const layout = siteFile('app/layout.tsx');
  assert.match(layout, /<head>[\s\S]*THEME_SCRIPT[\s\S]*<\/head>/, 'the theme script is in the document\'s head');
  const { THEME_SCRIPT } = { THEME_SCRIPT: /THEME_SCRIPT = "(.*)";/.exec(siteFile('design/theme-script.ts'))[1] };
  assert.match(THEME_SCRIPT, /localStorage\.getItem\('theme'\)/);
  assert.match(siteFile('design/ThemeSwitch.tsx'), /localStorage\.setItem\('theme', next\)/);
  // A chosen theme picks each <picture>'s file as the page is read, before the picture is chosen: seen 20 Nov 2026,
  // a dark choice on a light system showed the light picture of the first screen until the page's scripts ran.
  assert.match(THEME_SCRIPT, /new MutationObserver\(/);
  assert.match(THEME_SCRIPT, /e\.matches\('source\[data-dark\]'\)\)e\.media=m/);
  assert.match(THEME_SCRIPT, /m=t==='dark'\?'all':'not all'/);
  assert.match(siteFile('design/ThemeSwitch.tsx'), /t === 'dark' \? 'all' : t === 'light' \? 'not all' :/, 'the switch sets the same media');
  // Which icon the switch shows is CSS, so it is right before any script runs.
  assert.match(siteFile('design/kit.css'), /:root\[data-theme='dark'\] \.theme-switch \.sun \{ display: none; \}/);
});

test('a long command inside a sentence breaks where it must, so a page never scrolls sideways on a phone', () => {
  // The changelog names "hoprig ship status|together|check|…" with no space in it: at 390 px it was 438 px wide.
  const css = siteFile('app/(site)/pages.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.prose :not\(pre\) > code \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.prose \{[^}]*overflow-wrap: break-word;/);
});

test('on a phone every control is a target as tall as a finger (44 px): copy buttons, menus, crumbs, footer links', async () => {
  // Measured at 390 px (20 Nov 2026): the install line's Copy was 38 px tall, the docs menu's links 40, the footer's
  // links 36, a code block's Copy 40, the crumbs 19. WCAG 2.5.8 asks 24 px at least; 44 is the kit's --tap.
  const strip = (f) => siteFile(f).replace(/\/\*[\s\S]*?\*\//g, '');
  const kit = strip('design/kit.css');
  assert.match(siteFile('design/tokens.css'), /--tap: 44px;/);
  assert.match(/@media \(max-width: 599px\) \{([\s\S]*?)\n\}/.exec(kit.slice(kit.indexOf('.install {')))[1], /\.install \.btn \{[^}]*min-height: var\(--tap\)/, 'the install line\'s Copy on a phone');
  const rule = (css, sel) => new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[2] || '';
  const frame = strip('app/(site)/frame.css');
  const pages = strip('app/(site)/pages.css');
  // The footer's links: 44 px where a finger taps, the list's own line on a desktop (seen 20 Nov 2026: 46 px a line at
  // 1440 px); the edit link stands alone in its line, so it is one of them (it measured 160 by 19 px at 390 px).
  const PHONE = '(max-width: 719px), (pointer: coarse)';
  assert.doesNotMatch(rule(frame, '.foot nav a'), /min-height/, 'no finger-sized footer lines on a desktop');
  assert.match(cssRule('app/(site)/frame.css', '.foot nav a', PHONE), /min-height: var\(--tap\)/, 'the footer\'s links on a phone');
  assert.match(cssRule('app/(site)/frame.css', '.foot-edit > a:first-child', PHONE), /min-height: var\(--tap\)/, 'the edit link on a phone');
  assert.match(siteFile('app/(site)/Footer.tsx'), /<p className="foot-edit">\{edit\}<\/p>/);
  for (const [css, sel] of [[pages, '.crumbs a'], [pages, '.pre-copy'], [pages, '.side nav a'], [pages, '.prose li.link-item > a']]) {
    assert.match(rule(css, sel), /min-height: var\(--tap\)/, `${sel} is 44 px tall`);
  }
  // A list item that is only a link is marked as one; a link inside a sentence is not.
  const { linkItems } = await import('../../site/lib/pages.mjs');
  assert.equal(linkItems('<ul>\n<li><a href="/docs/">All docs</a></li>\n<li>See <a href="/x/">x</a> first</li>\n</ul>'), '<ul>\n<li class="link-item"><a href="/docs/">All docs</a></li>\n<li>See <a href="/x/">x</a> first</li>\n</ul>');
  assert.match(siteFile('app/(site)/site-pages.tsx'), /export const sized = [^\n]*linkItems\(/, 'the content pages mark them');
  assert.match(siteFile('app/(site)/Sections.tsx'), /__html: linkItems\(html\)/, 'the landing page\'s bands mark them');
});

test('with scripts off no control that needs one is shown: the theme switch and the Copy buttons wait for a script', () => {
  // Seen 20 Nov 2026 with scripts off: the switch and three Copy buttons were drawn and did nothing when pressed.
  const { THEME_SCRIPT } = { THEME_SCRIPT: /THEME_SCRIPT = "(.*)";/.exec(siteFile('design/theme-script.ts'))[1] };
  assert.match(THEME_SCRIPT, /^document\.documentElement\.dataset\.js='1';/, 'the head\'s script marks the page first');
  const kit = siteFile('design/kit.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(kit, /:root:not\(\[data-js\]\) \.theme-switch, :root:not\(\[data-js\]\) \.copy \{ display: none; \}/);
  // The code blocks' Copy buttons are made by a script (PageScripts), so they never exist without one.
  // Their room is kept before the script runs, so nothing moves when they come (Lighthouse saw a shift of 0.02 there).
  // The room is beside the first line (seen 20 Nov 2026: 60 px above a one-line block read as an empty band).
  assert.match(siteFile('app/(site)/pages.css').replace(/\/\*[\s\S]*?\*\//g, ''), /:root\[data-js\] \.prose pre\[data-copyable\] \{ padding-right: 96px; min-height: 60px; \}/);
  assert.match(cssRule('app/(site)/pages.css', '.pre-copy'), /top: 8px; right: 8px;/);
  assert.match(siteFile('app/(site)/PageScripts.tsx'), /document\.createElement\('button'\)/);
});

test('every data cell of a content table has a header: its column\'s, and the row\'s name where the table has one', () => {
  // Lighthouse (td-has-header) on / at 20 Nov 2026: the comparison's cells were tied to no header, its first column of
  // row names was plain cells under an empty heading.
  let tables = 0;
  for (const p of pages) {
    for (const [t] of p.body.matchAll(/<table>[\s\S]*?<\/table>/g)) {
      tables++;
      const head = /<thead><tr>([\s\S]*?)<\/tr><\/thead>/.exec(t)[1];
      const cols = [...head.matchAll(/<(t[hd])\b([^>]*)>([\s\S]*?)<\/t[hd]>/g)];
      const named = cols.map(([, tag, attrs, text]) => tag === 'th' && /scope="col"/.test(attrs) && !!text.trim());
      for (const [, row] of t.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
        if (row === head) continue;
        const cells = [...row.matchAll(/<(t[hd])\b([^>]*)>/g)];
        cells.forEach(([, tag, attrs], n) => {
          if (tag === 'th') return assert.match(attrs, /scope="row"/, `${p.url}: a row's name says it is one`);
          assert.ok(named[n], `${p.url}: a cell in column ${n + 1} without a column header: ${row.slice(0, 80)}`);
        });
      }
      if (!/<th\b[^>]*>\s*<\/th>/.test(head)) continue;
      assert.fail(`${p.url}: an empty column header (the row names' column has a plain cell there)`);
    }
  }
  assert.ok(tables >= 30, `the content tables are found (${tables})`);
  assert.match(pageOf('/').body, /<tr><th scope="row">Sets up a fresh computer for coding<\/th>/, 'the comparison names its rows');
});

test('the frame never offers "hoprig demo" to someone who has not installed: the command exists only after the install', () => {
  // Seen 20 Nov 2026: every use case said "Just looking? hoprig demo ...", which a visitor without Hoprig cannot run
  // (the package is not on npm, so there is no npx form, and there is no demo on the web).
  const frame = fs.readdirSync(path.join(root, 'site/app'), { recursive: true }).map(String).filter((f) => /\.(tsx?|mjs)$/.test(f));
  for (const f of frame) {
    const body = fs.readFileSync(path.join(root, 'site/app', f), 'utf8');
    for (const m of body.matchAll(/[^.]*hoprig demo<\/code>[^.]*\./g)) assert.match(m[0], /After the install/, `site/app/${f}: ${m[0].trim()}`);
  }
  assert.match(siteFile('app/(site)/Content.tsx'), /After the install, <code>hoprig demo<\/code> opens the dashboard with sample data\./);
});

test('a code block has a visible edge in both themes: its dark box is 1.02:1 against the dark page', () => {
  // Seen 20 Nov 2026 on /docs/install/ in dark: --console-bg #0a0c15 on --bg #0d0f17, and no border or ring.
  assert.match(cssRule('app/(site)/pages.css', '.prose pre'), /border: 1px solid var\(--border\)/);
});

test('the landing page\'s cards keep the kit\'s flex column: a card\'s last link sits at its foot, in line with the others', () => {
  // Seen 20 Nov 2026: pages.css made every .prose .card a block, so in "What does Hoprig do?" (a band inside .prose)
  // margin-top: auto did nothing and card 1's link sat 55 px lower than the others'.
  assert.doesNotMatch(cssRule('app/(site)/pages.css', '.prose .card'), /display:/, 'a band\'s card is the kit\'s (display: flex)');
  assert.match(cssRule('app/(site)/pages.css', '.page .prose .card'), /display: block/, 'the content pages keep their block cards');
  assert.match(cssRule('design/kit.css', '.card'), /display: flex; flex-direction: column;/);
  assert.match(cssRule('app/(site)/sections.css', '.band .cards.three .card p:last-child'), /margin-top: auto/);
});

test('the top bar hides what scrolls under it', () => {
  // Seen 20 Nov 2026 with the story moving: at 86 % its headings showed through the bar and ran into the menu's words,
  // and at 97 % a heading still showed as a ghost. So the bar is one token of the design system, solid in both themes,
  // with nothing see-through and no blur of what is behind it (site/scripts/bar-check.mjs compares its pixels).
  const bar = cssRule('app/(site)/frame.css', '.bar');
  const bg = /(?:^|;)\s*background: var\((--[\w-]+)\);/.exec(bar);
  assert.ok(bg, `the bar's background is one token: ${bar}`);
  assert.doesNotMatch(bar, /color-mix|transparent|rgba|hsla|opacity|backdrop-filter/, 'nothing see-through');
  const tokens = siteFile('design/tokens.css');
  const blocks = {
    light: /:root \{([^}]*)\}/.exec(tokens)?.[1],
    'dark by the system': /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme='light'\]\) \{([^}]*)\}/.exec(tokens)?.[1],
    'dark by choice': /:root\[data-theme='dark'\] \{([^}]*)\}/.exec(tokens)?.[1],
  };
  for (const [theme, block] of Object.entries(blocks)) {
    assert.ok(block, `the ${theme} tokens are found`);
    const value = new RegExp(`${bg[1]}: ([^;]+);`).exec(block)?.[1];
    assert.match(value || '', /^#[0-9a-f]{6}$/i, `${bg[1]} is an opaque colour in ${theme} (${value})`);
  }
});

test('a content page\'s reading line keeps to about 68 characters', () => {
  // Measured 20 Nov 2026 at 1440 px: /changelog/ read 95 characters a line, /docs/install/ 91, /skill/ 82.
  assert.match(cssRule('app/(site)/pages.css', '.page .prose > p, .page .prose > ul, .page .prose > ol, .page .prose > blockquote'), /max-width: 68ch/);
});

test('a Copy button is one piece of the kit wherever it stands, with a white ring on the dark console', async () => {
  // Seen 20 Nov 2026: a code block's Copy was an outlined button of pages.css whose ring was the accent on the console
  // (3.01:1), the install line's a filled kit button with a white ring, and the content's install lines a third style.
  assert.match(cssRule('design/kit.css', '.copy:focus-visible'), /outline: 2px solid #fff;/);
  assert.match(siteFile('app/(site)/PageScripts.tsx'), /b\.className = 'btn btn-primary btn-small copy pre-copy';/, 'a code block\'s Copy');
  assert.match(siteFile('design/CopyButton.tsx'), /className="btn btn-primary btn-small copy"/, 'the install line\'s Copy');
  const { installHtml } = await import('../../site/lib/pages.mjs');
  assert.match(installHtml(), /<button class="btn btn-primary btn-small copy" type="button"/, 'a content page\'s install line');
  assert.doesNotMatch(cssRule('app/(site)/pages.css', '.pre-copy'), /border|background|color|font/, 'nothing of its look outside the kit');
  assert.doesNotMatch(siteFile('app/(site)/pages.css'), /\.install \.copy/);
});

test('the story\'s pair of pictures has one label, a caption that reads as no button', async () => {
  // Seen 20 Nov 2026: a white rounded pill with a shadow said "Get started" under the first step; a newcomer took it
  // for the start button. Since 16 Dec 2026 each step shows one pair (a desktop and a phone screen) under one label.
  const r = cssRule('app/(site)/story.css', '.pair-label');
  assert.ok(r, '.pair-label is styled');
  assert.doesNotMatch(r, /border-radius|box-shadow|font: 6\d\d|font: 7\d\d/, 'a caption');
  assert.match(r, /color: var\(--muted\)/, 'lighter text');
  const { STEPS } = await import('../../site/app/(site)/story-data.mjs');
  for (const s of STEPS) assert.doesNotMatch(s.label, /^(Get started|Start|Install|Try|Sign|Open|Continue)\b/i, `${s.id}: "${s.label}" reads as a button`);
});

test('the step at the limit says the plans and keys are the visitor\'s own and Hoprig stays free', async () => {
  // Seen 20 Nov 2026: the step 3 screen's biggest words were "Continue on Team plan" and "API (pay as you go)", which a
  // newcomer could take for Hoprig's own prices.
  const { STEPS } = await import('../../site/app/(site)/story-data.mjs');
  assert.match(STEPS.find((x) => x.id === 'limit').text, /your own plans and keys, while Hoprig itself stays free\./);
});

test('the story says in plain words what a session is and where Auto mode is, the first time it names them', async () => {
  // Seen 20 Nov 2026: "session" and "Auto mode" were in the story's headings and sentences with no word of what they are.
  const { STEPS } = await import('../../site/app/(site)/story-data.mjs');
  const words = STEPS.flatMap((s) => [s.title, s.text]);
  const first = (re) => words.find((w) => re.test(w)) || '';
  assert.match(first(/\bsessions?\b/), /sessions? \(your conversations? with the AI\)/, 'session, at its first use');
  assert.match(first(/\bAuto mode\b/), /Auto mode, a choice on the Providers page,/, 'Auto mode, at its first use');
  for (const s of STEPS) assert.doesNotMatch(s.title, /\bAuto mode\b|\bgateways?\b/, `${s.id}: a heading a newcomer has to look up`);
});

test('the header\'s Install shows where it led: the install line is marked for a moment, also with reduced motion', () => {
  // Seen 20 Nov 2026 at 1440 px: a mouse click on Install moved the focus to Copy with no ring and did not scroll (the
  // line was in view), so nothing on screen changed.
  const jump = siteFile('app/(site)/InstallJump.tsx');
  assert.match(jump, /line\.classList\.add\('install-flash'\)/);
  // Seen 20 Nov 2026: a second press 1 s after the first lost its mark 0.2 s later, to the first press's timer.
  assert.match(jump, /clearTimeout\(flashTimer\);\n\s*flashTimer = setTimeout\(\(\) => line\.classList\.remove\('install-flash'\), 1200\);/, 'a new press ends the last one\'s timer');
  assert.match(cssRule('design/kit.css', '.install-flash'), /animation: install-flash/);
  assert.match(cssRule('design/kit.css', '.install-flash', '(prefers-reduced-motion: reduce)'), /animation: none; box-shadow: 0 0 0 4px var\(--accent\)/);
});

test('every page\'s text has one h1 first and skips no heading level, so a screen reader\'s outline holds', () => {
  // Seen 20 Nov 2026: the use cases list put its cards' titles (h3) straight under the page's h1.
  const bad = [];
  for (const p of pages) {
    const levels = [...p.body.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    if (!levels.length) continue;
    if (levels[0] !== 1 || levels.filter((l) => l === 1).length !== 1) bad.push(`${p.url}: h1 ${levels.filter((l) => l === 1).length}, first h${levels[0]}`);
    for (let i = 1; i < levels.length; i++) if (levels[i] > levels[i - 1] + 1) { bad.push(`${p.url}: h${levels[i - 1]} then h${levels[i]}`); break; }
  }
  assert.deepEqual(bad, []);
});

test('the picture a link shows is the site\'s own, from the demo, 1200 by 630, and says only what the landing page says', async () => {
  const { LINK_PICTURE, cardHtml, lightTokens, linkWords, visibleText } = await import('../../site/scripts/link-picture.mjs');
  const { imageSize } = await import('../../site/lib/images.mjs');
  const file = path.join(root, 'site', LINK_PICTURE.file);
  assert.deepEqual(imageSize(file), { width: 1200, height: 630 }, `${LINK_PICTURE.file} (site/scripts/link-picture.mjs makes it)`);
  assert.ok(fs.statSync(file).size <= 400 * 1024, `${LINK_PICTURE.file}: at most 400 KB`);
  // It is served at today's address, and every page names its size.
  assert.match(siteFile('scripts/public.mjs'), /copy\('site\/social\/link\.png', 'social-preview\.png'\)/);
  assert.match(siteFile('app/(site)/site-pages.tsx'), /social-preview\.png`, width: 1200, height: 630,/);
  // Its words are the name and the landing page's own headline; its colours are the light tokens; its picture the demo's.
  const words = linkWords(root);
  const { frontMatter } = await import('../../site/lib/markdown.mjs');
  assert.equal(words.title, frontMatter(fs.readFileSync(path.join(root, 'site/content/index.md'), 'utf8')).data.title);
  const t = lightTokens(siteFile('design/tokens.css'));
  assert.equal(t.bg, /^:root \{[\s\S]*?--bg: (#[0-9a-f]+)/m.exec(siteFile('design/tokens.css'))[1]);
  assert.doesNotMatch(Object.values(t).join(' '), /var\(/, 'every token written out');
  const html = cardHtml({ ...words, t, picture: 'p', logo: 'l' });
  assert.equal(visibleText(html), `${words.name} ${words.title}`.replace(/\s+/g, ' '), 'no word on the picture that the page does not say');
  assert.match(siteFile('scripts/link-picture.mjs'), /story\/home-light\.webp/, 'the demo\'s Home');
});

test('a footer list is named for a screen reader as it is headed on screen', () => {
  // Seen 20 Nov 2026: "For AI tools" on screen was "For agents" to a screen reader.
  const footer = siteFile('app/(site)/Footer.tsx');
  const navs = [...footer.matchAll(/<nav aria-label="([^"]+)">\s*<p className="foot-head">([^<]+)<\/p>/g)];
  assert.equal(navs.length, 2, 'both footer lists have a name and a heading');
  for (const [, label, head] of navs) assert.equal(label, head);
});

test('the public pages live in their own layout group, beside room for another frame', () => {
  assert.ok(fs.existsSync(path.join(root, 'site/app/(site)/layout.tsx')), 'app/(site)/layout.tsx is the public frame');
  assert.ok(fs.existsSync(path.join(root, 'site/app/(site)/page.tsx')), 'the landing page is in app/(site)/');
  const rootLayout = siteFile('app/layout.tsx');
  assert.doesNotMatch(rootLayout, /Header|Footer/, 'the root layout has no header or footer of the public site');
  assert.match(rootLayout, /design\/tokens\.css/);
  for (const f of fs.readdirSync(path.join(root, 'site/app'))) assert.ok(['layout.tsx', '(site)', 'not-found.tsx', 'favicon.ico'].includes(f) || f.startsWith('('), `site/app/${f}: a page outside a layout group`);
});

// ---------- the content layer (site/lib/pages.mjs), read by the Next pages at build time: no build needed ----------

// Every file the base's generator made (site/build.mjs at the start of the Next app), less the copied screenshots and
// brand files, which follow their own folders. The new site makes each one at the same address.
const BASE_FILES = fs.readFileSync(path.join(root, 'test/site/fixtures/base-files.txt'), 'utf8').trim().split('\n');
const pageUrlOf = (f) => (f === 'index.html' ? '/' : f === '404.html' ? '/404.html' : `/${f.replace(/index\.html$/, '')}`);

test('the content layer has a page for every address of today, with its title, description, body and twin', async () => {
  const { loadPages, mdUrlOf } = await import('../../site/lib/pages.mjs');
  const pages = await loadPages(root);
  const urls = new Set(pages.map((p) => p.url));
  assert.equal(urls.size, pages.length, 'each address once');
  for (const f of BASE_FILES.filter((x) => x.endsWith('.html'))) assert.ok(urls.has(pageUrlOf(f)), `no page for ${pageUrlOf(f)} (${f})`);
  for (const p of pages) {
    assert.ok(p.title && p.description && p.body.includes('<'), `${p.url}: a title, a description and a body`);
    assert.equal(p.mdUrl, mdUrlOf(p.url));
    assert.ok(BASE_FILES.includes(p.mdUrl.slice(1)) || !BASE_FILES.includes(`${p.url.slice(1)}index.html`), `${p.url}: its twin ${p.mdUrl} is at today's address`);
    assert.match(p.twin, /^# \S/m, `${p.url}: the twin has a title`);
    assert.doesNotMatch(p.body, /@@PART\d+@@|<p><!--/, `${p.url}: every part of the content is filled`);
  }
});

// ---------- the built landing page (needs the Next build) ----------

test('the built landing page sets its theme in the head, before any of its body', { skip: needsBuild }, async () => {
  const html = fs.readFileSync(path.join(await nextBuild(), 'index.html'), 'utf8');
  const head = html.slice(0, html.indexOf('<body'));
  assert.ok(head.includes("localStorage.getItem('theme')"), 'the theme script is in the head');
  assert.match(html, /<a class="skip" href="#main">/, 'a skip link');
  assert.match(html, /<header class="bar">[\s\S]*<footer class="foot">/, 'the header and the footer');
});

test('on a phone the first screen says what to do there, and the install lines break after a "/", never inside a word', async () => {
  // Seen 20 Nov 2026 at 390x844: the only action was Copy under "Paste this line into the Terminal app", which a phone
  // does not have, and the line wrapped mid-word ("allswebt / ech").
  const words = siteFile('app/(site)/words.ts');
  assert.ok(words.includes("phone: 'On a phone? Run this line on your computer, then scan the QR code it shows: the dashboard opens here.',"));
  const hero = siteFile('app/(site)/Hero.tsx');
  assert.match(hero, /<InstallLines systems=\{INSTALLS\} \/>\n\s*<p className="hero-phone">\{WORDS\.phone\}<\/p>/, 'right under the install lines');
  assert.match(cssRule('app/(site)/landing.css', '.hero-phone', 'top'), /display: none;/, 'not on a computer');
  assert.match(cssRule('app/(site)/landing.css', '.hero-phone', '(max-width: 699px)'), /display: block;/, 'on a phone');
  // The line breaks after each "/" (a <wbr>), and a word is not cut where it need not be.
  const line = siteFile('design/InstallLine.tsx');
  assert.match(line, /const parts = command\.split\(\/\(\?<=\\\/\)\/\);/);
  assert.match(line, /parts\.map\(\(p, i\) => \(i \? \[<wbr key=\{i\} \/>, p\] : p\)\)/);
  const { INSTALL } = await import('../../site/lib/seo.mjs');
  assert.equal(INSTALL.split(/(?<=\/)/).join(''), INSTALL, 'the parts make the line as it is copied');
  assert.match(cssRule('design/kit.css', '.install code', '(max-width: 599px)'), /overflow-wrap: break-word;/);
  assert.doesNotMatch(cssRule('design/kit.css', '.install code', '(max-width: 599px)'), /anywhere/);
});

test('the landing page\'s first screen is plain HTML: the facts, the headline, the second line, the install lines and one picture', { skip: needsBuild }, async () => {
  const { frontMatter } = await import('../../site/lib/markdown.mjs');
  const { data } = frontMatter(fs.readFileSync(path.join(root, 'site/content/index.md'), 'utf8'));
  const html = fs.readFileSync(path.join(await nextBuild(), 'index.html'), 'utf8');
  const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const hero = /<div class="hero">([\s\S]*?)<div class="stage-fade"/.exec(html)?.[1];
  assert.ok(hero, 'the first screen is in the built HTML');
  assert.equal(text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(hero)[1]), data.title, 'the headline is the content\'s title');
  assert.ok(text(hero).includes(data.lead), 'the second line is the content\'s lead');
  assert.match(hero, /<li class="chip">[\s\S]*Free/, 'Free is said first');
  // Seen 20 Nov 2026: the first screen said "Free" and nothing of what costs money, and showed a shell line with no word
  // of where it goes; both were said only far down the page.
  const COST = 'Hoprig is free; the AI is not: it uses your own Claude plan or API key.';
  const PASTE = 'Paste the line of your computer into its terminal and press Enter.';
  for (const w of [COST, PASTE]) assert.ok(siteFile('app/(site)/words.ts').includes(`'${w}'`), `a frame word of words.ts: ${w}`);
  assert.ok(text(hero).includes(COST), 'the first screen says that the AI is the visitor\'s own plan or key');
  assert.ok(text(hero).includes(PASTE), 'the first screen says where the line goes');
  assert.match(hero, /<a href="\/use-cases\/not-a-developer\/">New to this\? Start here<\/a>/, 'and leads a newcomer to the page that walks through it');
  assert.ok(hero.indexOf('into its terminal') < hero.indexOf('id="install"') && hero.indexOf('id="install"') < hero.indexOf('your own Claude plan'), 'over the line where it goes, under it what costs money');
  // The first screen's only buttons are the three Copy buttons, Windows first, and each copies exactly its system's line.
  const { INSTALLS } = await import('../../site/lib/seo.mjs');
  const buttons = [...hero.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 3, 'three buttons on the first screen');
  INSTALLS.forEach((s, i) => assert.ok(buttons[i].includes(`data-copy="${s.command.replace(/&/g, '&amp;')}"`) || buttons[i].includes(`data-copy="${s.command}"`), `Copy ${i + 1} copies the ${s.name} line`));
  assert.deepEqual(INSTALLS.map((s) => s.id), ['windows', 'mac', 'linux'], 'Windows first where the visitor\'s system is not known');
  for (const s of INSTALLS) assert.ok(text(new RegExp(`<code id="install-${s.id}-cmd">([\\s\\S]*?)</code>`).exec(hero)[1]).endsWith(s.command), `the ${s.name} line shown is the line copied`);
  for (const s of INSTALLS) assert.ok(text(hero).includes(`${s.name}: ${s.open}.`), `${s.name} says how to open its terminal`);
  const imgs = [...hero.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(imgs.length, 1, 'one picture');
  for (const a of ['width="', 'height="', 'fetchPriority="high"']) assert.ok(imgs[0].includes(a), `the picture has ${a}`);
  assert.match(imgs[0], /alt="[^"]{30,}"/, 'the picture is described');
  assert.match(imgs[0], /src="\/story\/home-light\.webp"/, 'a picture of the demo (site/story)');
  // The light picture in both themes (16 Dec 2026): a dark file would show the dashboard's old design.
  assert.doesNotMatch(hero, /data-dark|-dark[-.]/, 'no dark form of the picture');
  // Seen 20 Nov 2026 at 390x844: the whole desktop Home shrunk to 356 px, its words about 4 px tall. On a phone the
  // picture is Home at phone width from its top.
  assert.match(hero, /<picture><source media="\(max-width: 699px\)" srcSet="\/story\/home-light-phone-top\.webp" width="780" height="1040"\/><img /, 'the phone picture first');
  // The header's Install leads to the install line; it is not a second destination.
  assert.match(html, /<a class="btn btn-primary btn-small bar-install" href="\/#install" data-install-jump="true">Install<\/a>/);
});

test('the built changelog keeps every old address of a part of it, and every version has its page', { skip: needsBuild }, async () => {
  // test/site/fixtures/changelog-anchors.txt: every id of /changelog/ as built before the split (16 Dec 2026).
  const out = await nextBuild();
  const html = fs.readFileSync(path.join(out, 'changelog/index.html'), 'utf8');
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  const old = fs.readFileSync(path.join(root, 'test/site/fixtures/changelog-anchors.txt'), 'utf8').split('\n').filter(Boolean);
  assert.deepEqual(old.filter((id) => !ids.has(id)), [], 'every old anchor is on the page');
  const versions = [...fs.readFileSync(path.join(root, 'site/content/changelog.md'), 'utf8').matchAll(/^## (\d+\.\d+\.\d+) \(/gm)].map((m) => m[1]);
  for (const v of versions) {
    const f = path.join(out, `changelog/${v}/index.html`);
    assert.ok(fs.existsSync(f), `/changelog/${v}/ is built`);
    assert.ok(html.includes(`href="/changelog/${v}/"`), `/changelog/ links /changelog/${v}/`);
  }
  // The rest of each release is folded: what is open is the tops.
  assert.equal((html.match(/<details class="release-all">/g) || []).length, versions.length);
});

test('the built hero is the one the owner chose, to the character (test/site/fixtures/hero.html)', { skip: needsBuild }, async () => {
  // His word of 16 Dec 2026: the hero's design and content do not change. The whole first screen as built: its facts,
  // headline, second line, install lines with their buttons, the lines under them and its picture. A change to it
  // changes the fixture in the same commit, and only on his word (test/site/fixed-lines.test.mjs pins its sources).
  const html = fs.readFileSync(path.join(await nextBuild(), 'index.html'), 'utf8');
  const end = '<div class="stage-fade" aria-hidden="true"></div></div>';
  const a = html.indexOf('<div class="hero">');
  assert.ok(a !== -1 && html.indexOf(end, a) !== -1, 'the hero is in the built page');
  const want = fs.readFileSync(path.join(root, 'test/site/fixtures/hero.html'), 'utf8').trim();
  assert.equal(html.slice(a, html.indexOf(end, a) + end.length), want, 'the hero changes only on the owner\'s word');
});

// ---------- every page of today in the new frame ----------

const pageText = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

test('every page of today is built as HTML in the public frame, with its title and its place in the menu', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  for (const f of BASE_FILES.filter((x) => x.endsWith('.html'))) {
    assert.ok(fs.existsSync(path.join(out, f)), `the Next build makes ${f}`);
    const page = fs.readFileSync(path.join(out, f), 'utf8');
    assert.match(page, /<a class="skip" href="#main">[\s\S]*<header class="bar">[\s\S]*<main id="main"[\s\S]*<\/main>[\s\S]*<footer class="foot">/, `${f}: the skip link, the header, the page and the footer`);
    assert.match(page, /<h1\b/, `${f}: a heading`);
    const top = NAV_TOPS.find((t) => `/${f}`.startsWith(t));
    if (top) assert.match(page, new RegExp(`<a href="${top}" aria-current="page">`), `${f}: the menu marks ${top}`);
  }
  // The 404 page says it in its own words and is not indexed.
  const missing = fs.readFileSync(path.join(out, '404.html'), 'utf8');
  assert.ok(pageText(missing).includes('This page does not exist'), 'the 404 page is the content\'s');
  assert.match(missing, /<meta name="robots" content="noindex"\/?>/);
});
const NAV_TOPS = ['/use-cases/', '/docs/', '/compare/', '/tools/', '/changelog/'];

test('the docs pages show the docs\' own text, with their side menu', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const { loadPages } = await import('../../site/lib/pages.mjs');
  const { renderMarkdown } = await import('../../site/lib/markdown.mjs');
  const docs = (await loadPages(root)).filter((p) => p.kind === 'doc');
  assert.ok(docs.length >= fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).length, 'every docs/*.md is a page');
  for (const p of docs) {
    const page = fs.readFileSync(path.join(out, p.url.slice(1), 'index.html'), 'utf8');
    const article = /<article class="prose[^"]*" data-content="true">([\s\S]*?)<\/article>/.exec(page)?.[1];
    assert.ok(article, `${p.url}: the doc's text in an article`);
    // The text of the source itself, rendered on its own: the page says exactly that, nothing cut, nothing added.
    const source = p.file === 'README.md' ? p.markdown : fs.readFileSync(path.join(root, p.file), 'utf8');
    // The frame's hint under a screenshot ("Open full size") is the site's, not the doc's.
    const own = article.replace(/<span class="enlarge">[\s\S]*?<\/span><\/span>/g, '');
    assert.equal(pageText(own), pageText(renderMarkdown(source, { link: () => '#', copy: 'one' }).html), `${p.url}: the text of ${p.file}`);
    assert.match(page, new RegExp(`<nav class="side-wide" aria-label="Docs">[\\s\\S]*<a href="${p.url}" aria-current="page">`), `${p.url}: the side menu marks it`);
  }
});

// ---------- the files after the build: twins, llms.txt, sitemap, robots, CNAME, the policy ----------

test('the new build makes every file the base\'s build made, at the same address', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const made = new Set(builtFiles(out));
  // The old generator's one stylesheet and one script are Next's own files under /_next/ now.
  const replaced = new Set(['style.css', 'site.js']);
  assert.deepEqual(BASE_FILES.filter((f) => !made.has(f) && !replaced.has(f)), []);
  // The copied folders come along whole.
  for (const dir of ['screenshots', 'assets']) for (const f of fs.readdirSync(path.join(root, dir === 'screenshots' ? 'docs/screenshots' : 'assets')).filter((x) => dir === 'screenshots' || /\.(svg|png)$/.test(x))) assert.ok(made.has(`${dir}/${f}`), `${dir}/${f}`);
});

test('the twins, llms.txt, llms-full.txt, the sitemap, robots.txt and CNAME come from the pages the HTML was made from', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  const { loadPages } = await import('../../site/lib/pages.mjs');
  const pages = await loadPages(root);
  for (const p of pages) {
    const file = p.url === '/' ? 'index.html' : p.url === '/404.html' ? '404.html' : `${p.url.slice(1)}index.html`;
    assert.equal(read(p.mdUrl.slice(1)), p.twin, `${p.mdUrl}: the twin`);
    assert.ok(read(file).includes(`<link rel="alternate" type="text/markdown" href="${SITE}${p.mdUrl}" title="This page as Markdown"/>`), `${file} points to its twin`);
    assert.match(read(file), new RegExp(`<a href="${p.mdUrl.replace(/[.]/g, '\\.')}">This page as Markdown</a>`), `${file}: the footer links its own twin`);
  }
  const listed = pages.filter((p) => p.url !== '/404.html');
  for (const p of listed) {
    assert.ok(read('sitemap.xml').includes(`<loc>${SITE}${p.url}</loc>`), `the sitemap lists ${p.url}`);
    assert.ok(read('llms-full.txt').includes(`<!-- ${SITE}${p.url} -->`), `llms-full.txt holds ${p.url}`);
  }
  assert.doesNotMatch(read('sitemap.xml'), /404/);
  for (const p of listed.filter((x) => ['usecase', 'doc', 'compare'].includes(x.kind))) assert.ok(read('llms.txt').includes(`(${SITE}${p.mdUrl})`), `llms.txt lists ${p.mdUrl}`);
  assert.equal(read('CNAME'), 'www.hoprig.com\n');
  assert.match(read('robots.txt'), /^User-agent: \*\nAllow: \/[\s\S]*User-agent: ClaudeBot\nAllow: \/[\s\S]*\nSitemap: /);
  assert.ok(read('robots.txt').endsWith(`\nSitemap: ${SITE}/sitemap.xml\n`), 'the sitemap line ends robots.txt');
  assert.equal(read('skill/SKILL.md'), fs.readFileSync(path.join(root, 'templates/skills/hoprig/SKILL.md'), 'utf8'));
  assert.ok(fs.existsSync(path.join(out, '.nojekyll')), 'GitHub Pages serves the _next folder (no Jekyll)');
});

test('the built site names www.hoprig.com as its address: no address without www, except a released version\'s changelog line', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  // A released version's changelog line says what was true then; its link still works through GitHub Pages' redirect.
  // It is in the changelog page (its HTML and the page data Next keeps beside it, with escaped quotes), its twin and
  // llms-full.txt.
  const history = (f, body) => (/^changelog(\/|\.md$)|^llms-full\.txt$/.test(f) ? body.replaceAll('[hoprig.com](https://hoprig.com)', '').replace(/href=(\\?)"https:\/\/hoprig\.com\1"/g, '') : body);
  const text = builtFiles(out).filter((f) => /\.(html|md|txt|xml|json|js|css|webmanifest)$|^CNAME$/.test(f));
  assert.ok(text.length >= 100, `${text.length} text files`);
  for (const f of text) {
    const body = history(f, fs.readFileSync(path.join(out, f), 'utf8'));
    const at = body.search(/\/\/hoprig\.com|(?<![\w.@-])hoprig\.com\//);
    assert.equal(at, -1, `${f} names the address without www: ${body.slice(Math.max(0, at - 60), at + 60)}`);
  }
  for (const p of pages.filter((x) => x.url !== '/404.html')) {
    const og = /<meta property="og:url" content="([^"]+)"\/>/.exec(fs.readFileSync(path.join(out, fileOfUrl(p.url)), 'utf8'));
    assert.ok(og && og[1].startsWith(`${SITE}/`), `${p.url}: og:url ${og && og[1]}`);
  }
});

test('every built page carries a policy first in its head that allows its own inline scripts by their hashes, and nothing else', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const { inlineScripts } = await import('../../site/scripts/after-build.mjs');
  const html = builtFiles(out).filter((f) => f.endsWith('.html'));
  assert.ok(html.length >= 52, 'every page');
  for (const f of html) {
    const page = fs.readFileSync(path.join(out, f), 'utf8');
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"\/>/.exec(page);
    assert.ok(csp, `${f} has a content security policy`);
    assert.ok(page.indexOf(csp[0]) < page.search(/<script|<link rel="stylesheet"/), `${f}: the policy comes before any script or style`);
    assert.match(csp[1], /^default-src 'none'; script-src 'self'( 'sha256-[A-Za-z0-9+/=]+')*; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self';/, `${f}: only the site's own files`);
    assert.doesNotMatch(csp[1], /unsafe-inline|unsafe-eval|\*|https?:/, f);
    const allowed = new Set([...csp[1].matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]));
    const inline = inlineScripts(page);
    assert.ok(inline.length >= 1, `${f}: the theme script at least`);
    for (const s of inline) assert.ok(allowed.has(createHash('sha256').update(s).digest('base64')), `${f}: an inline script without its hash: ${s.slice(0, 80)}`);
    assert.equal(allowed.size, new Set(inline).size, `${f}: no hash of a script the page does not have`);
    assert.doesNotMatch(page, /\sstyle="|<style\b|\son[a-z]+="/i, `${f}: an inline style or event handler, which the policy blocks`);
  }
});

test('no built file asks another origin for anything, and none holds a home path, a build path, an e-mail address or a private name', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const found = [];
  for (const f of builtFiles(out).filter((x) => /\.(html|css|js|txt|md|xml)$/.test(x))) {
    const body = fs.readFileSync(path.join(out, f), 'utf8');
    if (body.includes(root) || body.includes(os.homedir()) || /\.test-out-|\/_next\/static\/[^"]*\/home\//.test(body)) found.push(`${f}: a path of this computer or of the build`);
    found.push(...privateIn(f, unflight(body))); // Next's page data writes ">git@…" as "\u003egit@…"
    if (f.endsWith('.html')) {
      // What a page loads by itself: scripts, styles, pictures, frames, preloads. A link a person follows is not asked for.
      for (const m of body.matchAll(/<(script|link|img|source|iframe|video|audio)\b[^>]*>/g)) {
        if (m[1] === 'link' && !/rel="(stylesheet|preload|modulepreload|icon|apple-touch-icon|manifest|prefetch|preconnect|dns-prefetch)"/.test(m[0])) continue;
        for (const a of m[0].matchAll(/\s(?:src|href|srcSet|srcset)="([^"]*)"/g)) if (/(^|[\s,])(https?:)?\/\//.test(a[1])) found.push(`${f}: ${m[1]} from ${a[1]}`);
      }
    }
    if (f.endsWith('.css')) for (const m of body.matchAll(/url\(\s*['"]?((?:https?:)?\/\/[^)'"]+)/g)) found.push(`${f}: ${m[1]}`);
    if (f.endsWith('.css')) for (const m of body.matchAll(/@import\s+(?:url\()?['"]?([^'")\s;]+)/g)) found.push(`${f}: @import ${m[1]}`);
  }
  assert.deepEqual(found, []);
});

// ---------- more than today: every page, not only the landing ----------

test('nothing of a paid version on any built page: no price, no sign-in, no account, no "Pro", no address for them', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  // "Sign in" is not in the list: the content speaks of signing in to git and to a Claude account. A way into an
  // account or sign-in area of the site is caught by its address, above.
  const PAID = /\bPro\b|\$\s?\d|€\s?\d|\bper month\b|\bpricing\b|\bsign up\b|\bsubscribe\b|\blog ?in\b|\bmy account\b|\bcheckout\b/i;
  for (const f of builtFiles(out).filter((x) => x.endsWith('.html'))) {
    const page = fs.readFileSync(path.join(out, f), 'utf8');
    // The site's own words: everything but the content's text (a doc may speak of a Claude subscription or /login).
    const frame = page.replace(/<article class="prose[^"]*" data-content="true">[\s\S]*?<\/article>/g, '');
    assert.doesNotMatch(f === 'index.html' ? page : frame, /<a [^>]*href="\/(account|login|signin|sign-in|signup|pricing|pro|billing|checkout)\b/i, `${f}: a link into a paid area`);
    const words = pageText(frame.slice(frame.indexOf('<body')));
    const hit = PAID.exec(words);
    assert.ok(!hit, `${f}: "${hit?.[0]}" in the site's own words`);
  }
});

test('every built page sets its theme before the first paint and starts with a skip link to its content', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  for (const f of builtFiles(out).filter((x) => x.endsWith('.html'))) {
    const page = fs.readFileSync(path.join(out, f), 'utf8');
    const head = page.slice(0, page.indexOf('<body'));
    assert.ok(head.includes("localStorage.getItem('theme')"), `${f}: the theme script is in the head`);
    const body = page.slice(page.indexOf('<body'));
    assert.match(body, /^<body[^>]*>(?:<div hidden=""><!--\$--><!--\/\$--><\/div>)?<a class="skip" href="#main">Skip to the content<\/a>/, `${f}: the skip link comes first`);
    assert.equal((page.match(/<main id="main"/g) || []).length, 1, `${f}: one main`);
    assert.equal((page.match(/<h1\b/g) || []).length, 1, `${f}: one h1`);
  }
});

// ---------- the landing page's story: words and still pictures in the HTML ----------

test('every picture the landing page shows is in site/story, sized for where it is shown, as WebP', async () => {
  const { SHOTS, STEPS, SEE } = await import('../../site/app/(site)/story-data.mjs');
  const { imageSize } = await import('../../site/lib/images.mjs');
  const files = new Set(fs.readdirSync(path.join(root, 'site/story')));
  const names = new Set(SHOTS.map((s) => s.name));
  // A desktop screen at 1280×800 with its 640, 1088 and 2176 forms and its phone-width form; a phone screen alone.
  // A new shot not taken yet stands in with another shot's files (`stand`), named in story-data.mjs.
  const forms = (s, theme) => (s.phone ? [`${s.name}-${theme}.webp`] : [`${s.name}-${theme}.webp`, `${s.name}-${theme}-640.webp`, `${s.name}-${theme}-1088.webp`, `${s.name}-${theme}-2176.webp`, `${s.name}-${theme}-phone.webp`]);
  for (const s of SHOTS) {
    assert.ok(s.alt && s.alt.length >= 30 && s.label, `${s.name}: a description and a label`);
    if (s.stand) assert.ok(names.has(s.stand) && !SHOTS.find((x) => x.name === s.stand).stand, `${s.name}: stands in with a shot that is there`);
    const taken = forms(s, 'light').filter((f) => files.has(f));
    if (s.stand && !taken.length) continue;
    assert.deepEqual(taken, forms(s, 'light'), `${s.name}: every form in the light theme (site/scripts/story-shots.mjs makes them)`);
    for (const f of [...taken, ...forms(s, 'dark').filter((x) => files.has(x))]) {
      const { width, height } = imageSize(path.join(root, 'site/story', f));
      const want = /-phone\.webp$|^[\w-]+-phone-(light|dark)\.webp$/.test(f) || s.phone ? [[780, 1688], [786, 1704]] : /-640\./.test(f) ? [[640, 400]] : /-1088\./.test(f) ? [[1088, 680]] : /-2176\./.test(f) ? [[2176, 1360]] : [[1280, 800]];
      assert.ok(want.some(([w, h]) => w === width && h === height), `${f}: ${width}×${height}, want ${want.map((x) => x.join('×')).join(' or ')}`);
      assert.ok(fs.statSync(path.join(root, 'site/story', f)).size <= 140 * 1024, `${f}: at most 140 KB`);
    }
  }
  // Nothing in the folder that the page does not show.
  for (const f of files) assert.ok(names.has(f.replace(/-(light|dark)(-640|-1088|-2176|-phone|-phone-top)?\.webp$/, '')), `site/story/${f} is not one of the landing page's pictures`);
  for (const f of [...files].filter((x) => x.endsWith('-phone-top.webp'))) assert.match(f, /^home-(light|dark)-phone-top\.webp$/, `${f}: only Home has a phone top`);
  assert.deepEqual([...files].filter((f) => /-dark/.test(f)), [], 'light pictures only: the site shows them in both themes');
  for (const theme of ['light']) {
    const f = path.join(root, 'site/story', `home-${theme}-phone-top.webp`);
    assert.deepEqual(imageSize(f), { width: 780, height: 1040 }, `home-${theme}-phone-top.webp: 780×1040`);
    assert.ok(fs.statSync(f).size <= 60_000, `home-${theme}-phone-top.webp: within the first screen's picture budget`);
  }
  // Four steps, each one desktop and one phone picture with one label; six frames of one example.
  assert.equal(STEPS.length, 4);
  for (const step of STEPS) {
    for (const k of ['desktop', 'phone']) assert.ok(names.has(step[k]), `${step.id}: its ${k} picture ${step[k]} is a shot`);
    assert.ok(step.label && step.label.length <= 60, `${step.id}: one short label`);
  }
  assert.equal(SEE.length, 6, 'See it work: six frames');
  for (const f of SEE) assert.ok(names.has(f.shot) && ['desktop', 'phone'].includes(f.device) && f.caption.length <= 90, `${f.shot}: a frame of a known shot on a device, with a short caption`);
  assert.ok(SEE.some((f) => /Fix the cart total/.test(f.caption)) && STEPS.some((s) => /Fix the cart total/.test(s.text)), 'one running example, the demo\'s "Fix the cart total"');
  assert.match(fs.readFileSync(path.join(root, 'src/demo/chat.mjs'), 'utf8'), /Fix the cart total/, 'the demo has that chat');
});

test('the story and See it work are in the built HTML: words, described pictures, lazy, sized, one file per theme', { skip: needsBuild }, async () => {
  const { SHOTS, STEPS, SEE } = await import('../../site/app/(site)/story-data.mjs');
  const out = await nextBuild();
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const unescape = (s) => s.replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const imgs = (part) => [...part.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  for (const step of STEPS) {
    const part = new RegExp(`<li class="step" id="story-${step.id}"[\\s\\S]*?</figure></li>`).exec(html)?.[0];
    assert.ok(part, `${step.id}: a section of its own`);
    assert.ok(unescape(part).includes(`>${step.title}</h3>`), `${step.id}: its heading`);
    assert.ok(unescape(part).includes(step.text), `${step.id}: its sentence`);
    assert.ok(unescape(part).includes(`<figcaption class="pair-label">${step.label}</figcaption>`), `${step.id}: one label`);
    const pics = imgs(part);
    assert.equal(pics.length, 2, `${step.id}: one desktop and one phone picture`);
    for (const [img, name] of [[pics[0], step.desktop], [pics[1], step.phone]]) {
      assert.ok(unescape(img).includes(`alt="${SHOTS.find((x) => x.name === name).alt}"`), `${name}: described`);
      assert.match(img, /width="\d+" height="\d+"/, `${name}: its size`);
      assert.match(img, /loading="lazy"/, `${name}: loaded when it comes near`);
    }
  }
  const see = /<section class="see"[\s\S]*?<\/section>/.exec(html)?.[0];
  assert.ok(see, 'See it work is on the page');
  // Why Hoprig comes right under the first screen (round of 17 Dec 2026), See it work right after it.
  assert.ok(html.indexOf('class="hero"') < html.indexOf('id="why-hoprig"') && html.indexOf('id="why-hoprig"') < html.indexOf('class="see"') && html.indexOf('class="see"') < html.indexOf('id="what-does-hoprig-do"'), 'under the first screen and Why Hoprig');
  for (const f of SEE) assert.ok(unescape(see).includes(f.caption), `the caption "${f.caption}"`);
  // Each frame is a picture fetched when shown: one shown per device at first, the others hidden, all lazy.
  const frames = [...see.matchAll(/<div class="see-pic" data-at="(\d)"( hidden="")?>/g)];
  assert.equal(frames.length, SEE.length, 'a picture per frame');
  assert.equal(frames.filter((m) => !m[2]).length, 2, 'one desktop and one phone picture shown at first');
  for (const img of imgs(see)) assert.match(img, /loading="lazy"/);
  assert.doesNotMatch(see, /<video|\.mp4|\.webm|autoplay/, 'no video file');
  // One <img> per picture: the light file in the <img>, a dark file only in a source the theme picks.
  for (const img of imgs(html.slice(html.indexOf('class="see"')))) assert.doesNotMatch(img, /src="\/story\/[^"]*-dark/, 'the <img> is the light file');
});

test('See it work plays only in view, never with reduced motion, and waits for the page to load; with scripts off it is a list', () => {
  const player = siteFile('app/(site)/SeePlayer.tsx');
  assert.match(player, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(player, /if \(!started && !reduce\.matches\) \{ started = true; go\(\); \}/, 'by itself once, in view, without reduced motion');
  assert.match(player, /const onReduce = \(\) => \{ if \(reduce\.matches\) stop\(\); \};/, 'and stops when reduced motion is asked for later');
  assert.match(player, /if \(!seen\) \{ if \(timer\) stop\(\); return; \}/, 'out of view it stops');
  assert.match(player, /addEventListener\('load', arm, \{ once: true \}\)/, 'after the page has loaded');
  const css = siteFile('app/(site)/story.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /:root:not\(\[data-js\]\) \.see-play \{ display: none; \}/, 'no Play without a script');
  assert.match(css, /:root:not\(\[data-js\]\) \.see-pick \{ cursor: default; pointer-events: none; \}/, 'the captions are a list without a script');
  // No animation library and no 3D: the site's packages are exactly these.
  assert.deepEqual(Object.keys(sitePkg.dependencies).sort(), ['next', 'react', 'react-dom', 'sharp']);
});

test('the built landing page loads no 3D code: no chunk holds a WebGL renderer, and no canvas is drawn', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const chunks = fs.readdirSync(path.join(out, '_next/static/chunks')).filter((f) => f.endsWith('.js'));
  for (const f of chunks) assert.doesNotMatch(fs.readFileSync(path.join(out, '_next/static/chunks', f), 'utf8'), /WebGLRenderer/, f);
  assert.doesNotMatch(html, /<canvas/);
});

test('the landing page\'s first screen keeps to its budget: its HTML, styles, scripts and picture, and no font file', { skip: needsBuild }, async () => {
  const out = await nextBuild();
  const { gzipSync } = await import('node:zlib');
  const html = fs.readFileSync(path.join(out, 'index.html'));
  const gz = (f) => gzipSync(fs.readFileSync(path.join(out, f))).length;
  const named = (re) => [...new Set([...String(html).matchAll(re)].map((m) => m[1].slice(1)))];
  // Measured 20 Nov 2026 (gzip, as GitHub Pages sends text): HTML 21.6 KB, styles 8.0 KB, scripts 176 KB, picture 45 KB.
  // The budget leaves room to grow a little; a step past it is a choice to make, not a slip.
  const budget = { html: 32_000, css: 12_000, js: 200_000, picture: 60_000 };
  assert.ok(gzipSync(html).length <= budget.html, `index.html: ${gzipSync(html).length} B gzip`);
  const css = named(/<link rel="stylesheet" href="([^"]+)"/g).reduce((n, f) => n + gz(f), 0);
  assert.ok(css <= budget.css, `the first screen's styles: ${css} B gzip`);
  const js = named(/<script src="([^"]+)"/g).reduce((n, f) => n + gz(f), 0);
  assert.ok(js > 0 && js <= budget.js, `the first screen's scripts: ${js} B gzip`);
  const picture = /<img class="shot" src="([^"]+)"/.exec(String(html))[1].slice(1);
  assert.ok(fs.statSync(path.join(out, picture)).size <= budget.picture, `${picture}: ${fs.statSync(path.join(out, picture)).size} B`);
  // A phone fetches its own first picture instead: within the same budget.
  for (const f of named(/srcSet="(\/story\/home-(?:light|dark)-phone-top\.webp)"/g)) assert.ok(fs.statSync(path.join(out, f)).size <= budget.picture, `${f}: ${fs.statSync(path.join(out, f)).size} B`);
  assert.equal(named(/srcSet="(\/story\/home-(?:light|dark)-phone-top\.webp)"/g).length, 1, 'the phone picture is named by the first screen');
  // The type is the computer's own (a system font stack): nothing to download, no flash of another font.
  assert.deepEqual(builtFiles(out).filter((f) => /\.(woff2?|ttf|otf|eot)$/.test(f)), [], 'no font file is built');
  assert.doesNotMatch(siteFile('design/tokens.css') + siteFile('design/kit.css'), /@font-face/);
});

// ---------- the rest of the landing page (SITE.md section 2), from site/content/index.md ----------

test('the built landing page holds every part of its content, the use cases as cards, and nothing of a paid version', { skip: needsBuild }, async () => {
  const { frontMatter } = await import('../../site/lib/markdown.mjs');
  const out = await nextBuild();
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const { body } = frontMatter(fs.readFileSync(path.join(root, 'site/content/index.md'), 'utf8'));
  // Every "## " part of the content is a band with its title.
  const titles = [...body.matchAll(/^## (.*)$/gm)].map((m) => m[1].trim());
  assert.ok(titles.length >= 6, 'the content\'s parts are found');
  for (const t of titles) assert.match(html, new RegExp(`<h2 id="[\\w-]+" class="t-h2 band-title">${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '(?:\'|&#x27;)')}</h2>`), `a band for "${t}"`);
  // The three things, the steps, the comparison and every question, in words.
  for (const h of [...body.matchAll(/^### (.*)$/gm)].map((m) => m[1].trim())) assert.ok(text.includes(h), `"${h}" is on the page`);
  assert.match(html, /<div class="table table-wide"><table>/, 'the comparison table');
  // The story sits after the three things.
  assert.ok(html.indexOf('id="what-does-hoprig-do"') < html.indexOf('data-story') && html.indexOf('data-story') < html.indexOf('id="who-it-is-for"'), 'the story follows the three things');
  // The use cases in their four groups: each group's first three as cards that lead to their pages, and a link to
  // the group in full on /use-cases/, where every use case is a card.
  const { USE_CASE_GROUPS } = await import('../../site/lib/usecase-groups.mjs');
  const all = fs.readFileSync(path.join(out, 'use-cases/index.html'), 'utf8');
  for (const g of USE_CASE_GROUPS) {
    for (const [i, slug] of g.slugs.entries()) {
      const card = new RegExp(`<a class="card" href="/use-cases/${slug}/">`);
      if (i < 3) assert.match(html, card, `a card for ${slug} on the landing page`);
      else assert.doesNotMatch(html, card, `${slug} only on /use-cases/`);
      assert.match(all, card, `a card for ${slug} on /use-cases/`);
    }
    assert.match(html, new RegExp(`<a href="/use-cases/#${g.id}">All ${g.slugs.length}: `), `${g.name}: a link to all of them`);
    assert.match(all, new RegExp(`<h2 id="${g.id}">`), `/use-cases/ has the group ${g.name}`);
  }
  // Every install line copies exactly the install command.
  const copies = [...html.matchAll(/data-copy="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  // W-05: the install lines twice, on the first screen and at Start now; How it works points up to them.
  const groups = [...html.matchAll(/<div class="installs" id="([\w-]+)" data-installs/g)].map((m) => m[1]);
  assert.equal(groups.length, 2, `the install lines twice: ${groups.join(', ')}`);
  assert.equal(groups[0], 'install', 'the first is the one the header leads to');
  assert.ok(html.indexOf(`id="${groups[1]}"`) > html.indexOf('id="start-now"'), 'the second at Start now');
  assert.match(html, /Paste <a href="#install">the line of your system<\/a> at the top of this page/, 'How it works points up to it');
  assert.equal(copies.length, 6, 'three systems, twice');
  const { INSTALLS } = await import('../../site/lib/seo.mjs');
  for (const c of copies) assert.ok(INSTALLS.some((s) => s.command === c), `a copy button copies one of the three install lines: ${c}`);
  // Nothing of a paid version: no price, no sign-in or account, no "Pro".
  assert.doesNotMatch(text, /\bPro\b|\$\s?\d|€\s?\d|\bper month\b|\bpricing\b|\bsign up\b|\bsubscribe\b|\blog ?in\b|\bmy account\b/i);
});

// The site rows of `hoprig check` (src/check/site.mjs) on made pages: each fault of the search basics and of the page
// weight fails with its place, a clean page passes, a noindex on a staging address is said and not counted; a project
// that looks like a public website is shown once for his yes and gets no site rows before it; the running preview's
// address is read from what Hoprig keeps about previews.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const site = await import('../../src/check/site.mjs');
const { pageFaults, siteRows, looksPublic, builtFolder, previewAddress, BOUNDS } = site;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l6b-site-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const CLEAN = `<!doctype html><html lang="en"><head>
<title>Shop for plants</title>
<meta name="description" content="Plants for every room, sent the same day.">
<link rel="canonical" href="https://shop.example.com/">
<link rel="stylesheet" href="/a.css">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Shop"}</script>
<script src="/app.js" defer></script>
</head><body><h1>Plants</h1>
<img src="/leaf.png" alt="A leaf" width="10" height="10">
<a href="/about/">About</a> <a href="https://elsewhere.example.org/">Out</a> <a href="#top">Top</a>
</body></html>`;

/** A built site in a folder of its own: the clean page, an about page, the files a search engine asks for. */
function built(name, pages = {}, extra = {}) {
  const dir = fs.mkdtempSync(path.join(root, `${name}-`));
  const out = path.join(dir, 'out');
  const files = { 'index.html': CLEAN, 'about/index.html': CLEAN.replace('href="/about/"', 'href="/"'), 'a.css': 'body{}', 'app.js': 'let a;', 'leaf.png': 'png', 'robots.txt': 'User-agent: *\n', 'sitemap.xml': '<urlset/>', ...pages };
  for (const [f, c] of Object.entries(files)) {
    if (c === null) continue;
    fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
    fs.writeFileSync(path.join(out, f), c);
  }
  for (const [f, c] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  fs.writeFileSync(path.join(dir, 'next.config.mjs'), 'export default {};\n');
  return dir;
}
const yes = () => 'yes';
const rowOf = (rows, id) => rows.find((r) => r.id === id);

test('a clean built site: both rows pass, an advice for llms.txt is said and not counted', async () => {
  const dir = built('clean');
  const rows = await siteRows({ dir, choice: yes });
  assert.deepEqual(rows.map((r) => `${r.id}:${r.state}`), ['site:passed', 'page weight:passed'], JSON.stringify(rows));
  assert.match(rowOf(rows, 'site').note, /2 pages read/);
  assert.match(rowOf(rows, 'site').note, /no llms\.txt \(advice\)/);
});

test('each search basic fails with its place', () => {
  const bad = `<html><head><title>${'t'.repeat(61)}</title><meta name="robots" content="noindex">
<script type="application/ld+json">{"broken": </script></head>
<body><h1>a</h1><h1>b</h1><img src="/x.png"><img src="/y.png" alt="y"><a href="/gone">gone</a></body></html>`;
  const f = pageFaults(bad, { page: 'shop.html', exists: (u) => u !== '/gone' });
  assert.deepEqual(f.faults, [
    'shop.html: title is 61 characters (60 at most)',
    'shop.html: no description',
    'shop.html: 2 h1 headings (one)',
    'shop.html: no lang on <html>',
    'shop.html: no canonical address',
    'shop.html: noindex on an address that is not a staging one',
    'shop.html: structured data that does not parse',
    'shop.html: image /x.png has no alt',
    'shop.html: image /x.png has no width and height',
    'shop.html: image /y.png has no width and height',
    'shop.html: link /gone does not answer',
  ]);
  assert.deepEqual(pageFaults('<a href="/50%">x</a>', { page: 'p', exists: (u) => u === '/50%' }).faults.filter((x) => /link/.test(x)), [], 'a broken escape is asked as written');
  assert.deepEqual(pageFaults('<html lang="en"><head><title>a</title></head><body></body></html>', { page: 'p' }).faults.filter((x) => /h1|description/.test(x)), ['p: no description', 'p: no h1']);
  assert.deepEqual(pageFaults(`<html><head><meta name="description" content="${'d'.repeat(161)}"></head></html>`, { page: 'p' }).faults.filter((x) => /description/.test(x)), ['p: description is 161 characters (160 at most)']);
});

test('a noindex on a staging address is said, not counted; on the production address it fails', () => {
  const page = (host) => CLEAN.replace('<title>', '<meta name="robots" content="noindex, nofollow"><title>').replace('https://shop.example.com/', `https://${host}/`);
  for (const host of ['staging.shop.example.com', 'shop-preview.example.com', 'shop.vercel.app', 'dev.shop.example.com']) {
    const f = pageFaults(page(host), { page: 'index.html', exists: () => true });
    assert.deepEqual(f.faults, [], host);
    assert.deepEqual(f.notes, ['index.html: noindex on a staging address (said, not counted)'], host);
  }
  assert.deepEqual(pageFaults(page('shop.example.com'), { page: 'index.html', exists: () => true }).faults, ['index.html: noindex on an address that is not a staging one']);
  assert.deepEqual(pageFaults(CLEAN, { page: 'i', address: 'https://staging.example.com/', exists: () => true, headers: { 'x-robots-tag': 'noindex' } }).notes, ['i: noindex on a staging address (said, not counted)'], 'a header counts as a mark');
});

test('a built site without robots.txt or sitemap.xml, and a broken link, fails the site row with the places', async () => {
  const dir = built('missing', { 'robots.txt': null, 'sitemap.xml': null, 'index.html': CLEAN.replace('/about/', '/nowhere/') });
  const r = rowOf(await siteRows({ dir, choice: yes }), 'site');
  assert.equal(r.state, 'failed');
  assert.deepEqual(r.places, ['robots.txt not found', 'sitemap.xml not found', 'index.html: link /nowhere/ does not answer']);
});

test('page weight: scripts, styles, images and HTML over their bounds, and a script that blocks the first paint', async () => {
  const head = '<script src="/big.js"></script><link rel="stylesheet" href="/big.css">';
  const dir = built('heavy', {
    'index.html': CLEAN.replace('</head>', `${head}</head>`).replace('</body>', `<img src="/big.png" alt="b" width="1" height="1">${'<p>x</p>'.repeat(BOUNDS.html / 8)}</body>`),
    'big.js': 'x'.repeat(BOUNDS.script + 1),
    'big.css': 'x'.repeat(BOUNDS.style + 1),
    'big.png': Buffer.alloc(BOUNDS.image + 1),
  });
  const r = rowOf(await siteRows({ dir, choice: yes }), 'page weight');
  assert.equal(r.state, 'failed');
  const p = r.places.join('\n');
  assert.match(p, /^index\.html: HTML 101 KB \(100 KB at most\)$/m);
  assert.match(p, /^index\.html: scripts 201 KB \(200 KB at most\)$/m);
  assert.match(p, /^index\.html: styles 101 KB \(100 KB at most\)$/m);
  assert.match(p, /^index\.html: images 1001 KB \(1000 KB at most\)$/m);
  assert.match(p, /index\.html: render-blocking script \/big\.js/);
  assert.doesNotMatch(p, /about/, 'the light page passes');
});

test('a project that looks like a public website is shown once for his yes; no yes, no site rows run', async () => {
  const dir = built('ask');
  assert.deepEqual(looksPublic(dir), { public: true, from: 'next.config.mjs' });
  const rows = await siteRows({ dir, choice: () => null });
  assert.deepEqual(rows, [{ id: 'site', state: 'notchecked', why: 'this looks like a public website (next.config.mjs); say once whether it is: hoprig check --confirm' }]);
  assert.deepEqual(await siteRows({ dir, choice: () => 'no' }), [], 'his no: a tool or an app takes only the light rows');
  const lib = fs.mkdtempSync(path.join(root, 'lib-'));
  fs.writeFileSync(path.join(lib, 'package.json'), '{"name":"lib"}');
  assert.deepEqual(looksPublic(lib), { public: false, from: null });
  assert.deepEqual(await siteRows({ dir: lib, choice: () => null }), [], 'a library is not asked');
  for (const f of ['public/robots.txt', 'src/pages/index.astro', 'astro.config.mjs', '_config.yml']) {
    const d = fs.mkdtempSync(path.join(root, 'kind-'));
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), 'x');
    assert.equal(looksPublic(d).public, true, f);
  }
});

test('a site he said yes to, with nothing built and no preview, is not checked and says how', async () => {
  const dir = fs.mkdtempSync(path.join(root, 'unbuilt-'));
  fs.writeFileSync(path.join(dir, 'next.config.mjs'), '');
  assert.equal(builtFolder(dir), null);
  assert.deepEqual(await siteRows({ dir, choice: yes }), [
    { id: 'site', state: 'notchecked', why: 'no built pages and no running preview (build the site, or start it with Preview)' },
    { id: 'page weight', state: 'notchecked', why: 'no built pages and no running preview (build the site, or start it with Preview)' },
  ]);
});

test('a running preview is read over its address: pages, links, robots.txt and sitemap.xml', async () => {
  const pages = {
    '/': CLEAN.replace('href="/about/"', 'href="/about/"').replace('</body>', '<a href="/missing">m</a></body>'),
    '/about/': CLEAN,
    '/a.css': 'body{}', '/app.js': 'let a;', '/leaf.png': 'png', '/robots.txt': 'User-agent: *', '/sitemap.xml': '<urlset/>',
  };
  const server = http.createServer((req, res) => {
    const body = pages[req.url];
    if (body === undefined) return res.writeHead(404).end('no');
    res.writeHead(200, { 'content-type': req.url.endsWith('/') ? 'text/html' : 'text/plain' }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const dir = fs.mkdtempSync(path.join(root, 'live-'));
    fs.writeFileSync(path.join(dir, 'next.config.mjs'), '');
    const rows = await siteRows({ dir, choice: yes, address: `http://127.0.0.1:${server.address().port}/` });
    assert.deepEqual(rowOf(rows, 'site').places, ['/: link /missing does not answer']);
    assert.equal(rowOf(rows, 'page weight').state, 'passed');
    const other = await siteRows({ dir, choice: yes, address: 'http://192.0.2.1/' });
    assert.equal(other[0].state, 'notchecked', 'only a preview on this computer is read');
  } finally {
    server.close();
  }
});

test('the preview address comes from what Hoprig keeps about previews: a running record of this folder only', () => {
  const dir = fs.mkdtempSync(path.join(root, 'kept-'));
  const real = fs.realpathSync(dir);
  const records = [
    { id: 'a', dir: real, state: 'stopped', port: 4100 },
    { id: 'b', dir: path.join(real, 'other'), state: 'running', port: 4200 },
  ];
  assert.equal(previewAddress(dir, { records: () => records }), null);
  records.push({ id: 'c', dir: real, state: 'running', port: 4300 });
  assert.equal(previewAddress(dir, { records: () => records }), 'http://127.0.0.1:4300/');
});

// Code scan alert 158: a browser ends a script at "</script >" (and "</SCRIPT>") too; the check reads the page as it does.
test('alert 158: a script that ends with a space or in capitals is still a script', () => {
  const page = `<html lang="en"><head><title>a</title>
<script type="application/ld+json">{"broken": </script >
<SCRIPT>document.write("<h1>no</h1><a href='/gone'>x</a>")</SCRIPT  ></head>
<body><h1>a</h1></body></html>`;
  const f = pageFaults(page, { page: 'p', exists: (u) => u !== '/gone' }).faults;
  assert.ok(f.includes('p: structured data that does not parse'), f.join('\n'));
  assert.ok(!f.some((x) => /h1 headings|link \/gone/.test(x)), f.join('\n'));
});

// Code scan alert 177: a browser also ends a script at an end tag with words after its name ("</script foo>", even
// over a line break), but not at "</scripts>"; the check reads the page as it does.
test('alert 177: a script whose end tag carries words after its name is still a script', () => {
  const page = `<html lang="en"><head><title>a</title>
<script type="application/ld+json">{"broken": </script foo>
<SCRIPT>document.write("<h1>no</h1><a href='/gone'>x</a>")</script\t\n bar></head>
<body><h1>a</h1></body></html>`;
  const f = pageFaults(page, { page: 'p', exists: (u) => u !== '/gone' }).faults;
  assert.ok(f.includes('p: structured data that does not parse'), f.join('\n'));
  assert.ok(!f.some((x) => /h1 headings|link \/gone/.test(x)), f.join('\n'));
  // "</scripts>" and "</script-x>" are no end tags of a script: what follows them is still script text.
  for (const other of ['</scripts>', '</script-x>']) assert.equal(site.readPage(`<script>a${other}<h1>x</h1></script><h1>b</h1>`).h1, 1, other);
});

// Code scan alert 187: comments are taken out in the same pass as scripts, as a browser reads them: a "<!--" inside a
// script is script text (it hides nothing after the script), and a comment never closed runs to the end of the page.
test("alert 187: a comment marker inside a script hides nothing, an open comment hides the rest", () => {
  assert.equal(site.readPage(`<script>s="<!--"</script><h1>a</h1><script>t="-->"</script>`).h1, 1);
  assert.equal(site.readPage("<h1>a</h1><!-- <h1>b</h1>").h1, 1);
  assert.equal(site.readPage("<!-- <script> --><h1>a</h1>").h1, 1);
});

// A2: an address opened in a fresh tab drew nothing (not even the menu) until every module of the page had loaded:
// app.js imports about 210 of them before its first frame (measured on the demo: the menu at 0.6 to 1.0 s on a fast
// computer, over 2 s on a loaded one). index.html now holds the frame itself (the menu column, the page head and
// loading rows), drawn with the page's own style sheets before any script runs; the first frame of shell.js replaces
// it. Nothing is fetched for it that the page does not fetch already.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const html = fs.readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
const app = /<div id="app"[^>]*>([\s\S]*?)\n  <\/div>\n<\/body>/.exec(html);

test('the frame is in the page itself: the menu, the page head and loading rows, before any script', () => {
  assert.ok(app, 'the app element holds the frame');
  const inner = app[1];
  assert.match(inner, /<nav class="sidebar" aria-hidden="true">/);
  assert.match(inner, /<span class="side-name">Hoprig<\/span>/);
  assert.match(inner, /<main class="page">[\s\S]*<header class="pagehead">/);
  assert.equal((inner.match(/class="card skeleton"/g) || []).length, 3, 'three loading rows, as Home draws them');
  assert.match(inner, /<nav class="bottombar" aria-hidden="true">/, 'the phone bar too');
  assert.match(html, /<body class="has-nav">/, 'laid out as a page with the menu');
  assert.doesNotMatch(inner, /<script|style=/, 'no script and no inline style in it');
});

test('nothing new is fetched for it: its one picture is the icon the page loads already', () => {
  const srcs = [...app[1].matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['icon.svg']);
  assert.match(html, /<link rel="icon" href="icon.svg"/);
});

test('the first frame replaces it: shell.js fills the app element, a session page takes the class off', () => {
  const shell = fs.readFileSync(new URL('../../web/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /fill\(app, side, h\('div\.shell-main'/);
  assert.match(shell, /document\.body\.classList\.remove\('has-nav'/);
  const appjs = fs.readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
  assert.match(appjs, /document\.body\.classList\.remove\('has-nav'\);\n\s+stop = openSession/);
});

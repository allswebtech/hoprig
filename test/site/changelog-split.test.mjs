// The changelog split (round of 16 Dec 2026, W-07): site/content/changelog.md stays one file of released history,
// and the site shows it as releases newest first, each with a top of at most five lines (the bold titles of its first
// points, as written), the rest folded, and a page of its own at /changelog/<version>/. Every old address of a part of
// the page still leads there (test/site/fixtures/changelog-anchors.txt, taken from the page before the split; the
// built page is checked in site.test.mjs). Reads the content layer only: no build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { loadPages } = await import('../../site/lib/pages.mjs');
const { releasesOf, splitChangelog, TOP } = await import('../../site/lib/changelog.mjs');
const pages = await loadPages(root);
const changelog = pages.find((p) => p.url === '/changelog/');
const releases = releasesOf(changelog.markdown);
const versions = [...changelog.markdown.matchAll(/^## (\d+\.\d+\.\d+) \(/gm)].map((m) => m[1]);

test('every release of the file is a release, newest first, with a top of five lines or fewer taken word for word', () => {
  assert.ok(versions.length >= 40, `the releases are found (${versions.length})`);
  assert.deepEqual(releases.filter((r) => r.version).map((r) => r.version), versions, 'in the file\'s order');
  const num = (v) => v.split('.').reduce((n, x) => n * 1000 + Number(x), 0);
  for (let i = 1; i < versions.length; i++) assert.ok(num(versions[i - 1]) > num(versions[i]), `${versions[i - 1]} before ${versions[i]}`);
  assert.equal(TOP, 5);
  for (const r of releases) {
    assert.ok(r.top.length <= TOP, `${r.heading}: ${r.top.length} lines`);
    // No new writing: each line is the bold title of one of the block's points, as it stands.
    for (const t of r.top) assert.ok(r.block.includes(`- **${t}**`), `${r.heading}: "${t}" is a bold title of its block`);
    const bold = [...r.block.matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1].trim());
    assert.deepEqual(r.top, bold.slice(0, TOP), `${r.heading}: the first bold titles, in order`);
  }
});

test('the page shows each release\'s top over its folded block, and keeps every heading and id of the text', () => {
  const html = splitChangelog(changelog.body, changelog.markdown);
  const sections = [...html.matchAll(/<section class="release" aria-labelledby="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(sections, releases.map((r) => r.id), 'one section per release, in order');
  for (const r of releases) {
    const part = new RegExp(`<section class="release" aria-labelledby="${r.id}">([\\s\\S]*?)</section>`).exec(html)[1];
    assert.match(part, new RegExp(`^<h2 id="${r.id}">`), `${r.heading}: its heading first`);
    if (r.top.length) assert.equal((/<ul class="release-top">([\s\S]*?)<\/ul>/.exec(part)?.[1].match(/<li>/g) || []).length, r.top.length, `${r.heading}: its top`);
    assert.match(part, /<details class="release-all"><summary>Everything in /, `${r.heading}: the rest folded`);
    if (r.version) assert.ok(part.includes(`<a href="/changelog/${r.version}/">`), `${r.heading}: a link to its page`);
  }
  // The text itself is all there: every id of the page before the split, and nothing more than the fold around it.
  const ids = (h) => [...h.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(ids(html), ids(changelog.body), 'the same ids as the text before the split');
  const old = fs.readFileSync(path.join(root, 'test/site/fixtures/changelog-anchors.txt'), 'utf8').split('\n').filter(Boolean);
  const kept = new Set(ids(html));
  const lost = old.filter((id) => !kept.has(id));
  // The one id of the frame's (the skip link's target) is not the text's: the built page has it (site.test.mjs).
  assert.deepEqual(lost, ['main'], 'every old anchor of the text is in the text');
});

test('every release has a page of its own with its whole block, a title, a description and a way back', () => {
  const own = pages.filter((p) => p.kind === 'release');
  assert.deepEqual(own.map((p) => p.url), versions.map((v) => `/changelog/${v}/`), 'one page per release, at /changelog/<version>/');
  for (const p of own) {
    const r = releases.find((x) => x.version === p.data.version);
    assert.equal(p.title, `Version ${r.version}`);
    assert.ok(p.description.length >= 70 && p.description.length <= 160, `${p.url}: description ${p.description.length} characters`);
    assert.ok(p.description.startsWith(`What changed in Hoprig ${r.version} (${r.date})`), p.url);
    assert.ok(p.markdown.includes(`[Every version](/changelog/#${r.id})`), `${p.url}: a way back to its place`);
    // The whole block, its headings one level up under the page's one h1.
    const body = r.block.replace(/^(#{3,6})(\s)/gm, (_, h, sp) => `${h.slice(1)}${sp}`);
    assert.ok(p.markdown.includes(body), `${p.url}: the whole block`);
    assert.equal((p.markdown.match(/^# /gm) || []).length, 1, `${p.url}: one h1`);
    assert.equal(p.file, 'site/content/changelog.md', `${p.url}: edited where the text is`);
  }
});

test('site/content/changelog.md is the one source: no release text lives anywhere else on the site', () => {
  for (const f of fs.readdirSync(path.join(root, 'site/content'))) assert.ok(!/^changelog-|^releases?\b/.test(f), `site/content/${f}`);
  assert.ok(!fs.existsSync(path.join(root, 'site/content/changelog')), 'no folder of release files');
});

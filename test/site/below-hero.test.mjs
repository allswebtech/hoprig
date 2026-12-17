// The landing page below its first screen and the lists it leads to (round of 16 Dec 2026): the use cases in four
// groups at the same addresses (W-03), the docs index in five groups with one line each (W-13), the proof line with
// the stars read at build time and every fact dated (W-06), and the short answers about the Operator and Tia (W-04)
// and about a second Claude account (W-16). Reads files and the content layer only: no build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const { frontMatter } = await import('../../site/lib/markdown.mjs');
const { loadPages, docGroups, useCaseGroups, DOC_GROUPS } = await import('../../site/lib/pages.mjs');
const { USE_CASE_GROUPS } = await import('../../site/lib/usecase-groups.mjs');
const proof = await import('../../site/lib/proof.mjs');
const { REPO } = await import('../../site/lib/sources.mjs');
const pages = await loadPages(root);
const { data, body } = frontMatter(read('site/content/index.md'));
const flat = (s) => s.replace(/^> ?/gm, '').replace(/\s+/g, ' ');

test('the use cases are in four groups, each page in exactly one, at the addresses of today', () => {
  assert.deepEqual(USE_CASE_GROUPS.map((g) => g.name), ['Start and set up', 'Several computers and the phone', 'Keep going', 'In order and ready for real use']);
  const files = fs.readdirSync(path.join(root, 'site/content/use-cases')).filter((f) => f.endsWith('.md') && f !== 'index.md').map((f) => f.replace(/\.md$/, '')).sort();
  const grouped = USE_CASE_GROUPS.flatMap((g) => g.slugs);
  assert.deepEqual([...grouped].sort(), files, 'every use case once, and no group names a page that is not there');
  for (const g of USE_CASE_GROUPS) assert.ok(g.slugs.length >= 3 && g.slugs.length <= 6, `${g.name}: 3 to 6 cards`);
  // The order of the groups is the order everywhere: the pager, llms.txt, the cards.
  const list = useCaseGroups(pages).flatMap((g) => g.pages.map((p) => p.url));
  assert.deepEqual(list, grouped.map((s) => `/use-cases/${s}/`));
  for (const f of files) assert.doesNotMatch(read(`site/content/use-cases/${f}.md`), /^order:/m, `${f}: no second order to drift from the groups`);
  // /use-cases/ shows the four groups in full, each a heading of its own that the landing page links to.
  const index = pages.find((p) => p.url === '/use-cases/');
  for (const g of USE_CASE_GROUPS) {
    const part = new RegExp(`<h2 id="${g.id}">${g.name}</h2><div class="cards">([\\s\\S]*?)</div>`).exec(index.body)?.[1];
    assert.ok(part, `/use-cases/ has the group ${g.name}`);
    assert.equal((part.match(/<a class="card"/g) || []).length, g.slugs.length, `${g.name}: every card`);
  }
  assert.ok(index.twin.includes(`## ${USE_CASE_GROUPS[0].name}\n\n- [`), 'the Markdown twin has the groups too');
  // The landing page shows each group's first three and a link to all of them.
  const sections = read('site/app/(site)/Sections.tsx');
  assert.match(sections, /const SHOWN = 3;/);
  assert.match(sections, /g\.cases\.slice\(0, SHOWN\)/);
  assert.match(sections, /<a href=\{`\/use-cases\/#\$\{g\.id\}`\}>\{`All \$\{g\.cases\.length\}: /);
});

test('the docs index has five groups and one line per doc, and every doc is in a group', () => {
  assert.deepEqual(DOC_GROUPS.map(([g]) => g), ['Start and set up', 'Several computers and the phone', 'Keep going', 'Reference', 'Trust']);
  assert.deepEqual(Object.fromEntries(DOC_GROUPS), {
    'Start and set up': ['install', 'chat', 'computer-setup', 'workspace', 'skills'],
    'Several computers and the phone': ['computers', 'public-link', 'hub'],
    'Keep going': ['usage-limits', 'work', 'automations', 'tia'],
    Reference: ['commands', 'facts', 'questions'],
    Trust: ['security', 'is-this-allowed', 'where-it-runs', 'not-proven-yet'],
  });
  const docs = pages.filter((p) => p.kind === 'doc');
  const placed = docGroups(pages).flatMap(([, list]) => list.map((p) => p.url));
  assert.deepEqual([...placed].sort(), docs.map((p) => p.url).sort(), 'every doc once, the others under Reference');
  const index = pages.find((p) => p.url === '/docs/');
  for (const p of docs) {
    assert.ok(p.description && p.description.length >= 30, `${p.url}: one line on what you will learn`);
    assert.ok(index.body.includes(`<a href="${p.url}"><strong>`), `${p.url} is on the index`);
  }
});

test('the proof line: stars read at build time with a dated fallback, the licence, three systems, the tests, no quotes', async () => {
  // The kept number and its date, in the landing page's front matter.
  assert.ok(Number.isInteger(data.stars) && data.stars > 0, 'a kept number of stars');
  assert.match(String(data.starsRead), /^\d{1,2} [A-Z][a-z]{2} 20\d\d$/, 'with the day it was read');
  assert.match(String(data.tests), /^\d{1,3}(,\d{3})*$/, 'the last whole run\'s number of tests');
  assert.match(String(data.testsRun), /^\d{1,2} [A-Z][a-z]{2} 20\d\d$/, 'with its day');
  // Without a read, the kept number with its date; with one, the number read and the day of the build.
  const kept = proof.proofParts(data, {});
  assert.deepEqual(kept.map((p) => p.text), [`★ ${data.stars.toLocaleString('en-US')} on GitHub (${data.starsRead})`, 'Apache-2.0', 'Windows, macOS and Linux', `${data.tests} tests, run on every change (${data.testsRun})`]);
  assert.equal(kept[0].href, REPO);
  const live = proof.proofParts(data, { SITE_STARS: JSON.stringify({ stars: 1234, read: '17 Dec 2026' }) });
  assert.equal(live[0].text, '★ 1,234 on GitHub (17 Dec 2026)');
  assert.equal(proof.proofParts(data, { SITE_STARS: '{not json' })[0].text, kept[0].text, 'a bad value: the kept number');
  // The read: GitHub's own number, today's date; any failure gives null (the build then shows the kept number).
  const answer = (status, json) => async () => ({ ok: status === 200, status, json: async () => json });
  const now = () => new Date('2026-12-16T10:00:00Z');
  assert.deepEqual(await proof.readStars({ fetch: answer(200, { stargazers_count: 987 }), now }), { stars: 987, read: '16 Dec 2026' });
  assert.equal(await proof.readStars({ fetch: answer(403, {}), now }), null, 'a rate limit');
  assert.equal(await proof.readStars({ fetch: answer(200, { message: 'x' }), now }), null, 'no number');
  assert.equal(await proof.readStars({ fetch: async () => { throw new Error('offline'); }, now }), null, 'no network');
  let asked = '';
  await proof.readStars({ fetch: async (u) => { asked = u; return { ok: false }; } });
  assert.equal(asked, `https://api.github.com/repos/${new URL(REPO).pathname.slice(1)}`, 'the repository of the site');
  // The build reads it once, before the pages are made; nothing of it runs in the visitor's browser.
  const build = read('site/scripts/build.mjs');
  assert.match(build, /export const STEPS = \['stars', 'public', 'next', 'after'\];/);
  assert.match(build, /if \(read\) process\.env\.SITE_STARS = JSON\.stringify\(read\);/);
  assert.doesNotMatch(read('site/app/(site)/Sections.tsx'), /'use client'|fetch\(/);
  // On the page: after the three things, once; no quotes and no logos.
  assert.ok(body.indexOf('<!-- proof -->') > body.indexOf(':::card') && body.indexOf('<!-- proof -->') < body.indexOf('## Who it is for'), 'right after the three things');
  assert.equal((body.match(/<!-- proof -->/g) || []).length, 1);
  assert.doesNotMatch(body, /^> /m, 'no quote on the landing page');
});

test('the answer about a second Claude account: three sentences, Anthropic\'s page linked and dated, and the docs page', () => {
  const a = flat(body.slice(body.indexOf('### Is it allowed to go on with a second Claude account?'), body.indexOf('### Is there a phone app?')));
  const text = a.replace(/^### .*?\? /, '').replace(/\]\([^)]*\)/g, ']');
  assert.equal(text.split(/(?<=[.!?:])\s+(?=[A-Z])/).filter((x) => !/^\[Is this allowed\?\]$/.test(x)).length, 3, text);
  assert.ok(a.includes('[legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) (read on 16 Dec 2026)'), 'the page, linked and dated');
  assert.ok(a.includes('[Is this allowed?](/docs/is-this-allowed/)'), 'the docs page');
  // What it says is on Anthropic's page as the README quotes it (test/docs-claims-allowed.test.mjs holds the quotes).
  const readme = flat(read('README.md'));
  assert.ok(readme.includes('signing in to the unmodified Claude Code binary with their own Claude subscription'));
  assert.ok(readme.includes('assume ordinary, individual usage of Claude Code'));
  assert.match(a, /not clearly settled by the terms/, 'and says what is not settled');
  assert.doesNotMatch(a, /never stores|stores nothing|no token/i, 'no claim the code does not hold');
  // The site's page is the README's section itself.
  const page = pages.find((p) => p.url === '/docs/is-this-allowed/');
  assert.ok(page && page.file === 'README.md', 'built from the README');
  for (const q of ['Anthropic does not permit third-party developers to offer Claude.ai login', 'Nor does it prevent an end user from signing in', 'Advertised usage limits for Pro, Max, and Ultra plans', 'Anthropic reserves the right to take measures']) assert.ok(flat(page.markdown).includes(q), `the page quotes "${q}"`);
  assert.ok(flat(page.markdown).includes('(read on 16 Dec 2026)'), 'with the day it was read');
});

test('the landing page names each Hoprig word where it first appears: provider, gateway, AI brain, Work, Tia', () => {
  const at = (re) => flat(body).search(re);
  const first = (word, re) => assert.ok(at(re) !== -1 && at(re) <= flat(body).search(new RegExp(`\\b${word}\\b`)), `${word}: said in plain words at its first use`);
  first('gateways', /gateways \(one address in front of several AI accounts\)/);
  first('AI brain', /\(your AI brain: what the AI should know and keep\)/);
  first('Work', /Work \(your tasks and plans in one file\)/);
  assert.match(flat(body), /are all "providers": what the AI runs on/);
  assert.match(flat(body), /\*\*Tia\*\* is the dashboard's assistant/);
});

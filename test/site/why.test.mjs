// Why Hoprig (round of 17 Dec 2026): a section right under the first screen of the landing page and a page of its own,
// /why/, with the three reasons, the chain from an idea to a product live on your own domain, the advanced list and
// what it does not do. The chain is one list (site/lib/why.mjs) that both show, in the order the new-project skill's
// use-case page names its steps where that page has them. Reads files and the content layer only: no build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const { frontMatter, plainText } = await import('../../site/lib/markdown.mjs');
const { loadPages } = await import('../../site/lib/pages.mjs');
const { jsonLd } = await import('../../site/lib/seo.mjs');
const { CHAIN, PILLARS, chainNote } = await import('../../site/lib/why.mjs');
const pages = await loadPages(root);
const { body } = frontMatter(read('site/content/index.md'));
const band = (title) => body.slice(body.indexOf(`## ${title}`), body.indexOf('\n## ', body.indexOf(`## ${title}`) + 3) >>> 0);

// The steps in the words of the round's WHY list (docs of the private parent): the bold start of each.
const STEPS = ['Studies products like yours', 'Plans', 'Sets the design', 'Builds your app screen by screen', 'Adds', 'Clicks through every flow', 'Compares', "Reads what that product's users complain about", 'Names and brands your version', 'Writes the launch pages', 'Ships it live on your own domain'];

test('the chain is eleven steps in their order, each with its words; the short form starts with the step', () => {
  assert.deepEqual(CHAIN.map((s) => s.lead), STEPS);
  for (const s of CHAIN) {
    assert.ok(s.short.startsWith(s.lead), `${s.lead}: the short form starts with the step's own words`);
    assert.ok(s.short.length <= 48, `${s.lead}: short enough for one chip (${s.short.length})`);
    assert.match(s.rest, /^[ ,:]/, `${s.lead}: the rest goes on from the step`);
  }
  // The public words: what it does, never what it takes (the round's word list).
  const all = CHAIN.map((s) => s.lead + s.rest).join(' ');
  assert.doesNotMatch(all, /\bclon(e|es|ing)\b|\bcop(y|ies|ying)\b|rip.?off/i);
  assert.match(all, /public sources only/);
  assert.match(all, /nothing copied/);
});

test('the chain on the site names the steps of the new-project use-case page in its order, where that page lists them', (t) => {
  const page = read('site/content/use-cases/new-project-from-a-brief.md');
  // A numbered list of eleven items, each starting with a bold step: the chain of the skill.
  const lists = [];
  let cur = [];
  for (const line of page.split('\n')) {
    const m = /^\d+\.\s+\*\*([^*]+)\*\*/.exec(line);
    if (m) cur.push(plainText(m[1]).replace(/[.:]$/, ''));
    else if (/^\d+\.\s/.test(line) || (line.trim() && !/^\s/.test(line))) { if (cur.length) lists.push(cur); cur = []; }
  }
  if (cur.length) lists.push(cur);
  const chain = lists.find((l) => l.length === CHAIN.length);
  if (!chain) {
    t.diagnostic('the use-case page lists no eleven steps yet: only the site\'s own chain is checked');
    return;
  }
  assert.deepEqual(chain.map((s) => s.toLowerCase()), CHAIN.map((s) => s.lead.toLowerCase()), 'the same steps in the same order');
});

test('the landing page: Why Hoprig is the first band, with the three reasons, the chain, the advanced lines and the page', () => {
  const bands = [...body.matchAll(/^## (.*)$/gm)].map((m) => m[1]);
  assert.equal(bands[0], 'Why Hoprig', 'right under the first screen, before What does Hoprig do?');
  assert.equal(bands[1], 'What does Hoprig do?');
  const why = band('Why Hoprig');
  assert.equal(PILLARS.length, 3);
  for (const p of PILLARS) assert.ok(why.includes(`### ${p}`), `the reason "${p}"`);
  assert.equal((why.match(/^<!-- chain -->$/gm) || []).length, 1, 'the chain, once');
  // The chain sits in the second reason.
  assert.ok(why.indexOf('<!-- chain -->') > why.indexOf(`### ${PILLARS[1]}`) && why.indexOf('<!-- chain -->') < why.indexOf(`### ${PILLARS[2]}`));
  // Each advanced line is one short line with its link, and none says again what a card below says.
  const more = [...why.slice(why.indexOf(':::more')).matchAll(/^- \*\*(.+?)\*\* (.+)$/gm)];
  assert.ok(more.length >= 3 && more.length <= 6, `a compact list (${more.length})`);
  for (const [, name, rest] of more) {
    assert.match(rest, /\]\(\/[\w/-]+\/\)\.?$/, `${name}: its link`);
    assert.ok(plainText(rest).length <= 150, `${name}: one short line`);
  }
  const cards = band('What does Hoprig do?');
  for (const [, name] of more) assert.ok(!cards.includes(name), `${name} is not a card too`);
  assert.match(why, /\]\(\/why\/\)/, 'the page in full');
  // A card no longer says again what the first reason says.
  assert.doesNotMatch(cards, /prove its work|Coding done right/);
  // The words the page glosses at first use: skills.
  assert.match(flat(why), /skills \(short instructions for the AI\)/i, 'skills said in plain words at first use');
});

test('the landing page answers What makes Hoprig different? in short, with the page', () => {
  const faq = flat(body.slice(body.indexOf('### What makes Hoprig different?'), body.indexOf('\n### ', body.indexOf('### What makes Hoprig different?') + 4)));
  assert.ok(faq.length > 40, 'the question is there');
  assert.ok(faq.includes('](/why/)'), 'it links the page');
  assert.ok(faq.length < 520, `a short answer (${faq.length})`);
  assert.ok(body.indexOf('### What makes Hoprig different?') > body.indexOf('## Questions and answers'));
});

test('/why/: the reasons with their limits, the chain, the model table, the advanced list and what it does not do', () => {
  const page = pages.find((p) => p.url === '/why/');
  assert.ok(page, 'a page at /why/');
  assert.equal(page.file, 'site/content/why.md');
  assert.ok(page.description.length >= 70 && page.description.length <= 160, `a description of 70 to 160 characters (${page.description.length})`);
  const h2 = [...page.markdown.matchAll(/^## (.*)$/gm)].map((m) => m[1]);
  for (const p of PILLARS) assert.ok(h2.some((h) => h.includes(p)), `the reason "${p}"`);
  for (const h of ['More that sets Hoprig apart', 'What it does not do', 'Questions and answers']) assert.ok(h2.includes(h), `a part "${h}"`);
  // The chain in full: one item per step, each with its words.
  const ol = /<ol class="chain-full" data-chain>([\s\S]*?)<\/ol>/.exec(page.body)?.[1] || '';
  assert.equal((ol.match(/<li>/g) || []).length, CHAIN.length, 'every step');
  for (const s of CHAIN) assert.ok(page.body.includes(`<strong>${s.lead.replace(/'/g, '&#39;')}</strong>`) || page.body.includes(`<strong>${s.lead}</strong>`), s.lead);
  assert.ok(page.twin.includes(`1. **${CHAIN[0].lead}**`), 'the Markdown twin has the chain too');
  // Lead model's table as the README says it: the kind of work, the model, the effort.
  const md = flat(page.markdown);
  for (const row of [/\| Running and recording .*\| Sonnet \| low \|/, /\| Writing and reviewing code \| Opus \| high \|/, /\| An unknown cause, a design decision or the last check \| Fable \(Opus where the provider has no Fable\) \| xhigh \|/]) assert.match(md, row);
  const readme = flat(read('README.md'));
  assert.match(readme, /Running and recording \(tests, builds, searches, logs, mechanical edits\) goes to Sonnet at low effort, writing and reviewing code to Opus at high, an unknown cause, a design decision or the last check to Fable at xhigh effort \(to Opus where the provider has no Fable\)/);
  // Its limits, said where the page has room.
  assert.match(md, /three to six times the tokens/, 'a small task costs more with Lead model');
  assert.ok(readme.includes('three to six times the tokens'), 'as the README says');
  assert.match(md, /not in a terminal session/);
  assert.match(md, /public sources only/i);
  assert.match(md, /cannot promise (that )?the result is right/);
  // Search engines and assistants get its questions as FAQ data.
  const ld = JSON.parse(jsonLd(page, { version: '0.0.0' }));
  const faq = ld['@graph'].find((g) => g['@type'] === 'FAQPage');
  assert.ok(faq && faq.mainEntity.length >= 3, 'FAQ data from its questions');
  assert.ok(ld['@graph'].some((g) => g['@type'] === 'BreadcrumbList'));
  // A route of its own, in the frame like the other content pages.
  assert.match(read('site/app/(site)/why/page.tsx'), /pageAt\('\/why\/'\)/);
});

test('the page is linked from the header, the footer and the README top', () => {
  assert.match(read('site/app/(site)/nav.ts'), /\['\/why\/', 'Why Hoprig'\]/);
  assert.match(read('site/app/(site)/Footer.tsx'), /NAV\.filter\(/, 'the footer lists the menu');
  const top = read('README.md').slice(0, read('README.md').indexOf('**Windows**:'));
  const bullets = top.split('\n').filter((l) => l.startsWith('- **'));
  assert.ok(bullets[1].includes(PILLARS[1]) && bullets[1].includes('(https://www.hoprig.com/why/)'), 'the second bullet: the second reason');
  assert.ok(bullets[2].includes(PILLARS[2]) && bullets[2].includes('(https://www.hoprig.com/why/)'), 'the third bullet: the third reason');
});

test('the comparison has the rows of what sets Hoprig apart, dated, on the landing page and the compare pages', () => {
  const rows = ['Picks the model and effort for each part of a task', 'Takes a project from a brief, or a product to learn from, to live, with skills', 'Suggests skills that fit and shows their risky lines before they go in'];
  const cmp = band('Compared, honestly');
  for (const r of rows) assert.match(cmp, new RegExp(`^\\| ${r} \\| Yes`, 'm'), r);
  assert.match(cmp, /17 Dec 2026/, 'the day those rows were read');
  for (const f of ['claude-code-remote-control', 'happy', 'tmux-ssh-vpn']) {
    const page = read(`site/content/compare/${f}.md`);
    for (const r of rows) assert.match(page, new RegExp(`^\\| ${r} \\| Yes`, 'm'), `${f}: ${r}`);
    assert.match(page, /17 Dec 2026/, `${f}: dated`);
  }
});

test('the words hold what the product does: skills, Hands-off, effort, the limit, and the steps that need a named product', () => {
  const home = flat(band('Why Hoprig'));
  const why = flat(read('site/content/why.md'));
  const readme = flat(read('README.md'));
  // Skills: a catalog skill that is only text goes in by itself with Undo (docs/SKILLS.md); never only with your yes.
  for (const [name, text] of [['home', home], ['/why/', why]]) {
    assert.doesNotMatch(text, /only with your yes|risky lines, your yes/, `${name}: skills do not all wait for a yes`);
    assert.doesNotMatch(text, /highest effort/, `${name}: xhigh is below max`);
  }
  assert.match(home, /text-only ones go in by themselves with Undo, anything more waits for your yes/);
  assert.match(why, /a catalog skill that is only text and passes the scan goes in by itself with Undo, anything more waits for your yes/);
  assert.match(flat(read('docs/SKILLS.md')), /goes into the project by itself only when it is low-risk: every file is text/);
  // Hands-off holds a delete outside the session's folder, not every delete (docs/HANDS-OFF.md).
  assert.match(why, /a push to main, a release, a pull request, a delete outside the session's folder\./);
  assert.match(read('docs/HANDS-OFF.md'), /A delete outside the session's own folder is held\./);
  // The three kinds of work as the /why/ table names them.
  for (const k of ['**Running and checking** Sonnet, low effort', '**Writing and reviewing code** Opus, high effort', '**Hard problems, the last check** Fable, xhigh effort']) assert.ok(home.includes(k), k);
  // The limit lasts longer only on work with parts that can be done apart.
  for (const [name, text] of [['home', home], ['README', readme]]) {
    assert.match(text, /On work with parts that can be done apart, your limit lasts longer/, name);
    assert.doesNotMatch(text.replace(/On work with parts that can be done apart, your limit lasts longer/g, ''), /limit lasts longer/, `${name}: never without its condition`);
  }
  // Steps 1, 7 and 8 run only when a product is named: said once, from the steps themselves, where the chain is shown.
  assert.deepEqual(CHAIN.flatMap((s, i) => (s.named ? [i + 1] : [])), [1, 7, 8]);
  assert.equal(chainNote(), 'Steps 1, 7 and 8 run only when you name a product to learn from.');
  const page = pages.find((p) => p.url === '/why/');
  assert.ok(page.body.includes(`<p class="chain-note">${chainNote()}</p>`), '/why/ says it before the steps');
  assert.ok(page.twin.includes(chainNote()), 'and its Markdown twin');
  assert.match(read('site/app/(site)/Sections.tsx'), /chainNote\(\)/, 'the home band says it too');
  // The study needs a named product, a rival or a link.
  for (const f of ['site/content/use-cases/new-project-from-a-brief.md', 'site/content/changelog.md']) {
    assert.doesNotMatch(read(f), /or the products like yours/, f);
    assert.match(flat(read(f)), /the study needs a named product, a rival or a link/, f);
  }
});

test('the comparison: the skills cell of Hoprig keeps the yes for more than text; Claude Code lists only broad permissions', () => {
  const row = (text) => text.split('\n').find((l) => l.startsWith('| Suggests skills that fit'));
  for (const f of ['claude-code-remote-control', 'happy', 'tmux-ssh-vpn']) {
    const r = row(read(`site/content/compare/${f}.md`));
    assert.ok(r.includes('| Yes: from what the project is made of, with a scan of risky lines; anything more than text waits for your yes |'), f);
    assert.doesNotMatch(r, /scans none|scans no lines/, `${f}: Claude Code lists a plugin's broad permissions`);
  }
  for (const text of [read('site/content/compare/claude-code-remote-control.md'), band('Compared, honestly')]) {
    assert.match(row(text), /after an install it lists only a plugin's broad permissions/);
    assert.doesNotMatch(row(text), /scans none|scans no lines/);
  }
});

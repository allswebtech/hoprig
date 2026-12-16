// One word per thing (the redesign of 16 Dec 2026, its word list 1.1 to 1.3): the old names of a thing that has a new
// one never come back in what a person reads. A closed list: a phrase leaves it only when its thing is gone.
// Read: the page code outside the chat (web/**/*.js, without comment lines), docs/*.md, README.md, the site's pages
// (site/content, without the released changelog), skills/**, the
// skill catalog, the demo's provider labels and an unreleased changelog block. A picture's alt text in README says
// what the stored picture shows, so it keeps the old words until the picture is taken again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.join(import.meta.dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** Every file under `dir` (relative to the root) whose name passes `keep`, `skip` folders left out. */
function walk(dir, keep, skip = []) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) { if (!skip.includes(rel)) out.push(...walk(rel, keep, skip)); } else if (keep(e.name)) out.push(rel);
  }
  return out;
}

/** The lines of code a person can read: comment lines go (a comment may name an old word to say why it went). */
const codeWords = (s) => s.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const noAlt = (s) => s.replace(/\balt="[^"]*"/g, 'alt=""');

/** The block of the changelog above the version of package.json (none while the newest block is released). */
function unreleased() {
  const { version } = JSON.parse(read('package.json'));
  const log = read('site/content/changelog.md');
  const first = log.match(/^## (\d+\.\d+\.\d+)[^\n]*\n([\s\S]*?)(?=^## )/m);
  if (!first) return '';
  const n = (v) => v.split('.').map(Number).reduce((a, x) => a * 1000 + x, 0);
  return n(first[1]) > n(version) ? first[2] : '';
}

function sources() {
  const web = walk('web', (f) => f.endsWith('.js'), ['web/chat']).map((f) => [f, codeWords(read(f))]);
  const docs = walk('docs', (f) => f.endsWith('.md'), ['docs/screenshots']).filter((f) => path.posix.dirname(f) === 'docs').map((f) => [f, read(f)]);
  const skills = walk('skills', () => true).map((f) => [f, read(f)]);
  // The site's pages, without the released changelog and a picture's alt text (it says what the stored picture shows).
  const site = walk('site/content', (f) => f.endsWith('.md')).filter((f) => f !== 'site/content/changelog.md').map((f) => [f, read(f).replace(/!\[[^\]]*\]/g, '![]')]);
  return [...web, ...docs, ['README.md', noAlt(read('README.md'))], ...site, ...skills, ['src/skillhub/catalog.json', read('src/skillhub/catalog.json')], ['changelog (unreleased)', unreleased()]];
}

// The old phrase and the word that holds its thing now.
const GONE = [
  ['When an account reaches its limit', 'When a provider reaches its limit'],
  ['Code editor', 'Editor'],
  ['Later ·', 'Not needed now (Get started)'],
  ['Set up · all', 'Get started · N of M done'],
  ['While you are away', 'Automations (its intro keeps the words in lower case)'],
  ['Mend problems by itself', 'Mend known problems'],
  ['Fix by itself', 'Fix at quiet moments'],
  ['Not in step', 'Not synced'],
  ['no-ai, ignore', 'folders with a private name (such as no-ai)'],
  ['his yes', 'your yes (to a person), the owner\'s yes (in a skill for the AI)'],
  ['The limiter: optional', 'Advanced (the fold of Go live)'],
  ['reviewed catalog', 'skills checked by Hoprig'],
  ['Run by AI', 'AI automation (Add task, the same words as Add schedule)'],
];

test('one word per thing: the old phrases are gone from what a person reads', () => {
  const found = [];
  // A phrase is found as words: "his yes" is not inside "this yes".
  const asWords = (old) => new RegExp(`(?<![\\w-])${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  for (const [f, s] of sources()) for (const [old, now] of GONE) if (asWords(old).test(s)) found.push(`${f}: "${old}" (now: ${now})`);
  assert.deepEqual(found, []);
  assert.ok(asWords('his yes').test('after his yes') && !asWords('his yes').test('without this yes'), 'words, not letters');
});

test('one word per thing: the new words stand where the old ones were', () => {
  assert.match(read('web/accounts.js'), /title: 'When a provider reaches its limit' \}/);
  assert.match(read('web/editor/index.js'), /id: 'code', title: 'Editor',/);
  assert.match(read('web/getstarted.js'), /h\('summary', 'Not needed now'\)/);
  assert.match(read('web/automation.js'), /id: 'automations', title: 'Automations', icon: 'zap', order: 18, desc: 'Fixed rules that run by themselves while you are away\. No AI, no tokens\.',/);
  assert.match(read('web/automation.js'), /toggle\('Mend known problems',/);
  assert.match(read('web/updates.js'), /toggle\('Fix at quiet moments',/);
  assert.match(read('web/instep.js'), /h\('strong', 'Not synced'\)/);
  // A provider's row says how it is paid: Plan or Pay per use, never Subscription; its plan name (Max, Pro) goes on
  // line two with its kind (R-05).
  assert.match(read('web/accounts.js'), /export const moneyWord = \(a\) => \(isPaid\(a\) \? 'Pay per use' : 'Plan'\);/);
  assert.match(read('web/accounts.js'), /\[a\.plan \? PLAN\(a\.plan\) : null, 'sign-in',/);
  assert.match(read('web/lib.js'), /export const KIND = \{ login: 'Plan', subscription: 'Plan',/);
  // The desktop's Task manager stops a program; End is not a word of it any more.
  const tasks = read('web/desktop/tasks.js');
  assert.match(tasks, /h\('span\.dapp-word', 'Stop'\)/);
  assert.doesNotMatch(codeWords(tasks), /'End'|`End |'End it'/);
});

test('the demo names its providers as a person would: labels never show an id like sub2', () => {
  const demo = read('src/demo/index.mjs');
  const labels = [...demo.matchAll(/writeProfile\('[^']+', \{ label: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(labels.length >= 8, 'the demo writes its providers with labels');
  for (const l of labels) assert.doesNotMatch(l, /^sub\d*$|pay as you go/i, l);
  assert.ok(labels.includes('Work key'), 'the demo API key is the Work key');
});

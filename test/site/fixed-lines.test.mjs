// The hero of www.hoprig.com and the owner's two fixed lines stay exactly as he chose them (16 Dec 2026): "One
// command, and a computer is ready to code with AI." and "Your rules, skills and memory come along to every machine,
// and every session is on one page, also on your phone." The hero's design and content are pinned by the files that
// make it (its component, its CSS, its words, the install lines and its picture) and by its built HTML (site.test.mjs,
// which builds the site). A change to any of them changes test/site/fixtures/hero.json in the same commit, and only on
// his word. Reads files only: no build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const fixture = JSON.parse(read('test/site/fixtures/hero.json'));
const { frontMatter } = await import('../../site/lib/markdown.mjs');
const { INSTALLS } = await import('../../site/lib/seo.mjs');
const ASK = 'the hero and the two fixed lines change only on the owner\'s word (test/site/fixtures/hero.json)';

test('the two fixed lines are word for word the owner\'s, in every place that has them', () => {
  assert.deepEqual(fixture.lines, [
    'One command, and a computer is ready to code with AI.',
    'Your rules, skills and memory come along to every machine, and every session is on one page, also on your phone.',
  ], ASK);
  for (const [file, which] of Object.entries(fixture.places)) {
    for (const n of which) assert.ok(read(file).includes(fixture.lines[n]), `${file} still has the fixed line "${fixture.lines[n]}": ${ASK}`);
  }
});

test('no file holds a changed copy of a fixed line: a part of one is always the whole line', () => {
  // A distinctive part of each line; wherever a tracked text file has it, the whole line is there as it stands.
  const parts = ['a computer is ready to code with AI', 'come along to every machine'];
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter((f) => f && !f.split('/').includes('no-ai') && /\.(md|mdx|mjs|js|ts|tsx|json|html|txt|yml|yaml|css)$/.test(f) && fs.existsSync(path.join(root, f)));
  const found = [];
  for (const f of tracked) {
    const text = read(f).replace(/\s+/g, ' ');
    parts.forEach((part, n) => {
      for (let i = text.indexOf(part); i !== -1; i = text.indexOf(part, i + 1)) {
        const whole = fixture.lines[n];
        const start = i - whole.indexOf(part);
        if (text.slice(start, start + whole.length) !== whole) found.push(`${f}: "${text.slice(Math.max(0, i - 40), i + part.length + 40)}"`);
      }
    });
  }
  // This file and the fixture quote the parts on purpose, and the hero's own comment quotes the headline's end.
  const allowed = (s) => /^(test\/site\/fixed-lines\.test\.mjs|site\/app\/\(site\)\/Hero\.tsx):/.test(s);
  assert.deepEqual(found.filter((s) => !allowed(s)), [], `a fixed line was changed: ${ASK}`);
});

test('the first screen\'s words are the owner\'s: the headline, the line under it, the kicker and the platform line', () => {
  const { data, body } = frontMatter(read('site/content/index.md'));
  for (const k of ['title', 'kicker', 'lead', 'under']) assert.equal(data[k], fixture.front[k], `site/content/index.md ${k}: ${ASK}`);
  assert.equal(data.title, fixture.lines[0]);
  assert.equal(data.lead, fixture.lines[1]);
  assert.match(body, new RegExp(`^# ${fixture.lines[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), 'the page\'s heading is the first line');
});

test('the hero\'s component, CSS, words, install lines and picture are the ones he chose', () => {
  for (const [f, want] of Object.entries(fixture.files)) {
    const got = createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
    assert.equal(got, want, `${f} changed: ${ASK}`);
  }
  assert.deepEqual(INSTALLS.map((s) => ({ ...s })), fixture.installs, `the install lines: ${ASK}`);
});

test('the pinned files are the hero\'s whole make-up: the page uses this hero and no other', () => {
  const page = read('site/app/(site)/page.tsx');
  assert.match(page, /import \{ Hero \} from '\.\/Hero';/);
  assert.match(page, /<Hero page=\{words\} \/>/);
  assert.match(page, /import '\.\/landing\.css';/, 'the hero\'s own CSS');
  const hero = read('site/app/(site)/Hero.tsx');
  assert.match(hero, /from '\.\/words';/);
  assert.match(hero, /<InstallLines systems=\{INSTALLS\} \/>/);
  // The hero's pictures are its own files: the story's pictures never overwrite them (scripts/story-shots.mjs).
  for (const f of hero.matchAll(/\/story\/([\w-]+\.webp)/g)) assert.ok(fixture.files[`site/story/${f[1]}`], `the hero's picture ${f[1]} is pinned`);
});

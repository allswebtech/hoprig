// The ui-ux-design skill comes with Hoprig for every user: short, text only, nothing a review would point at, and the
// method holds what it promises (a redesign keeps its flow, nothing of another product is copied, the check is a real
// look). The ui-ux-pro-max skill it uses when installed is in the catalog at the commit that was read, offered to web
// and mobile projects only, and never comes in by itself (it ships scripts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox, writeTree } from './helpers.mjs';

const box = sandbox('uxskill');
test.after(() => box.cleanup());
const { bundledDir, catalogEntry, suggestFor } = await import('../../src/skillhub/catalog.mjs');
const { detectProject } = await import('../../src/skillhub/detect.mjs');
const { lowRisk } = await import('../../src/skillhub/fit.mjs');
const { parseFrontMatter } = await import('../../src/skillhub/frontmatter.mjs');
const { scanSkill } = await import('../../src/skillhub/scan.mjs');
const { BUILTIN_DIR, Skills } = await import('../../src/assistant/skills.mjs');

const entry = catalogEntry('ui-ux-design');
const dir = bundledDir(entry);
const skillMd = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const text = flat(skillMd);
const files = (base, rel = '') => fs.readdirSync(path.join(base, rel), { withFileTypes: true }).flatMap((d) => {
  const r = rel ? `${rel}/${d.name}` : d.name;
  return d.isDirectory() ? files(base, r) : [r];
});

test('it comes with Hoprig for every user, and Tia passes it over (it is for the coding tools)', () => {
  assert.equal(entry.bundled, 'skills/ui-ux-design');
  assert.equal(entry.scope, 'user');
  assert.deepEqual(entry.signals, ['always']);
  const tia = new Skills({ dirs: [{ dir: BUILTIN_DIR, source: 'built-in' }] });
  assert.equal(tia.get('ui-ux-design'), null);
  assert.deepEqual(tia.problems.filter((p) => p.folder === 'ui-ux-design'), []);
});

test('its front matter: the folder name, a description of at most 300 characters that names what it is for', () => {
  const fm = parseFrontMatter(skillMd);
  assert.ok(fm.ok);
  assert.equal(fm.data.name, 'ui-ux-design');
  const d = fm.data.description;
  assert.ok(d.length <= 300, `${d.length} characters: it is in every session's list of skills`);
  for (const w of ['Use when', 'UI', 'redesign', 'design system', 'landing page', 'app screens', 'flow', 'rebuild']) assert.ok(d.includes(w), w);
});

test('short, text only, every file named by the SKILL.md, nothing a review would point at', () => {
  assert.ok(skillMd.split('\n').length <= 160, `${skillMd.split('\n').length} lines`);
  const all = files(dir).sort();
  assert.deepEqual(all, ['SKILL.md', 'references/design-file.md', 'references/tokens.md']);
  for (const f of all.filter((x) => x !== 'SKILL.md')) assert.ok(skillMd.includes(`](${f})`), `${f} is linked from SKILL.md`);
  for (const [, f] of skillMd.matchAll(/\]\((references\/[^)]+)\)/g)) assert.ok(all.includes(f), `${f} exists`);
  const scan = scanSkill(dir);
  assert.deepEqual(scan.findings, [], 'the scan finds nothing');
  assert.deepEqual(lowRisk({ ...scan, skillMd }), { ok: true, why: [] });
  for (const f of all) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(t, /\/(home|Users)\/[a-z]/i, `${f}: no machine path`);
    assert.doesNotMatch(t, /[\w.-]+@[\w-]+\.[a-z]{2,}/i, `${f}: no e-mail address`);
    assert.doesNotMatch(t, /[\u2028\u2029\u200b-\u200f\u202a-\u202e]/, `${f}: no invisible character`);
  }
});

test('the method: a redesign keeps its flow, nothing of another product is taken, the check is a real look', () => {
  assert.match(text, /In a redesign the flow stays: the same steps in the same order, the same action names, routes and data\. A change to the flow is a proposal to the user, not part of the build\./);
  assert.match(text, /Never sign up, sign in, record network traffic, unpack or decompile an app, or copy pages in bulk\./);
  assert.match(text, /copy nothing that is theirs: no brand name, logo, illustration, icon, photo, text or exact screen/);
  assert.match(text, /Screenshots of the user's own account stay out of the repository/);
  assert.match(text, /Compute the contrast of every pair: text 4\.5:1/);
  assert.match(text, /a real browser at 393 by 852 and at 1280 by 800/);
  assert.match(text, /open each one and read it yourself/);
  assert.match(text, /The same fault after two rounds: report it instead of circling\./);
  assert.match(text, /No new UI library without the user's yes\./);
});

test('ui-ux-pro-max: used only when it is installed, never installed by the skill, its file-writing options left out', () => {
  assert.match(text, /This skill is complete without it\./);
  assert.match(text, /Never install it, or Python, yourself\./);
  assert.match(text, /Leave out its `--persist` and `--preview`/);
});

test('ui-ux-pro-max is in the catalog at the commit that was read, for web and mobile projects, not for everyone', async () => {
  const e = catalogEntry('ui-ux-pro-max');
  assert.equal(e.repo, 'nextlevelbuilder/ui-ux-pro-max-skill');
  assert.equal(e.path, '.claude/skills/ui-ux-pro-max');
  assert.equal(e.commit, '220148514edcea428b28176f25f9b5e47c702db2');
  assert.equal(e.license, 'MIT');
  assert.deepEqual(e.signals, ['stack:web-ui', 'stack:mobile']);
  assert.equal(e.scope, undefined, 'a project skill: never offered to every user');
  assert.match(e.notes, /Python 3 scripts/);
  let n = 0;
  const ids = (files) => suggestFor(detectProject(writeTree(path.join(box.root, `p${++n}`), files))).map((s) => s.entry.id);
  assert.ok(ids({ 'package.json': JSON.stringify({ dependencies: { next: '16.0.1', react: '19.0.0' } }) }).includes('ui-ux-pro-max'), 'a web app');
  assert.ok(ids({ 'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n' }).includes('ui-ux-pro-max'), 'a Flutter app');
  assert.ok(!ids({ 'README.md': 'hi\n' }).includes('ui-ux-pro-max'), 'an empty folder');
  // Installed only by a press, never by itself; its pin moves at each release after the new version is read.
  const { skillsStatus } = await import('../../src/skillhub/hub.mjs');
  assert.ok(!(await skillsStatus({ check: false })).user.suggested.some((x) => x.id === 'ui-ux-pro-max'), 'the set-up never adds it for you');
  const doc = flat(fs.readFileSync(new URL('../../docs/SKILLS.md', import.meta.url), 'utf8'));
  assert.ok(doc.includes('It ships Python scripts, so it is installed only by your press, **Install** or `--yes` at its pinned commit, never by itself. Its pin moves at each Hoprig release, after the newest version upstream is read and scanned.'));
  assert.match(flat(fs.readFileSync(new URL('../../RELEASING.md', import.meta.url), 'utf8')), /Then move the pin of `ui-ux-pro-max` in `src\/skillhub\/catalog\.json`/);
});

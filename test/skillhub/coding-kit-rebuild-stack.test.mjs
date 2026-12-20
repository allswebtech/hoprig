// Two use cases of the bundled coding kit: rebuild (the user's own app that does what an existing app does) and stack
// (code the way its framework recommends). Short, text only, nothing a review would point at; the clean-room rules
// and the user's yes before a launch hold; each file ends with its companions and the line that the session never
// installs one. The companions are named by catalog id and step only: their own SKILL.md says how, so nothing of
// theirs (a script, an option) is written here. The kit's SKILL.md and its catalog entry are tested apart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox, writeTree } from './helpers.mjs';

const box = sandbox('kit-rebuild-stack');
test.after(() => box.cleanup());
const { catalogEntry } = await import('../../src/skillhub/catalog.mjs');
const { lowRisk } = await import('../../src/skillhub/fit.mjs');
const { scanSkill } = await import('../../src/skillhub/scan.mjs');

const refs = new URL('../../skills/coding-kit/references/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, refs), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const FILES = { 'rebuild.md': { max: 130, use: 'rebuild' }, 'stack.md': { max: 90, use: 'stack' } };
const md = Object.fromEntries(Object.keys(FILES).map((f) => [f, read(f)]));
const text = Object.fromEntries(Object.entries(md).map(([f, t]) => [f, flat(t)]));
const COMPANIONS = {
  'rebuild.md': ['replica-recon', 'replica-architect', 'replica-design', 'replica-build', 'replica-backend', 'replica-test', 'replica-diff', 'replica-entrepreneur', 'replica-brand', 'replica-launch', 'replica-deploy'],
  'stack.md': ['react-best-practices', 'next-bundle-optimizer', 'next-dev-loop', 'react-native-skills', 'flutter-architecture', 'postgres-best-practices', 'docker-build-strategies', 'mcp-builder'],
};
// The rows of the table under "## Companions": { id, step, purpose }.
const rows = (t) => t.slice(t.indexOf('\n## Companions\n')).split('\n').filter((l) => /^\| [a-z0-9-]+ \|/.test(l)).map((l) => {
  const [id, step, purpose] = l.split('|').slice(1, -1).map((c) => c.trim());
  return { id, step, purpose };
});

test('each file: a title, one "Use for:" line, no front matter, short', () => {
  for (const [f, { max }] of Object.entries(FILES)) {
    const lines = md[f].split('\n');
    assert.ok(lines.length <= max, `${f}: ${lines.length} lines, at most ${max}`);
    assert.match(lines[0], /^# \S/, `${f} starts with its title`);
    assert.doesNotMatch(md[f], /^---\n/, `${f}: no front matter`);
    assert.match(md[f], /^# [^\n]+\n\nUse for: [^\n]+\n\n/, `${f}: one "Use for:" line under the title`);
    assert.equal((md[f].match(/^Use for:/gm) || []).length, 1, `${f}: one "Use for:" line`);
  }
});

test('text only, no machine path, e-mail or invisible character; the scan of a copy finds nothing', () => {
  for (const f of Object.keys(FILES)) {
    assert.equal(fs.statSync(new URL(f, refs)).mode & 0o111, 0, `${f} cannot be run`);
    assert.doesNotMatch(md[f], /\/(home|Users)\/[a-z]/i, `${f}: no machine path`);
    assert.doesNotMatch(md[f], /[A-Za-z]:\\/, `${f}: no Windows path`);
    assert.doesNotMatch(md[f], /[\w.-]+@[\w-]+\.[a-z]{2,}/i, `${f}: no e-mail address`);
    assert.doesNotMatch(md[f], /[\u00ad\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/, `${f}: no invisible character`);
    assert.doesNotMatch(md[f], /\.py\b|`--?[a-z]/, `${f}: no script or option of a companion written in`);
    for (const [, link] of md[f].matchAll(/\]\(([^)]+)\)/g)) assert.ok(fs.existsSync(new URL(link, refs)), `${f}: ${link} exists`);
  }
  // A skill folder as the review sees it: a stand-in SKILL.md (the kit's own is tested apart) and the two files.
  const skillMd = '---\nname: coding-kit\ndescription: A stand-in for the kit in this test.\n---\n\nRead [rebuild](references/rebuild.md) or [stack](references/stack.md).\n';
  const dir = writeTree(path.join(box.root, 'coding-kit'), { 'SKILL.md': skillMd, 'references/rebuild.md': md['rebuild.md'], 'references/stack.md': md['stack.md'] });
  const scan = scanSkill(dir);
  assert.deepEqual(scan.findings, [], 'the scan finds nothing');
  assert.deepEqual(lowRisk({ ...scan, skillMd }), { ok: true, why: [] });
});

test('rebuild: clean-room, only public sources and the user\'s own account, the user\'s yes before a launch', () => {
  const t = text['rebuild.md'];
  assert.match(t, /Never sign in to anyone else's account, get past a paywall or a login, scrape against a site's terms or in bulk, record network traffic, read its code bundles, or unpack or decompile the app\./);
  assert.match(t, /Before the user's own account is used, check the product's terms\. If they forbid using it to build a competing product, say so and use public sources only\./);
  assert.match(t, /\*\*Take nothing it owns:\*\* no code, brand name, logo, text, images, content or exact screens\./);
  assert.match(t, /Official public APIs only, with the user's own keys\.\*\* Never the original's private endpoints\./);
  assert.match(t, /Never sign up, buy, or type a password, a card or a live key\./);
  assert.match(t, /Screenshots of the original and of the user's account are reference only:\*\* out of git and out of the product\./);
  assert.match(t, /\*\*Never invent or fake reviews\*\*, quotes, ratings or counts, and post none\./);
  assert.match(t, /\*\*Launch and deploy happen only after the user's yes:\*\* both are seen by others and hard to undo\./);
  assert.match(t, /9\. \*\*Launch and deploy, only after the user's yes\.\*\*/);
  // The method: one platform and the core loop first, a plan, built screen by screen with tests, parity then reviews,
  // a name and look of its own; the kit's other files and Hoprig's own skills where they fit.
  assert.match(t, /one platform \(web, iOS, Android or desktop\), the core loop \(the one flow its users pay for\)/);
  assert.match(t, /\*\*Plan the stack, data and API\*\*/);
  assert.match(t, /\*\*Build screen by screen, with tests\.\*\*/);
  assert.match(t, /the parity list: one row per feature, must, should or could/);
  assert.match(t, /read real public reviews of the original/);
  assert.match(t, /Names not near the original's in sound, look or meaning/);
  for (const w of ['the skill ui-ux-design', 'the skill plan-work', "the kit's `prove.md`", "the kit's `security.md`"]) assert.ok(t.includes(w), w);
  for (const f of ['prove.md', 'security.md']) assert.ok(fs.existsSync(new URL(f, refs)), `the kit's ${f} exists`);
  assert.match(t, /without Python 3, do that part by hand and say so; never install Python yourself\./);
});

test('stack: the project\'s way wins, only the rules that touch the change, proven by the project\'s checks', () => {
  const t = text['stack.md'];
  assert.match(t, /The project's own rules and patterns win/);
  assert.match(t, /\*\*Find the stack\*\* in the manifests/);
  assert.match(t, /Open only the rules whose topic touches the change, as its SKILL\.md says, never the whole set\./);
  assert.match(t, /No refactor of code the task does not touch, even where it breaks a rule\. Ideas go in one "Could also" line in the report\./);
  assert.match(t, /A rule that needs a new dependency, a new tool or a new structure is a proposal to the user, not part of the change\./);
  assert.match(t, /A companion that says to install a skill, a tool or a package first: that is the user's step\./);
  assert.match(t, /work from the project's code and the framework's official docs for its version\. Say once in the report which catalog skill the user can add\./);
  assert.match(t, /\*\*Prove it\*\* with the project's own checks for what changed/);
  assert.ok(t.includes("the kit's `prove.md`"));
  assert.match(t, /\*\*Report\*\* each rule applied in one line/);
});

test('companions: every one in the table with a step and a purpose, the session name where it differs, and the closing line', () => {
  for (const [f, ids] of Object.entries(COMPANIONS)) {
    const t = md[f];
    const got = rows(t);
    assert.deepEqual(got.map((r) => r.id).sort(), [...ids].sort(), `${f}: its companions`);
    for (const r of got) assert.ok(r.step && r.purpose, `${f}: ${r.id} has a step and a purpose`);
    assert.match(flat(t), /This file is complete without them\./, `${f}: complete without them`);
    const last = t.trimEnd().split('\n').at(-1);
    assert.equal(last, `Run \`hoprig skills kit ${FILES[f].use}\` to see which are installed here and how to add the missing ones; never install one yourself.`);
  }
  // A companion whose SKILL.md name differs from its catalog id is named as the session lists it.
  for (const r of rows(md['stack.md'])) {
    const e = catalogEntry(r.id);
    assert.ok(e, `${r.id} is in the catalog`);
    const named = (r.purpose.match(/in the session as ([a-z0-9-]+)/) || [])[1];
    if (e.skill !== r.id) assert.equal(named, e.skill, `${r.id}: in the session as ${e.skill}`);
    else assert.equal(named, undefined, `${r.id}: no second name`);
  }
  for (const r of rows(md['rebuild.md'])) {
    const e = catalogEntry(r.id);
    if (e) assert.equal(e.skill, r.id, `${r.id}: the session lists it by the same name`);
  }
});

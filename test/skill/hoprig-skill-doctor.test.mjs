// The Hoprig skill's two argument entries, `/hoprig doctor` and `/hoprig update` (design of 10 Dec 2026, section 8):
// the built skill and what the generator makes from its source both carry them, name the doctor's and the update's
// own flags, send Claude Code's own findings to its `/doctor`, and stay inside the skill's size budget. The old
// promise that `hop doctor` refreshes small state files is gone: without a terminal, or with --json or --check, the
// doctor changes nothing (src/setup/doctor.mjs readOnly).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseFrontMatter } from '../../src/skillhub/frontmatter.mjs';
import { ROOT, SKILL_DIRS, renderSkill } from '../../tools/build-skill.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const version = JSON.parse(read('package.json')).version;
// What the generator makes from the source alone (the command list is not what is held here).
const fromSource = renderSkill({ source: read('templates/skills/hoprig.src.md'), usages: [], version })['SKILL.md'];
const skills = [...SKILL_DIRS.map((d) => [`${d}/SKILL.md`, read(`${d}/SKILL.md`)]), ['the generator from hoprig.src.md', fromSource]];

/** The section of the two entries, on one line. */
const section = (text) => {
  const at = text.indexOf('\n## `/hoprig doctor` and `/hoprig update`\n');
  assert.ok(at >= 0, 'a section "## `/hoprig doctor` and `/hoprig update`"');
  const end = text.indexOf('\n## ', at + 4);
  return flat(text.slice(at, end < 0 ? undefined : end));
};

test('the skill has the doctor and update entries, with the commands the program has', () => {
  for (const [name, text] of skills) {
    const s = section(text);
    for (const words of ['`/hoprig doctor`', '`/hoprig update`', '`hop doctor --json`', '`hop doctor --fix`', '`hop doctor --fix --yes <ids>`', '`hop doctor --check`', '`hop update --check`', '`hop update`', '`/doctor`']) {
      assert.ok(s.includes(words), `${name} names ${words}`);
    }
    assert.match(s, /five lines or fewer/, name);
    assert.match(s, /Claude Code's own `\/doctor`/, `${name}: Claude Code's own command keeps its job`);
    assert.match(s, /never restarts the dashboard/, name);
    assert.match(s, /In an App chat do not run it: Hoprig's own step waits until this very\s+turn has ended/, `${name}: an App chat never waits for its own turn`);
  }
  // The flags it names are the program's own.
  const usage = read('src/setup/doctor.mjs');
  assert.match(usage, /DOCTOR_USAGE = 'usage: hoprig doctor \[--check \| --fix \[--yes \[ids\]\]\][^']*--json/);
  assert.match(read('src/setup/cli.mjs'), /update \[item\] \[--now\] \[--check\] \[--last\]/);
});

test('the old promise that hop doctor refreshes files is gone; it only looks without a terminal', () => {
  assert.match(read('src/setup/doctor.mjs'), /const readOnly = o\.json \|\| o\.check \|\| \(!tty && !o\.fix\);/);
  for (const [name, text] of skills) {
    const look = flat(/\*\*Look first\.\*\*([\s\S]*?)\n2\. /.exec(text)[1]);
    assert.doesNotMatch(look, /`hop doctor`[^.]*refresh/, `${name}: hop doctor refreshes nothing`);
    assert.doesNotMatch(flat(text), /`hop doctor` and `hop pc status` refresh/, name);
  }
});

test('the skill stays inside its size budget (under 500 lines and about 5000 tokens)', () => {
  for (const [name, text] of skills) {
    const fm = parseFrontMatter(text);
    assert.ok(fm.ok, name);
    assert.ok(text.split('\n').length < 500, `${name}: ${text.split('\n').length} lines`);
    assert.ok(fm.body.length / 4 < 5000, `${name}: about ${Math.round(fm.body.length / 4)} tokens`);
    assert.ok(fm.data.description.length <= 300, `${name}: description ${fm.data.description.length} characters`);
  }
});

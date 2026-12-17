// The size of what Hoprig itself adds to a request, held by one test (28 Nov 2026): a part that grows fails here, so
// "few tokens" stays true after later work. Claude Code's own text and the owner's own files are not Hoprig's.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const box = sandbox('tokenbudget');
test.after(() => box.cleanup());
const { chatArgs } = await import('../../src/chat/engines/claude-lines.mjs');
const { LEAVE_OUT } = await import('../../src/models/leaveout.mjs');
const { leadPlan } = await import('../../src/models/lead.mjs');
const { parseFrontMatter } = await import('../../src/skillhub/frontmatter.mjs');
const { loadCatalog } = await import('../../src/skillhub/catalog.mjs');

// The limits. Raising one is a decision that costs every request of every session: say why in the commit.
const LIMITS = { rulesBytes: 830, skillDescription: 300, leadWords: 1700 };

test('the rules file Hoprig installs is at most 830 bytes and points at the check command', () => {
  const text = fs.readFileSync(path.join(ROOT, 'templates', 'working-rules.md'), 'utf8');
  assert.ok(Buffer.byteLength(text) <= LIMITS.rulesBytes, `${Buffer.byteLength(text)} bytes, the limit is ${LIMITS.rulesBytes}`);
  assert.match(text, /`hoprig check`/, 'the done line names the check');
  const models = text.split('\n').filter((l) => / effort/.test(l));
  assert.equal(models.length, 3, 'one short line for each of the three kinds of work');
});

test('every skill Hoprig installs has a description of at most 300 characters', () => {
  const files = ['templates/skills/hoprig.src.md', 'packages/hoprig-skill/skill/SKILL.md'];
  // A copy of another repository's skill at its reviewed tag (the SixPanel skill) keeps that repository's words, byte
  // for byte (test/skillhub/builtin.test.mjs): its description is held to the Agent Skills limit of 1,024 characters.
  const copies = new Set(loadCatalog().entries.filter((e) => e.from).map((e) => e.bundled));
  for (const d of fs.readdirSync(path.join(ROOT, 'templates', 'skills'), { withFileTypes: true })) if (d.isDirectory() && !copies.has(`templates/skills/${d.name}`)) files.push(`templates/skills/${d.name}/SKILL.md`);
  assert.ok(copies.size >= 1);
  for (const dir of copies) assert.ok(parseFrontMatter(fs.readFileSync(path.join(ROOT, dir, 'SKILL.md'), 'utf8')).data.description.length <= 1024, dir);
  assert.ok(files.length >= 4);
  for (const f of files) {
    const fm = parseFrontMatter(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.ok(fm.ok, f);
    assert.ok(fm.data.description.length <= LIMITS.skillDescription, `${f}: ${fm.data.description.length} characters, the limit is ${LIMITS.skillDescription}`);
    assert.match(fm.data.description, /Use when/, `${f}: it still says when to use it`);
  }
});

test('the words Lead adds to a request are at most 1,700 characters', () => {
  const sub = { name: 'team', kind: 'subscription', env: { CLAUDE_CODE_OAUTH_TOKEN: ['sk-ant-oat', 'test', 'abcdefghij'].join('-') } };
  const plan = leadPlan(sub);
  assert.equal(plan.can, true);
  assert.ok(plan.words.length <= LIMITS.leadWords, `${plan.words.length} characters, the limit is ${LIMITS.leadWords}`);
});

test('the tools no mode of a plain session uses are left out, and come back with the many-agents chip', () => {
  assert.deepEqual([...LEAVE_OUT], ['Workflow']);
  const at = (a) => (a.includes('--disallowed-tools') ? a[a.indexOf('--disallowed-tools') + 1] : null);
  assert.equal(at(chatArgs({ sessionId: 'S1', noWorkflow: true })), 'Workflow', 'a chat without the chip');
  assert.equal(at(chatArgs({ sessionId: 'S1', noWorkflow: false })), null, 'a chat with the chip keeps it');
});

test('a terminal session leaves no tool out: it has no chip to bring one back', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'launch.mjs'), 'utf8');
  assert.doesNotMatch(src, /leaveOut|LEAVE_OUT/, 'the launcher leaves no tool out');
});

// Projects found on this computer, in the words a person reads: a dry run without a name and e-mail shows its steps
// and says once what Arrange needs (PROJECTS-14); a rules file names its tool (PROJECTS-15); a name that is taken gets
// a free one (PROJECTS-18); What still needs you speaks to you, and a refused name is a sentence (PROJECTS-20); an
// original changed after its copy is said by its file, with Arrange again or keep it (PROJECTS-21); the rare
// --shared clone is said as rare (PROJECTS-22).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { tempHome, writeTree } from '../workspace/helpers.mjs';
import { allOf, git, repo, traps } from './fixture.mjs';
import { freeName, makePlan, nameSentence, planFile, toolFiles, writePlan } from '../../src/adopt/plan.mjs';
import { NEEDS_WHO, applyPlan } from '../../src/adopt/apply.mjs';
import { SHARED_WORDS, refusalWords, retireLines, retirePlan } from '../../src/adopt/retire.mjs';
import { pageRetire } from '../../src/adopt/retireweb.mjs';

const t = tempHome('adopt-words');
after(() => t.cleanup());
const ws = path.join(t.home, 'Workspace');
const projects = path.join(ws, 'projects');
fs.mkdirSync(projects, { recursive: true });
const place = path.join(t.root, 'code');
const trap = traps(t.root);
const who = { name: 'Alex', email: 'alex@example.invalid' };
const opts = { projects, home: t.home, claude: t.claude };
const arrange = async (dir) => {
  const p = await makePlan(dir, opts);
  writePlan(p);
  const r = await applyPlan(p.name, { projects, workspace: ws, identity: who });
  assert.ok(r.ok, JSON.stringify(r.lines.filter((l) => !l.ok)));
  return r;
};

test('PROJECTS-15: a rules file is said with the tool that reads it, not with its own name again', () => {
  const d = path.join(t.root, 'rules');
  writeTree(d, { 'CLAUDE.md': 'a\n', 'AGENTS.md': 'a\n', 'GEMINI.md': 'a\n', '.cursorrules': 'a\n', '.kiro/steering/about.md': 'a\n' });
  const by = Object.fromEntries(toolFiles(d).rules.map((r) => [r.file, r.tool]));
  assert.deepEqual(by, { 'CLAUDE.md': 'Claude Code', 'AGENTS.md': 'several tools read it', 'GEMINI.md': 'Gemini', '.cursorrules': 'Cursor', '.kiro/steering/about.md': 'Kiro' });
});

test('PROJECTS-20: What still needs you speaks to you about a rules file; a refused name is a sentence', async () => {
  const r = await arrange(repo(path.join(place, 'blog'), null, { 'README.md': '# blog\n', 'CLAUDE.md': 'Short answers.\n' }));
  const rules = r.needs.find((n) => n.kind === 'rules');
  assert.equal(rules.words, 'code/blog/CLAUDE.md (Claude Code): a rules file. Decide what in it is about you (it can go to the brain\'s rules) and what is about the project (it stays)');
  assert.doesNotMatch(rules.words, /owner|\bhim\b/);
  assert.equal(nameSentence('my blog!'), 'The name "my blog!" cannot be used: a project name is letters, digits, ".", "_" and "-", and it starts with a letter or a digit.');
});

test('PROJECTS-14: a dry run without a name and e-mail, and none in git, shows its steps and says once what Arrange needs', async () => {
  const dir = repo(path.join(place, 'diary'), null, { 'README.md': '# diary\n' });
  writePlan(await makePlan(dir, opts));
  const cfg = process.env.GIT_CONFIG_GLOBAL;
  const empty = path.join(t.root, 'empty-gitconfig');
  fs.writeFileSync(empty, '');
  process.env.GIT_CONFIG_GLOBAL = empty;
  try {
    const before = allOf(place, ws, process.env.HOPRIG_STATE_DIR);
    const r = await applyPlan('diary', { projects, workspace: ws, dryRun: true });
    assert.ok(r.ok && r.dryRun);
    assert.ok(r.lines.some((l) => l.what === 'copy'), 'its steps are there');
    const id = r.lines.filter((l) => l.what === 'identity');
    assert.equal(id.length, 1, 'said once');
    assert.ok(id[0].warn && id[0].words === NEEDS_WHO);
    assert.doesNotMatch(r.lines.find((l) => l.what === 'plan').words, /commits by/);
    assert.deepEqual(allOf(place, ws, process.env.HOPRIG_STATE_DIR), before, 'nothing written');
    await assert.rejects(applyPlan('diary', { projects, workspace: ws }), { code: 'ENOIDENTITY' }, 'Arrange itself still needs them');
  } finally {
    process.env.GIT_CONFIG_GLOBAL = cfg;
  }
  const named = await applyPlan('diary', { projects, workspace: ws, dryRun: true, identity: who });
  assert.ok(!named.lines.some((l) => l.what === 'identity'));
  assert.match(named.lines.find((l) => l.what === 'plan').words, /with commits by Alex$/);
});

test('PROJECTS-18: a name whose folder is there already gets a free one; a name arranged from another folder is skipped', () => {
  fs.mkdirSync(path.join(projects, 'shop'), { recursive: true });
  const from = path.join(place, 'shop');
  assert.equal(freeName('shop', projects, from), 'shop-2');
  fs.mkdirSync(path.dirname(planFile('shop-2')), { recursive: true });
  fs.writeFileSync(planFile('shop-2'), JSON.stringify({ name: 'shop-2', from: path.join(place, 'other') }));
  fs.writeFileSync(planFile('shop-2').replace(/\.json$/, '.done.json'), '{}');
  assert.equal(freeName('shop', projects, from), 'shop-3');
  assert.equal(freeName('shop', projects, path.join(place, 'other')), 'shop-2', 'its own earlier plan is no other folder');
  assert.equal(freeName('fresh', projects, from), 'fresh');
});

test('PROJECTS-21: an original changed after its copy is said by its file, and the page offers Arrange again or keep it', async () => {
  const dir = repo(path.join(place, 'notes'), null, { 'README.md': '# notes\n', 'todo.txt': 'one\n' });
  await arrange(dir);
  fs.writeFileSync(path.join(dir, 'todo.txt'), 'one\ntwo\n');
  const r = await retirePlan('notes', { projects });
  assert.equal(r.changedFile, path.join(dir, 'todo.txt'));
  assert.ok(refusalWords('notes', r).includes(`${path.join(dir, 'todo.txt')} is not the same as in its copy`));
  const page = pageRetire({ projects: () => projects });
  const c = await page.check('notes');
  assert.equal(c.changed, true);
  assert.equal(c.ticket, undefined, 'nothing can be removed');
  assert.match(c.refusal, /changed since it was copied: .*todo\.txt is not the same as in its copy\. So its copy may not hold everything, and nothing is removed\. Arrange it again to make a new copy that holds the change \(under another name: the first copy stays as it is\), or keep the old folder as it is\.$/);
  assert.doesNotMatch(c.refusal, /hoprig adopt/, 'no terminal command on the page');
  // A commit alone (every file the same): said as such.
  fs.writeFileSync(path.join(dir, 'todo.txt'), 'one\n');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'later');
  const again = await retirePlan('notes', { projects });
  assert.ok(again.changed && again.changedFile === null);
  assert.match(refusalWords('notes', again), /\(a commit, a branch or a stash entry; every file is the same\)/);
  assert.deepEqual(trap.trapped(), []);
});

test('PROJECTS-22: the --shared clone is said as a rare case, and the page gets it apart to fold it', async () => {
  const dir = repo(path.join(place, 'cards'), null, { 'README.md': '# cards\n' });
  await arrange(dir);
  const r = await retirePlan('cards', { projects });
  assert.ok(retireLines(r).includes(SHARED_WORDS), 'the terminal still says it');
  assert.match(SHARED_WORDS, /^Only if you made a clone of one of these with git clone --shared or --reference somewhere else \(rare\)/);
  const c = await pageRetire({ projects: () => projects }).check('cards');
  assert.equal(c.shared, SHARED_WORDS);
  assert.ok(c.ticket && c.changed === false);
});

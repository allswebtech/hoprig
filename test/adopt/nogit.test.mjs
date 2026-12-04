// A project folder that is not a git repository (only a project's sign, such as package.json): the list says so and
// does not name its own files as beside it (PROJECTS-16), and its plan takes the whole folder into code/<name>, so
// Arrange brings every file of it and Remove the old folders removes it (PROJECTS-17).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { tempHome, writeTree } from '../workspace/helpers.mjs';
import { allOf, traps } from './fixture.mjs';
import { scanPlaces } from '../../src/adopt/scan.mjs';
import { makePlan, readPlan, writePlan } from '../../src/adopt/plan.mjs';
import { applyPlan } from '../../src/adopt/apply.mjs';
import { retireProject } from '../../src/adopt/retire.mjs';

const t = tempHome('adopt-nogit');
after(() => t.cleanup());
const ws = path.join(t.home, 'Workspace');
const projects = path.join(ws, 'projects');
fs.mkdirSync(projects, { recursive: true });
const place = path.join(t.root, 'code');
const site = path.join(place, 'My Site');
writeTree(site, { 'package.json': '{ "name": "my-site" }\n', 'src/index.js': 'export default 1;\n', 'CLAUDE.md': 'Short answers.\n' });
const trap = traps(t.root);
const who = { name: 'Alex', email: 'alex@example.invalid' };

test('PROJECTS-16: a folder with no git is listed as such, and its own files are not called its neighbours', async () => {
  const r = await scanPlaces([place]);
  const p = r.projects.find((x) => x.name === 'My Site');
  assert.ok(p, 'listed');
  assert.equal(p.git, false);
  assert.deepEqual(p.repos, []);
  assert.deepEqual(p.neighbours, [], 'package.json is the project, not beside it');
});

test('PROJECTS-17: a folder with no git is planned whole into code/<name>, and Arrange brings every file of it', async () => {
  const before = allOf(place);
  const plan = await makePlan(site, { projects, home: t.home, claude: t.claude });
  assert.equal(plan.name, 'My-Site');
  const where = Object.fromEntries(plan.neighbours.map((n) => [n.from, n.to]));
  assert.deepEqual(where, { 'CLAUDE.md': 'code/My-Site/CLAUDE.md', 'package.json': 'code/My-Site/package.json', src: 'code/My-Site/src' });
  writePlan(plan);
  readPlan('My-Site', { projects });
  const r = await applyPlan('My-Site', { projects, workspace: ws, identity: who });
  assert.ok(r.ok, JSON.stringify(r.lines.filter((l) => !l.ok)));
  const copy = path.join(projects, 'My-Site', 'code', 'My-Site');
  assert.equal(fs.readFileSync(path.join(copy, 'package.json'), 'utf8'), '{ "name": "my-site" }\n');
  assert.equal(fs.readFileSync(path.join(copy, 'src', 'index.js'), 'utf8'), 'export default 1;\n');
  assert.ok(r.needs.some((n) => n.kind === 'rules' && n.words.startsWith('code/My-Site/CLAUDE.md')), 'its rules file is named where it is now');
  assert.deepEqual(allOf(place), before, 'the original is untouched');
  const gone = await retireProject('My-Site', { projects, ask: async () => 'My-Site' });
  assert.ok(gone.ok, gone.words);
  assert.ok(!fs.existsSync(site), 'the old folder went, as nothing of it was left behind');
  assert.ok(fs.existsSync(path.join(copy, 'package.json')));
  assert.deepEqual(trap.trapped(), []);
});

test('PROJECTS-17: an edited plan of a folder with no git may still not put a file into code/ elsewhere', async () => {
  const other = path.join(place, 'tiny');
  writeTree(other, { 'go.mod': 'module tiny\n' });
  const plan = await makePlan(other, { projects, home: t.home, claude: t.claude });
  plan.neighbours[0].to = 'code/elsewhere/go.mod';
  writePlan(plan);
  assert.throws(() => readPlan('tiny', { projects }), /cannot go to code\/elsewhere/);
});

test('PROJECTS-16: the list card and the command say that the folder is not a git repository', async () => {
  const page = fs.readFileSync(new URL('../../web/adopt.js', import.meta.url), 'utf8');
  assert.match(page, /p\.git === false \? h\('p\.hint', NO_GIT\)/);
  assert.match(page, /NO_GIT = 'Not a git repository: Arrange copies all of its files into the project as they are/);
  const cli = fs.readFileSync(new URL('../../src/adopt/cli.mjs', import.meta.url), 'utf8');
  assert.match(cli, /p\.git === false\) ui\.out\('  not a git repository: /);
  const { foundWords } = await import('../../src/adopt/plan.mjs');
  const words = path.join(place, 'Words Site');
  writeTree(words, { 'package.json': '{}\n' });
  const plan = await makePlan(words, { projects, home: t.home, claude: t.claude, name: 'site-words' });
  assert.match(foundWords(plan), /It is not a git repository: all of its files go to code\/site-words as they are/);
});

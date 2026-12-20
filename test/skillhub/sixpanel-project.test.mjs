// The SixPanel skill is built in for projects (0.4.39): it ships with Hoprig, but only a project that has a
// sixpanel.json shows it (its signal file:sixpanel), so a session that never needs it does not carry its description.
// The untouched copy an earlier Hoprig put into the person's own skills folder goes once, only when it equals the
// shipped copy byte for byte; a changed copy, a folder kept in git at an update, and a copy brought back stay.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitRepo, sandbox, writeTree } from './helpers.mjs';

const box = sandbox('skills-sixpanel-project');
test.after(() => box.cleanup());
const { bundledDir, catalogEntry, suggestFor, validateCatalog } = await import('../../src/skillhub/catalog.mjs');
const { detectProject } = await import('../../src/skillhub/detect.mjs');
const B = await import('../../src/skillhub/builtin.mjs');
const hub = await import('../../src/skillhub/hub.mjs');
const store = await import('../../src/skillhub/store.mjs');
const { fitProject } = await import('../../src/skillhub/fit.mjs');
const { userSkills } = await import('../../src/setup/firstrun.mjs');
const O = await import('../../src/setup/overview.mjs');

const skills = () => path.join(box.claude, 'skills');
const names = () => (fs.existsSync(skills()) ? fs.readdirSync(skills()).filter((n) => !n.startsWith('.')).sort() : []);
const noGithub = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${path.join(box.root, 'no-github')}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' };
const offline = async (fn) => {
  Object.assign(process.env, noGithub);
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(noGithub)) delete process.env[k];
  }
};
const fresh = () => {
  fs.rmSync(skills(), { recursive: true, force: true });
  fs.rmSync(store.hubDir(), { recursive: true, force: true });
};
const ui = { say: () => {}, confirm: async () => false };
/** The copy an earlier Hoprig put into the person's skills folder: the shipped folder as it is. */
const oldCopy = () => fs.cpSync(bundledDir(catalogEntry('sixpanel')), path.join(skills(), 'sixpanel'), { recursive: true });

test('the entry: built in, for projects, shown where a sixpanel.json is', () => {
  const e = catalogEntry('sixpanel');
  assert.deepEqual([e.builtIn, e.bundled, e.scope, e.signals], [true, 'templates/skills/sixpanel', 'project', ['file:sixpanel']]);
  const v = (o) => validateCatalog({ version: 1, entries: [{ id: 'x1', skill: 'x1', for: 'ten letters at least', license: 'MIT', signals: ['always'], ...o }] });
  assert.deepEqual(v({ builtIn: true, bundled: 'templates/skills/hoprig', scope: 'project' }), []);
  assert.match(v({ builtIn: true, scope: 'project' }).join(), /a built-in entry is bundled/);
  assert.match(v({ builtIn: true, bundled: 'templates/skills/hoprig' }).join(), /a built-in entry is bundled/);
});

test('a fresh set-up: Hoprig\'s skill for you, the SixPanel skill not in your skills folder nor suggested for you', async () => {
  fresh();
  const r = await offline(() => userSkills({ ui }));
  assert.ok(r.added.includes('hoprig'), r.added.join());
  assert.equal(r.added.includes('sixpanel'), false);
  assert.equal(names().includes('sixpanel'), false, names().join());
  const st = await hub.skillsStatus({ check: false });
  assert.equal(st.user.suggested.some((x) => x.id === 'sixpanel'), false);
  assert.equal(O.skillChecks(st).some((c) => c.id === 'skill:sixpanel'), false, 'not named as missing');
});

test('only a project with a sixpanel.json is offered it, for that project', () => {
  const site = writeTree(path.join(box.root, 'p', 'shop'), { 'sixpanel.json': '{"type":"node"}', 'package.json': '{}' });
  const sug = suggestFor(detectProject(site)).find((s) => s.entry.id === 'sixpanel');
  assert.deepEqual(sug.why, ['sixpanel.json found']);
  const plain = writeTree(path.join(box.root, 'p', 'plain'), { 'package.json': '{}' });
  assert.equal(suggestFor(detectProject(plain)).some((s) => s.entry.id === 'sixpanel'), false);
});

test('a project\'s fit adds it into a SixPanel project by itself, from Hoprig\'s own copy; not into another project', async () => {
  fresh();
  const site = writeTree(path.join(box.workspace, 'projects', 'site'), { 'code/site/sixpanel.json': '{}', 'code/site/package.json': '{}' });
  const r = await offline(() => fitProject({ dir: site }));
  assert.deepEqual(r.added.map((x) => x.id), ['sixpanel'], JSON.stringify(r.waiting));
  assert.ok(fs.existsSync(path.join(site, '.claude', 'skills', 'sixpanel', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(site, '.claude', 'skills', 'sixpanel', 'LICENSE')), 'its licence goes with it');
  assert.equal(names().includes('sixpanel'), false, 'nothing in the skills folder for you');
  const plain = writeTree(path.join(box.workspace, 'projects', 'plain'), { 'package.json': '{}' });
  const p = await offline(() => fitProject({ dir: plain }));
  assert.equal([...p.added, ...p.waiting].some((x) => x.id === 'sixpanel'), false);
});

test('the untouched old copy in your skills folder goes once, said once; brought back, it stays', async () => {
  fresh();
  oldCopy();
  const r = await offline(() => B.giveBuiltIns());
  assert.deepEqual(r.moved, ['sixpanel']);
  assert.equal(names().includes('sixpanel'), false);
  hub.undo('sixpanel');
  assert.ok(names().includes('sixpanel'), 'Undo brings it back');
  const again = await offline(() => B.giveBuiltIns());
  assert.deepEqual(again.moved, []);
  assert.ok(names().includes('sixpanel'), 'a copy brought back is the person\'s choice');
  // At an update, the same once, with its line.
  fresh();
  oldCopy();
  assert.match(await offline(() => O.skillsAfterUpdate()), /sixpanel is now only in the projects that have a sixpanel\.json/);
  assert.equal(names().includes('sixpanel'), false);
});

test('a changed copy stays as it is; so does one in a skills folder kept in git at an update', async () => {
  fresh();
  oldCopy();
  const md = path.join(skills(), 'sixpanel', 'SKILL.md');
  fs.appendFileSync(md, '\nMy line.\n');
  const before = fs.readFileSync(md, 'utf8');
  assert.deepEqual((await offline(() => B.giveBuiltIns())).moved, []);
  assert.equal(fs.readFileSync(md, 'utf8'), before);
  fresh();
  oldCopy();
  fs.writeFileSync(path.join(skills(), 'sixpanel', 'notes.md'), 'mine\n');
  assert.deepEqual((await offline(() => B.giveBuiltIns())).moved, [], 'a file of the person\'s own added');
  assert.ok(names().includes('sixpanel'));
  fresh();
  const brain = gitRepo(path.join(box.root, 'brain'), { 'README.md': 'notes\n' });
  fs.mkdirSync(path.join(brain.dir, 'skills'));
  fs.symlinkSync(path.join(brain.dir, 'skills'), skills(), process.platform === 'win32' ? 'junction' : 'dir');
  oldCopy();
  execFileSync('git', ['add', '-A'], { cwd: brain.dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'skills'], { cwd: brain.dir });
  const g = await offline(() => B.giveBuiltIns({ update: true }));
  assert.deepEqual([g.moved, g.waiting.includes('sixpanel')], [[], true]);
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: brain.dir }).toString(), '');
  fs.unlinkSync(skills());
});

test('at set-up too, the old copy in a skills folder kept in git stays as it is; said once that the person may remove it', async () => {
  fresh();
  const brain = gitRepo(path.join(box.root, 'brain-setup'), { 'README.md': 'notes\n' });
  fs.mkdirSync(path.join(brain.dir, 'skills'));
  fs.symlinkSync(path.join(brain.dir, 'skills'), skills(), process.platform === 'win32' ? 'junction' : 'dir');
  try {
    oldCopy();
    execFileSync('git', ['add', '-A'], { cwd: brain.dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'skills'], { cwd: brain.dir });
    const said = [];
    const sui = { say: (l) => said.push(l), confirm: async () => false };
    await offline(() => userSkills({ ui: sui }));
    assert.ok(names().includes('sixpanel'), names().join());
    assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', 'skills/sixpanel'], { cwd: brain.dir }).toString(), '', 'nothing of it changed in the repository');
    assert.equal(said.filter((l) => /sixpanel/.test(l) && /git repository/.test(l) && /remove it/.test(l)).length, 1, said.join('\n'));
    said.length = 0;
    await offline(() => userSkills({ ui: sui }));
    assert.equal(said.some((l) => /sixpanel/.test(l) && /git repository/.test(l)), false, 'said once');
    assert.ok(names().includes('sixpanel'));
  } finally {
    fs.unlinkSync(skills());
  }
});

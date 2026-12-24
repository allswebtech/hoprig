// The built-in skills: Hoprig's own skill and the SixPanel skill come with Hoprig. Hoprig's (for you) goes into the
// person's own skills folder by default, with no question and no network: on a fresh set-up, and once at an update for
// a computer that had Hoprig before. A built-in skill the person removed is remembered and never put back; a folder of
// the person's own with that name is never touched. The SixPanel skill is for projects (test/skillhub/
// sixpanel-project.test.mjs); it ships as a copy of its repository's reviewed tag, its LICENSE beside it, and the copy
// must equal that tag's skill folder (the pin), checked without a network.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitRepo, sandbox, skillMd, writeTree } from './helpers.mjs';

const box = sandbox('skills-builtin');
test.after(() => box.cleanup());
const { bundledDir, catalogEntry, loadCatalog, validateCatalog } = await import('../../src/skillhub/catalog.mjs');
const B = await import('../../src/skillhub/builtin.mjs');
const hub = await import('../../src/skillhub/hub.mjs');
const store = await import('../../src/skillhub/store.mjs');
const { userSkills } = await import('../../src/setup/firstrun.mjs');
const O = await import('../../src/setup/overview.mjs');

const skills = () => path.join(box.claude, 'skills');
const names = () => (fs.existsSync(skills()) ? fs.readdirSync(skills()).filter((n) => !n.startsWith('.')).sort() : []);
// GitHub is not reached: its address goes to a folder that is not there. Both skills need no network.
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
const recorder = () => {
  const asked = [];
  return { asked, ui: { say: () => {}, confirm: async (q) => (asked.push(q), false) } };
};

test('the catalog: Hoprig and SixPanel are the built-in skills, Hoprig\'s for you, SixPanel\'s for projects, pinned to its reviewed tag', () => {
  assert.deepEqual(loadCatalog().entries.filter((e) => e.builtIn).map((e) => e.id), ['hoprig', 'sixpanel']);
  assert.deepEqual(B.builtInEntries().map((e) => e.id), ['hoprig', 'sixpanel']);
  const e = catalogEntry('sixpanel');
  assert.deepEqual([e.skill, e.bundled, e.scope, e.license, e.repo, e.commit], ['sixpanel', 'templates/skills/sixpanel', 'project', 'MIT', undefined, undefined]);
  assert.equal(catalogEntry('hoprig').scope, 'user');
  // v1.7.1 of the skill's own repository: its tag, the commit it names and the tree of its skill folder.
  assert.deepEqual(e.from, {
    repo: 'allswebtech/sixpanel-skill', path: 'skills/sixpanel', tag: 'v1.7.1', commit: '113a7bcadd8ddfe1f795deead46b5d635d2c3144',
    tree: '5e427a9f09ac6ea9cba6f69eb0c8583606b6d630', license: '0ab6d83777031d9bd7d6aa470118c6209945701a',
  });
  const v = (o) => validateCatalog({ version: 1, entries: [{ id: 'x1', skill: 'x1', for: 'ten letters at least', license: 'MIT', signals: ['always'], bundled: 'templates/skills/hoprig', ...o }] });
  assert.deepEqual(v({}), []);
  assert.match(v({ builtIn: 'yes' }).join(), /builtIn is true or left out/);
  assert.match(v({ from: { repo: 'a/b', path: 'x', tag: 'v1', commit: 'abc', tree: 'x', license: 'y' } }).join(), /from: repo, path, tag, and the full commit, tree and license ids/);
});

test('the SixPanel bundle equals its pin: the tag\'s skill folder, byte for byte, and the repository\'s LICENSE beside it', () => {
  const e = catalogEntry('sixpanel');
  assert.deepEqual(B.pinProblems(e), []);
  assert.match(fs.readFileSync(path.join(bundledDir(e), 'LICENSE'), 'utf8'), /^MIT License/);
  // One changed byte, one file more or one file less is seen.
  const copy = path.join(box.root, 'bundle-copy');
  fs.cpSync(bundledDir(e), copy, { recursive: true });
  fs.appendFileSync(path.join(copy, 'references', 'faq.md'), ' ');
  assert.match(B.pinProblems(e, { dir: copy }).join(), /differs from allswebtech\/sixpanel-skill v1\.7\.1/);
  fs.cpSync(path.join(bundledDir(e), 'references', 'faq.md'), path.join(copy, 'references', 'faq.md'));
  assert.deepEqual(B.pinProblems(e, { dir: copy }), []);
  fs.writeFileSync(path.join(copy, 'extra.md'), 'x\n');
  assert.match(B.pinProblems(e, { dir: copy }).join(), /differs/);
  fs.rmSync(path.join(copy, 'extra.md'));
  fs.rmSync(path.join(copy, 'LICENSE'));
  assert.match(B.pinProblems(e, { dir: copy }).join(), /LICENSE/);
});

test('the tree id is git\'s own: a folder hashed here gives what git says for it', () => {
  const repo = gitRepo(path.join(box.root, 'tree-repo'), { 'skill/SKILL.md': skillMd('t'), 'skill/references/a.md': 'a\n', 'skill/references/b-c.md': 'b\n', 'skill/z.txt': 'z\n', 'skill/a.b/x.md': 'x\n' });
  assert.equal(B.gitTreeId(path.join(repo.dir, 'skill')), repo.git('rev-parse', 'HEAD:skill'));
  assert.equal(B.gitBlobId(path.join(repo.dir, 'skill', 'z.txt')), repo.git('rev-parse', 'HEAD:skill/z.txt'));
});

test('tools/vendor-skill.mjs takes a tag into the bundled folder and the pin; --check says when the copy differs', () => {
  const root = path.join(box.root, 'tree');
  fs.mkdirSync(path.join(root, 'src', 'skillhub'), { recursive: true });
  fs.copyFileSync(fileURLToPath(new URL('../../src/skillhub/catalog.json', import.meta.url)), path.join(root, 'src', 'skillhub', 'catalog.json'));
  const up = gitRepo(path.join(box.root, 'upstream'), { 'skills/sixpanel/SKILL.md': skillMd('sixpanel'), 'skills/sixpanel/references/a.md': 'a\n', LICENSE: 'MIT License\n', 'README.md': 'not taken\n' });
  up.git('tag', 'v9.9.9');
  const run = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('../../tools/vendor-skill.mjs', import.meta.url)), 'sixpanel', ...a, '--root', root], { encoding: 'utf8', timeout: 60_000 });
  let r = run('--tag', 'v9.9.9', '--url', up.url);
  assert.equal(r.status, 0, r.stderr);
  const e = JSON.parse(fs.readFileSync(path.join(root, 'src', 'skillhub', 'catalog.json'), 'utf8')).entries.find((x) => x.id === 'sixpanel');
  assert.deepEqual([e.from.tag, e.from.commit, e.from.tree, e.from.license], ['v9.9.9', up.head(), up.git('rev-parse', 'HEAD:skills/sixpanel'), up.git('rev-parse', 'HEAD:LICENSE')]);
  const bundle = path.join(root, 'templates', 'skills', 'sixpanel');
  assert.deepEqual(fs.readdirSync(bundle).sort(), ['LICENSE', 'SKILL.md', 'references']);
  r = run('--check');
  assert.equal(r.status, 0, r.stderr);
  fs.appendFileSync(path.join(bundle, 'references', 'a.md'), 'x');
  r = run('--check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /differs from allswebtech\/sixpanel-skill v9\.9\.9/);
  assert.equal(run('--tag', 'v0.0.1', '--url', up.url).status, 1, 'a tag that is not there');
});

test('a fresh set-up asking nothing: the built-in skill for you goes in, offline, without a question', async () => {
  fresh();
  const { asked, ui } = recorder();
  const r = await offline(() => userSkills({ ui }));
  assert.equal(r.ok, true, JSON.stringify(r.skipped));
  assert.ok(r.added.includes('hoprig'), `hoprig added: ${r.added}`);
  assert.equal(r.added.includes('sixpanel'), false, 'the SixPanel skill is for projects');
  assert.deepEqual(asked, []);
  assert.ok(names().includes('hoprig') && !names().includes('sixpanel'), names().join());
  const own = hub.installed({}).skills.find((s) => s.name === 'hoprig');
  assert.deepEqual([own.managed, own.builtIn, own.source.type, own.edited], [true, true, 'bundled', []]);
  const st = await hub.skillsStatus({ check: false });
  assert.equal(st.user.suggested.some((x) => x.id === 'sixpanel' || x.id === 'hoprig'), false);
});

test('an update on a computer that had Hoprig: the missing built-in skill goes in once, said once', async () => {
  fresh();
  writeTree(skills(), { 'mine/SKILL.md': skillMd('mine') });
  const said = await offline(() => O.skillsAfterUpdate());
  assert.match(said, /Built-in skills added for you: hoprig\./);
  assert.deepEqual(names(), ['hoprig', 'mine']);
  assert.equal(await offline(() => O.skillsAfterUpdate()), null, 'once: nothing more the next time');
});

test('removed by the person: remembered, never put back by an update or the set-up, not named as missing; Undo brings it', async () => {
  fresh();
  await offline(() => B.giveBuiltIns());
  hub.remove('hoprig');
  assert.equal(await offline(() => O.skillsAfterUpdate()), null);
  const { asked, ui } = recorder();
  const said = [];
  const r = await offline(() => userSkills({ ui: { ...ui, say: (l) => said.push(l) } }));
  assert.equal(asked.includes('Add "hoprig" for you?'), false, asked.join(' | '));
  // Without Hoprig's skill the set-up is a first run: the other bundled ones went in by themselves.
  for (const id of ['plan-work', 'adopt-projects', 'ui-ux-design', 'coding-kit']) if (!names().includes(id)) await offline(async () => hub.approve((await hub.prepare(id, {})).id));
  await offline(() => userSkills({ ui: { ...ui, say: (l) => said.push(l) } }));
  assert.equal(said.at(-1), 'Skills: the ones that come with Hoprig are installed (not hoprig: you removed it).');
  assert.equal(r.added.includes('hoprig'), false);
  assert.equal(names().includes('hoprig'), false);
  const st = await hub.skillsStatus({ check: false });
  assert.equal(st.user.suggested.some((x) => x.id === 'hoprig'), false, 'the checks do not name it as missing');
  assert.equal(O.skillChecks(st).some((c) => c.id === 'skill:hoprig'), false);
  // Its kept copy is gone too (or the state was cleared on another day): still never put back by itself.
  fs.rmSync(path.join(store.hubDir(), 'previous'), { recursive: true, force: true });
  await offline(() => B.giveBuiltIns());
  assert.equal(names().includes('hoprig'), false);
  // Taken away by hand (the record names it, the folder is gone): the same.
  fresh();
  await offline(() => B.giveBuiltIns());
  fs.rmSync(path.join(store.hubDir(), 'built-in.json'));
  fs.rmSync(path.join(skills(), 'hoprig'), { recursive: true });
  await offline(() => B.giveBuiltIns());
  assert.equal(names().includes('hoprig'), false, 'a record without its folder is a removal');
  // Undo of a removal brings it back as it was.
  fresh();
  await offline(() => B.giveBuiltIns());
  hub.remove('hoprig');
  hub.undo('hoprig');
  assert.ok(names().includes('hoprig'));
});

test('a folder of the person\'s own with that name, or an edited copy: never overwritten', async () => {
  fresh();
  writeTree(skills(), { 'hoprig/SKILL.md': skillMd('hoprig', 'My own notes.\n') });
  const r = await offline(() => B.giveBuiltIns());
  assert.deepEqual(r.added, []);
  assert.equal(fs.readFileSync(path.join(skills(), 'hoprig', 'SKILL.md'), 'utf8'), skillMd('hoprig', 'My own notes.\n'));
  // An installed copy the person edited stays as it is at the next update.
  fresh();
  await offline(() => B.giveBuiltIns());
  const md = path.join(skills(), 'hoprig', 'SKILL.md');
  fs.appendFileSync(md, '\nMy line.\n');
  const before = fs.readFileSync(md, 'utf8');
  await offline(() => O.skillsAfterUpdate());
  assert.equal(fs.readFileSync(md, 'utf8'), before);
  assert.deepEqual(hub.installed({}).skills.find((s) => s.name === 'hoprig').edited, ['changed SKILL.md']);
});

test('an update leaves a skills folder kept in git alone (no uncommitted change on every computer); the set-up adds them', async () => {
  fresh();
  const brain = gitRepo(path.join(box.root, 'brain'), { 'README.md': 'notes\n' });
  fs.mkdirSync(path.join(brain.dir, 'skills'));
  fs.symlinkSync(path.join(brain.dir, 'skills'), skills(), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await offline(() => O.skillsAfterUpdate()), null);
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: brain.dir }).toString(), '');
  const st = await hub.skillsStatus({ check: false });
  assert.deepEqual(st.user.suggested.filter((x) => x.id === 'hoprig').map((x) => x.command), ['hoprig skills add hoprig --user']);
  const { ui } = recorder();
  const r = await offline(() => userSkills({ ui }));
  assert.ok(r.added.includes('hoprig'), r.added.join());
  fs.unlinkSync(skills());
});

test('hop skills list and the Skills page say Built in for both, with Remove and Undo as for every skill', async () => {
  fresh();
  await offline(() => B.giveBuiltIns());
  // The SixPanel skill in a SixPanel project, where it is shown (test/skillhub/sixpanel-project.test.mjs).
  const site = writeTree(path.join(box.workspace, 'projects', 'panel-site'), { 'sixpanel.json': '{}' });
  await offline(async () => hub.approve((await hub.prepare('sixpanel', { project: site })).id));
  const cli = await import('../../src/skillhub/cli.mjs');
  const out = [];
  const ui = { say: (l) => out.push(String(l)), confirm: async () => false };
  assert.equal(await cli.main('skills', ['list', '--offline'], { ui }), 0);
  assert.equal(await cli.main('skills', ['list', '--offline', '--project', site], { ui }), 0);
  const text = out.join('\n');
  assert.match(text, /\n {2}sixpanel\n.*\n {6}built in \(allswebtech\/sixpanel-skill v1\.7\.1\)/);
  assert.match(text, /\n {2}hoprig\n.*\n {6}built in \(Hoprig \d+\.\d+\.\d+\)/);
  const page = fs.readFileSync(fileURLToPath(new URL('../../web/skillhub.js', import.meta.url)), 'utf8');
  assert.match(page, /s\.builtIn \? 'Built in'/);
});

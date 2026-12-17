// The sixpanel skill is built in: a copy of its public repository at a reviewed tag, put into your skills by the
// set-up and once by an update (test/skillhub/builtin.test.mjs), also suggested in a project that has a sixpanel.json.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitRepo, sandbox, skillMd, writeTree } from './helpers.mjs';

const box = sandbox('skills-sixpanel');
test.after(() => box.cleanup());
const { catalogEntry, suggestFor } = await import('../../src/skillhub/catalog.mjs');
const { detectProject } = await import('../../src/skillhub/detect.mjs');
const hub = await import('../../src/skillhub/hub.mjs');
const { usedHere } = await import('../../src/skillhub/inuse.mjs');
const { userSkills } = await import('../../src/setup/firstrun.mjs');

test('the entry: for you, built in, a copy of its public repository at a reviewed tag, text-only notes', () => {
  const e = catalogEntry('sixpanel');
  assert.ok(e);
  assert.deepEqual([e.skill, e.bundled, e.builtIn, e.scope, e.license, e.repo], ['sixpanel', 'templates/skills/sixpanel', true, 'user', 'MIT', undefined]);
  // v1.5.8 of allswebtech/sixpanel-skill (its tag names the commit the catalog pinned before it was bundled).
  assert.deepEqual([e.from.repo, e.from.path, e.from.tag, e.from.commit], ['allswebtech/sixpanel-skill', 'skills/sixpanel', 'v1.5.8', 'b54244e82302a9ad54bd37515604d6ed6bec1f01']);
  assert.deepEqual(e.signals, ['file:sixpanel']);
  assert.match(e.notes, /asks before/);
});

test('suggested where a sixpanel.json is, with that file as the reason; not in a project without one', () => {
  const site = writeTree(path.join(box.root, 'projects', 'shop'), { 'code/shop/sixpanel.json': '{"type":"node"}', 'code/shop/package.json': '{}' });
  const sug = suggestFor(detectProject(site)).find((s) => s.entry.id === 'sixpanel');
  assert.deepEqual(sug.why, ['code/shop/sixpanel.json found']);
  const plain = writeTree(path.join(box.root, 'projects', 'plain'), { 'package.json': '{}' });
  assert.equal(suggestFor(detectProject(plain)).some((s) => s.entry.id === 'sixpanel'), false);
});

// GitHub is not reached: its address goes to a folder that is not there.
const noGithub = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${path.join(box.root, 'no-github')}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' };
const offline = async (fn) => {
  Object.assign(process.env, noGithub);
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(noGithub)) delete process.env[k];
  }
};
const recorder = () => {
  const asked = [];
  return { asked, ui: { say: () => {}, confirm: async (q) => (asked.push(q), false) } };
};
const site = path.join(box.workspace, 'projects', 'site');

test('without any SixPanel sign: built in all the same, listed by a dry run of the set-up, with its plain why', async () => {
  writeTree(path.join(box.workspace, 'projects', 'plain'), { '.git/HEAD': 'ref: refs/heads/main\n', 'package.json': '{}' });
  const st = await hub.skillsStatus({ check: false });
  assert.deepEqual(st.user.suggested.find((x) => x.id === 'sixpanel').why, ['it comes with Hoprig']);
  const { asked, ui } = recorder();
  const r = await offline(() => userSkills({ ui, dryRun: true }));
  assert.deepEqual([r.skipped.map((x) => x.id), asked], [['hoprig', 'plan-work', 'adopt-projects', 'ui-ux-design', 'sixpanel'], []]);
  assert.equal(hub.userWhy(catalogEntry('sixpanel')), 'it comes with Hoprig');
});

test('the sixpanel command on PATH is a sign too; a project file at the top of a folder as well', async () => {
  const bin = writeTree(path.join(box.root, 'bin'), { sixpanel: '#!/bin/sh\nexit 0\n', 'sixpanel.cmd': '@exit /b 0\r\n' });
  fs.chmodSync(path.join(bin, 'sixpanel'), 0o755);
  // The sign of a skill for you from another repository (none is in the catalog now: the SixPanel skill is built in).
  const e = { ...catalogEntry('sixpanel'), bundled: undefined, builtIn: undefined };
  const env = { PATH: bin, PATHEXT: '.CMD' }; // seal: a function's input, looked up by which(), nothing is started
  assert.deepEqual(await usedHere([e], { folders: [], env }), { sixpanel: 'the sixpanel command is on this computer' });
  const none = { PATH: path.join(box.root, 'nothing') }; // seal: a function's input, nothing is started
  const top = writeTree(path.join(box.root, 'top'), { 'sixpanel.json': '{}' });
  assert.deepEqual(await usedHere([e], { folders: [top], env: none }), { sixpanel: 'top/sixpanel.json found' });
  assert.deepEqual(await usedHere([e], { folders: [path.join(box.root, 'bin')], env: none }), { sixpanel: null });
  // The bundled ones are never in it: they come with Hoprig everywhere.
  assert.deepEqual(await usedHere([catalogEntry('hoprig'), catalogEntry('sixpanel')], { folders: [top], env: none }), {});
});

test('installed already from its repository: kept as it is, never offered again; removed: never put back', async () => {
  fs.rmSync(site, { recursive: true, force: true });
  const repo = gitRepo(path.join(box.root, 'src-sixpanel'), { 'skills/sixpanel/SKILL.md': skillMd('sixpanel') });
  hub.approve((await hub.prepare(`${repo.url}#skills/sixpanel`, {})).id);
  const st = await hub.skillsStatus({ check: false });
  assert.equal(st.user.suggested.some((x) => x.id === 'sixpanel'), false);
  const { ui } = recorder();
  await offline(() => userSkills({ ui }));
  assert.equal(fs.readFileSync(path.join(box.claude, 'skills', 'sixpanel', 'SKILL.md'), 'utf8'), skillMd('sixpanel'), 'still the copy it had');
  // Removed here, also on a computer where SixPanel is used: not asked, not added again.
  writeTree(site, { '.git/HEAD': 'ref: refs/heads/main\n', 'sixpanel.json': '{}' });
  hub.remove('sixpanel');
  const again = recorder();
  const r2 = await offline(() => userSkills({ ui: again.ui }));
  assert.equal(again.asked.includes('Add "sixpanel" for you?'), false, again.asked.join(' | '));
  assert.equal(r2.added.includes('sixpanel'), false);
  assert.equal(fs.existsSync(path.join(box.claude, 'skills', 'sixpanel')), false);
});

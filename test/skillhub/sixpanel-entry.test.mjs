// The sixpanel skill is a catalog entry for you, pinned at a reviewed commit of its public repository: added by the
// set-up only where SixPanel is used on the computer, suggested in a project that has a sixpanel.json, one press away
// everywhere else, and installed only at that commit without a question.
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
const { which } = await import('../../src/setup/system.mjs');
const { userSkills } = await import('../../src/setup/firstrun.mjs');

test('the entry: for you, from its public repository, pinned to a full commit, text-only notes', () => {
  const e = catalogEntry('sixpanel');
  assert.ok(e);
  assert.deepEqual([e.skill, e.repo, e.path, e.scope, e.license, e.bundled], ['sixpanel', 'allswebtech/sixpanel-skill', 'skills/sixpanel', 'user', 'MIT', undefined]);
  // v1.5.8 of allswebtech/sixpanel-skill, after its move from another organisation (the skill folder is the same
  // tree as its first public commit). A new pin is a commit of that repository's main.
  assert.equal(e.commit, 'b54244e82302a9ad54bd37515604d6ed6bec1f01');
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

// Claude Code lists every skill for you in every session, so sixpanel is added by the set-up only where SixPanel is
// used: a project with its sixpanel.json, or its command on PATH. Everywhere else it is one press away.
// A computer that runs these tests with SixPanel's command installed has the sign itself.
const noCommand = which('sixpanel') ? 'this computer has the sixpanel command' : false;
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

test('without any SixPanel sign: not added by the set-up, not named as missing, still suggested for you', { skip: noCommand }, async () => {
  writeTree(path.join(box.workspace, 'projects', 'plain'), { '.git/HEAD': 'ref: refs/heads/main\n', 'package.json': '{}' });
  const st = await hub.skillsStatus({ check: false });
  assert.equal(st.user.suggested.some((x) => x.id === 'sixpanel'), false, 'the set-up and the checks do not offer it');
  // A first run: the bundled ones go in without a question, sixpanel is not tried.
  const { asked, ui } = recorder();
  const r = await offline(() => userSkills({ ui, dryRun: true }));
  assert.deepEqual([r.skipped.map((x) => x.id), asked], [['hoprig', 'plan-work', 'adopt-projects', 'ui-ux-design'], []]);
  // Skills → Suggested → Just for me lists it, with its plain why and its one command.
  const forYou = hub.userWhy(catalogEntry('sixpanel'));
  assert.equal(forYou, 'add it if you use SixPanel');
});

test('a project in the projects folder with sixpanel.json: suggested with that file as the why, added without a question', { skip: noCommand }, async () => {
  writeTree(site, { '.git/HEAD': 'ref: refs/heads/main\n', 'code/web/sixpanel.json': '{"kind":"node"}' });
  const st = await hub.skillsStatus({ check: false });
  const s = st.user.suggested.find((x) => x.id === 'sixpanel');
  assert.deepEqual([s.why, s.command], [['site/code/web/sixpanel.json found'], 'hoprig skills add sixpanel --user']);
  // Not a first run (Hoprig's own skill is there): the bundled ones are asked, sixpanel is tried without a question
  // (GitHub is not reached, so it is left for later with its command).
  writeTree(path.join(box.claude, 'skills'), { 'hoprig/SKILL.md': skillMd('hoprig') });
  const { asked, ui } = recorder();
  const r = await offline(() => userSkills({ ui }));
  assert.deepEqual(asked, ['Add "plan-work" for you?', 'Add "adopt-projects" for you?', 'Add "ui-ux-design" for you?'], 'the bundled ones are asked; sixpanel is not');
  assert.match(r.skipped.find((x) => x.id === 'sixpanel').why, /Later: hoprig skills add sixpanel --user/);
});

test('the sixpanel command on PATH is a sign too; a project file at the top of a folder as well', async () => {
  const bin = writeTree(path.join(box.root, 'bin'), { sixpanel: '#!/bin/sh\nexit 0\n', 'sixpanel.cmd': '@exit /b 0\r\n' });
  fs.chmodSync(path.join(bin, 'sixpanel'), 0o755);
  const e = catalogEntry('sixpanel');
  const env = { PATH: bin, PATHEXT: '.CMD' }; // seal: a function's input, looked up by which(), nothing is started
  assert.deepEqual(await usedHere([e], { folders: [], env }), { sixpanel: 'the sixpanel command is on this computer' });
  const none = { PATH: path.join(box.root, 'nothing') }; // seal: a function's input, nothing is started
  const top = writeTree(path.join(box.root, 'top'), { 'sixpanel.json': '{}' });
  assert.deepEqual(await usedHere([e], { folders: [top], env: none }), { sixpanel: 'top/sixpanel.json found' });
  assert.deepEqual(await usedHere([e], { folders: [path.join(box.root, 'bin')], env: none }), { sixpanel: null });
  // The bundled ones are never in it: they come with Hoprig everywhere.
  assert.deepEqual(await usedHere([catalogEntry('hoprig')], { folders: [top], env: none }), {});
});

test('installed already: kept as it is, never offered again, nothing removed', { skip: noCommand }, async () => {
  fs.rmSync(site, { recursive: true, force: true });
  const repo = gitRepo(path.join(box.root, 'src-sixpanel'), { 'skills/sixpanel/SKILL.md': skillMd('sixpanel') });
  hub.approve((await hub.prepare(`${repo.url}#skills/sixpanel`, {})).id);
  const st = await hub.skillsStatus({ check: false });
  assert.equal(st.user.suggested.some((x) => x.id === 'sixpanel'), false);
  const { ui } = recorder();
  await offline(() => userSkills({ ui }));
  assert.ok(hub.installed({}).skills.some((x) => x.name === 'sixpanel'), 'still installed');
  // Removed here (a copy kept for undo) on a computer where SixPanel is used: asked like the bundled ones.
  writeTree(site, { '.git/HEAD': 'ref: refs/heads/main\n', 'sixpanel.json': '{}' });
  hub.remove('sixpanel');
  const again = recorder();
  const r2 = await offline(() => userSkills({ ui: again.ui }));
  assert.ok(again.asked.includes('Add "sixpanel" for you?'), again.asked.join(' | '));
  assert.equal(r2.skipped.find((x) => x.id === 'sixpanel').why, 'not asked for');
});

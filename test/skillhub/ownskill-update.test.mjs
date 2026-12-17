// Hoprig's own skill at the end of an update of Hoprig and in the doctor's mend-all. A copy that is, byte for byte, a
// bundle an earlier Hoprig shipped is brought up to date by itself, unless its folder, links resolved, lies in a git
// work tree: a folder the person keeps in step through git would get uncommitted changes on every computer. There,
// and for a copy the person changed, it is offered, with the reason. Before, a copy in a git work tree was changed
// by the doctor's own look like any other, and the end of an update said nothing of the skill: until that look ran
// (or, without a dashboard, until `hop doctor` in a terminal), sessions read an older Hoprig's skill.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitRepo, sandbox } from './helpers.mjs';
import { fakeItem, tmpDir } from '../automation/helpers.mjs';

const box = sandbox('ownskill-update');
test.after(() => box.cleanup());
const hub = await import('../../src/skillhub/hub.mjs');
const store = await import('../../src/skillhub/store.mjs');
const B = await import('../../src/skillhub/bundles.mjs');
const O = await import('../../src/setup/overview.mjs');
const F = await import('../../src/setup/fixes.mjs');
const { createUpdater } = await import('../../src/automation/updater.mjs');
const { PACKAGE_ROOT, packageVersion } = await import('../../src/skillhub/catalog.mjs');

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'hoprig.mjs');
const win = process.platform === 'win32';
const BUNDLED = path.join(PACKAGE_ROOT, 'templates/skills/hoprig');
const version = packageVersion();
const current = fs.readFileSync(path.join(BUNDLED, 'SKILL.md'), 'utf8');
const olderMd = current.replace(`version: "${version}"`, 'version: "0.0.9"');
assert.notEqual(olderMd, current);
const edited = `${olderMd}\nMy own line.\n`;

let n = 0;
let olderFiles = null;
/**
 * A computer of its own (Claude folder, state folder's record) whose skills folder holds Hoprig's skill with `md`:
 * `where` 'plain' (no git anywhere above), 'git-link' (the skills folder is a link into a git work tree, everything
 * committed) or 'git' (the Claude folder itself lies in a git work tree, committed). The record names the 0.0.9
 * bundle, as the Hoprig that put it there wrote it. → { dir (the skill's folder), repo }
 */
function computer(where, md = olderMd) {
  n += 1;
  const at = path.join(box.root, `c${n}`);
  const claude = path.join(at, 'claude');
  let repo = null;
  if (where === 'git-link') {
    repo = gitRepo(path.join(at, 'brain'), { 'README.md': 'notes\n' });
    fs.mkdirSync(path.join(repo.dir, 'skills'));
    fs.mkdirSync(claude, { recursive: true });
    fs.symlinkSync(path.join(repo.dir, 'skills'), path.join(claude, 'skills'), win ? 'junction' : 'dir');
  } else if (where === 'git') {
    repo = gitRepo(at, { 'README.md': 'dotfiles\n' });
    fs.mkdirSync(path.join(claude, 'skills'), { recursive: true });
  } else fs.mkdirSync(path.join(claude, 'skills'), { recursive: true });
  process.env.CLAUDE_CONFIG_DIR = claude;
  fs.rmSync(store.hubDir(), { recursive: true, force: true });
  const dir = path.join(claude, 'skills', 'hoprig');
  fs.cpSync(BUNDLED, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), olderMd);
  olderFiles = store.hashFolder(dir);
  B.useBundlesForTest({ hoprig: { [B.bundleDigest(olderFiles)]: '0.0.9' } });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), md);
  const skills = path.join(claude, 'skills');
  store.writeManifest(skills, { version: 1, skills: { hoprig: { source: { type: 'bundled', catalogId: 'hoprig', path: 'templates/skills/hoprig', version: '0.0.9' }, license: 'same as Hoprig (bundled)', files: olderFiles, installedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' } } });
  if (repo) repo.commit();
  return { dir, repo };
}
const text = (dir) => fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
const status = (repo) => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: repo.dir }).toString();
const ownLine = async () => F.withRepairs(O.skillChecks(await hub.skillsStatus({ check: false })).map((c) => ({ ...c, group: 'Skills' }))).find((c) => c.id === 'skill-update:hoprig');
const mendAll = async () => {
  const results = F.withRepairs([await ownLine()].filter(Boolean));
  return F.runFixes(F.fixPlan(results).self.map((c) => c.repair.id), { results, ops: {}, sys: {} });
};

test('an unchanged copy outside git: the end of an update brings it, says so once, and Undo gives the old copy back', async () => {
  const { dir } = computer('plain');
  assert.equal(hub.ownSkill().inGit, false);
  const said = await O.ownSkillAfterUpdate();
  assert.equal(said, `Hoprig's skill: brought from 0.0.9 to ${version}; the old copy is kept (hop skills undo hoprig)`);
  assert.equal(text(dir), current);
  assert.equal(await O.ownSkillAfterUpdate(), null, 'up to date: nothing more is said');
  hub.undo('hoprig');
  assert.equal(text(dir), olderMd, 'Undo gives the old copy back');
});

test('an unchanged copy outside git: the doctor\'s mend-all brings it by itself', async () => {
  const { dir } = computer('plain');
  const line = await ownLine();
  assert.equal(line.repair.class, 'self');
  assert.doesNotMatch(line.detail, /git/);
  const [r] = await mendAll();
  assert.equal(r.ok, true, r.said);
  assert.equal(text(dir), current);
  assert.equal(await ownLine(), undefined);
});

test('a copy changed by the person: offered with the reason and the command, left untouched', async () => {
  const { dir } = computer('plain', edited);
  const said = await O.ownSkillAfterUpdate();
  assert.match(said, /^Hoprig's skill: the copy here is 0\.0\.9's, edited here \(changed SKILL\.md\); this Hoprig brings .*\. The command: hoprig skills update hoprig --overwrite-local$/);
  assert.deepEqual(await mendAll(), [], 'the mend-all has nothing by itself for it');
  assert.equal(text(dir), edited);
});

test('a copy in a git work tree through a link: offered with the reason, the work tree\'s status empty before and after', async () => {
  const { dir, repo } = computer('git-link');
  assert.equal(status(repo), '', 'clean before');
  const o = hub.ownSkill();
  assert.deepEqual([o.state, o.inGit], ['stale', true]);
  const line = await ownLine();
  assert.equal(line.repair.class, 'ask');
  assert.match(line.detail, /^the copy here is 0\.0\.9's; this Hoprig brings .*'s \(the old copy is kept for Undo\); it is in a git repository, so Hoprig does not change it by itself: run the command there once and commit$/);
  assert.equal(line.fix, 'hoprig skills update hoprig');
  const said = await O.ownSkillAfterUpdate();
  assert.match(said, /it is in a git repository, so Hoprig does not change it by itself: run the command there once and commit\. The command: hoprig skills update hoprig$/);
  assert.deepEqual(await mendAll(), [], 'the mend-all and the dashboard\'s own look run only the fixes by itself');
  assert.match((await hub.refreshOwnSkill()).said, /in a git repository, so it waits for your yes/);
  assert.equal(text(dir), olderMd);
  assert.equal(status(repo), '', 'clean after');
  // The person's yes (hop doctor --fix --yes, or Fix on Health) brings it; the commit is his.
  const [yes] = await F.runFixes(['skill-hoprig'], { yes: ['skill-hoprig'], results: [line], ops: {}, sys: {} });
  assert.equal(yes.ok, true, yes.said);
  assert.equal(text(dir), current);
});

test('a copy whose Claude folder lies in a git work tree is offered too', async () => {
  const { dir, repo } = computer('git');
  assert.equal(status(repo), '');
  assert.equal((await ownLine()).repair.class, 'ask');
  assert.match(await O.ownSkillAfterUpdate(), /in a git repository/);
  assert.equal(text(dir), olderMd);
  assert.equal(status(repo), '');
});

test('no copy at all: nothing is said, nothing is installed', async () => {
  const { dir } = computer('plain');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(hub.ownSkill(), null);
  assert.equal(await O.ownSkillAfterUpdate(), null);
  assert.equal(await ownLine(), undefined);
  assert.equal(fs.existsSync(dir), false);
});

test('the git work tree is found with links resolved, on Windows paths too (stand-ins), and a .git file counts', () => {
  const fake = (gits, real = (p) => p) => ({ realpathSync: real, existsSync: (p) => gits.includes(p) });
  const w = path.win32;
  assert.equal(hub.inGitWorkTree('C:\\Users\\u\\Workspace\\brain\\skills\\hoprig', { fsx: fake(['C:\\Users\\u\\Workspace\\brain\\.git']), p: w }), true);
  assert.equal(hub.inGitWorkTree('C:\\Users\\u\\.claude\\skills\\hoprig', { fsx: fake(['C:\\Users\\u\\Workspace\\brain\\.git']), p: w }), false);
  // A junction from the Claude folder into the brain: its real path is what counts.
  const junction = (p) => p.replace('C:\\Users\\u\\.claude\\skills', 'D:\\brain\\skills');
  assert.equal(hub.inGitWorkTree('C:\\Users\\u\\.claude\\skills\\hoprig', { fsx: fake(['D:\\brain\\.git'], junction), p: w }), true);
  assert.equal(hub.inGitWorkTree('\\\\host\\share\\brain\\skills\\hoprig', { fsx: fake(['\\\\host\\share\\brain\\.git']), p: w }), true);
  assert.equal(hub.inGitWorkTree('\\\\host\\share\\brain\\skills\\hoprig', { fsx: fake([]), p: w }), false, 'ends at the share');
  assert.equal(hub.inGitWorkTree('C:\\gone', { fsx: { realpathSync: () => { throw new Error('ENOENT'); }, existsSync: () => true }, p: w }), false);
  // A linked work tree or a submodule has a .git file.
  const wt = path.join(box.root, 'linked-worktree');
  fs.mkdirSync(path.join(wt, 'skills', 'hoprig'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: elsewhere\n');
  assert.equal(hub.inGitWorkTree(path.join(wt, 'skills', 'hoprig')), true);
  assert.equal(hub.inGitWorkTree(path.join(box.root, 'c1', 'claude', 'skills')), false);
});

test('the dashboard\'s update: the new version says the skill\'s line once after its switch held, never after a way back', async () => {
  const t = tmpDir('ownskill-upd');
  try {
    const jobFile = path.join(t.dir, 'automation', 'update-job.json');
    const newer = { installed: '1.0.0', latest: '1.1.0', method: 'test', updateAvailable: true, canUpdate: true };
    const items = () => [fakeItem('hoprig', { title: 'Hoprig', info: newer, update: () => ({ ok: true, switch: true, from: '1.0.0', to: '1.1.0', version: '1.1.0' }) })];
    const make = (o) => createUpdater({ items: items(), cards: async () => [], config: () => ({}), saveConfig: () => {}, sleep: async () => {}, waitStepMs: 0, jobFile, ...o });
    const settle = async (u) => {
      for (let i = 0; i < 400 && u.log(0).running; i++) await new Promise((r) => setTimeout(r, 5));
      return u.log(0);
    };
    for (const heldUp of [true, false]) {
      const { dir } = computer('plain');
      let restarts = 0;
      await make({ restarter: { installed: () => true, run: () => { restarts += 1; } } }).start('hoprig');
      for (let i = 0; i < 100 && restarts === 0; i++) await new Promise((r) => setTimeout(r, 5));
      let calls = 0;
      const after = make({ version: () => (heldUp ? '1.1.0' : '1.0.0'), keeper: { readUpdate: () => (heldUp ? { switched: true, checked: true } : { switched: true, rolledBack: true }) }, afterSwitch: () => (calls += 1, O.ownSkillAfterUpdate()) });
      await after.resume();
      const l = await settle(after);
      const own = l.lines.filter((x) => x.startsWith("Hoprig's skill"));
      if (heldUp) {
        assert.equal(calls, 1);
        assert.deepEqual(own.length, 1, l.lines.join('\n'));
        assert.match(own[0], /brought from 0\.0\.9 to /);
        assert.ok(l.lines.indexOf(own[0]) > l.lines.findIndex((x) => /the dashboard restarted and runs 1\.1\.0/.test(x)), 'after the switch\'s own line');
        assert.equal(text(dir), current);
      } else {
        assert.deepEqual([calls, own], [0, []], 'the old version is back: its skill is its own');
        assert.equal(text(dir), olderMd);
      }
    }
  } finally {
    t.cleanup();
  }
});

test('hoprig update without a dashboard: the new folder brings its own skill and its line is said; nothing else it prints', async () => {
  const { switchHere, stageUpdate } = await import('../../src/setup/selfupdate.mjs');
  const t = tmpDir('ownskill-here');
  try {
    for (const [out, want] of [["Hoprig's skill: brought from 0.4.23 to 0.4.28; the old copy is kept (hop skills undo hoprig)\n", true], ['(node:1) a warning\n', false]]) {
      const prefix = fs.mkdtempSync(path.join(t.dir, 'g'));
      const root = win ? path.join(prefix, 'node_modules', 'hoprig') : path.join(prefix, 'lib', 'node_modules', 'hoprig');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '0.4.27' }));
      const state = path.join(prefix, 'state');
      const npm = async (argv) => {
        const p = argv[argv.indexOf('--prefix') + 1];
        if (!p || !argv.includes('install')) return { ok: true, code: 0 };
        const d = win ? path.join(p, 'node_modules', 'hoprig') : path.join(p, 'lib', 'node_modules', 'hoprig');
        fs.mkdirSync(d, { recursive: true });
        fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version: '0.4.28' }));
        return { ok: true, code: 0 };
      };
      await stageUpdate({ root, state, current: '0.4.27', run: npm, onLine: () => {} });
      const asked = [];
      const lines = [];
      const run = async (argv) => (asked.push(argv.slice(1)), { ok: true, code: 0, stdout: argv.at(-1) === 'version' ? '0.4.28\n' : out });
      const r = await switchHere({ root, state, to: '0.4.28', run, onLine: (l) => lines.push(l), answers: async () => false });
      assert.equal(r.ok, true, lines.join('\n'));
      assert.deepEqual(asked, [[path.join(root, 'bin', 'hoprig.mjs'), 'version'], [path.join(root, 'bin', 'hoprig.mjs'), '__own-skill']], 'the new folder, after its proof');
      assert.equal(lines.filter((l) => l.startsWith("Hoprig's skill")).length, want ? 1 : 0, lines.join('\n'));
      assert.equal(lines.some((l) => /warning/.test(l)), false);
    }
  } finally {
    t.cleanup();
  }
});

test('hoprig __own-skill, as the update runs it: brings an unchanged copy once, offers one in git, prints nothing more', () => {
  const run = () => spawnSync(process.execPath, [BIN, '__own-skill'], { env: process.env, encoding: 'utf8', timeout: 60_000 });
  const { dir } = computer('plain');
  let r = run();
  assert.equal(r.status, 0, r.stderr);
  // The SixPanel skill, built in and never on this computer, goes in once too (test/skillhub/builtin.test.mjs).
  assert.match(r.stdout, /^Hoprig's skill: brought from 0\.0\.9 to .*hop skills undo hoprig\) Built-in skills added for you: sixpanel\.\n$/);
  assert.equal(text(dir), current);
  r = run();
  assert.deepEqual([r.status, r.stdout], [0, ''], 'up to date: nothing');
  const g = computer('git-link');
  r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /in a git repository.*The command: hoprig skills update hoprig\n$/);
  assert.equal(status(g.repo), '');
  assert.equal(text(g.dir), olderMd);
});

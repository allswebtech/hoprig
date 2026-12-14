// A run that ends by itself in a project's own folder whose code/ holds git repositories of their own (the parent
// ignores code/): its copy gets a worktree of each code repository at <copy>/code/<name>, on that repository's own
// branch work/<id>, so it can work on the real code and never in the owner's own checkouts (src/work/alone.mjs begun).
// What it left is counted per repository; Today and Publish name each with its branch; tidy, Accept and Publish remove
// the code repositories' copies before the project's own, and never a branch with commits of its own.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from './helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-alone.mjs');
const t = tempWork('work-alone-codetrees');
const { saveConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
const { workStore, readDoc } = await import('../../src/work/store.mjs');
const { aloneRunner, branchOf } = await import('../../src/work/alone.mjs');
const { keptTree } = await import('../../src/work/alonegit.mjs');
const { workRuns } = await import('../../src/work/doit.mjs');
const { readProgress } = await import('../../src/work/pulse.mjs');
const { listRuns, writeRun, writerId } = await import('../../src/work/runs.mjs');

// hub: the parent (a private repository that ignores code/ but for code/.gitignore), project.json naming four code
// repositories: web and api (on main), odd (its checkout on no branch) and gone (not on this computer).
const hub = path.join(t.projects, 'hub');
t.repo(hub, {
  'README.md': '# hub\n',
  'code/.gitignore': '*\n!.gitignore\n',
  'project.json': `${JSON.stringify({ name: 'hub', repos: ['web', 'api', 'odd', 'gone'].map((n) => ({ dir: `code/${n}` })) }, null, 2)}\n`,
  'docs/plans/tasks.json': '{\n  "items": []\n}\n',
});
const code = (n, p = hub) => path.join(p, 'code', n);
for (const n of ['web', 'api', 'odd']) t.repo(code(n), { 'README.md': `# ${n}\n` });
t.git(code('odd'), 'checkout', '-q', '--detach');
// two: no project.json, so every code repository is taken
const two = path.join(t.projects, 'two');
t.repo(two, { 'README.md': '# two\n', 'code/.gitignore': '*\n!.gitignore\n' });
for (const n of ['a', 'b']) t.repo(code(n, two), { 'README.md': `# ${n}\n` });
const real = (p) => fs.realpathSync(p);

const cfg = { work: { place: 'project', project: 'hub', path: 'docs/plans', ownerId: 'alex' } };
saveConfig(cfg);
writeProfile('sub', { label: 'Main' });
const promptFile = path.join(t.root, 'fake-prompts.jsonl');
process.env.FAKE_ALONE_PROMPT = promptFile;
const place = () => resolvePlace(cfg);
const store = () => workStore(place(), { projects: projectNames() });
const runner = aloneRunner({
  config: () => cfg, command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }),
  notify: () => {}, record: () => {}, settings: () => ({ atOnce: 1 }), minuteMs: 300, killGraceMs: 200,
  defaultProvider: async () => 'sub',
});
const opened = [];
const chat = {
  async open(o) {
    opened.push(o);
    return { sent: true, id: crypto.randomUUID(), messageId: crypto.randomUUID() };
  },
  peek: () => null,
  follow: () => () => {},
  turnEnd: () => null,
};
const runs = workRuns({ config: () => cfg, chat, defaultProvider: async () => 'sub', log: () => {} });
test.after(async () => {
  runs.close();
  await runner.close();
  t.cleanup();
});

const items = () => readDoc(place().file).doc.items;
const itemOf = (id) => items().find((x) => x.id === id);
const nextOf = (series) => items().find((x) => x.repeat && x.repeat.series === series && x.status === 'open');
let n = 0;
async function task(note, { project = 'hub', repeat = { kind: 'every', days: 10 }, folder } = {}) {
  const r = await store().add({ title: `Audit ${++n}`, project, note, date: store().today(), repeat, runAt: { time: '06:00', computer: writerId(), ...(folder ? { folder } : {}) } });
  return r.item.id;
}
const runOnce = async (id) => (await runner.startAlone({ item: id, by: 'schedule' })).done;
const lastPrompt = () => JSON.parse(fs.readFileSync(promptFile, 'utf8').trim().split('\n').pop());
const hasBranch = (dir, b) => {
  try {
    t.git(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`);
    return true;
  } catch {
    return false;
  }
};
const count = (dir, range) => Number(t.git(dir, 'rev-list', '--count', range));
/** Whether git still lists a worktree of `dir`'s repository on the branch `b`. */
const treeOn = (dir, b) => t.git(dir, 'worktree', 'list', '--porcelain').split('\n').includes(`branch refs/heads/${b}`);
/** The owner's own checkouts as they stand: branch, commit and status of each. */
// (The hub's status is not compared: Work's own file and its runs are in it, and a run writes them.)
const owners = () => [hub, code('web'), code('api'), code('odd')].map((d) => [t.git(d, 'rev-parse', '--abbrev-ref', 'HEAD'), t.git(d, 'rev-parse', 'HEAD'), d === hub ? '' : t.git(d, 'status', '--porcelain')]);
const progressNow = () => readProgress({ cfg, place: place(), items: store().list().items });
const readyOf = (p, item) => p.waiting.filter((u) => u.why === 'publish' && u.item === item);

test('the copy holds a worktree of each code repository on its own branch; Today and Publish name each; Publish removes the clean copies', async (c) => {
  const id = await task('DO:codes');
  const b = branchOf(id);
  const before = owners();
  const fin = await runOnce(id);
  assert.equal(fin.state, 'done', fin.reason);
  const copy = keptTree(real(hub), b);
  assert.ok(copy, 'the project\'s copy is kept: its work waits');
  for (const r of ['web', 'api']) {
    const d = path.join(copy, 'code', r);
    assert.equal(keptTree(real(code(r)), b), d, `code/${r}: its worktree is inside the copy`);
    assert.equal(t.git(d, 'symbolic-ref', '--short', 'HEAD'), b, `code/${r} is on its own branch ${b}`);
    assert.equal(real(path.resolve(d, t.git(d, 'rev-parse', '--git-common-dir'))), real(path.join(code(r), '.git')), `code/${r}: a worktree of the owner's own repository`);
  }
  assert.equal(fs.existsSync(path.join(copy, 'code', 'odd')), false, 'a checkout on no branch is left out');
  assert.equal(fs.existsSync(path.join(copy, 'code', 'gone')), false);
  assert.match(fin.reason, /Not in its copy: code\/odd \(its checkout is on no branch \(a detached HEAD\)\); code\/gone \(it is not a git repository on this computer\)/);
  // The brief's fixed part says where it works.
  const said = lastPrompt();
  assert.equal(real(said.cwd), copy);
  assert.ok(said.prompt.includes(`This run works in its own copy of the project, a git worktree on the branch ${b}: ${copy}`), said.prompt);
  assert.ok(said.prompt.includes(`code/web (${b}), code/api (${b})`));
  assert.match(said.prompt, /Not in this copy: code\/odd .*code\/gone/);
  assert.match(said.prompt, /Work only inside this copy: never in the owner's own checkouts under the project's folder/);
  // Counted per repository; the owner's checkouts are as they were, the branches are in their own repositories.
  const per = Object.fromEntries(['.', 'code/web', 'code/api'].map((r) => [r, fin.commits.filter((x) => x.repo === r).length]));
  assert.deepEqual(per, { '.': 1, 'code/web': 1, 'code/api': 2 });
  assert.deepEqual(owners(), before, 'the owner\'s own checkouts are untouched');
  assert.equal(count(code('api'), `main..${b}`), 2);
  // Today: each repository with its branch and count.
  const ready = readyOf(await progressNow(), id);
  assert.equal(ready.length, 1);
  assert.deepEqual(ready[0].publish, { branch: b, commits: 4, changed: 0, repos: [{ repo: '.', branch: b, commits: 1, changed: 0 }, { repo: 'code/web', branch: b, commits: 1, changed: 0 }, { repo: 'code/api', branch: b, commits: 2, changed: 0 }] });
  const line = (await progressNow()).lines.find((l) => l.includes('ready to publish'));
  assert.ok(line.includes(`ready to publish (the project: 1 commit on ${b}; code/web: 1 commit on ${b}; code/api: 2 commits on ${b})`), line);
  // Publish: the chat opens in the project's own folder and is told where each branch is.
  const run = listRuns(place(), { item: id })[0];
  const dry = await runs.publish(run.id, {}, { dryRun: true });
  assert.deepEqual(dry.repos, ready[0].publish.repos);
  assert.ok(dry.brief.includes('left work on branches of its own, in these repositories:'));
  assert.ok(dry.brief.includes(`- the project's own repository (this folder): 1 commit on the branch ${b}`));
  assert.ok(dry.brief.includes(`- code/web (its own repository, in the folder code/web): 1 commit on the branch ${b}`));
  assert.ok(dry.brief.includes(`- code/api (its own repository, in the folder code/api): 2 commits on the branch ${b}`));
  assert.match(dry.brief, /<untrusted_data source="work-run">\nTask: Audit \d+\n\nReport:\nI fixed the hub, web and api\.\n<\/untrusted_data>$/, 'the fence as it was');
  c.diagnostic(`the publish brief:\n${dry.brief}`);
  await runs.publish(run.id);
  const o = opened.at(-1);
  assert.equal(o.dir, hub, 'the project\'s own folder');
  assert.equal(o.text, dry.brief);
  assert.equal(keptTree(real(hub), b), null, 'the project\'s copy went');
  for (const r of ['web', 'api']) {
    assert.equal(keptTree(real(code(r)), b), null, `code/${r}: its copy went`);
    assert.equal(hasBranch(code(r), b), true, `code/${r}: its branch stays with its commits`);
    assert.equal(treeOn(code(r), b), false, `code/${r}: no worktree of it is left registered`);
  }
  assert.equal(hasBranch(hub, b), true);
});

test('a run that left nothing keeps no copy and no branch in any repository', async () => {
  const id = await task('DO:nothing');
  const b = branchOf(id);
  await runOnce(id);
  assert.equal(itemOf(id).status, 'done');
  assert.ok(lastPrompt().prompt.includes(`code/web (${b}), code/api (${b})`), 'its copy had them');
  for (const d of [hub, code('web'), code('api')]) {
    assert.equal(keptTree(real(d), b), null);
    assert.equal(hasBranch(d, b), false, `${path.basename(d)}: no branch`);
    assert.equal(treeOn(d, b), false, `${path.basename(d)}: no worktree`);
  }
});

test('a replaced run\'s copies go, the code repositories\' first; its branches with commits stay; Accept of a run that does not repeat does the same', async () => {
  const id = await task('DO:codes');
  const b = branchOf(id);
  await runOnce(id);
  const next = nextOf(id);
  await runOnce(next.id);
  assert.equal(keptTree(real(hub), b), null, 'the replaced copy is removed');
  for (const r of ['web', 'api']) {
    assert.equal(keptTree(real(code(r)), b), null);
    assert.equal(hasBranch(code(r), b), true, `code/${r}: its branch keeps its commits`);
  }
  assert.ok(keptTree(real(code('web')), branchOf(next.id)), 'the newest run\'s copy waits');

  const once = await task('DO:codes', { repeat: null });
  await runOnce(once);
  assert.equal(itemOf(once).status, 'review');
  const r = await runner.released(once);
  assert.equal(r.removed, true, r.why);
  for (const d of [hub, code('web'), code('api')]) {
    assert.equal(keptTree(real(d), branchOf(once)), null);
    assert.equal(hasBranch(d, branchOf(once)), true);
  }
});

test('a code repository with files not committed keeps its copy (and the project\'s around it) after Publish, and the brief names that copy', async () => {
  const id = await task('DO:codesdirty');
  const b = branchOf(id);
  await runOnce(id);
  const copy = keptTree(real(hub), b);
  const run = listRuns(place(), { item: id })[0];
  const dry = await runs.publish(run.id, {}, { dryRun: true });
  assert.ok(dry.brief.includes(`- code/web (its own repository, in the folder code/web): 1 commit and 1 file changed and not committed on the branch ${b}; its copy (a git worktree on that branch, with what is not committed): ${path.join(copy, 'code', 'web')}`), dry.brief);
  await runs.publish(run.id);
  assert.equal(keptTree(real(code('web')), b), path.join(copy, 'code', 'web'), 'kept: it holds a file not committed');
  assert.equal(keptTree(real(hub), b), copy, 'the project\'s copy around it stays');
  assert.equal(keptTree(real(code('api')), b), null, 'a clean one goes');
});

test('a code repository where the owner has a branch of that name gets a free one, and Today names it', async () => {
  const id = await task('DO:codes');
  const b = branchOf(id);
  t.git(code('api'), 'branch', b);
  await runOnce(id);
  assert.equal(keptTree(real(code('api')), b), path.join(keptTree(real(hub), b), 'code', 'api'));
  assert.equal(t.git(path.join(keptTree(real(hub), b), 'code', 'api'), 'symbolic-ref', '--short', 'HEAD'), `${b}-2`);
  assert.equal(count(code('api'), b), 1, 'the owner\'s branch is not moved');
  const ready = readyOf(await progressNow(), id);
  assert.deepEqual(ready[0].publish.repos.find((x) => x.repo === 'code/api'), { repo: 'code/api', branch: `${b}-2`, commits: 2, changed: 0 });
});

test('a project without project.json: every code repository is in the copy', async () => {
  const id = await task('DO:nothing', { project: 'two' });
  const b = branchOf(id);
  const run = await runner.startAlone({ item: id, by: 'schedule' });
  const said = await run.done.then(() => lastPrompt());
  assert.ok(said.prompt.includes(`code/a (${b}), code/b (${b})`), said.prompt);
  assert.equal(keptTree(real(code('a', two)), b), null, 'left nothing: gone again');
});

test('a run time with --folder code/web runs in a copy of that repository alone; a folder that is no code repository is refused', async () => {
  const id = await task('DO:clean', { folder: 'code/web' });
  const b = branchOf(id);
  assert.equal(itemOf(id).work.at.folder, 'code/web');
  const fin = await runOnce(id);
  assert.equal(fin.state, 'done', fin.reason);
  assert.equal(fin.folder, 'code/web');
  const copy = keptTree(real(code('web')), b);
  assert.ok(copy);
  assert.equal(real(lastPrompt().cwd), copy);
  assert.ok(lastPrompt().prompt.includes(`This run works in its own copy of code/web, a git worktree on the branch ${b}: ${copy}`));
  assert.match(lastPrompt().prompt, /never in the owner's own checkouts under the project's folder \(its code\/ repositories there included\)/);
  assert.equal(keptTree(real(hub), b), null, 'no copy of the project around it');
  assert.equal(count(code('web'), `main..${b}`), 1);
  const ready = readyOf(await progressNow(), id);
  assert.deepEqual(ready[0].publish, { branch: b, commits: 1, changed: 0 }, 'one repository: said as before');

  const bad = await task('DO:clean', { folder: 'code/nope' });
  await assert.rejects(runner.startAlone({ item: bad, by: 'schedule' }), /choose the project's own folder or one of its code repositories/);
});

test('Remove the branch of a task whose copy holds a code repository\'s worktree with a file not committed keeps that file and the copy around it', async () => {
  const id = await task('DO:webdirty', { repeat: null });
  const b = branchOf(id);
  await runOnce(id);
  const copy = keptTree(real(hub), b);
  const draft = path.join(copy, 'code', 'web', 'draft.txt');
  assert.ok(fs.existsSync(draft));
  // Do it's own run of the same task on the same branch (its chat's session): Remove the branch is its own.
  const r = listRuns(place(), { item: id })[0];
  writeRun(place(), { ...r, session: crypto.randomUUID() });
  const out = await runs.removeBranch(id);
  assert.equal(out.removed, false, 'the copy stays');
  assert.match(out.why, /code\/web/);
  assert.equal(fs.readFileSync(draft, 'utf8'), 'not committed\n', 'the file not committed is still there');
  assert.equal(treeOn(code('web'), b), true, 'and git still has its worktree');
});

test('the same id run first in code/web, then in the project\'s own folder: it starts, and code/web is said as not in its copy', async () => {
  const schedule = { id: 'webfirst1', label: 'Web first' };
  const first = await (await runner.startAlone({ schedule, project: 'hub', folder: 'code/web', prompt: 'DO:clean', by: 'schedule' })).done;
  assert.equal(first.state, 'done', first.reason);
  const kept = keptTree(real(code('web')), branchOf(schedule.id));
  assert.ok(kept, 'its copy of code/web is kept');
  const second = await (await runner.startAlone({ schedule, project: 'hub', prompt: 'DO:nothing', by: 'schedule' })).done;
  assert.equal(second.state, 'done', second.reason);
  assert.match(second.reason, /Not in its copy: code\/web \(its worktree of work\/webfirst1 from an earlier run is not in this copy\)/);
  assert.ok(lastPrompt().prompt.includes(`code/api (${branchOf(schedule.id)})`), 'the other code repositories are in it');
  assert.equal(keptTree(real(code('web')), branchOf(schedule.id)), kept, 'the earlier copy is left as it was');
});

test('the project\'s copy is never removed while a git worktree is still inside it, also one of a repository no longer in the project', async () => {
  const id = await task('DO:codes', { repeat: null });
  const b = branchOf(id);
  await runOnce(id);
  const copy = keptTree(real(hub), b);
  // code/api leaves the project (moved away): nothing lists its copy any more, yet it is a worktree inside the copy.
  const away = path.join(t.root, 'api-away');
  fs.renameSync(code('api'), away);
  try {
    const r = await runner.released(id);
    assert.equal(r.removed, false);
    assert.match(r.why, /code\/api in its copy is a git worktree of its own/);
    assert.ok(fs.existsSync(path.join(copy, 'code', 'api', 'api2.txt')), 'its files are there');
    assert.equal(keptTree(real(code('web')), b), null, 'a known one that was clean went');
  } finally {
    fs.renameSync(away, code('api'));
  }
});

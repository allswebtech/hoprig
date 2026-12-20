// Where a run's prepared work stands against its repository's remote main (src/work/pubstate.mjs): published when its
// commits or the same content are there (also after a squash with a release around them), held when its branch starts
// from commits that are not there (publishing it would publish them too), ready else.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-pubstate');
const { partState, runState, remoteMain } = await import('../../src/work/pubstate.mjs');
test.after(() => t.cleanup());

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  }
};
const commit = (dir, files, msg) => {
  write(dir, files);
  t.git(dir, 'add', '-A');
  t.git(dir, 'commit', '-q', '-m', msg);
  return t.git(dir, 'rev-parse', '--short', 'HEAD');
};
let n = 0;
/** A project with a remote main: { dir, bare, top } (pkg.json and notes.md on main, pushed). */
function project() {
  const dir = path.join(t.projects, `p${++n}`);
  const bare = t.repo(dir, { 'pkg.json': '{\n  "version": "1.0.0",\n  "about": "old words"\n}\n', 'notes.md': '# Notes\n\n- one\n' });
  t.git(dir, 'remote', 'set-head', 'origin', 'main');
  return { dir, bare, top: fs.realpathSync(dir) };
}
/** A run's branch from main with two commits of its own: → { branch, shorts (newest first) }. */
function runBranch(dir, branch = 'work/logs') {
  t.git(dir, 'switch', '-q', '-c', branch);
  const a = commit(dir, { 'fix.js': 'export const fixed = true;\n' }, 'Fix');
  const b = commit(dir, { 'pkg.json': '{\n  "version": "1.0.1",\n  "about": "old words"\n}\n', 'notes.md': '# Notes\n\n## 1.0.1\n\n- the fix\n\n- one\n' }, 'Release 1.0.1');
  t.git(dir, 'switch', '-q', 'main');
  return { branch, shorts: [b, a] };
}
/** Another computer moves the remote main on: `files` committed there and pushed; then this one fetches. */
function remoteMoves(p, files, msg) {
  const other = t.otherClone(p.bare);
  commit(other, files, msg);
  t.git(other, 'push', '-q', 'origin', 'HEAD:main');
  t.git(p.dir, 'fetch', '-q', 'origin');
}

test('the remote main is origin\'s HEAD; none: the part is ready as before', async () => {
  const p = project();
  assert.deepEqual((await remoteMain(p.top)).ref, 'origin/main');
  const lone = path.join(t.projects, 'lone');
  fs.mkdirSync(lone);
  t.git(lone, 'init', '-q', '-b', 'main');
  commit(lone, { 'a.txt': 'a\n' }, 'A');
  t.git(lone, 'switch', '-q', '-c', 'work/x');
  const s = commit(lone, { 'b.txt': 'b\n' }, 'B');
  assert.equal(await remoteMain(fs.realpathSync(lone)), null);
  assert.deepEqual(await partState({ repo: '.', top: fs.realpathSync(lone), branch: 'work/x', shorts: [s] }), { state: 'ready' });
});

test('a run not on the remote main is ready; its commits pushed as they are: published', async () => {
  const p = project();
  const r = runBranch(p.dir);
  assert.equal((await partState({ repo: '.', top: p.top, ...r })).state, 'ready');
  t.git(p.dir, 'push', '-q', 'origin', `${r.branch}:main`);
  t.git(p.dir, 'fetch', '-q', 'origin');
  assert.equal((await partState({ repo: '.', top: p.top, ...r })).state, 'published');
});

test('the same content after a squash, with a release that reworded its own lines around it: published', async () => {
  const p = project();
  const r = runBranch(p.dir);
  // The publish chat squashed it and changed the description beside the version line, and put a trailing comma on.
  remoteMoves(p, {
    'fix.js': 'export const fixed = true;\n',
    'pkg.json': '{\n  "version": "1.0.1",\n  "about": "new words",\n  "more": 1\n}\n',
    'notes.md': '# Notes\n\n## 1.0.1\n\n- the fix\n\n- one\n',
  }, 'Release 1.0.1 (squashed)');
  assert.equal((await partState({ repo: '.', top: p.top, ...r })).state, 'published');
});

test('a squash that left a line of the run out, or kept a line the run removed: not published', async () => {
  const p = project();
  const r = runBranch(p.dir);
  remoteMoves(p, { 'fix.js': 'export const fixed = true;\n', 'pkg.json': '{\n  "version": "1.0.0",\n  "about": "old words"\n}\n' }, 'Only the fix');
  assert.equal((await partState({ repo: '.', top: p.top, ...r })).state, 'ready', 'the version line is not there');
});

test('a run that only adds a line the file has already, the remote main not moved: ready, not on the remote main', async () => {
  const p = project();
  t.git(p.dir, 'switch', '-q', '-c', 'work/again');
  const a = commit(p.dir, { 'notes.md': '# Notes\n\n- one\n\n- one\n' }, 'One again');
  t.git(p.dir, 'switch', '-q', 'main');
  assert.equal((await partState({ repo: '.', top: p.top, branch: 'work/again', shorts: [a] })).state, 'ready', 'its line is only on its branch');
});

test('a run that adds a second copy of a line, the remote main changed another line of that file: ready, not published', async () => {
  const p = project();
  const lock = 'export async function a(lock) {\n  await lock.release();\n}\n\nexport async function b(lock) {\n  return 1;\n}\n';
  commit(p.dir, { 'lock.js': lock }, 'Lock');
  t.git(p.dir, 'push', '-q', 'origin', 'HEAD:main');
  t.git(p.dir, 'fetch', '-q', 'origin');
  t.git(p.dir, 'switch', '-q', '-c', 'work/release');
  const a = commit(p.dir, { 'lock.js': lock.replace('  return 1;', '  await lock.release();\n  return 1;') }, 'Release the lock in b too');
  t.git(p.dir, 'switch', '-q', 'main');
  remoteMoves(p, { 'lock.js': lock.replace('return 1', 'return 2') }, 'Another line');
  assert.equal((await partState({ repo: '.', top: p.top, branch: 'work/release', shorts: [a] })).state, 'ready', 'its second copy is not on the remote main');
});

test('a branch that starts from commits not on the remote main is held, with the reason; its content there: published all the same', async () => {
  const p = project();
  commit(p.dir, { 'private.txt': 'go-live notes\n' }, 'Go-live 1');
  commit(p.dir, { 'private.txt': 'go-live notes 2\n' }, 'Go-live 2');
  const r = runBranch(p.dir);
  const held = await partState({ repo: 'code/app', top: p.top, ...r });
  assert.equal(held.state, 'held');
  assert.equal(held.why, 'its branch starts from 2 commits that are not on origin/main, and publishing it would publish them too');
  const all = await runState([{ repo: 'code/app', top: p.top, ...r, commits: 2, changed: 0 }], { label: (x) => x });
  assert.deepEqual({ published: all.published, offer: all.offer, why: all.why }, { published: false, offer: false, why: `code/app: ${held.why}` });
  // A release made by hand brought the run's content (not the private commits) to the remote main.
  remoteMoves(p, { 'fix.js': 'export const fixed = true;\n', 'pkg.json': '{\n  "version": "1.0.1",\n  "about": "old words"\n}\n', 'notes.md': '# Notes\n\n## 1.0.1\n\n- the fix\n\n- one\n' }, 'Release 1.0.1');
  assert.equal((await partState({ repo: 'code/app', top: p.top, ...r })).state, 'published');
});

test('a run of several repositories: one published, one held, one ready; Publish is offered for the ready one', async () => {
  const [a, b, c] = [project(), project(), project()];
  const ra = runBranch(a.dir);
  t.git(a.dir, 'push', '-q', 'origin', `${ra.branch}:main`);
  t.git(a.dir, 'fetch', '-q', 'origin');
  commit(b.dir, { 'private.txt': 'x\n' }, 'Private');
  const rb = runBranch(b.dir);
  const rc = runBranch(c.dir);
  const s = await runState([
    { repo: '.', top: a.top, ...ra, commits: 2, changed: 0 },
    { repo: 'code/hub', top: b.top, ...rb, commits: 2, changed: 0 },
    { repo: 'code/app', top: c.top, ...rc, commits: 2, changed: 0 },
  ]);
  assert.deepEqual(s.parts.map((x) => x.state), ['published', 'held', 'ready']);
  assert.equal(s.published, false);
  assert.equal(s.offer, true);
  assert.equal(s.why, undefined);
});

test('files left not committed are never published, whatever the commits', async () => {
  const p = project();
  const r = runBranch(p.dir);
  t.git(p.dir, 'push', '-q', 'origin', `${r.branch}:main`);
  t.git(p.dir, 'fetch', '-q', 'origin');
  assert.equal((await partState({ repo: '.', top: p.top, ...r, changed: 1 })).state, 'ready');
});

test('a release that reworded a long line of the run in its changelog still holds it; a reworded code line or a short one does not', async () => {
  const p = project();
  t.git(p.dir, 'switch', '-q', '-c', 'work/notes');
  const own = commit(p.dir, {
    'notes.md': '# Notes\n\n- **What a move to another plan costs is measured again.** The router reads the packed answers now.\n\n- one\n',
    'run.js': 'export function run() {\n  return 1;\n}\n',
  }, 'Notes and run');
  t.git(p.dir, 'switch', '-q', 'main');
  const part = { repo: '.', top: p.top, branch: 'work/notes', shorts: [own] };
  remoteMoves(p, {
    'notes.md': '# Notes\n\n## 1.0.1\n\n- **What a move to another subscription costs is measured again.** The router reads the packed answers now.\n\n- one\n',
    'run.js': 'export function run() {\n  return 1;\n}\n\nexport function more() {\n  return 2;\n}\n',
  }, 'Release with reworded notes');
  assert.equal((await partState(part)).state, 'published', 'one word of a long prose line changed');
  const q = project();
  t.git(q.dir, 'switch', '-q', '-c', 'work/code');
  const mine = commit(q.dir, { 'run.js': 'export const limit = 10;\n' }, 'Limit');
  t.git(q.dir, 'switch', '-q', 'main');
  remoteMoves(q, { 'run.js': 'export const limit = 12;\n' }, 'Another limit');
  assert.equal((await partState({ repo: '.', top: q.top, branch: 'work/code', shorts: [mine] })).state, 'ready', 'a code line is compared exactly');
});

test('progress: a ready run whose every part is on the remote main leaves Waits for you; a held one says why and offers nothing', async () => {
  const { progress } = await import('../../src/work/pulse.mjs');
  const item = { id: 'logs', title: 'Logs', status: 'done', repeat: { kind: 'every', days: 10 }, work: { at: { time: '02:00' } } };
  const unit = (pub) => {
    const u = { id: 'run:r1', type: 'run', run: 'r1', item: 'logs', by: 'schedule', mine: true, state: 'done', startedAt: '2026-12-16T02:00:00Z', endedAt: '2026-12-16T04:00:00Z', title: 'Logs', project: 'shop', kind: 'run:shop', tokens: null, reason: null };
    Object.defineProperties(u, { branch: { value: 'work/logs' }, commits: { value: 3 }, changed: { value: 0 }, ...(pub ? { pub: { value: pub } } : {}) });
    return u;
  };
  const at = (pub) => progress({ units: [unit(pub)], finished: [], items: [item], now: Date.parse('2026-12-17T10:00:00Z') });
  assert.deepEqual(at(null).waiting.map((u) => [u.why, u.publish]), [['publish', { branch: 'work/logs', commits: 3, changed: 0 }]], 'not weighed: as before');
  assert.equal(at({ parts: [{ repo: '.', state: 'published', remote: 'origin/main' }], published: true, offer: false }).waiting.length, 0, 'on the remote main: nothing waits');
  const why = 'its branch starts from 2 commits that are not on origin/main, and publishing it would publish them too';
  const held = at({ parts: [{ repo: '.', state: 'held', why }], published: false, offer: false, why: `the project: ${why}` });
  assert.deepEqual(held.waiting[0].publish, { branch: 'work/logs', commits: 3, changed: 0, state: 'held', why, offer: false });
});

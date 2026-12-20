// Work published in a release that the remote main then moved past (src/work/pubstate.mjs): a squash release that a
// later release edited (the content is in a first-parent commit of the remote main made since the run started, not in
// its tip), and a reworked release (the run's version is on the remote main with at least 95 % of the run's added
// lines, the missing ones named). Two git fixtures of the shape of two real releases.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-pubrelease');
const { partState, runState } = await import('../../src/work/pubstate.mjs');
test.after(() => t.cleanup());

// Commit times of our own, one minute apart, so "since the run started" is exact.
let clock = Date.parse('2026-12-01T00:00:00Z');
const tick = () => {
  clock += 60_000;
  const at = new Date(clock).toISOString();
  process.env.GIT_AUTHOR_DATE = at;
  process.env.GIT_COMMITTER_DATE = at;
  return at;
};
const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  }
};
const commit = (dir, files, msg) => {
  tick();
  write(dir, files);
  t.git(dir, 'add', '-A');
  t.git(dir, 'commit', '-q', '-m', msg);
  return t.git(dir, 'rev-parse', '--short', 'HEAD');
};
const pkg = (v) => `{\n  "name": "app",\n  "version": "${v}"\n}\n`;
let n = 0;
function project(version = '0.4.36') {
  tick();
  const dir = path.join(t.projects, `r${++n}`);
  const bare = t.repo(dir, { 'package.json': pkg(version), 'CHANGELOG.md': '# Changes\n\n## 0.4.36\n\n- older work\n', 'src/a.js': 'export const a = 1;\n' });
  t.git(dir, 'remote', 'set-head', 'origin', 'main');
  return { dir, bare, top: fs.realpathSync(dir) };
}
function remoteMoves(p, files, msg) {
  const other = t.otherClone(p.bare);
  commit(other, files, msg);
  t.git(other, 'push', '-q', 'origin', 'HEAD:main');
  t.git(p.dir, 'fetch', '-q', 'origin');
  return t.git(other, 'rev-parse', 'HEAD');
}

test('a squash release that a later release edited: published, by the release commit of the remote main since the run', async () => {
  const p = project();
  // The branch grew from local commits that never went out (as a go-live history): publishing it is held.
  commit(p.dir, { 'local.txt': 'go-live notes\n' }, 'Go-live');
  const started = tick();
  t.git(p.dir, 'switch', '-q', '-c', 'work/logs');
  const a = commit(p.dir, { 'src/a.js': 'export const a = 2;\nexport const b = 3;\n' }, 'Fix a');
  const b = commit(p.dir, { 'package.json': pkg('0.4.37'), 'CHANGELOG.md': '# Changes\n\n## 0.4.37\n\n- the fix of a\n\n## 0.4.36\n\n- older work\n' }, 'Release 0.4.37');
  t.git(p.dir, 'switch', '-q', 'main');
  const part = { repo: 'code/app', top: p.top, branch: 'work/logs', shorts: [b, a] };
  // One commit holds the whole lane (0.4.37), then the next release changes the same lines (0.4.38).
  const squash = remoteMoves(p, { 'src/a.js': 'export const a = 2;\nexport const b = 3;\n', 'package.json': pkg('0.4.37'), 'CHANGELOG.md': '# Changes\n\n## 0.4.37\n\n- the fix of a\n\n## 0.4.36\n\n- older work\n' }, '0.4.37: the lane');
  remoteMoves(p, { 'package.json': pkg('0.4.38'), 'CHANGELOG.md': '# Changes\n\n## 0.4.38\n\n- next\n\n## 0.4.37\n\n- the fix of a, said again\n\n## 0.4.36\n\n- older work\n' }, '0.4.38');
  assert.equal((await partState(part)).state, 'held', 'without the run\'s start only the tip is weighed, as before');
  const s = await partState({ ...part, since: started });
  assert.deepEqual({ state: s.state, how: s.how, commit: s.commit }, { state: 'published', how: 'content', commit: squash.slice(0, 12) });
  // A squash made before the run started is not its release.
  assert.equal((await partState({ ...part, since: new Date(clock + 60_000).toISOString() })).state, 'held');
  const all = await runState([{ ...part, since: started, commits: 2, changed: 0 }]);
  assert.equal(all.published, true);
  assert.deepEqual(all.parts.map((x) => [x.state, x.how, x.commit]), [['published', 'content', squash.slice(0, 12)]]);
});

// The run's own change: the version, a changelog line, and 40 lines of code.
const body = (k, changed = []) => `${Array.from({ length: 40 }, (_, i) => (changed.includes(i) ? `export const v${i} = ${i} + 1000; // reworked` : `export const v${i} = ${i}; // line ${k}`)).join('\n')}\n`;
function reworkProject() {
  const p = project('1.2.1');
  const started = tick();
  t.git(p.dir, 'switch', '-q', '-c', 'work/audit');
  const a = commit(p.dir, { 'src/b.js': body('b') }, 'Audit fixes');
  const b = commit(p.dir, { 'package.json': pkg('1.2.2'), 'CHANGELOG.md': '# Changes\n\n## 1.2.2\n\n- the audit\n\n## 0.4.36\n\n- older work\n' }, '1.2.2');
  t.git(p.dir, 'switch', '-q', 'main');
  return { p, started, part: { repo: '.', top: p.top, branch: 'work/audit', shorts: [b, a], since: started } };
}

test('a reworked release: the run\'s version on the remote main with 95 % of its added lines is published, the missing lines named', async () => {
  const { p, part } = reworkProject();
  // The release changed two of the run's 43 added lines on the way (95.3 % there) and reworded its changelog line.
  const rel = remoteMoves(p, { 'src/b.js': body('b', [3]), 'package.json': pkg('1.2.2'), 'CHANGELOG.md': '# Changes\n\n## 1.2.2\n\n- the audit, reworked\n\n## 0.4.36\n\n- older work\n' }, '1.2.2: reworked');
  const s = await partState(part);
  assert.equal(s.state, 'published');
  assert.equal(s.how, 'release');
  assert.equal(s.version, '1.2.2');
  assert.equal(s.commit, rel.slice(0, 12));
  assert.deepEqual(s.missing, ['CHANGELOG.md: - the audit', 'src/b.js: export const v3 = 3; // line b']);
  assert.equal(s.share, 0.953);
});

test('a reworked release that left out a second copy of a line the run added: that copy is named missing', async () => {
  const p = project('1.2.1');
  const started = tick();
  t.git(p.dir, 'switch', '-q', '-c', 'work/again');
  const a = commit(p.dir, { 'src/b.js': body('b'), 'src/a.js': 'export const a = 1;\nexport const a2 = 2;\nexport const a = 1;\n' }, 'Audit fixes');
  const b = commit(p.dir, { 'package.json': pkg('1.2.2'), 'CHANGELOG.md': '# Changes\n\n## 1.2.2\n\n- the audit\n\n## 0.4.36\n\n- older work\n' }, '1.2.2');
  t.git(p.dir, 'switch', '-q', 'main');
  remoteMoves(p, { 'src/b.js': body('b'), 'src/a.js': 'export const a = 1;\nexport const a2 = 2;\n', 'package.json': pkg('1.2.2'), 'CHANGELOG.md': '# Changes\n\n## 1.2.2\n\n- the audit\n\n## 0.4.36\n\n- older work\n' }, '1.2.2: without the second copy');
  const s = await partState({ repo: '.', top: p.top, branch: 'work/again', shorts: [b, a], since: started });
  assert.deepEqual({ state: s.state, how: s.how, missing: s.missing }, { state: 'published', how: 'release', missing: ['src/a.js: export const a = 1'] });
});

test('a reworked release with fewer than 95 % of the run\'s lines, or without its version: not published', async () => {
  const { p, part } = reworkProject();
  remoteMoves(p, { 'src/b.js': body('b', [1, 2, 3]), 'package.json': pkg('1.2.2'), 'CHANGELOG.md': '# Changes\n\n## 1.2.2\n\n- the audit\n\n## 0.4.36\n\n- older work\n' }, '1.2.2: more reworked');
  assert.equal((await partState(part)).state, 'ready', '40 of 43 lines is 93 %');
  const q = reworkProject();
  remoteMoves(q.p, { 'src/b.js': body('b') }, 'The code without the release');
  assert.equal((await partState(q.part)).state, 'ready', 'the version 1.2.2 is not on the remote main');
});

test('a run that did not change the version is never published by a release; nor content only on another branch, nor files not committed', async () => {
  const p = project('2.0.0');
  const started = tick();
  t.git(p.dir, 'switch', '-q', '-c', 'work/code');
  const a = commit(p.dir, { 'src/b.js': body('c') }, 'Code');
  t.git(p.dir, 'switch', '-q', 'main');
  const part = { repo: '.', top: p.top, branch: 'work/code', shorts: [a], since: started };
  remoteMoves(p, { 'src/b.js': body('c', [0]), 'package.json': pkg('2.0.1') }, '2.0.1 with most of it');
  assert.equal((await partState(part)).state, 'ready', 'no version of the run to find');
  // The content on a remote branch that is not main.
  const q = reworkProject();
  const other = t.otherClone(q.p.bare);
  commit(other, { 'src/b.js': body('b'), 'package.json': pkg('1.2.2'), 'CHANGELOG.md': '# Changes\n\n## 1.2.2\n\n- the audit\n\n## 0.4.36\n\n- older work\n' }, 'On a side branch');
  t.git(other, 'push', '-q', 'origin', 'HEAD:side');
  t.git(q.p.dir, 'fetch', '-q', 'origin');
  assert.equal((await partState(q.part)).state, 'ready');
  t.git(other, 'push', '-q', 'origin', 'HEAD:main');
  t.git(q.p.dir, 'fetch', '-q', 'origin');
  assert.equal((await partState(q.part)).state, 'published');
  assert.equal((await partState({ ...q.part, changed: 1 })).state, 'ready', 'files not committed: never published');
});

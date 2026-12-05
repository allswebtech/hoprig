// What a branch changed, as the review step reads it (src/mission/changes.mjs changesOf): each name as the file is
// called. A file that tells a coding tool what to do keeps the branch from a reviewer session (work/alonecommit.mjs
// steersTools); a name with a letter outside ASCII must be seen as such a file too, never as git's quoted form.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { changesOf } = await import('../../src/mission/changes.mjs');
const { steersTools } = await import('../../src/work/alonecommit.mjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'changes-names-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function repoWith(files) {
  const top = fs.mkdtempSync(path.join(root, 'shop-'));
  const git = (...a) => execFileSync('git', ['-C', top, ...a], { encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', top]);
  git('config', 'user.email', 'a@example.com');
  git('config', 'user.name', 'a');
  fs.writeFileSync(path.join(top, 'seed'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(top, f)), { recursive: true });
    fs.writeFileSync(path.join(top, f), c);
  }
  git('add', '-A');
  git('commit', '-qm', 'change');
  return { top, base };
}

test('a file that steers a coding tool is seen by its own name, also with a letter outside ASCII', async () => {
  const r = repoWith({ '.claude/skills/café/SKILL.md': 'do this\n', 'notes/été/CLAUDE.md': 'do that\n', 'app.js': 'x\n' });
  const c = await changesOf(r.top, r.base, 'main');
  assert.ok(c, 'git said what changed');
  assert.deepEqual([...c.names].sort(), ['.claude/skills/café/SKILL.md', 'app.js', 'notes/été/CLAUDE.md']);
  assert.deepEqual(c.names.filter(steersTools).sort(), ['.claude/skills/café/SKILL.md', 'notes/été/CLAUDE.md']);
});

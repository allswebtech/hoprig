// PROJECTS-13: a .env is made from .env.example only where git keeps it out of the project's history (git
// check-ignore). Where the project would commit it, none is made, one line says why, and the plan does not offer it:
// a Get then shows no change the person never made, and no Commit over a secrets file.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempHome } from '../workspace/helpers.mjs';

const t = tempHome('envignored');
process.env.HOPRIG_WORKSPACE_DIR = t.ws;
test.after(() => t.cleanup());
const { prepareEnv } = await import('../../src/pcsetup/projects.mjs');
const { setupItems } = await import('../../src/pcsetup/finish.mjs');

function repo(name, files) {
  const d = path.join(t.root, name);
  fs.mkdirSync(d);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(d, f), text);
  execFileSync('git', ['-C', d, 'init', '-q', '-b', 'main']);
  execFileSync('git', ['-C', d, 'add', '-A']);
  execFileSync('git', ['-C', d, 'commit', '-q', '-m', 'init']);
  return d;
}
const status = (d) => execFileSync('git', ['-C', d, 'status', '--porcelain'], { encoding: 'utf8' });

test('PROJECTS-13: git does not ignore .env: none is made, one line says why, git shows no change', async () => {
  const d = repo('tools', { '.env.example': 'KEY=\n', 'package.json': '{}' });
  const lines = [];
  assert.equal(await prepareEnv(d, (l) => lines.push(l)), false);
  assert.equal(fs.existsSync(path.join(d, '.env')), false);
  assert.equal(status(d), '');
  assert.deepEqual(lines, ['No .env made in tools: git does not ignore .env there, so a commit would save it. Add .env to its .gitignore, then copy .env.example to .env.']);
});

test('PROJECTS-13: git ignores .env: it is copied, and git still shows no change', async () => {
  const d = repo('shop', { '.env.example': 'KEY=\n', '.gitignore': '.env\n' });
  const lines = [];
  assert.equal(await prepareEnv(d, (l) => lines.push(l)), true);
  assert.equal(fs.readFileSync(path.join(d, '.env'), 'utf8'), 'KEY=\n');
  assert.equal(status(d), '');
  assert.deepEqual(lines, ['Copied .env.example to .env in shop: fill in its values.']);
});

test('PROJECTS-13: the plan of a fresh clone does not offer the copy where .env would be committed, it says why', async () => {
  const d = repo('plain', { '.env.example': 'KEY=\n' });
  const ui = { line: () => {} };
  const { items, notes } = await setupItems(d, { repos: [], memories: {} }, { ui, sys: { has: () => false }, memories: [] });
  assert.equal(items.filter((i) => i.kind === 'env').length, 0);
  assert.ok(notes.includes('No .env made in plain: git does not ignore .env there, so a commit would save it. Add .env to its .gitignore, then copy .env.example to .env.'), notes.join('\n'));
});

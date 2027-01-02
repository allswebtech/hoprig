// A run's copy loses only what an install or a build makes again (src/work/slim.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../../src/paths.mjs';
import { slimCopy } from '../../src/work/slim.mjs';

const put = (root, rel, text = 'x') => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const repo = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', dir]);
  put(dir, '.gitignore', 'node_modules/\n.next/\ncache/\n');
  put(dir, 'package.json', '{}');
};

test('ignored dependency and build folders beside a package.json go; tracked, unignored, linked and unexplained ones stay', async () => {
  const copy = path.join(stateDir(), 'work-trees', 'work-x-1');
  repo(copy);
  put(copy, 'node_modules/a/i.js');
  put(copy, '.next/b');
  put(copy, 'web/package.json', '{}');
  put(copy, 'web/node_modules/c');
  put(copy, 'bare/node_modules/d'); // no package.json beside it
  put(copy, 'cache/e');
  put(copy, 'held/package.json', '{}');
  put(copy, 'held/node_modules/kept.js');
  execFileSync('git', ['-C', copy, 'add', '-f', 'held/node_modules/kept.js']);
  put(copy, 'linked/package.json', '{}');
  fs.symlinkSync(path.join(copy, 'cache'), path.join(copy, 'linked', 'node_modules'), 'junction');
  repo(path.join(copy, 'code', 'api'));
  put(copy, 'code/api/node_modules/f');
  const gone = await slimCopy(copy);
  assert.deepEqual(gone.map((p) => path.relative(fs.realpathSync(copy), p)).sort(), ['.next', path.join('code', 'api', 'node_modules'), 'node_modules', path.join('web', 'node_modules')]);
  for (const rel of ['bare/node_modules/d', 'cache/e', 'held/node_modules/kept.js', 'linked/node_modules/e', 'package.json']) assert.ok(fs.existsSync(path.join(copy, rel)), rel);
});

test('a folder that is not a copy of Hoprig\'s own is never touched', async () => {
  const own = path.join(process.env.HOME, 'mine');
  repo(own);
  put(own, 'node_modules/a');
  fs.mkdirSync(path.join(stateDir(), 'work-trees'), { recursive: true });
  assert.deepEqual(await slimCopy(own), []);
  assert.ok(fs.existsSync(path.join(own, 'node_modules/a')));
});

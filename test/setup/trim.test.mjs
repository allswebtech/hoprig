// What an npm install never runs goes after it (src/setup/selfupdate.mjs trimInstall); a checkout keeps everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { trimInstall } from '../../src/setup/selfupdate.mjs';

const PARTS = ['monaco-editor/min', 'monaco-editor/dev', 'monaco-editor/esm', 'node-pty/prebuilds/win32-x64', 'node-pty/prebuilds/win32-arm64', 'node-pty/prebuilds/darwin-arm64'];
const install = (...at) => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trim-')), ...at);
  for (const p of PARTS) fs.mkdirSync(path.join(root, 'node_modules', p), { recursive: true });
  return root;
};
const left = (root) => PARTS.filter((p) => fs.existsSync(path.join(root, 'node_modules', p)));

test('an npm install off Windows loses the editor copies and the Windows builds, nothing else', () => {
  const root = install('lib', 'node_modules', 'hoprig');
  trimInstall(root, 'linux');
  assert.deepEqual(left(root), ['monaco-editor/min', 'node-pty/prebuilds/darwin-arm64']);
});

test('on Windows the terminal builds stay', () => {
  const root = install('node_modules', 'hoprig');
  trimInstall(root, 'win32');
  assert.deepEqual(left(root), ['monaco-editor/min', 'node-pty/prebuilds/win32-x64', 'node-pty/prebuilds/win32-arm64', 'node-pty/prebuilds/darwin-arm64']);
});

test('a checkout and a copied folder keep everything, and so does an editor without its served copy', () => {
  const copied = install('hoprig');
  trimInstall(copied, 'linux');
  assert.deepEqual(left(copied), PARTS);
  const bare = install('node_modules', 'hoprig');
  fs.rmSync(path.join(bare, 'node_modules/monaco-editor/min'), { recursive: true });
  trimInstall(bare, 'linux');
  assert.ok(left(bare).includes('monaco-editor/esm'));
});

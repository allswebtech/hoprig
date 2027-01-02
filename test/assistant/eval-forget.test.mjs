// The evaluation leaves no transcript folder behind (eval/forget.mjs), and touches no other.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectSlug } from '../../src/sessions.mjs';
import { forgetTranscripts } from './eval/forget.mjs';

test('the folder the coding tool kept for a case goes, every other stays', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tia-eval-'));
  const cwd = path.join(tmp, 'conv', 'work');
  fs.mkdirSync(cwd, { recursive: true });
  const kept = (dir) => path.join(base, 'projects', projectSlug(dir));
  const other = path.join(os.tmpdir(), 'shop', 'a', 'b');
  for (const d of [cwd, fs.realpathSync(cwd), other]) fs.mkdirSync(kept(d), { recursive: true });
  forgetTranscripts(cwd, { CLAUDE_CONFIG_DIR: base });
  forgetTranscripts(other, { CLAUDE_CONFIG_DIR: base });
  assert.equal(fs.existsSync(kept(cwd)), false);
  assert.equal(fs.existsSync(kept(fs.realpathSync(cwd))), false);
  assert.equal(fs.existsSync(kept(other)), true);
});

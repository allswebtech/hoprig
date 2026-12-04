// The Instructions row's field (src/chat/instructions.mjs): the name of the instruction file the chat's coding tool
// reads in its folder (only its own: CLAUDE.md for Claude Code, AGENTS.md for OpenCode), a plain file there only, never a path; looked at again after a few seconds.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { instructionFile } from '../../src/chat/instructions.mjs';

test('CLAUDE.md for Claude Code, AGENTS.md for OpenCode, never the other one; none, a folder or a link: null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instr-'));
  const at = (n) => 1_000_000 + n * 10_000; // each call a moment later than the cache keeps
  try {
    assert.equal(instructionFile(dir, 'claude', at(1)), null);
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# rules');
    assert.equal(instructionFile(dir, 'claude', at(2)), null, 'only AGENTS.md: Claude Code reads none, no row');
    assert.equal(instructionFile(dir, 'opencode', at(2)), 'AGENTS.md');
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md');
    assert.equal(instructionFile(dir, 'claude', at(2) + 100), null, 'within a few seconds: what was seen');
    assert.equal(instructionFile(dir, 'claude', at(3)), 'CLAUDE.md');
    assert.equal(instructionFile(dir, 'opencode', at(3)), 'AGENTS.md');
    fs.rmSync(path.join(dir, 'AGENTS.md'));
    assert.equal(instructionFile(dir, 'opencode', at(4)), null, 'only CLAUDE.md: OpenCode reads none, no row');
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'instr-'));
    fs.mkdirSync(path.join(other, 'CLAUDE.md'));
    fs.writeFileSync(path.join(dir, 'outside.md'), 'x');
    if (process.platform !== 'win32') fs.symlinkSync(path.join(dir, 'outside.md'), path.join(other, 'AGENTS.md')); // a link needs a right of its own on Windows
    assert.equal(instructionFile(other, 'claude', at(4)), null, 'a folder of that name is no instruction file');
    assert.equal(instructionFile(other, 'opencode', at(4)), null, 'nor a link');
    fs.rmSync(other, { recursive: true, force: true });
    assert.equal(instructionFile('relative/dir', 'claude', at(5)), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

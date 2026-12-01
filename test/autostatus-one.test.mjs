// `hoprig auto status` with one provider in the order: on, there is nowhere to move to; off, the line says what is true
// for off (a session stays on the provider it was started on), never the advice to add another.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealed } from './seal.mjs';

const BIN = fileURLToPath(new URL('../bin/hoprig.mjs', import.meta.url));

test('one provider in the order: the last line follows the switch', () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'autostatus-'));
  try {
    const profiles = path.join(h, 'profiles');
    fs.mkdirSync(profiles);
    fs.writeFileSync(path.join(profiles, 'sub.env'), 'LABEL=made up\nCLAUDE_CODE_OAUTH_TOKEN=not-a-real-token\n');
    const env = sealed({
      PATH: process.env.PATH, HOME: h, USERPROFILE: h, HOPRIG_PROFILES_DIR: profiles,
      HOPRIG_CONFIG_DIR: path.join(h, 'config'), HOPRIG_STATE_DIR: path.join(h, 'state'), HOPRIG_WORKSPACE_DIR: path.join(h, 'ws'),
      CLAUDE_CONFIG_DIR: path.join(h, 'claude'),
    });
    const run = (...args) => spawnSync(process.execPath, [BIN, 'auto', ...args], { env, cwd: h, encoding: 'utf8', timeout: 20_000 });
    const off = run('order', 'sub');
    assert.equal(off.status, 0, off.stdout + off.stderr);
    assert.match(off.stdout, /^Auto mode is off: a session stays on the provider it was started on\.$/m);
    assert.doesNotMatch(off.stdout, /nowhere to move to/);
    const on = run('on');
    assert.equal(on.status, 0, on.stdout + on.stderr);
    assert.match(on.stdout, /^With one provider in the order there is nowhere to move to\. Add another: hoprig auto order <provider> <provider>$/m);
    assert.doesNotMatch(on.stdout, /Auto mode is off/);
  } finally {
    fs.rmSync(h, { recursive: true, force: true });
  }
});

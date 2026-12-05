// The dashboard's commands print their usage for --help ("hoprig serve --help" said only "unknown option --help"), and
// change nothing. The skill's command reference asks the commands for their help (tools/build-skill.mjs).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealed } from '../seal.mjs';

const BIN = fileURLToPath(new URL('../../bin/hoprig.mjs', import.meta.url));

// The wait is for the child's end, never for a time: on a loaded computer "hoprig passwd --help" waited more than 20 s
// for a processor and was counted as one that did not end (ETIMEDOUT). One that does not end at all is ended when the
// test's limit aborts `signal`; its error then says so.
function run(args, signal) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'help-test-'));
  const env = sealed({
    PATH: process.env.PATH, HOME: home, USERPROFILE: home,
    HOPRIG_CONFIG_DIR: path.join(home, 'config'), HOPRIG_STATE_DIR: path.join(home, 'state'),
    HOPRIG_WORKSPACE_DIR: path.join(home, 'ws'), CLAUDE_CONFIG_DIR: path.join(home, 'claude'),
    // A dashboard that starts anyway must not take a port another test uses.
    PORT: '0',
  });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { env, cwd: home, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.end(); // an empty input, as a person's terminal that types nothing
    let stdout = '';
    let stderr = '';
    let error;
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    child.on('error', (e) => (error = e));
    const stop = () => {
      error = Object.assign(new Error('did not end by the limit of its test'), { code: 'ETIMEDOUT' });
      child.kill('SIGKILL');
    };
    signal.addEventListener('abort', stop, { once: true });
    child.on('close', (status) => {
      signal.removeEventListener('abort', stop);
      const left = fs.readdirSync(home, { recursive: true });
      fs.rmSync(home, { recursive: true, force: true });
      resolve({ error, status, stdout, stderr, left });
    });
  });
}

for (const args of [['serve', '--help'], ['passwd', '--help'], ['service', '-h']]) {
  test(`hoprig ${args.join(' ')} prints the usage and changes nothing`, async (t) => {
    const r = await run(args, t.signal);
    assert.equal(r.error, undefined, `it did not end by itself (${r.error && r.error.code})`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^usage:\\n  hoprig ${args[0]}\\b`), 'that command\'s own lines');
    assert.deepEqual(r.left, [], 'nothing is written in the home');
  });
}

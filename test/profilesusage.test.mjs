// Gap 5.4 of the command line against the dashboard: a provider's usage and limits printed only under
// `hoprig auto status`, and a person looks under the providers (`hoprig profiles`), not under "auto". `hoprig profiles
// usage` prints the same lines (the one code of auto status), and the help of profiles names it. The plain list of
// `hoprig profiles` stays as it was (wrapper scripts read it). Made-up providers in a throw-away home.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { probeEnv } from '../tools/build-skill.mjs';
import { sealed } from './seal.mjs';

const BIN = path.join(import.meta.dirname, '..', 'bin', 'hoprig.mjs');

test('gap 5.4: hoprig profiles usage prints what hoprig auto status prints; the list stays', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'profilesusage-')));
  try {
    fs.mkdirSync(path.join(home, 'profiles'));
    fs.writeFileSync(path.join(home, 'profiles', 'alpha.env'), `LABEL=Claude Max\nCLAUDE_CODE_OAUTH_TOKEN=${'sk-' + 'ant-oat01-made-up-alpha'}\n`);
    const hop = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: sealed({ ...probeEnv(home), PORT: '0' }), cwd: home, encoding: 'utf8', timeout: 30_000 });
    const status = hop('auto', 'status');
    assert.equal(status.status, 0, status.stderr);
    const usage = hop('profiles', 'usage');
    assert.equal(usage.status, 0, usage.stderr);
    assert.equal(usage.stdout, status.stdout);
    assert.match(usage.stdout, /^Auto mode: off$/m);
    assert.equal(hop('profiles').stdout, 'alpha\tsubscription\tClaude Max\n', 'the plain list as before');
    assert.equal(hop('profiles', 'usage', 'x').status, 2, 'a stray word is refused');
    assert.match(hop('help', 'profiles').stdout, /^ {2}hoprig profiles usage {2,}each provider's usage and limits/m);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

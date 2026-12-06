// "Install it there for me" from an installer address (server.installScript, src/machines/ssh.mjs installLine): the
// address may carry a query (installSource takes ?, = and &), and the line runs in the login shell there, so the whole
// address must reach curl, and what curl fetched must reach sh. A fake ssh and a fake curl first on the fake remote's
// PATH: nothing is fetched, nothing leaves this computer. Made-up address.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { fakeRemote } from './harness.mjs';

const box = sandbox('machines-install-url');
test.after(() => box.cleanup());

const ssh = await import('../../src/machines/ssh.mjs');
const skip = process.platform === 'win32' && 'POSIX shell scripts';

test('an installer address with a query reaches curl whole, and what it fetched runs with the flags', { skip }, async () => {
  const r = fakeRemote(path.join(box.root, 'r0'), {});
  // The fake curl: its last argument is the address; it "fetches" a script that says what it was fetched from.
  fs.writeFileSync(path.join(r.shim, 'curl'), '#!/bin/sh\nfor a; do u="$a"; done\necho "echo \\"fetched [$u]\\""\necho \'echo "installing with $*"\'\n', { mode: 0o755 });
  const url = 'https://x.example/install.sh?v=1&os=linux';
  const src = ssh.installSource(url);
  assert.equal(src && src.kind, 'url');
  const lines = [];
  const res = await ssh.installOverSsh('box2', src, { env: r.sshEnv, fromMain: null, timeoutMs: 10_000, onLine: (l) => lines.push(l) });
  assert.equal(res.code, 0, lines.join('|'));
  assert.ok(lines.includes(`fetched [${url}]`), lines.join('|'));
  assert.ok(lines.includes('installing with --yes --no-work-user'), lines.join('|'));
});

test('the line to install by hand, pasted into a shell, fetches that whole address too', { skip }, () => {
  const r = fakeRemote(path.join(box.root, 'r1'), { plain: true });
  fs.writeFileSync(path.join(r.shim, 'curl'), '#!/bin/sh\nfor a; do u="$a"; done\necho "echo \\"fetched [$u]\\""\n', { mode: 0o755 });
  const url = 'https://x.example/install.sh?v=1&os=linux';
  const out = execFileSync('/bin/sh', ['-c', ssh.installHint(ssh.installSource(url))], { env: r.sshEnv, encoding: 'utf8', timeout: 10_000 });
  assert.deepEqual(out.trim().split('\n'), [`fetched [${url}]`]);
  // An address without such a character stays as it was.
  assert.equal(ssh.installHint(ssh.installSource('https://x.example/install.sh')), 'curl -fsSL https://x.example/install.sh | sh');
  assert.equal(ssh.installLine({ kind: 'url', value: 'https://x.example/install.sh' }, '--yes', null), 'curl -fsSL --proto =https https://x.example/install.sh | sh -s -- --yes');
});

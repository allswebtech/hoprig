// `hoprig backup export -o <file>` on a computer with no backup key yet: the recovery code it makes is shown once, as
// `backup setup` shows it, and that code opens the file on another computer (it printed an empty line instead).
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { gitWorld } from '../workspace/gitfix.mjs';

const w = gitWorld('bk-export');
const A = w.computer('alpha');
const B = w.computer('beta');
test.after(() => w.cleanup());
const { main } = await import('../../src/backup/cli.mjs');

async function hop(c, args, { secret = null } = {}) {
  c.use();
  let out = '';
  let err = '';
  const code = await main(args, { write: (s) => (out += s), error: (s) => (err += s), interactive: true, askHidden: async () => secret, ask: async () => 'y', gateway: null, backupDeps: { gateway: null } });
  return { code, out, err };
}

test('an export that makes the key shows its recovery code, and the code opens the file elsewhere', async () => {
  const file = path.join(A.home, 'one.hoprigbackup');
  const e = await hop(A, ['export', '-o', file]);
  assert.equal(e.code, 0, e.err);
  assert.match(e.out, /Your recovery code \(it opens every backup of this computer; Hoprig shows it only now\):\n\n {4}[A-Z2-7-]{32}\n\n/);
  const code = /\n {4}([A-Z2-7-]{32})\n/.exec(e.out)[1];
  const d = await hop(B, ['import', file, '--dry-run'], { secret: code });
  assert.equal(d.code, 0, d.err);
  assert.match(d.out, /A dry run: nothing was changed\./);
});

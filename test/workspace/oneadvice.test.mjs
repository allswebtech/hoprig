// PROJECTSREST-16: "changed here and on the git server" has one advice wherever it is said (Sync, Sync with another
// computer, the drop sheet): a merge, the App first on the page; never a rebase, never "(or: …)".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('PROJECTSREST-16 sync, peer sync and drop give the same merge for both sides moved', () => {
  const sync = read('src/pcsetup/workspace.mjs');
  const line = sync.split('\n').find((l) => l.includes('todo.push({ why: `${both}${inTheWayWords(hit, "the server\'s commits")}`'));
  assert.ok(line, 'the sync line');
  assert.match(line, /'pull', '--no-rebase'\]/);
  assert.doesNotMatch(line, /--rebase'|\(or:/);
  const peer = read('src/workspace/peer.mjs').split('\n').find((l) => l.includes("inTheWayWords(hit, 'those commits')"));
  assert.ok(peer, 'the peer line');
  assert.match(peer, /'merge', ref\]/);
  assert.doesNotMatch(peer, /'rebase'|\(or:/);
  const drop = read('src/workspace/dropcheck.mjs').split('\n').find((l) => l.includes('and its branch on the git server have both moved ('));
  assert.match(drop, /'pull', '--no-rebase', 'origin', to\)/);
});

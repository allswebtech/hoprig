// The new hub puts its SSH public key into each grant, so that a linked computer that cannot dial it (a computer added by
// SSH has no address of the hub to dial) lets it in by SSH instead of refusing the notice (found by the replay with real
// computers: every notice was refused, no computer followed).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('sshkeyprepare');
const { A, B, N } = w;
test.after(() => w.cleanup());
const FW = await import('../../src/move/followwire.mjs');
const G = await import('../../src/machines/grants.mjs');

const KEY_TAIL = 'AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpMadeUpMadeUpMadeUpMadeUpMadeUp00';

test('the key of this computer is found without its comment, the first of the usual names', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-sshkey-'));
  try {
    assert.equal(FW.ownSshKey(home), null);
    fs.mkdirSync(path.join(home, '.ssh'));
    fs.writeFileSync(path.join(home, '.ssh', 'id_ed25519.pub'), `ssh-ed25519 ${KEY_TAIL} made-up-comment\n`);
    assert.equal(FW.ownSshKey(home), `ssh-ed25519 ${KEY_TAIL}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('prepare puts that key into the grant of each computer that must follow', async () => {
  N.use();
  const { grants } = await FW.prepare({ from: { label: 'alpha', id: A.id }, epoch: 1, computers: [{ name: 'beta', workspace: 'beta', via: 'ssh', target: 'dev@beta.example.test', own: true }], url: 'http://nova.example.test:7433', ssh: `ssh-ed25519 ${KEY_TAIL}` });
  assert.equal(G.parseGrant(grants.beta).payload.ssh, `ssh-ed25519 ${KEY_TAIL}`);
});

test('the computers a move expects keep the SSH target of a link by SSH, so the new hub can finish their follow', () => {
  const list = FW.followersIn([
    { name: 'beta', workspace: 'beta', via: 'ssh', target: 'dev@beta.example.test', own: true },
    { name: 'gamma', workspace: 'gamma', via: 'url', own: true },
  ], { dir: N.ws });
  assert.equal(list.find((c) => c.label === 'beta').target, 'dev@beta.example.test');
  assert.equal('target' in list.find((c) => c.label === 'gamma'), false);
});

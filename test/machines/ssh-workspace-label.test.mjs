// A computer added by SSH takes the workspace label its pair answer carries (info.workspace) as its label and the slug
// of it as its name, when the owner typed no label; a label he typed wins (src/machines/hub.mjs addSsh). Found in a
// real run on 6 Dec 2026: two computers on one host were both called after the host. The "remote" is a stand-in ssh
// whose hoprig prints a pair answer, and a stand-in dashboard of the test's own answers behind it.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { fakeRemote } from './harness.mjs';

const skip = process.platform === 'win32' && 'POSIX scripts';
const box = sandbox('machines-ssh-workspace-label');
const { createHub } = await import('../../src/machines/hub.mjs');
const { loadMachines } = await import('../../src/machines/store.mjs');
const clear = async () => { for (const m of loadMachines()) await hub.remove(m.name); };

const other = http.createServer((req, res) => {
  req.resume();
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(req.url === '/api/machine' ? { api: 1, hostname: 'localhost', platform: 'linux', version: '0.0.0', workspace: 'beta' } : { sessions: [] }));
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));
const { port } = other.address();
const answer = JSON.stringify({ hoprig: 'pair', api: 1, host: '127.0.0.1', port, running: true, token: 'hop_made-up', tokenId: '0123456789ab', hostname: 'localhost', platform: 'linux', version: '0.0.0', workspace: 'beta', id: 'ab'.repeat(16) });
const remote = fakeRemote(path.join(box.root, 'ssh'), { plain: true, script: `echo '${answer}'` });
const hub = createHub({ hubName: 'the-hub', hubLabel: () => 'alpha', probeTimeoutMs: 1500, tunnelWaitMs: 5000, ssh: { env: remote.sshEnv } });

test.after(async () => {
  hub.close();
  await new Promise((r) => other.close(r));
  box.cleanup();
});

test('no typed label: the workspace label of the pair answer is the label, its slug the name', { skip }, async () => {
  try {
    await hub.addBySsh({ target: 'hmvb@localhost' });
    const [m] = loadMachines();
    assert.equal(m.label, 'beta');
    assert.equal(m.name, 'beta');
  } finally {
    await clear();
  }
});

test('a label the owner typed wins over the workspace label', { skip }, async () => {
  try {
    await hub.addBySsh({ target: 'hmvb@localhost', label: 'My box' });
    assert.equal(loadMachines()[0].label, 'My box');
  } finally {
    await clear();
  }
});

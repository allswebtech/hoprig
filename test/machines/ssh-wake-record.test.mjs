// A Mac added by SSH tells the addresses of its network cards in its pair answer, and the hub keeps them with the
// computer, so that an iPhone build can wake it when it sleeps (src/ios/wake.mjs; pairing.mjs pairInfo; hub.mjs addSsh).
// Another computer's answer is kept only for a Mac and only as valid addresses. The "remote" is a stand-in ssh whose
// hoprig prints a pair answer, and a stand-in dashboard of the test's own behind it.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { fakeRemote } from './harness.mjs';

const skip = process.platform === 'win32' && 'POSIX scripts';
const box = sandbox('machines-ssh-wake-record');
const { createHub } = await import('../../src/machines/hub.mjs');
const { loadMachines } = await import('../../src/machines/store.mjs');
const pairing = await import('../../src/machines/pairing.mjs');
const tok = await import('../../src/machines/tokens.mjs');
const { saveConfig } = await import('../../src/config.mjs');
saveConfig({ server: { port: 1 } }); // pairInfo asks whether a dashboard listens: on a port of the test's own

const other = http.createServer((req, res) => {
  req.resume();
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(req.url === '/api/machine' ? { api: 1, hostname: 'localhost', platform: 'darwin', version: '0.0.0' } : { sessions: [] }));
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));
const { port } = other.address();
const answer = (o) => JSON.stringify({ hoprig: 'pair', api: 1, host: '127.0.0.1', port, running: true, token: 'hop_made-up', tokenId: '0123456789ab', hostname: 'localhost', version: '0.0.0', id: 'ab'.repeat(16), ...o });
const hubFor = (o, name) => {
  const remote = fakeRemote(path.join(box.root, name), { plain: true, script: `echo '${answer(o)}'` });
  return createHub({ hubName: 'the-hub', hubLabel: () => 'alpha', probeTimeoutMs: 1500, tunnelWaitMs: 5000, ssh: { env: remote.sshEnv } });
};

test.after(async () => {
  await new Promise((r) => other.close(r));
  box.cleanup();
});

test('a Mac\'s addresses are kept with the computer; what is not an address is dropped', { skip }, async () => {
  const hub = hubFor({ platform: 'darwin', wake: ['A4:83:E7:12:34:56', 'not one', 'ae:de:48:00:11:22'] }, 'mac');
  try {
    await hub.addBySsh({ target: 'me@localhost' });
    const [m] = loadMachines();
    assert.deepEqual(m.info.wake, ['a4:83:e7:12:34:56']);
    await hub.remove(m.name);
  } finally {
    hub.close();
  }
});

test('a computer that is not a Mac keeps none, whatever its answer says', { skip }, async () => {
  const hub = hubFor({ platform: 'linux', wake: ['a4:83:e7:12:34:56'] }, 'linux');
  try {
    await hub.addBySsh({ target: 'me@localhost' });
    const [m] = loadMachines();
    assert.equal(m.info.wake, undefined);
    await hub.remove(m.name);
  } finally {
    hub.close();
  }
});

test('the pair answer of a Mac carries its card addresses; of another computer none', async () => {
  const interfaces = { en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, mac: 'a4:83:e7:12:34:56' }] };
  const mac = await pairing.pairInfo('the-hub', { createToken: tok.createToken, platform: 'darwin', interfaces });
  assert.deepEqual(mac.wake, ['a4:83:e7:12:34:56']);
  const linux = await pairing.pairInfo('the-hub', { createToken: tok.createToken, platform: 'linux', interfaces });
  assert.equal(linux.wake, undefined);
  assert.equal(pairing.machineInfo().wake, undefined, 'never in what GET /api/machine tells');
});

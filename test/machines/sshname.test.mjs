// A computer added by a name ssh knows (Computers → Add a computer → by SSH, "This computer already logs in there"), over
// real HTTP with the mini dashboard: its host key shown and chosen on the page the first time and after a change, the
// same server or the same dashboard not taken twice by another way, two adds at once, the remove note, the pairing
// code's words. The "server" is a second mini dashboard reached through a stand-in ssh that checks the host key the way
// ssh does (fixtures/fake-ssh-known.mjs) and a stand-in ssh-keyscan; traps stand behind them.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { saveConfig } from '../../src/config.mjs';
import { sandbox } from '../server/helpers.mjs';
import { REPO, asBrowser, fakeRemote, miniDashboard } from './harness.mjs';
import { traps } from './traps.mjs';
import { sealedPath } from '../seal.mjs';

const skip = process.platform === 'win32' && 'POSIX scripts';
const box = sandbox('machines-sshname');
const { createMachines } = await import('../../src/machines/index.mjs');
const { loadMachines } = await import('../../src/machines/store.mjs');
const { createCode } = await import('../../src/machines/pairing.mjs');
const { revokeToken, storedTokens } = await import('../../src/machines/tokens.mjs');

const sshStr = (b) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(b.length);
  return Buffer.concat([len, b]);
};
const hostKey = () => {
  const raw = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return `ssh-ed25519 ${Buffer.concat([sshStr(Buffer.from('ssh-ed25519')), sshStr(raw)]).toString('base64')}`;
};
// A made-up private key in OpenSSH's format without a passphrase: only its head is read by Hoprig.
const BODY = Buffer.concat([Buffer.from('openssh-key-v1\0', 'latin1'), sshStr(Buffer.from('none')), sshStr(Buffer.from('none')), sshStr(Buffer.alloc(0)), crypto.randomBytes(60)]).toString('base64');
const KEY = `-----BEGIN OPENSSH PRIVATE KEY-----\n${BODY.match(/.{1,70}/g).join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;

const fast = { claudeVersion: async () => null, relayIdleMs: 800, hub: { probeTimeoutMs: 600, tunnelWaitMs: 5000, hubName: 'test-hub' } };
const server = await miniDashboard({ createMachines, opts: fast, sessions: [{ name: 'on-the-server' }] }).listen();
saveConfig({ server: { host: '127.0.0.1', port: server.port } });
const remote = fakeRemote(path.join(box.root, 'ssh'), { script: `exec "${process.execPath}" "${path.join(REPO, 'bin', 'hoprig.mjs')}" "$@"` });
const fixtures = path.join(import.meta.dirname, 'fixtures');
fs.writeFileSync(path.join(remote.bin, 'ssh'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(fixtures, 'fake-ssh-known.mjs')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(remote.bin, 'ssh-keyscan'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(fixtures, 'fake-keyscan.mjs')}" "$@"\n`, { mode: 0o755 });
const trap = traps(box.root);
const known = path.join(box.root, 'dot-ssh', 'known_hosts');
const env = { ...remote.sshEnv, PATH: sealedPath(trap.path(remote.bin)), FAKE_HOSTKEY: hostKey(), FAKE_KNOWN_HOSTS: known, FAKE_G_PORT: '2222', FAKE_G_USER: 'alex' };
const hub = await miniDashboard({ createMachines, opts: { ...fast, hub: { ...fast.hub, ssh: { env } } } }).listen();
const browser = asBrowser(hub.base);
test.after(async () => {
  await hub.close();
  await server.close();
  box.cleanup();
});

let name = null; // the computer added as "testpc"
const entry = () => loadMachines().find((m) => m.target === 'testpc');
const listed = async () => (await browser('/api/machines?fresh=1')).json.machines.find((m) => m.name === name);

test('COMPUTERS-2: an unknown host key is shown as its print, and the add with the print he chose keeps it for ssh', { skip }, async () => {
  const first = await browser('/api/machines/ssh', { body: { target: 'testpc' } });
  assert.equal(first.status, 422, first.text);
  assert.equal(first.json.code, 'ssh-hostkey');
  assert.match(first.json.hostKey.now, /^SHA256:[A-Za-z0-9+/]+$/);
  assert.equal(first.json.hostKey.kept, null);
  assert.equal(first.json.hostKey.target, 'testpc');
  assert.equal(first.json.print, first.json.hostKey.now, 'the print as the page reads it (data.print)');
  assert.equal(first.json.error, `This computer does not know the host key of testpc yet. Its print is ${first.json.hostKey.now}: add it only if the server's own print is the same. Accept it once by hand (ssh testpc), then press Add again.`);
  assert.equal(fs.existsSync(known), false, 'nothing is kept before he chose');
  const wrong = await browser('/api/machines/ssh', { body: { target: 'testpc', hostKey: { now: 'SHA256:other' } } });
  assert.equal(wrong.status, 400, wrong.text);
  assert.equal(wrong.json.code, 'print');
  assert.equal(fs.existsSync(known), false, 'another print keeps nothing');
  for (const print of [7, null, '']) {
    const no = await browser('/api/machines/ssh', { body: { target: 'testpc', print } });
    assert.equal(no.status, 400, `${JSON.stringify(print)}: ${no.text}`);
    assert.equal(fs.existsSync(known), false, 'a print that is no print keeps nothing');
  }
  // As the page sends it after It matches: { target, print }.
  const r = await browser('/api/machines/ssh', { body: { target: 'testpc', print: first.json.print } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.machine.state, 'online', JSON.stringify(r.json.machine));
  assert.equal(fs.readFileSync(known, 'utf8'), `[127.0.0.1]:2222 ${env.FAKE_HOSTKEY}\n`, 'as ssh keeps it');
  name = r.json.machine.name;
  // COMPUTERS-16: not the bare host name of this computer's own row (both run on one host here).
  assert.equal(r.json.machine.label, 'testpc');
  trap.check();
});

test('COMPUTERS-4: two adds of the same SSH name at once pair once', { skip }, async () => {
  const before = remote.calls().length;
  const answers = await Promise.all([browser('/api/machines/ssh', { body: { target: 'testpc' } }), browser('/api/machines/ssh', { body: { target: 'testpc' } })]);
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409], answers.map((r) => r.text).join(' | '));
  assert.equal(answers.find((r) => r.status === 409).json.code, 'busy');
  // One pairing is one run of `hoprig pair` there (the stand-in finds hoprig in the login shell only).
  const pairs = remote.calls().slice(before).filter((c) => c.join(' ').includes('-lic') && c.join(' ').includes(' pair '));
  assert.equal(pairs.length, 1, 'paired once');
  assert.equal(loadMachines().filter((m) => m.target === 'testpc').length, 1, 'one computer');
  name = entry().name;
  trap.check();
});

test('COMPUTERS-25: a changed host key says so, shows both prints, and his press with the new print brings it back', { skip }, async () => {
  const was = env.FAKE_HOSTKEY;
  env.FAKE_HOSTKEY = hostKey();
  hub.machines.hub.tunnels.close(name);
  const m = await listed();
  assert.equal(m.state, 'hostkey', JSON.stringify(m));
  assert.match(m.error, /shows another host key than the one ssh on this computer keeps for it, so nothing is sent to it\. Compare the two prints on its page, under Advanced → Its host key/);
  const seen = await browser(`/api/machines/${name}/hostkey`);
  assert.equal(seen.status, 200, seen.text);
  assert.equal(seen.json.known, true);
  assert.equal(seen.json.same, false);
  assert.match(seen.json.kept, /^SHA256:/);
  assert.match(seen.json.now, /^SHA256:/);
  assert.notEqual(seen.json.kept, seen.json.now);
  const keptBefore = fs.readFileSync(known, 'utf8');
  for (const body of [{ print: seen.json.now }, { print: seen.json.kept, confirm: name }]) {
    const no = await browser(`/api/machines/${name}/hostkey`, { body });
    assert.equal(no.status, 400, `${JSON.stringify(body)}: ${no.text}`);
    assert.equal(fs.readFileSync(known, 'utf8'), keptBefore, 'nothing changed');
  }
  const yes = await browser(`/api/machines/${name}/hostkey`, { body: { print: seen.json.now, confirm: name } });
  assert.equal(yes.status, 200, yes.text);
  assert.equal(yes.json.machine.state, 'online', JSON.stringify(yes.json.machine));
  assert.equal(fs.readFileSync(known, 'utf8'), `[127.0.0.1]:2222 ${env.FAKE_HOSTKEY}\n`, 'the old line replaced');
  assert.equal(fs.readFileSync(`${known}.old`, 'utf8'), keptBefore, 'the file as it was kept beside it');
  assert.notEqual(env.FAKE_HOSTKEY, was);
  // Its key gone from ssh's file (ssh-keygen -R): "does not know", and the same compare and press.
  fs.rmSync(known);
  hub.machines.hub.tunnels.close(name);
  const gone = await listed();
  assert.equal(gone.state, 'hostkey');
  assert.match(gone.error, /^This computer does not know the host key of testpc \(any more\), so nothing is sent to it\./);
  const again = await browser(`/api/machines/${name}/hostkey`);
  assert.equal(again.json.kept, null);
  assert.equal((await browser(`/api/machines/${name}/hostkey`, { body: { print: again.json.now, confirm: name } })).json.machine.state, 'online');
  trap.check();
});

test('COMPUTERS-22: a key file for a server already added by an SSH name is refused, by its address and by its host key', { skip }, async () => {
  const before = loadMachines().length;
  for (const [host, port] of [['127.0.0.1', 2222], ['localhost', 22]]) {
    const r = await browser('/api/machines/ssh/key', { body: { host, user: 'alex', port, key: KEY } });
    assert.equal(r.status, 409, `${host}: ${r.text}`);
    assert.equal(r.json.code, 'already-added');
    assert.match(r.json.error, /^testpc \(testpc\) has the same host key \(SHA256:[A-Za-z0-9+/]+\): it is this server, already under Computers\./);
  }
  assert.equal(loadMachines().length, before, 'no second computer');
  trap.check();
});

test('COMPUTERS-20: the same dashboard by address and code is refused, and the right it gave is handed back', { skip }, async () => {
  const before = loadMachines().length;
  const tokens = storedTokens().length;
  const r = await browser('/api/machines/url', { body: { url: server.base, code: createCode().code } });
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.code, 'already-added');
  assert.equal(r.json.error, 'That is the dashboard of testpc, already under Computers (by SSH as testpc). Nothing was added, and the right it just gave was handed back. To reach it this way instead, remove testpc there first.');
  assert.equal(loadMachines().length, before, 'no second row');
  assert.equal(storedTokens().length, tokens, 'no second token there');
  trap.check();
});

test('COMPUTERS-19: a wrong pairing code names the page way to a new one', { skip }, async () => {
  const r = await browser('/api/machines/url', { body: { url: server.base, code: 'AAAA-BBBB' } });
  assert.equal(r.status, 400, r.text);
  assert.equal(r.json.code, 'bad-code');
  assert.equal(r.json.error, 'That code is wrong or has expired. Show a new one on the other computer\'s page: Computers → Add a computer → Advanced → Let another computer add this one.');
  trap.check();
});

test('COMPUTERS-13: removing a computer whose right is gone already gives no advice to remove it there', { skip }, async () => {
  revokeToken(entry().tokenId, { log: false });
  assert.equal((await listed()).state, 'unauthorised');
  const before = remote.calls().length;
  const r = await browser(`/api/machines/${name}/remove`, { body: { confirm: name } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.revoked, true);
  assert.equal(r.json.note, null);
  assert.equal(remote.calls().slice(before).filter((c) => c.join(' ').includes('tokens revoke')).length, 0, 'nothing asked there');
  trap.check();
});

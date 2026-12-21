// Waking a linked Mac (src/ios/wake.mjs): the addresses a Mac tells at its pairing, the magic packet's bytes, one packet
// per address on a socket of the test's own (and once for real over the loopback, to a port of the test's own), and the
// wait for the Mac to answer, on a clock of the test.
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import test from 'node:test';

const W = await import('../../src/ios/wake.mjs');

const card = (mac, o = {}) => ({ address: '192.168.1.20', family: 'IPv4', internal: false, mac, ...o });

test('the addresses of real network cards only: no loopback, tunnel, peer-to-peer, made-up or zero address', () => {
  const macs = W.macsOf({
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true, mac: '00:00:00:00:00:00' }],
    en0: [card('A4:83:E7:12:34:56'), { ...card('a4:83:e7:12:34:56'), family: 'IPv6' }],
    en1: [card('3c:22:fb:00:11:22')],
    awdl0: [card('5e:00:00:00:00:01')],
    utun3: [card('a4:83:e7:99:99:99')],
    en5: [card('ae:de:48:00:11:22')], // locally administered: a system's own made-up address
    en7: [{ ...card('a4:83:e7:77:77:77'), family: 'IPv6' }], // no IPv4 address: not on the network now
  });
  assert.deepEqual(macs, ['a4:83:e7:12:34:56', '3c:22:fb:00:11:22']);
  const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`en${i}`, [card(`a4:83:e7:00:00:0${i}`)]]));
  assert.equal(W.macsOf(many).length, W.MACS_MAX);
});

test('what another computer sent is cleaned: only addresses, lower case, each once, at most four', () => {
  assert.deepEqual(W.cleanMacs(['A4:83:E7:12:34:56', 'a4:83:e7:12:34:56', 'nope', 7, null, 'ae:de:48:00:11:22']), ['a4:83:e7:12:34:56']);
  assert.deepEqual(W.cleanMacs('a4:83:e7:12:34:56'), []);
  assert.deepEqual(W.cleanMacs(undefined), []);
});

test('the magic packet: six 0xff, then the address sixteen times', () => {
  const p = W.magicPacket('a4:83:e7:12:34:56');
  assert.equal(p.length, 102);
  assert.deepEqual([...p.subarray(0, 6)], [255, 255, 255, 255, 255, 255]);
  for (let i = 0; i < 16; i += 1) assert.equal(p.subarray(6 + i * 6, 12 + i * 6).toString('hex'), 'a483e7123456');
  assert.throws(() => W.magicPacket('a4:83:e7:12:34'), /not a network card address/);
});

test('one packet per kept address, as a broadcast on the wake port', async () => {
  const sent = [];
  let broadcast = false;
  let closed = false;
  const socket = { setBroadcast: (on) => (broadcast = on), send: (buf, port, address, cb) => { sent.push({ hex: buf.toString('hex'), port, address }); cb(); }, close: () => (closed = true) };
  const n = await W.sendWake(['a4:83:e7:12:34:56', '3c:22:fb:00:11:22', 'bad'], { socket });
  assert.equal(n, 2);
  assert.ok(broadcast && closed);
  assert.deepEqual(sent.map((s) => [s.port, s.address, s.hex.length]), [[9, '255.255.255.255', 204], [9, '255.255.255.255', 204]]);
  assert.ok(sent[1].hex.endsWith('3c22fb001122'));
  assert.equal(await W.sendWake([], { socket }), 0, 'nothing kept: nothing sent');
});

test('a real packet arrives whole: sent over the loopback to a port of the test', async () => {
  const rx = dgram.createSocket('udp4');
  await new Promise((r) => rx.bind(0, '127.0.0.1', r));
  const got = new Promise((r) => rx.once('message', (m) => r(m)));
  try {
    assert.equal(await W.sendWake(['a4:83:e7:12:34:56'], { address: '127.0.0.1', port: rx.address().port }), 1);
    assert.deepEqual(await got, W.magicPacket('a4:83:e7:12:34:56'));
  } finally {
    rx.close();
  }
});

test('the wait: true as soon as the Mac answers, false once the time is up, asked every five seconds', async () => {
  let t = 0;
  const clock = { now: () => t, sleep: async (ms) => { t += ms; } };
  let asked = 0;
  assert.equal(await W.waitAwake(async () => ++asked === 3, clock), true);
  assert.equal(t, 10_000);
  t = 0;
  asked = 0;
  assert.equal(await W.waitAwake(async () => { asked += 1; return false; }, clock), false);
  assert.equal(t, 60_000);
  assert.equal(asked, 13);
});

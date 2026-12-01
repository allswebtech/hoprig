// The screen socket of a device preview (src/preview/screenfeature.mjs) in a real dashboard, against a FAKE emulator
// module of the seam's shape whose stream is the recorded H.264 file (test/preview/fixtures/screen.h264): who may open
// it (the owner's page, the hub's relay of it; not without the sign-in, not with a preview's cookie, not from another
// Origin, not with a token that is not the hub's page), the framing, input checked and passed on exactly, one viewer
// and Take over, pause and play, the state words' source while the device starts, fails and stops.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import WebSocket from 'ws';
import { sandbox } from '../server/helpers.mjs';
import { makeStream } from './fixtures/h264.mjs';

const box = sandbox('preview-screen');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { Gate } = await import('../../src/preview/gate.mjs');
const { CLOSE } = await import('../../src/preview/screenfeature.mjs');
const { KIND, FLAG_KEY } = await import('../../src/preview/screenwire.mjs');

const backend = { list: async () => [], capture: async () => '' };
const STREAM = makeStream();
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

/** The emulator module of the seam, played: status per id, a stream of the recorded file, input and shot noted. */
function fakeEmulator() {
  const e = {
    st: new Map(),
    inputs: [],
    streams: [],
    status: (id) => e.st.get(id) || { state: 'off' },
    screen(id) {
      const s = new PassThrough();
      Object.assign(s, { width: 48, height: 80, id });
      e.streams.push(s);
      setImmediate(() => s.write(STREAM.bytes));
      return s;
    },
    input: (id, ev) => e.inputs.push([id, ev]),
    shot: async () => PNG,
  };
  return e;
}
const READY = { state: 'ready', serial: 'emulator-5554', width: 1080, height: 2400, since: 1, error: null };

async function withDashboard(fn) {
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const emu = fakeEmulator();
  const app = createServer({ backend, watch: false, previewScreen: { emulator: emu, stateMs: 40 } });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'right-password' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  try {
    await fn({ app, emu, origin, cookie, port });
  } finally {
    await app.close();
  }
}

/** A socket's whole life as a list: { status } when refused; else { ws, got (messages), closed (promise of the code) }. */
function open(port, path, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
    const got = [];
    let closed;
    const done = new Promise((r) => (closed = r));
    ws.on('message', (d, binary) => got.push(binary ? Buffer.from(d) : JSON.parse(d.toString())));
    ws.on('close', (code) => closed(code));
    ws.on('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
    ws.on('error', () => {});
    ws.on('open', () => resolve({ ws, got, closed: done }));
  });
}
const until = async (what, fn, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};
const units = (got) => got.filter((m) => Buffer.isBuffer(m) && m[0] === KIND.video);
const json = (got, t) => got.filter((m) => !Buffer.isBuffer(m) && m.t === t);

test('who may open it: the signed-in owner from the dashboard\'s own Origin; nobody else', async () => {
  await withDashboard(async ({ emu, origin, cookie, port }) => {
    emu.st.set('p1', READY);
    const P = '/api/preview/p1/screen';
    assert.equal((await open(port, P, { Origin: origin })).status, 401, 'no sign-in');
    assert.equal((await open(port, P, { Origin: 'http://evil.example', Cookie: cookie })).status, 403, 'another Origin');
    assert.equal((await open(port, P, { Origin: 'https://shop-box-preview.example.com', Cookie: cookie })).status, 403, 'a preview\'s own page');
    assert.equal((await open(port, P, { Cookie: cookie })).status, 403, 'no Origin');
    // A preview's own cookie (the proxy's sign-in to a site) is not the owner's sign-in here.
    const pv = new Gate().cookie('p1', '127.0.0.1');
    assert.equal((await open(port, P, { Origin: origin, Cookie: `hoprig_pv=${pv}` })).status, 401, 'a preview\'s cookie');
    assert.ok([401, 403].includes((await open(port, P, { Origin: origin, Cookie: cookie, Authorization: 'Bearer some-gateway-key' })).status), 'another token (refused by whichever door takes it first)');
    // Another computer's token: only as the hub's relay of its own signed-in page, never for Tia.
    const { token } = createToken('hub');
    assert.equal((await open(port, P, { Authorization: `Bearer ${token}` })).status, 403, 'a token without the page mark');
    assert.equal((await open(port, P, { Authorization: `Bearer ${token}`, 'x-hoprig-owner-page': '1', 'x-hoprig-self': '1' })).status, 403, 'Tia\'s relay');
    assert.equal((await open(port, P, { Authorization: `Bearer hop_${'B'.repeat(43)}`, 'x-hoprig-owner-page': '1' })).status, 401, 'an unknown token');
    assert.equal((await open(port, '/api/preview/nope/screen', { Origin: origin, Cookie: cookie })).status, 404, 'no such device');
    assert.equal((await open(port, '/api/preview/a.b/screen', { Origin: origin, Cookie: cookie })).status, 404, 'not an id');
    const mine = await open(port, P, { Origin: origin, Cookie: cookie });
    assert.ok(mine.ws, 'the owner\'s page');
    mine.ws.close();
    const relayed = await open(port, P, { Authorization: `Bearer ${token}`, 'x-hoprig-owner-page': '1' });
    assert.ok(relayed.ws, 'the hub\'s relay of its page');
    relayed.ws.close();
  });
});

test('the framing: the state, the device\'s size, then the recorded stream\'s access units, a key unit first', async () => {
  await withDashboard(async ({ emu, origin, cookie, port }) => {
    emu.st.set('p1', READY);
    const s = await open(port, '/api/preview/p1/screen', { Origin: origin, Cookie: cookie });
    await until('all the units', () => units(s.got).length === STREAM.units.length);
    assert.deepEqual(s.got[0], { t: 'state', state: 'ready', width: 1080, height: 2400, since: 1, error: null });
    assert.deepEqual(s.got[1], { t: 'start', width: 1080, height: 2400 }, 'the device\'s pixels, before the first byte');
    const got = units(s.got);
    assert.deepEqual(got.map((u) => u[1] === FLAG_KEY), STREAM.units.map((u) => u.key));
    assert.deepEqual(got.map((u) => u.subarray(2)), STREAM.units.map((u) => u.bytes), 'the bytes as the device sent them');
    s.ws.close();
    await s.closed;
    await until('the stream ended with the viewer', () => emu.streams[0].destroyed);
  });
});

test('input is checked against the device and passed on exactly; a picture comes back as PNG', async () => {
  await withDashboard(async ({ emu, origin, cookie, port }) => {
    emu.st.set('p1', READY);
    const s = await open(port, '/api/preview/p1/screen', { Origin: origin, Cookie: cookie });
    await until('the start', () => json(s.got, 'start').length);
    const send = (m) => s.ws.send(JSON.stringify(m));
    send({ t: 'tap', x: 540, y: 1200 });
    send({ t: 'swipe', x1: 540, y1: 2000, x2: 540, y2: 400, ms: 300 });
    send({ t: 'swipe', x1: 100, y1: 100, x2: 100, y2: 100, ms: 700 });
    send({ t: 'key', key: 'back' });
    send({ t: 'text', text: 'नमस्ते' });
    send({ t: 'tap', x: 2300, y: 500 }); // the device turned: the same size the other way round
    send({ t: 'tap', x: 5000, y: 5 });
    send({ t: 'key', key: 'power' });
    send({ t: 'text', text: 'x'.repeat(201) });
    send({ t: 'shell', cmd: 'reboot' });
    s.ws.send(Buffer.from([1, 2, 3]));
    send({ t: 'shot' });
    await until('the picture', () => s.got.some((m) => Buffer.isBuffer(m) && m[0] === KIND.shot));
    await until('the refusals', () => json(s.got, 'bad').length === 5);
    assert.deepEqual(emu.inputs, [
      ['p1', { type: 'tap', x: 540, y: 1200 }],
      ['p1', { type: 'swipe', x1: 540, y1: 2000, x2: 540, y2: 400, ms: 300 }],
      ['p1', { type: 'swipe', x1: 100, y1: 100, x2: 100, y2: 100, ms: 700 }],
      ['p1', { type: 'key', key: 'back' }],
      ['p1', { type: 'text', text: 'नमस्ते' }],
      ['p1', { type: 'tap', x: 2300, y: 500 }],
    ]);
    assert.deepEqual(s.got.find((m) => Buffer.isBuffer(m) && m[0] === KIND.shot).subarray(1), PNG);
    s.ws.close();
  });
});

test('one viewer per device: a second is told busy until it takes over; then the first is told and closed', async () => {
  await withDashboard(async ({ emu, origin, cookie, port }) => {
    emu.st.set('p1', READY);
    const H = { Origin: origin, Cookie: cookie };
    const first = await open(port, '/api/preview/p1/screen', H);
    await until('the first streams', () => units(first.got).length);
    const second = await open(port, '/api/preview/p1/screen', H);
    assert.equal(await second.closed, CLOSE.busy);
    assert.deepEqual(second.got, [{ t: 'busy' }]);
    assert.equal(emu.streams.length, 1, 'no stream for the one that was told busy');
    const third = await open(port, '/api/preview/p1/screen?take=1', H);
    assert.equal(await first.closed, CLOSE.taken);
    assert.deepEqual(first.got.at(-1), { t: 'taken' });
    await until('the one who took over streams', () => units(third.got).length === STREAM.units.length);
    assert.ok(emu.streams[0].destroyed, 'the first stream ended');
    third.ws.close();
  });
});

test('a hidden page pauses the stream; shown again it gets a fresh one, a key unit first', async () => {
  await withDashboard(async ({ emu, origin, cookie, port }) => {
    emu.st.set('p1', READY);
    const s = await open(port, '/api/preview/p1/screen', { Origin: origin, Cookie: cookie });
    await until('streams', () => units(s.got).length === STREAM.units.length);
    s.ws.send(JSON.stringify({ t: 'pause' }));
    await until('paused', () => emu.streams[0].destroyed);
    await new Promise((r) => setTimeout(r, 150)); // several looks at the state: no new stream while paused
    assert.equal(emu.streams.length, 1);
    s.ws.send(JSON.stringify({ t: 'play' }));
    await until('a fresh stream', () => units(s.got).length === 2 * STREAM.units.length);
    assert.equal(emu.streams.length, 2);
    assert.equal(json(s.got, 'start').length, 2);
    assert.equal(units(s.got)[STREAM.units.length][1], FLAG_KEY);
    s.ws.close();
  });
});

test('a browser without a decoder asks for no video; the state while the device starts, fails and stops', async () => {
  await withDashboard(async ({ app, emu, origin, cookie, port }) => {
    const feature = app.features.find((f) => f.name === 'preview-screen');
    emu.st.set('p1', { state: 'starting', since: 5 });
    assert.deepEqual(feature.screen('p1'), { state: 'starting', width: null, height: null, since: 5, error: null }, 'for GET /api/preview');
    assert.equal(feature.screen('nope'), null, 'a website\'s preview has no screen');
    const s = await open(port, '/api/preview/p1/screen?video=0', { Origin: origin, Cookie: cookie });
    await until('starting', () => json(s.got, 'state').length);
    assert.equal(json(s.got, 'state')[0].state, 'starting');
    s.ws.send(JSON.stringify({ t: 'tap', x: 1, y: 1 }));
    await until('refused before ready', () => json(s.got, 'bad').length);
    emu.st.set('p1', READY);
    await until('ready', () => json(s.got, 'state').length === 2);
    s.ws.send(JSON.stringify({ t: 'shot' }));
    await until('the picture way', () => s.got.some((m) => Buffer.isBuffer(m) && m[0] === KIND.shot));
    assert.equal(emu.streams.length, 0, 'no video was read');
    assert.equal(units(s.got).length, 0);
    emu.st.set('p1', { state: 'failed', since: 9, error: 'no space left on the device' });
    await until('failed', () => json(s.got, 'state').length === 3);
    assert.deepEqual(json(s.got, 'state')[2], { t: 'state', state: 'failed', width: null, height: null, since: 9, error: 'no space left on the device' });
    emu.st.delete('p1');
    assert.equal(await s.closed, CLOSE.off);
    assert.equal(json(s.got, 'state').at(-1).state, 'off');
  });
});

test('through the hub: /m/<computer>/api/preview/<id>/screen is relayed with the computer\'s token and the page\'s mark', async () => {
  await withDashboard(async ({ emu, origin, cookie, port }) => {
    emu.st.set('p1', READY);
    // The hub and the computer are the same dashboard here: the relay goes out with a token of its own and comes back.
    const { token, id } = createToken('hub', { hub: true });
    putMachine({ name: 'box2', via: 'url', url: origin, token, tokenId: id });
    assert.equal((await open(port, '/m/box2/api/preview/p1/screen', { Origin: origin })).status, 401, 'the hub needs his sign-in');
    assert.equal((await open(port, '/m/box2/api/preview/p1/screen', { Origin: 'http://evil.example', Cookie: cookie })).status, 403);
    assert.equal((await open(port, '/m/box2/api/preview/p1/other', { Origin: origin, Cookie: cookie })).status, 404, 'only the screen and the terminal are relayed as sockets');
    const s = await open(port, '/m/box2/api/preview/p1/screen', { Origin: origin, Cookie: cookie });
    assert.ok(s.ws, 'relayed');
    await until('the stream through the relay', () => units(s.got).length === STREAM.units.length);
    s.ws.send(JSON.stringify({ t: 'key', key: 'home' }));
    await until('the key', () => emu.inputs.length);
    assert.deepEqual(emu.inputs, [['p1', { type: 'key', key: 'home' }]]);
    s.ws.close();
  });
});

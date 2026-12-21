// The iPhone simulator's screen in a real dashboard (src/server/server.mjs, src/preview/screenfeature.mjs with
// src/ios/simulator.mjs bothDevices): the socket of a preview's id with -ios reaches the simulator, pictures and no
// video, taps in points through idb, the Home key; and the same through the hub's relay, as a linked Mac's dashboard
// is reached. The simulator runs on a made-up Mac (fakemac.mjs): nothing real starts.
import assert from 'node:assert/strict';
import test from 'node:test';
import WebSocket from 'ws';
import { sandbox } from '../server/helpers.mjs';
import { SCREEN, UDID, fakeMac } from './fakemac.mjs';

const box = sandbox('ios-screen');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { makeSimulator, IOS_ID } = await import('../../src/ios/simulator.mjs');
const { KIND } = await import('../../src/preview/screenwire.mjs');

const backend = { list: async () => [], capture: async () => '' };
const ID = 'a1b2c3d4e5f6';

function open(port, path, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
    const got = [];
    ws.on('message', (d, binary) => got.push(binary ? Buffer.from(d) : JSON.parse(d.toString())));
    ws.on('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
    ws.on('error', () => {});
    ws.on('open', () => resolve({ ws, got }));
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
const json = (got, t) => got.filter((m) => !Buffer.isBuffer(m) && m.t === t);

test('the -ios screen is the simulator\'s: pictures, taps through idb, Home; also through the hub\'s relay', async () => {
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const m = fakeMac();
  const sim = makeSimulator({ mac: m.mac });
  const app = createServer({ backend, watch: false, preview: { simulator: sim }, previewScreen: { stateMs: 40 } });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  try {
    const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'right-password' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const feature = app.features.find((f) => f.name === 'preview-screen');
    assert.equal(feature.screen(IOS_ID(ID)), null, 'nothing before it starts');
    await sim.start(ID);
    await sim.booting();
    assert.deepEqual(feature.screen(IOS_ID(ID)), { state: 'ready', width: 402, height: 874, since: feature.screen(IOS_ID(ID)).since, error: null });
    assert.equal(feature.screen(ID), null, 'the preview\'s own id is the Android emulator\'s, which does not run');

    const s = await open(port, `/api/preview/${IOS_ID(ID)}/screen?video=0`, { Origin: origin, Cookie: cookie });
    assert.ok(s.ws, JSON.stringify(s));
    await until('ready', () => json(s.got, 'state').some((x) => x.state === 'ready'));
    s.ws.send(JSON.stringify({ t: 'shot' }));
    await until('a picture', () => s.got.some((x) => Buffer.isBuffer(x) && x[0] === KIND.shot));
    const shot = s.got.find((x) => Buffer.isBuffer(x) && x[0] === KIND.shot);
    assert.ok(shot.subarray(shot.length - SCREEN.length).equals(SCREEN), 'the simulator\'s PNG');
    s.ws.send(JSON.stringify({ t: 'tap', x: 200, y: 400 }));
    s.ws.send(JSON.stringify({ t: 'key', key: 'home' }));
    await until('the tap and the key', () => m.lines().filter((l) => l.startsWith('idb ui ')).length === 2);
    assert.deepEqual(m.lines().filter((l) => l.startsWith('idb ui ')), [`idb ui tap --udid ${UDID} 200 400`, `idb ui button HOME --udid ${UDID}`]);
    s.ws.send(JSON.stringify({ t: 'tap', x: 900, y: 400 }));
    await until('outside the screen', () => json(s.got, 'bad').length);
    assert.match(json(s.got, 'bad')[0].why, /outside the screen/, 'checked against its size in points');
    s.ws.close();

    // A linked Mac's dashboard is reached the same way: the hub relays the socket with the computer's token.
    const { token, id } = createToken('hub', { hub: true });
    putMachine({ name: 'macbook', via: 'url', url: origin, token, tokenId: id });
    const r = await open(port, `/m/macbook/api/preview/${IOS_ID(ID)}/screen?video=0`, { Origin: origin, Cookie: cookie });
    assert.ok(r.ws, 'relayed');
    await until('ready through the relay', () => json(r.got, 'state').some((x) => x.state === 'ready'));
    r.ws.send(JSON.stringify({ t: 'text', text: 'hello' }));
    await until('the text', () => m.lines().includes(`idb ui text --udid ${UDID} hello`));
    r.ws.close();
  } finally {
    await app.close();
  }
  assert.ok(m.lines().includes(`xcrun simctl shutdown ${UDID}`), 'the simulator goes with the dashboard');
});

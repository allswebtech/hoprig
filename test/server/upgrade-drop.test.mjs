// A WebSocket upgrade whose client drops with a reset (a phone that loses the network while its terminal connects, a
// tab closed at that moment, or anyone who sends an upgrade and resets). Node takes its own error listener off a socket
// it hands over for an upgrade; without one of the server's own, the reset of that socket was an uncaught error, and the
// dashboard has no handler for those: it ended. A stand-in terminal backend holds the session lookup until the client
// has gone: no shell runs.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('upgradedrop');
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
saveConfig({ server: { passwordHash: await hashPassword('right-password') } });

// The next list() waits for `release`, after it says it was called: the lookup of the session the socket asks for.
let hold = null;
const backend = {
  kind: 'pty',
  capabilities: {},
  list: async () => {
    if (hold) {
      const h = hold;
      hold = null;
      h.called();
      await h.release;
    }
    return [];
  },
  create: async ({ name }) => ({ name, id: 'pty-made-up-1' }),
  sendText: async () => {},
  sendKey: async () => {},
  capture: async () => '',
  kill: async () => {},
  attach: () => ({ onData: () => {}, onExit: () => {}, write: () => {}, resize: () => {}, pause: () => {}, resume: () => {}, close: () => {} }),
};
const app = createServer({ backend, watch: false });
const { port } = await app.listen(0, '127.0.0.1');
const origin = `http://127.0.0.1:${port}`;
// What would end a dashboard: an error nobody listens for. The runner catches it too; this names it in the test.
const uncaught = [];
const note = (e) => uncaught.push(e);
process.on('uncaughtException', note);
test.after(async () => {
  process.off('uncaughtException', note);
  await app.close();
  box.cleanup();
});
const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'right-password' }) });
const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** A raw client that asks for a terminal socket: { client, answer } (answer: the first bytes the server sends). */
async function upgradeRequest(headers) {
  const client = net.connect(port, '127.0.0.1');
  client.on('error', () => {});
  await new Promise((r) => client.once('connect', r));
  const answer = new Promise((r) => client.once('data', (d) => r(d.toString('latin1'))));
  client.write([
    'GET /ws/term?name=gone&cols=80&rows=24 HTTP/1.1',
    `Host: 127.0.0.1:${port}`,
    ...headers,
    'Connection: Upgrade',
    'Upgrade: websocket',
    'Sec-WebSocket-Version: 13',
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    '', '',
  ].join('\r\n'));
  return { client, answer };
}

const stillUp = async (why) => {
  await nap(300);
  assert.deepEqual(uncaught.map((e) => e.code || e.message), [], `${why}: an uncaught error would end the dashboard`);
  assert.equal((await fetch(`${origin}/healthz`)).status, 200, 'the dashboard still answers');
};

test('a signed-in client that drops while its terminal socket is being opened leaves the dashboard running', async () => {
  assert.equal(login.status, 200);
  let called;
  let release;
  const lookedUp = new Promise((r) => (called = r));
  hold = { called, release: new Promise((r) => (release = r)) };
  const { client } = await upgradeRequest([`Origin: ${origin}`, `Cookie: ${cookie}`]);
  await lookedUp; // the server is past the login and the Origin, looking the session up
  client.resetAndDestroy(); // the connection ends with a reset, as a lost network does
  await nap(200);
  release(); // the lookup ends; the server answers on a socket that is gone
  await stillUp('a reset while the session was looked up');
});

test('a client with no sign-in that resets after its refusal leaves the dashboard running', async () => {
  const { client, answer } = await upgradeRequest([`Origin: ${origin}`]);
  assert.match(await answer, /^HTTP\/1\.1 401 /);
  client.resetAndDestroy();
  await stillUp('a reset after the 401');
});

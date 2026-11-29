// The port of a preview (src/preview/port.mjs): a free one from the system, the one a program prints, and what holds a port.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { freePort, ownerOfPort, parseLsof, parseSs, portFromOutput, waitAnswer } from '../../src/preview/port.mjs';

test('a free port is one nobody listens on, and two asks give two ports', async () => {
  const a = await freePort();
  const b = await freePort([a]);
  assert.ok(a > 1023 && a < 65536);
  assert.notEqual(a, b);
  await new Promise((res, rej) => {
    const s = net.createServer().once('error', rej).listen(a, '127.0.0.1', () => s.close(res));
  });
});

test('the port a program prints is the first local address in its output', () => {
  assert.equal(portFromOutput('  VITE ready\n  Local: http://localhost:5173/\n  Network: use --host'), 5173);
  assert.equal(portFromOutput('Listening on http://127.0.0.1:3000'), 3000);
  assert.equal(portFromOutput('server at http://0.0.0.0:8080/x'), 8080);
  assert.equal(portFromOutput('url http://[::1]:4321/'), 4321);
  assert.equal(portFromOutput('\u001b[32mhttp://localhost:\u001b[1m5174\u001b[22m/\u001b[0m'), 5174, 'colour codes are no part of it');
  assert.equal(portFromOutput('see https://example.com:8443/docs'), null, 'another host is not the program');
  assert.equal(portFromOutput('http://localhost/ with no port'), null);
  assert.equal(portFromOutput('http://localhost:99999/'), null);
});

test('ss output names the program and its pid', () => {
  const out = 'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=4123,fd=19))\n';
  assert.deepEqual(parseSs(out), { name: 'node', pid: 4123 });
  assert.deepEqual(parseSs('LISTEN 0 511 127.0.0.1:3000 0.0.0.0:*\n'), { name: null, pid: null }, 'a port of another user shows no name');
  assert.equal(parseSs(''), null);
});

test('lsof output names the program and its pid', () => {
  assert.deepEqual(parseLsof('p4123\ncnode\n'), { name: 'node', pid: 4123 });
  assert.equal(parseLsof(''), null);
});

test('who holds a port is asked of the system with an array of words, and a refusal is no answer', async () => {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, args]);
    return 'LISTEN 0 1 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=77,fd=3))\n';
  };
  const o = await ownerOfPort(3000, { run, platform: 'linux', uid: () => 1000, uidOf: () => 1000 });
  assert.deepEqual(o, { name: 'node', pid: 77, mine: true });
  assert.deepEqual(calls[0], ['ss', ['-H', '-ltnp', 'sport', '=', ':3000']]);
  const other = await ownerOfPort(3000, { run, platform: 'linux', uid: () => 1000, uidOf: () => 0 });
  assert.equal(other.mine, false, 'a program of another user is never offered to be stopped');
  assert.equal(await ownerOfPort(3000, { run: async () => { throw new Error('no ss'); }, platform: 'linux' }), null);
});

test('an answer is waited for: any HTTP status is an answer, nothing within the time is not', async () => {
  const http = await import('node:http');
  const s = http.createServer((q, r) => r.writeHead(404).end('no'));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  assert.equal(await waitAnswer(port, { seconds: 5, every: 20 }), true);
  await new Promise((r) => s.close(r));
  assert.equal(await waitAnswer(port, { seconds: 0.3, every: 50 }), false);
});

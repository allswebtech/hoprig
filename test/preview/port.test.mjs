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

test('a Flutter web build is ready only when its built script lists the app: not while it lists none, not an HTML page', async () => {
  const { flutterBuilt, flutterServed } = await import('../../src/preview/port.mjs');
  const js = 'application/javascript';
  const answersOf = (map) => async (_port, p) => map[p] ?? null;
  // what flutter run -d web-server answers while it builds (read on a real one): 200, an empty module list
  assert.equal(await flutterBuilt(1, { get: answersOf({ '/main_module.bootstrap.js': { status: 200, type: js, body: 'var scripts = [];\n' } }) }), false);
  assert.equal(await flutterBuilt(1, { get: answersOf({ '/main_module.bootstrap.js': { status: 200, type: js, body: 'var scripts = [\n {\n  "src": "web_entrypoint.dart.lib.js"' } }) }), true);
  // a build with no such file (release): its index answers for it as HTML; main.dart.js as JavaScript is the proof
  const html = { status: 200, type: 'text/html', body: '<!DOCTYPE html>' };
  assert.equal(await flutterBuilt(1, { get: answersOf({ '/main_module.bootstrap.js': html, '/main.dart.js': { status: 200, type: 'text/javascript', body: '(function(){})()' } }) }), true);
  assert.equal(await flutterBuilt(1, { get: answersOf({ '/main_module.bootstrap.js': html, '/main.dart.js': html }) }), false);
  assert.equal(await flutterBuilt(1, { get: answersOf({}) }), false, 'no answer (a wait that timed out, or an error): not built');
  assert.equal(await flutterBuilt(1, { get: answersOf({ '/main_module.bootstrap.js': { status: 500, type: js, body: 'x' }, '/main.dart.js': { status: 404, type: 'text/plain', body: '' } }) }), false);
  // the tool's own line, as it prints it when the build is done (colours as a terminal shows them)
  assert.equal(flutterServed('Launching lib/main.dart on Web Server in debug mode...\nWaiting for connection from debug service on Web Server...'), false);
  assert.equal(flutterServed('\u001b[1mlib/main.dart is being served at http://127.0.0.1:47811\u001b[22m'), true);
});

test('each kind says how its readiness is known: only a Flutter app waits for more than its port', async () => {
  const { readyRule, FLUTTER_READY_SECONDS } = await import('../../src/preview/adapter.mjs');
  assert.deepEqual(readyRule('flutter'), { how: 'flutter', seconds: FLUTTER_READY_SECONDS });
  for (const k of ['next', 'nuxt', 'astro', 'angular', 'gatsby', 'react-scripts', 'vite', 'laravel', 'django', 'script', 'custom', null]) assert.deepEqual(readyRule(k), { how: 'port', seconds: null }, String(k));
});

test('endGroup ends what is left in a build\'s process group, and never the dashboard\'s own group', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { endGroup } = await import('../../src/preview/runner.mjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pgid-'));
  try {
    const file = path.join(d, 'x.pgid');
    const sent = [];
    let alive = true;
    const kill = (pid, sig) => {
      sent.push([pid, sig]);
      if (sig === 0 && !alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      if (sig === 'SIGTERM') alive = false;
    };
    fs.writeFileSync(file, '  4242\n');
    assert.equal(await endGroup(file, { kill, own: () => 1000, platform: 'linux' }), true);
    assert.deepEqual(sent.filter(([, s]) => s !== 0), [[-4242, 'SIGTERM']]);
    assert.equal(fs.existsSync(file), false, 'used once');
    for (const g of ['1000', '1', '0', 'x']) {
      sent.length = 0;
      fs.writeFileSync(file, g);
      assert.equal(await endGroup(file, { kill, own: () => 1000, platform: 'linux' }), true);
      assert.deepEqual(sent, [], `group ${g} is never signalled`);
    }
    assert.equal(await endGroup(path.join(d, 'none'), { kill }), true, 'no file: the wrapper never ran');
    // one that does not go on TERM gets KILL
    sent.length = 0;
    fs.writeFileSync(file, '777');
    const stubborn = (pid, sig) => { sent.push(sig); if (sig === 'SIGKILL') stubborn.dead = true; if (sig === 0 && stubborn.dead) throw Object.assign(new Error('gone'), { code: 'ESRCH' }); };
    assert.equal(await endGroup(file, { kill: stubborn, own: () => 1, ms: 300, platform: 'linux' }), true);
    assert.ok(sent.includes('SIGTERM') && sent.includes('SIGKILL'));
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

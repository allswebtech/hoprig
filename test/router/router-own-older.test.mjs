// Whose router it is, against a router of an older Hoprig (up to 0.4.31: its /__router names no state folder, so the
// folder it serves is read from its environment, Linux /proc). The same folder by another spelling is still this
// Hoprig's (replaced when idle); another folder that is there is left; another folder that is gone is replaced, also once
// the older router's own 2 s flush has made that folder again with only router-sessions.json in it (12 Dec 2026: "gone"
// is told by the folder's key file, never by the folder). And a folder deleted under this checkout's router while a
// request is in flight: that answer ends whole, nothing says "not found", the router ends.
// Stand-ins: folders, port and provider of this test's own; the older router is a small script that answers as one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { sealed } from '../seal.mjs';

const linux = process.platform === 'linux';
const skip = !linux && 'the folder of an older router is read from /proc';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-older-'));
const A = { config: path.join(tmp, 'a', 'config'), state: path.join(tmp, 'a', 'state') };
const use = (f) => {
  process.env.HOPRIG_CONFIG_DIR = f.config;
  process.env.HOPRIG_STATE_DIR = f.state;
};
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = async () => {
  const s = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
};
const port = await freePort();
fs.mkdirSync(A.config, { recursive: true });
fs.writeFileSync(path.join(A.config, 'config.json'), JSON.stringify({ router: { port } }));
use(A);
const R = await import('../../src/router.mjs');
const P = await import('../../src/profiles.mjs');
const S = await import('../../src/autoswitch.mjs');
const { routerLine } = await import('../../src/setup/doctor.mjs');
const { routerAddress } = await import('../../src/routerstate.mjs');
const { portListener } = await import('../../src/procid.mjs');
const keyA = routerAddress().key;

// An older router: answers /__router without a state folder, closes on /__router/close (as 0.4.5 to 0.4.31 do).
const OLD = path.join(tmp, 'old-router.mjs');
fs.writeFileSync(OLD, [
  "import http from 'node:http';",
  'const [port, key, version] = process.argv.slice(2);',
  'let inflight = 0;',
  'const s = http.createServer((req, res) => {',
  "  inflight++; res.on('close', () => { inflight--; });",
  "  if (req.url === '/' + key + '/__router') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, version, pid: process.pid, since: Date.now(), inflight })); }",
  "  if (req.method === 'POST' && req.url === '/' + key + '/__router/close') { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end('{\"ok\":true}'); s.close(() => process.exit(0)); s.closeIdleConnections(); return; }",
  "  res.writeHead(404, { 'content-type': 'application/json' }); res.end('{\"type\":\"error\",\"error\":{\"type\":\"not_found_error\",\"message\":\"not found\"}}');",
  '});',
  "s.listen(Number(port), '127.0.0.1', () => process.stdout.write('up\\n'));",
  '',
].join('\n'));
const kids = new Set();
async function oldRouter(env, key = keyA) {
  await freeThePort();
  const c = spawn(process.execPath, [OLD, String(port), key, '0.4.27'], { env: sealed({ PATH: process.env.PATH, ...env }), stdio: ['ignore', 'pipe', 'inherit'] });
  kids.add(c);
  await new Promise((r, j) => {
    c.stdout.once('data', r);
    c.once('exit', (code) => j(new Error(`the stand-in ended at once (${code})`)));
  });
  return c;
}
const exited = (c, ms = 8000) => new Promise((r) => {
  if (c.exitCode !== null || c.signalCode) return r(true);
  const t = setTimeout(() => r(false), ms);
  c.once('exit', () => {
    clearTimeout(t);
    r(true);
  });
});
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
// Only what listens on this test's own port is ended.
async function freeThePort() {
  if (!linux) return;
  for (let i = 0; i < 20; i++) {
    const l = portListener(port);
    if (!l) return;
    try {
      process.kill(l.pid, 'SIGTERM');
    } catch { /* gone */ }
    for (let t = 0; t < 50 && alive(l.pid); t++) await sleep(100);
  }
}
afterEach(async () => {
  for (const c of kids) c.kill('SIGTERM');
  await freeThePort();
});
test.after(async () => {
  for (const c of kids) c.kill('SIGTERM');
  await freeThePort();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function replacedBy(asker, c) {
  use(asker);
  const said = [];
  const url = await R.ensureRouter({ version: '99.0.0', say: (w) => said.push(w) });
  assert.ok(await exited(c), `the older router was asked to close (${said.join(' | ')})`);
  const u = await (await fetch(`${url}/__router`)).json();
  assert.notEqual(u.pid, c.pid, 'a router of this checkout runs now');
  await freeThePort();
}

test('an older router of the SAME folder (HOPRIG_STATE_DIR) is still replaced when idle', { skip, timeout: 40000 }, async () => {
  await replacedBy(A, await oldRouter({ HOME: path.join(tmp, 'h1'), HOPRIG_STATE_DIR: A.state }));
});

test('an older router of the same folder through a link (both ways) and with a trailing slash is still replaced when idle', { skip, timeout: 40000 }, async () => {
  const link = path.join(tmp, 'link-state');
  fs.symlinkSync(A.state, link);
  await replacedBy(A, await oldRouter({ HOME: path.join(tmp, 'h2'), HOPRIG_STATE_DIR: link }));
  await replacedBy({ config: A.config, state: link }, await oldRouter({ HOME: path.join(tmp, 'h2'), HOPRIG_STATE_DIR: A.state }));
  await replacedBy(A, await oldRouter({ HOME: path.join(tmp, 'h2'), HOPRIG_STATE_DIR: `${A.state}/` }));
});

test('an older router of the same folder by the HOME rule (no HOPRIG_STATE_DIR in its environment), asker by HOPRIG_STATE_DIR', { skip, timeout: 40000 }, async () => {
  const H = path.join(tmp, 'h3');
  const st = path.join(H, '.local', 'state', 'hoprig');
  fs.mkdirSync(st, { recursive: true });
  use({ config: A.config, state: st });
  const key = routerAddress().key;
  await replacedBy({ config: A.config, state: st }, await oldRouter({ HOME: H }, key));
});

test('an older router of ANOTHER folder that is there (a copy: the same key): left, the start fails in plain words', { skip, timeout: 40000 }, async () => {
  const C = path.join(tmp, 'c6', 'state');
  fs.cpSync(A.state, C, { recursive: true });
  const c = await oldRouter({ HOME: path.join(tmp, 'h6'), HOPRIG_STATE_DIR: C });
  use(A);
  await assert.rejects(R.ensureRouter({ version: '99.0.0', say: () => {} }), /another Hoprig state folder/);
  assert.equal(alive(c.pid), true, 'left as it is');
  const line = routerLine(await R.routerNow(), '99.0.0');
  assert.equal(line.repair, null, 'the doctor offers no fix for it');
  c.kill('SIGTERM');
  await exited(c);
});

test('an older router of another folder that is gone (deleted, not made again): replaced when idle', { skip, timeout: 40000 }, async () => {
  const C = path.join(tmp, 'c5', 'state');
  fs.cpSync(A.state, C, { recursive: true });
  const c = await oldRouter({ HOME: path.join(tmp, 'h5'), HOPRIG_STATE_DIR: C });
  fs.rmSync(path.join(tmp, 'c5'), { recursive: true, force: true });
  await replacedBy(A, c);
});

test('an older router of another folder that is gone, and made again by its own 2 s flush (router-sessions.json only, no key): the doctor says so and offers the fix, and it is replaced when idle', { skip, timeout: 40000 }, async () => {
  const C = path.join(tmp, 'c4', 'state');
  fs.cpSync(A.state, C, { recursive: true });
  const c = await oldRouter({ HOME: path.join(tmp, 'h4'), HOPRIG_STATE_DIR: C });
  fs.rmSync(path.join(tmp, 'c4'), { recursive: true, force: true });
  fs.mkdirSync(C, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(C, 'router-sessions.json'), '{}\n');
  try {
    use(A);
    const now = await R.routerNow();
    assert.deepEqual(now.other, { state: C, gone: true });
    const line = routerLine(now, '99.0.0');
    assert.equal(line.repair, undefined, 'the router fix is offered (the doctor gives the line its repair)');
    assert.match(line.detail, /another Hoprig state folder, which is gone .*replaced at the next session when idle/);
    await replacedBy(A, c);
  } finally {
    c.kill('SIGTERM');
    await exited(c);
  }
});

test('the folder deleted under a running router while a request is in flight: that answer ends whole, no "not found", the router ends', { skip, timeout: 40000 }, async () => {
  let hold = true;
  const held = [];
  const provider = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const answer = () => res.writeHead(200, { 'content-type': 'application/json' }).end('{"type":"message","content":[]}');
      if (hold) held.push(answer);
      else answer();
    });
  });
  const providerPort = await new Promise((r) => provider.listen(0, '127.0.0.1', () => r(provider.address().port)));
  try {
    use(A);
    P.writeProfile('plana', { label: 'Plan A', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${providerPort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-a' } });
    S.setAutoSwitch({ enabled: true, order: ['plana'], mode: 'order' });
    const url = await R.ensureRouter({ say: () => {} });
    const { pid } = await (await fetch(`${url}/__router`)).json();
    const body = JSON.stringify({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'hi' }] });
    const ask = () => fetch(`${url}/as/plana/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    // The request in flight on a connection of its own that closes after its answer (agent: false), as a client that
    // keeps no idle socket: the router's end then waits only for that answer.
    const first = new Promise((resolve, reject) => {
      const u = new URL(`${url}/as/plana/v1/messages`);
      const rq = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', agent: false, headers: { 'content-type': 'application/json' } }, (rs) => {
        let text = '';
        rs.on('data', (d) => (text += d));
        rs.on('end', () => resolve({ status: rs.statusCode, text }));
      });
      rq.on('error', reject);
      rq.end(body);
    });
    for (let i = 0; i < 100 && !held.length; i++) await sleep(50);
    assert.equal(held.length, 1, 'the request is at the provider');
    fs.rmSync(A.state, { recursive: true, force: true });
    await sleep(2600);
    const l = portListener(port);
    assert.ok(!l || l.pid !== pid, `the port is let go at once while the answer is still in flight (${JSON.stringify(l && { pid: l.pid })})`);
    const second = await ask().then(async (r) => ({ status: r.status, text: await r.text() }), (e) => ({ refused: String(e.cause?.code || e.message) }));
    assert.ok(second.refused || (second.status === 503 && /is gone/.test(second.text)), `after the folder went: refused, or the true words (${JSON.stringify(second)})`);
    assert.doesNotMatch(second.text || '', /not found|no providers in its order/);
    hold = false;
    held.splice(0).forEach((f) => f());
    const r = await first;
    assert.equal(r.status, 200, 'the answer in flight was not cut');
    assert.match(r.text, /"type":"message"/);
    for (let t = 0; t < 80 && alive(pid); t++) await sleep(100);
    assert.equal(alive(pid), false, 'the router ended');
  } finally {
    hold = false;
    held.splice(0).forEach((f) => f());
    provider.close();
    provider.closeAllConnections();
  }
});

// Whose router it is (10 Dec 2026): a doctor run under copies of the HOME, config and state folders replaced the
// computer's live router, the new one served the copies, and once they were deleted every chat's request was answered
// "not found" for 21 minutes. Only the Hoprig whose state folder a router serves replaces it, a request in flight holds a
// replacement off, and a router whose folder is gone says so and ends, so the next look starts a right one at once.
// Stand-ins: two state folders of the test's own (A, and B made as a copy of A: the same key and port, as the
// rehearsal's copies were) and one port of the test's own; the routers are this checkout's, started by ensureRouter as a
// session starts them, and a provider that holds its answer until the test lets it go.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-router-own-'));
const folders = (n) => ({ config: path.join(tmp, n, 'config'), state: path.join(tmp, n, 'state') });
const A = folders('a');
const B = folders('b');
const use = (f) => {
  process.env.HOPRIG_CONFIG_DIR = f.config;
  process.env.HOPRIG_STATE_DIR = f.state;
};
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;

const freePort = async () => {
  const s = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
};
const port = await freePort();

// The provider: answers at once, or holds each answer until `free()` while `hold` is on.
let hold = false;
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
const free = () => held.splice(0).forEach((f) => f());

use(A);
fs.mkdirSync(A.config, { recursive: true });
fs.writeFileSync(path.join(A.config, 'config.json'), JSON.stringify({ router: { port } }));
const R = await import('../../src/router.mjs');
const P = await import('../../src/profiles.mjs');
const S = await import('../../src/autoswitch.mjs');
const { routerLine } = await import('../../src/setup/doctor.mjs');
const { portListener } = await import('../../src/procid.mjs');
const { routerAddress } = await import('../../src/routerstate.mjs');
// A folder as the router names it: its real path while it is there (the same rule as src/ownstate.mjs folderKey).
const folderKey = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
P.writeProfile('plana', { label: 'Plan A', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${providerPort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-a' } });
S.setAutoSwitch({ enabled: true, order: ['plana'], mode: 'order' });

const linux = process.platform === 'linux';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const up = async (url) => (await fetch(`${url}/__router`)).json();
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function gone(pid, ms = 8000) {
  for (let t = 0; t < ms && alive(pid); t += 100) await sleep(100);
  return !alive(pid);
}
const started = new Set();
async function startIn(f, opts = {}) {
  use(f);
  const url = await R.ensureRouter({ say: () => {}, ...opts });
  const u = await up(url);
  started.add(u.pid);
  return { url, ...u };
}
const ask = (url) => fetch(`${url}/as/plana/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'hi' }] }) });

test.after(async () => {
  free();
  for (const pid of started) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch { /* gone */ }
  }
  const l = portListener(port);
  if (l && l.argv.at(-1) === 'router' && path.basename(l.argv.at(-2) || '') === 'hoprig.mjs') {
    try {
      process.kill(l.pid, 'SIGTERM');
    } catch { /* gone */ }
  }
  provider.close();
  provider.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the router names the state folder it serves', async () => {
  const a = await startIn(A);
  assert.equal(a.state, folderKey(A.state));
  assert.equal(a.version, R.diskVersion());
});

test('a request in flight holds the replacement off; it is answered in full, and the router is replaced once it is idle', async () => {
  use(A);
  const before = await up(routerAddress().url);
  hold = true;
  const answer = ask(routerAddress().url);
  for (let i = 0; i < 100 && !held.length; i++) await sleep(50);
  assert.ok(held.length >= 1, 'the request is at the provider');
  assert.equal(await R.ensureRouter({ version: '99.0.0', say: () => {} }), routerAddress().url);
  assert.equal((await up(routerAddress().url)).pid, before.pid, 'not replaced while the request is in flight');
  hold = false;
  free();
  const r = await answer;
  assert.equal(r.status, 200);
  assert.match(await r.text(), /"type":"message"/);
  const next = await startIn(A, { version: '99.0.0' });
  assert.notEqual(next.pid, before.pid, 'replaced once idle');
  assert.ok(await gone(before.pid), 'the one before ended');
});

test('a newer Hoprig under a copy of the folders leaves the router it did not start, and its doctor names it plainly', async () => {
  use(A);
  const before = await up((await startIn(A)).url);
  fs.cpSync(path.join(tmp, 'a'), path.join(tmp, 'b'), { recursive: true }); // the same key and port
  use(B);
  const said = [];
  await assert.rejects(R.ensureRouter({ version: '99.0.0', say: (w) => said.push(w) }), /held by the router of another Hoprig state folder/);
  assert.ok(said.join('\n').includes(`another Hoprig state folder (${folderKey(A.state)}, pid ${before.pid})`), said.join('\n'));
  use(A);
  const after = await up(routerAddress().url);
  assert.equal(after.pid, before.pid, 'the router of A still runs: not replaced');
  use(B);
  const now = await R.routerNow();
  assert.deepEqual(now.other, { state: folderKey(A.state), gone: false });
  const line = routerLine(now, '99.0.0');
  assert.equal(line.status, 'warn');
  assert.equal(line.repair, null, 'no fix is offered for another Hoprig\'s router');
  assert.match(line.detail, /serves another Hoprig state folder .* it is left alone/);
});

test('a Hoprig with another key (another state folder) does not end that router by its pid either', { skip: !linux && 'the listener is read from /proc' }, async () => {
  use(A);
  const before = await up(routerAddress().url);
  use(B);
  fs.writeFileSync(path.join(B.state, 'router-key.json'), JSON.stringify({ key: 'b'.repeat(48) }));
  await assert.rejects(R.ensureRouter({ say: () => {} }), /held by the router of another Hoprig state folder/);
  assert.equal(alive(before.pid), true, 'not ended');
  use(A);
  assert.equal((await up(routerAddress().url)).pid, before.pid);
});

test('a router whose state folder is deleted ends by itself, and the next look of another folder starts its own at once', async () => {
  use(A);
  const before = await up(routerAddress().url);
  fs.rmSync(A.state, { recursive: true, force: true });
  assert.ok(await gone(before.pid), 'it ended without being asked');
  const b = await startIn(B);
  assert.notEqual(b.pid, before.pid);
  assert.equal(b.state, folderKey(B.state), 'the router on the port now serves B');
  const r = await ask(b.url);
  assert.equal(r.status, 200, 'requests are served again');
});

test('asked while its folder is gone, a router answers that, true, and ends', async () => {
  for (const first of ['__router', 'as/plana/v1/messages']) {
    const key = 'g'.repeat(48);
    const server = R.createRouter({ key, version: '0.4.31', state: A.state, gone: () => true });
    const p = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
    const closed = new Promise((r) => server.on('close', r));
    const res = await fetch(`http://127.0.0.1:${p}/${key}/${first}`, { method: first === '__router' ? 'GET' : 'POST', body: first === '__router' ? undefined : '{}' });
    const body = await res.json();
    if (first === '__router') {
      assert.equal(res.status, 200);
      assert.equal(body.gone, true);
      assert.equal(body.state, folderKey(A.state));
    } else {
      assert.equal(res.status, 503);
      assert.match(body.error.message, /the state folder this router serves \(.+\) is gone, so it has no providers to serve this request: it ends now/);
      assert.doesNotMatch(body.error.message, /not found|no providers in its order/);
    }
    await closed;
    assert.equal(server.listening, false, 'it takes no more connections');
  }
});

test('keyGone: a missing key file or another key is gone; the same key, or a read that fails otherwise, is not', () => {
  const dir = path.join(tmp, 'keys');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'router-key.json');
  const look = R.keyGone('k'.repeat(48), file);
  assert.equal(look(), true, 'no file');
  fs.writeFileSync(file, JSON.stringify({ key: 'k'.repeat(48) }));
  assert.equal(look(), false);
  fs.writeFileSync(file, JSON.stringify({ key: 'x'.repeat(48) }));
  assert.equal(look(), true, 'the folder was made again with another key');
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.equal(look(), false, 'EISDIR is not "gone"');
});

test('routerFolderGone: another router\'s folder is gone when its key file is, also once the folder is made again without it', () => {
  const st = path.join(tmp, 'theirs', 'state');
  const key = 'k'.repeat(48);
  assert.equal(R.routerFolderGone(key)(st), true, 'no folder');
  fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'router-sessions.json'), '{}\n'); // what an older router's 2 s flush makes again
  assert.equal(R.routerFolderGone(key)(st), true, 'made again with no key');
  assert.equal(R.routerFolderGone()(st), true, 'the same with its key not known');
  fs.writeFileSync(path.join(st, 'router-key.json'), JSON.stringify({ key }));
  assert.equal(R.routerFolderGone(key)(st), false, 'its key is there');
  assert.equal(R.routerFolderGone('x'.repeat(48))(st), true, 'another key there: made again by another Hoprig');
  assert.equal(R.routerFolderGone()(st), false, 'a key, its own not known: there');
});

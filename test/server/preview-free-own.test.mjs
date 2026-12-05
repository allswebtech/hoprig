// "Stop it" on a held port (POST /api/preview/free) never ends the dashboard: the preview proxy's port and each local
// preview's own listener are the dashboard's process, so the route refuses them as Hoprig's own, as it refuses the
// dashboard's port. The owner of the port is a stand-in here: a child of the test, so a missing refusal ends only it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('preview-free-own');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');

const backend = { kind: 'pty', capabilities: {}, list: async () => [], capture: async () => '' };
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('the preview proxy\'s port and a local preview\'s listener are refused as Hoprig\'s own; nothing is ended', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await new Promise((r) => child.once('spawn', r));
  const asked = [];
  saveConfig({ server: { passwordHash: await hashPassword('pw') } });
  const app = createServer({
    backend, watch: false, dashboardFile: false, previewProxy: { port: 0 },
    preview: { ownerOf: async (port) => (asked.push(port), { pid: child.pid, name: 'node', mine: true }) },
  });
  const { port: dash } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${dash}`;
  try {
    const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'pw' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const free = async (port) => {
      const r = await fetch(`${origin}/api/preview/free`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify({ port }) });
      return { status: r.status, body: await r.json() };
    };
    const proxy = app.features.find((f) => f.name === 'preview-proxy');
    const proxyPort = await proxy.ready();
    const localPort = await proxy.proxy.local('p_local');
    for (const [what, port] of [['the dashboard', dash], ['the preview proxy', proxyPort], ['a local preview', localPort]]) {
      const r = await free(port);
      assert.equal(r.status, 400, `${what}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.code, 'port-refused', what);
      assert.equal(r.body.error, 'That port is Hoprig\'s own.', what);
    }
    assert.deepEqual(asked, [], 'no owner was looked up for a port of Hoprig\'s own');
    assert.ok(alive(child.pid), 'nothing was ended');
    // Another port is still freed as before.
    const other = await free(7441);
    assert.deepEqual([other.status, other.body.freed], [200, true]);
  } finally {
    await app.close();
    if (alive(child.pid)) child.kill('SIGKILL');
  }
});

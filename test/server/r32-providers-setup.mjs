// A dashboard of its own for the provider route tests of the walk of 2 Dec 2026 (r32-providers-*.test.mjs): a test
// home, a password, a stand-in service that answers Claude's API for one made-up key, and call() as the page sends.
// Not a test file itself (the runner takes only *.test.mjs).
import http from 'node:http';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

export const KEY = 'made-up-key-0123456789abcdef';

export async function setUp(name) {
  const box = sandbox(name);
  test.after(() => box.cleanup());
  const svc = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(req.headers['x-api-key'] === KEY ? 200 : 401, { 'content-type': 'application/json' });
      res.end(req.url.startsWith('/v1/models') ? JSON.stringify({ data: [{ id: 'claude-sonnet-4-5' }] }) : JSON.stringify({ id: 'm', content: [] }));
    });
  });
  await new Promise((r) => svc.listen(0, '127.0.0.1', r));
  test.after(() => { svc.closeAllConnections(); svc.close(); });
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const backend = { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {} };
  const app = createServer({ backend, watch: false, accounts: { gateways: [] } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  test.after(() => app.close());
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const bodies = [];
  async function call(p, body) {
    const r = await fetch(base + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: base, Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    bodies.push(text);
    return { status: r.status, json: JSON.parse(text || '{}') };
  }
  /** A key added as the page adds it: probe, then save with the names the page holds. */
  async function addKey(names = {}) {
    const p = await call('/api/accounts/probe', { baseUrl: `http://127.0.0.1:${svc.address().port}`, key: KEY });
    return call('/api/accounts/save', { probe: p.json.probe, model: 'claude-sonnet-4-5', ...names });
  }
  return { call, addKey, bodies };
}

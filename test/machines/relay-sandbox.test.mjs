// What the hub relays from another computer (src/machines/relay.mjs relayHttp) is never a page of the hub's own site.
// The hub's own policy lets a script of its site run, and a relayed answer is on that site (/m/<computer>/api/…): an
// answer the other computer calls a page or a script must not become one. Made-up computer, made-up token.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { relayHttp } from '../../src/machines/relay.mjs';

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const close = (s) => new Promise((r) => s.close(r));
const SANDBOX = "sandbox; default-src 'none'";

test('an answer of another computer gets the sandbox whatever type it says, and JSON passes as it was', async () => {
  const types = { '/api/page': 'text/html; charset=utf-8', '/api/run.js': 'text/javascript', '/api/state': 'application/json' };
  const other = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': types[req.url] || 'text/plain' });
    res.end(req.url === '/api/state' ? '{"sessions":[]}' : 'made-up answer');
  });
  const otherPort = await listen(other);
  const ep = { protocol: 'http:', hostname: '127.0.0.1', port: otherPort, basePath: '' };
  const hub = http.createServer((req, res) => relayHttp(req, res, ep, { machine: 'alpha', path: req.url.replace(/^\/m\/alpha/, ''), token: 'hop_' + 'made-up-token' }));
  const hubPort = await listen(hub);
  try {
    for (const [p, type] of Object.entries(types)) {
      const r = await fetch(`http://127.0.0.1:${hubPort}/m/alpha${p}`);
      const body = await r.text();
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.get('content-type'), type, `${p}: the type it said is passed on`);
      assert.equal(r.headers.get('content-security-policy'), SANDBOX, `${p}: never a page or a script of the hub's site`);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
      assert.equal(body, p === '/api/state' ? '{"sessions":[]}' : 'made-up answer', `${p}: the body as it came`);
    }
  } finally {
    hub.closeAllConnections();
    other.closeAllConnections();
    await close(hub);
    await close(other);
  }
});

// The sharing path's pass-through (src/gateway/forward.mjs): which answer headers reach a session on another computer.
// The headers are the ones TRouteAI 1.1.4 sent in a real run when the provider refused its account (made-up values).
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { forward, unreachable } from '../../src/gateway/forward.mjs';

const listen = async (t, handler) => {
  const srv = http.createServer(handler);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  return srv.address().port;
};

test('GWFIT-4: the answer headers a client waits by pass back: x-should-retry, retry-after, request-id, the limits and the gateway\'s own', async (t) => {
  const gw = await listen(t, (req, res) => {
    req.resume();
    req.on('end', () => res.writeHead(401, {
      'content-type': 'application/json',
      'x-should-retry': 'false',
      'retry-after': '120',
      'request-id': 'req_madeup01',
      'anthropic-ratelimit-unified-status': 'rejected',
      'x-trouteai-recovery-action': 'retry',
      'x-trouteai-route-class': 'CLIENT_API',
      'set-cookie': 'auth_token=madeup; Path=/',
      'x-powered-by': 'Next.js',
    }).end('{"type":"error","error":{"type":"authentication_error","message":"[401]: invalid x-api-key"}}'));
  });
  const via = await listen(t, (req, res) => forward(req, res, { target: { protocol: 'http:', hostname: '127.0.0.1', port: gw, path: '/v1/messages' }, failed: unreachable('relay') }));
  const r = await fetch(`http://127.0.0.1:${via}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await r.text();
  assert.equal(r.status, 401);
  for (const [k, v] of [['x-should-retry', 'false'], ['retry-after', '120'], ['request-id', 'req_madeup01'], ['anthropic-ratelimit-unified-status', 'rejected'], ['x-trouteai-recovery-action', 'retry'], ['x-trouteai-route-class', 'CLIENT_API']]) {
    assert.equal(r.headers.get(k), v, k);
  }
  // Nothing else of the gateway's: no cookie of its dashboard, no word about its server.
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('x-powered-by'), null);
});

// Whether the pane beside the chat can show a running preview (src/preview/framing.mjs), and what the dashboard page
// may frame at all (frame-src in src/server/security.mjs): the app's own headers decide, the private proxy's own rule
// lets the dashboard in, and nothing else is ever framed.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { frameHeaders, framing } from '../../src/preview/framing.mjs';
import { responseHeaders } from '../../src/preview/rewrite.mjs';
import { frameSources, securityHeaders } from '../../src/server/security.mjs';

const DASH = 'https://pc.example.com';
const entry = { id: 'p1', origin: 'https://shop-pc-preview.example.com', host: 'shop-pc-preview.example.com', port: 5100 };

test('a page that says nothing about framing can be shown; through the proxy too, after its own rule', () => {
  assert.equal(framing({}, { origin: DASH }), 'allowed');
  assert.equal(framing({}, { direct: true, origin: 'http://localhost:7433' }), 'allowed');
  // The proxy drops X-Frame-Options and names the dashboard: the pane sees what the browser sees.
  const through = responseHeaders({ 'x-frame-options': 'DENY', 'content-type': 'text/html' }, entry, { ancestors: [DASH] });
  assert.equal(through['x-frame-options'], undefined);
  assert.equal(framing({ 'x-frame-options': 'DENY' }, { origin: DASH }), 'allowed', 'X-Frame-Options never reaches the browser through the proxy');
  assert.equal(framing(through, { origin: DASH }), 'allowed');
});

test('a site that refuses a frame by its own headers is told apart, and its own rule is left as it is', () => {
  const own = { 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" };
  assert.equal(framing(own, { origin: DASH }), 'refused');
  assert.deepEqual(responseHeaders(own, entry, { ancestors: [DASH] })['content-security-policy'], own['content-security-policy'], 'the proxy strips nothing of the app\'s own rule');
  assert.equal(framing({ 'content-security-policy': "frame-ancestors 'self'" }, { origin: DASH }), 'refused');
  assert.equal(framing({ 'content-security-policy': ["script-src 'self'", "frame-ancestors 'self' https://other.example.org"] }, { origin: DASH }), 'refused');
  // The local address goes to the dev server straight: there the old header counts.
  assert.equal(framing({ 'x-frame-options': 'SAMEORIGIN' }, { direct: true, origin: 'http://localhost:7433' }), 'refused');
  assert.equal(framing({ 'x-frame-options': 'DENY' }, { direct: true, origin: 'http://localhost:7433' }), 'refused');
});

test('an app whose own frame-ancestors lets the dashboard in is shown', () => {
  assert.equal(framing({ 'content-security-policy': 'frame-ancestors *' }, { origin: DASH }), 'allowed');
  assert.equal(framing({ 'content-security-policy': 'frame-ancestors https:' }, { origin: DASH }), 'allowed');
  assert.equal(framing({ 'content-security-policy': `frame-ancestors 'self' ${DASH}` }, { origin: DASH }), 'allowed');
  // frame-ancestors wins over X-Frame-Options in a browser.
  assert.equal(framing({ 'content-security-policy': 'frame-ancestors *', 'x-frame-options': 'DENY' }, { direct: true, origin: 'http://localhost:7433' }), 'allowed');
  // Two policies: both must let it in.
  assert.equal(framing({ 'content-security-policy': ['frame-ancestors *', "frame-ancestors 'none'"] }, { origin: DASH }), 'refused');
});

test('the headers are read from the dev server\'s first page; nothing answering is null', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY' });
    res.end('<p>hi</p>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const hd = await frameHeaders(port);
    assert.equal(hd['x-frame-options'], 'DENY');
    assert.equal(framing(hd, { direct: true, origin: 'http://localhost:7433' }), 'refused');
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.equal(await frameHeaders(port, { timeout: 500 }), null);
});

test('the dashboard page may frame itself, the other loopback name on this computer and names under its own zone; nothing else', () => {
  assert.equal(frameSources('localhost:7433'), ' http://localhost:* http://127.0.0.1:*');
  assert.equal(frameSources('127.0.0.1:7433'), ' http://localhost:* http://127.0.0.1:*');
  assert.equal(frameSources('[::1]:7433'), ' http://localhost:* http://127.0.0.1:*');
  assert.equal(frameSources('pc.example.com'), ' https://*.example.com');
  assert.equal(frameSources('pc.example.co.uk'), ' https://*.example.co.uk');
  for (const host of [null, 'pc:7433', 'example.com', '192.168.1.5:7433', '[fe80::1]:7433', 'evil.example"><x']) assert.equal(frameSources(host), '', String(host));
  const csp = securityHeaders('pc.example.com')['Content-Security-Policy'];
  assert.match(csp, /; frame-src 'self' https:\/\/\*\.example\.com; frame-ancestors 'self';/);
  assert.doesNotMatch(securityHeaders('quiet-fox.trycloudflare.com')['Content-Security-Policy'], /frame-src 'self' https:\/\/\*\.trycloudflare\.com/, 'the zone of a temporary link is the provider\'s, not his');
  assert.doesNotMatch(securityHeaders('pc:7433')['Content-Security-Policy'], /frame-src/, 'default-src \'self\' alone');
});

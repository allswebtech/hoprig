// What the program that is previewed sees and what the browser gets back (src/preview/rewrite.mjs): pure rules.
import assert from 'node:assert/strict';
import test from 'node:test';
import { requestHeaders, responseHeaders, rewriteLocation, stripOurCookies } from '../../src/preview/rewrite.mjs';

const entry = { id: 'p1', origin: 'https://shop-box-preview.example.com', port: 5173 };

test('the Host header is the local one, so the dev server needs no setting', () => {
  const h = requestHeaders({ host: 'shop-box-preview.example.com', accept: '*/*' }, entry);
  assert.equal(h.host, 'localhost:5173');
  assert.equal(h.accept, '*/*');
});

test('Origin and Referer of the preview itself become the local ones; another origin stays as it is', () => {
  const own = requestHeaders({ origin: 'https://shop-box-preview.example.com', referer: 'https://shop-box-preview.example.com/a/b?c=1' }, entry);
  assert.equal(own.origin, 'http://localhost:5173');
  assert.equal(own.referer, 'http://localhost:5173/a/b?c=1');
  const other = requestHeaders({ origin: 'https://other.example.org', referer: 'https://other.example.org/x' }, entry);
  assert.equal(other.origin, 'https://other.example.org');
  assert.equal(other.referer, 'https://other.example.org/x');
});

test('Hoprig cookies, forwarding and Cloudflare headers never reach the program; its own cookies do', () => {
  const h = requestHeaders(
    {
      cookie: 'sid=dash; theme=dark; hoprig_pv=abc; hoprig_other=1; session=app',
      'x-forwarded-for': '203.0.113.9',
      'x-forwarded-host': 'shop-box-preview.example.com',
      'x-forwarded-proto': 'https',
      forwarded: 'for=203.0.113.9',
      'x-real-ip': '203.0.113.9',
      'true-client-ip': '203.0.113.9',
      'cf-connecting-ip': '203.0.113.9',
      'cf-ray': 'abc',
      'cf-visitor': '{}',
      'cdn-loop': 'cloudflare',
      via: '1.1 x',
      'x-hoprig-local-key': 'k',
      authorization: 'Bearer app-own',
      'user-agent': 'ua',
    },
    entry,
  );
  assert.equal(h.cookie, 'theme=dark; session=app');
  for (const k of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip', 'true-client-ip', 'cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cdn-loop', 'via', 'x-hoprig-local-key']) assert.equal(k in h, false, k);
  assert.equal(h.authorization, 'Bearer app-own', 'the app\'s own credential is the app\'s');
  assert.equal(h['user-agent'], 'ua');
});

test('a cookie header with only Hoprig cookies is removed whole', () => {
  assert.equal('cookie' in requestHeaders({ cookie: 'sid=x; hoprig_pv=y' }, entry), false);
  assert.equal(stripOurCookies('a=1;sid=2;b=3'), 'a=1; b=3');
  assert.equal(stripOurCookies('sidecar=1'), 'sidecar=1', 'a name that only starts with sid is not ours');
});

test('a websocket upgrade keeps its upgrade headers and loses the rest of the hop headers', () => {
  const ws = requestHeaders({ connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'k', 'sec-websocket-version': '13', 'keep-alive': 'x', 'proxy-authorization': 'p', origin: 'https://shop-box-preview.example.com' }, entry, { upgrade: true });
  assert.equal(ws.connection, 'Upgrade');
  assert.equal(ws.upgrade, 'websocket');
  assert.equal(ws['sec-websocket-key'], 'k');
  assert.equal(ws.origin, 'http://localhost:5173');
  assert.equal('keep-alive' in ws, false);
  assert.equal('proxy-authorization' in ws, false);
  const plain = requestHeaders({ connection: 'keep-alive', upgrade: 'h2c', 'transfer-encoding': 'chunked' }, entry);
  assert.equal('connection' in plain, false);
  assert.equal('upgrade' in plain, false);
  assert.equal('transfer-encoding' in plain, false);
});

test('Location to the local address goes to the preview address; relative and other ports stay', () => {
  for (const from of ['http://localhost:5173/a?b=1', 'http://127.0.0.1:5173/a?b=1', 'http://[::1]:5173/a?b=1', 'http://0.0.0.0:5173/a?b=1', '//localhost:5173/a?b=1']) {
    assert.equal(rewriteLocation(from, entry), 'https://shop-box-preview.example.com/a?b=1', from);
  }
  assert.equal(rewriteLocation('http://localhost:5173', entry), 'https://shop-box-preview.example.com/');
  assert.equal(rewriteLocation('/login', entry), '/login');
  assert.equal(rewriteLocation('http://localhost:3000/a', entry), 'http://localhost:3000/a');
  assert.equal(rewriteLocation('https://accounts.example.org/o', entry), 'https://accounts.example.org/o');
});

test('app cookies lose their Domain; the app cannot set our cookie', () => {
  const out = responseHeaders({ 'set-cookie': ['a=1; Domain=localhost; Path=/; HttpOnly', 'b=2; path=/; domain=.example.com; Secure', 'hoprig_pv=evil; Path=/', 'c=3'] }, entry);
  assert.deepEqual(out['set-cookie'], ['a=1; Path=/; HttpOnly', 'b=2; path=/; Secure', 'c=3']);
});

test('X-Frame-Options goes and frame-ancestors is added for the dashboard only; an app that sets its own is left alone', () => {
  const ours = responseHeaders({ 'x-frame-options': 'DENY' }, entry, { ancestors: ['https://dash.example.com', 'http://localhost:7433'] });
  assert.equal('x-frame-options' in ours, false);
  assert.equal(ours['content-security-policy'], 'frame-ancestors https://dash.example.com http://localhost:7433');
  const kept = responseHeaders({ 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }, entry, { ancestors: ['https://dash.example.com'] });
  assert.equal(kept['x-frame-options'], 'DENY');
  assert.equal(kept['content-security-policy'], "default-src 'self'; frame-ancestors 'none'");
  const nothing = responseHeaders({}, entry, { ancestors: [] });
  assert.equal(nothing['content-security-policy'], "frame-ancestors 'none'", 'no dashboard origin known: nobody frames it');
});

test('an app CSP without frame-ancestors keeps its own header and gets ours beside it', () => {
  const out = responseHeaders({ 'content-security-policy': "default-src 'self'" }, entry, { ancestors: ['https://dash.example.com'] });
  assert.deepEqual(out['content-security-policy'], ["default-src 'self'", 'frame-ancestors https://dash.example.com']);
});

test('CORS that names the local origin names the preview origin; hop headers of the answer go', () => {
  const out = responseHeaders({ 'access-control-allow-origin': 'http://localhost:5173', connection: 'keep-alive', 'keep-alive': 'timeout=5', 'transfer-encoding': 'chunked', 'content-type': 'text/html' }, entry);
  assert.equal(out['access-control-allow-origin'], 'https://shop-box-preview.example.com');
  assert.equal(out['content-type'], 'text/html');
  for (const k of ['connection', 'keep-alive', 'transfer-encoding']) assert.equal(k in out, false, k);
});

// The dashboard's side of the private proxy (src/preview/proxyfeature.mjs): the one link that signs the owner in to a
// preview, and the pin that a preview origin is never the dashboard's own site.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('previewfeature');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');

const backend = { list: async () => [], capture: async () => '' };
const PREVIEW = 'https://shop-box-preview.example.com';

const dev = http.createServer((_req, res) => res.end('shop'));
await new Promise((r) => dev.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => dev.close(r)));

async function withDashboard(fn, opts = {}) {
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const app = createServer({ backend, watch: false, ...opts });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'right-password' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const feature = app.features.find((f) => f.name === 'preview-proxy');
  assert.ok(feature, 'the feature is registered in the list');
  try {
    await fn({ app, origin, cookie, feature, port });
  } finally {
    await app.close();
  }
}
const go = (origin, id, headers) => fetch(`${origin}/preview/go/${id}`, { redirect: 'manual', headers });
// As a browser sends it (fetch() sets its own sec-fetch-mode): → { status, location }.
const raw = (origin, p, headers) => new Promise((res, rej) => {
  http.get(`${origin}${p}`, { headers }, (r) => {
    r.resume();
    res({ status: r.statusCode, location: r.headers.location });
  }).on('error', rej);
});

test('the proxy listens only when a preview is opened, and then on this computer only', async () => {
  await withDashboard(async ({ feature }) => {
    assert.equal(feature.proxy.listening, false, 'nothing is open until a preview is');
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    assert.equal(feature.proxy.listening, true);
    assert.equal(feature.proxy.server.address().address, '127.0.0.1');
    assert.equal(feature.port(), feature.proxy.server.address().port);
  }, { previewProxy: { port: 0 } });
});

test('when previews are wanted (his own domain is on), the dashboard holds the port at start; else nothing listens', async () => {
  await withDashboard(async ({ feature }) => {
    assert.equal(feature.proxy.listening, true, 'held before any preview is opened');
    assert.equal(feature.error(), null);
  }, { previewProxy: { port: 0, wanted: () => true } });
  await withDashboard(async ({ feature }) => {
    assert.equal(feature.proxy.listening, false);
  }, { previewProxy: { port: 0, wanted: () => false } });
});

test('when the wanted port is held by another program, start says so and keeps the words', async () => {
  const held = net.createServer();
  await new Promise((r) => held.listen(0, '127.0.0.1', r));
  try {
    await withDashboard(async ({ feature }) => {
      await feature.start();
      assert.match(feature.error(), /another program/);
      assert.equal(feature.proxy.listening, false);
    }, { previewProxy: { port: held.address().port, wanted: () => true } });
  } finally {
    held.close();
  }
});

test('the proxy takes the fixed port of the settings, 7435 when none is set', async () => {
  const feature = (await import('../../src/preview/proxyfeature.mjs')).previewProxyFeature({ config: () => ({}) });
  assert.equal(feature.configuredPort(), 7435);
  const set = (await import('../../src/preview/proxyfeature.mjs')).previewProxyFeature({ config: () => ({ preview: { port: 7600 } }) });
  assert.equal(set.configuredPort(), 7600);
  const bad = (await import('../../src/preview/proxyfeature.mjs')).previewProxyFeature({ config: () => ({ preview: { port: 'x' } }) });
  assert.equal(bad.configuredPort(), 7435);
});

test('a held port says so in plain words and nothing else opens', async () => {
  const held = net.createServer();
  await new Promise((r) => held.listen(0, '127.0.0.1', r));
  try {
    await withDashboard(async ({ feature }) => {
      await assert.rejects(feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port }), /another program/);
      assert.equal(feature.proxy.has('p1'), false);
    }, { previewProxy: { port: held.address().port } });
  } finally {
    held.close();
  }
});

test('the signed-in owner gets a one-time ticket by a plain link and goes on to the preview address', async () => {
  await withDashboard(async ({ origin, cookie, feature }) => {
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    const r = await go(origin, 'p1', { cookie });
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location'), /^https:\/\/shop-box-preview\.example\.com\/__hoprig\/enter\?t=[A-Za-z0-9_-]{43}$/);
    assert.match(r.headers.get('cache-control'), /no-store/);
    const again = await go(origin, 'p1', { cookie });
    assert.notEqual(new URL(again.headers.get('location')).search, new URL(r.headers.get('location')).search, 'each press makes its own ticket');
  }, { previewProxy: { port: 0 } });
});

test('without the dashboard sign-in there is no ticket; an unknown or stopped preview has none either', async () => {
  await withDashboard(async ({ origin, cookie, feature }) => {
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    assert.equal((await go(origin, 'p1')).status, 401, 'a script\'s request keeps its 401');
    assert.equal((await go(origin, 'p1', { cookie: 'sid=wrong' })).status, 401);
    // A person who opens the link in a browser without a sign-in: the sign-in page, and back to the link after it.
    for (const h of [{ 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }, { accept: 'text/html,application/xhtml+xml' }]) {
      const page = await raw(origin, '/preview/go/p1', h);
      assert.equal(page.status, 302, JSON.stringify(h));
      assert.equal(page.location, '/login?back=%2Fpreview%2Fgo%2Fp1');
    }
    assert.equal((await raw(origin, '/preview/go/p1', { 'sec-fetch-mode': 'cors', accept: 'text/html' })).status, 401, 'a fetch of a page is no page load');
    assert.equal((await raw(origin, '/preview/go/p1', {})).status, 401);
    assert.equal((await raw(origin, '/preview/go/p1?back=https://evil.example', { 'sec-fetch-mode': 'navigate' })).location, '/login?back=%2Fpreview%2Fgo%2Fp1', 'the way back is made from the id, never from the query');
    const none = await go(origin, 'nope', { cookie });
    assert.equal(none.status, 404);
    assert.match(none.headers.get('content-type'), /text\/html/, 'a person who presses an old link reads a page, never raw JSON');
    assert.match(await none.text(), /This preview is not running\./);
    feature.proxy.stop('p1');
    assert.equal((await go(origin, 'p1', { cookie })).status, 404);
    assert.equal((await go(origin, '../x', { cookie })).status, 404, 'a name with a dot or a slash is no id');
  }, { previewProxy: { port: 0 } });
});

test('another computer\'s token and a page of another site cannot make a ticket', async () => {
  await withDashboard(async ({ origin, cookie, feature }) => {
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    assert.equal((await go(origin, 'p1', { authorization: 'Bearer some-computer-token' })).status, 401);
    // The browser says where the request comes from: a script on a page of a preview (the same site on the owner's
    // domain) or of any other site is not the owner pressing a link.
    for (const site of ['same-site', 'cross-site']) assert.equal((await go(origin, 'p1', { cookie, 'sec-fetch-site': site })).status, 403, site);
    for (const site of ['none', 'same-origin']) assert.equal((await go(origin, 'p1', { cookie, 'sec-fetch-site': site })).status, 302, site);
    assert.equal((await fetch(`${origin}/preview/go/p1`, { method: 'POST', redirect: 'manual', headers: { cookie, origin } })).status, 405, 'only GET');
  }, { previewProxy: { port: 0 } });
});

test('the page that pressed the link may frame the preview; nobody else', async () => {
  await withDashboard(async ({ origin, cookie, feature }) => {
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    await go(origin, 'p1', { cookie });
    assert.deepEqual(feature.proxy.byId.get('p1').ancestors, [origin]);
  }, { previewProxy: { port: 0 } });
});

test('a preview origin is never the dashboard\'s own: a write and the terminal websocket from it are refused', async () => {
  await withDashboard(async ({ origin, cookie, feature, port }) => {
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    // A script on the preview page (on his domain this is the same site as the dashboard) sends his cookie along.
    const write = await fetch(`${origin}/api/session/start`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json', Origin: PREVIEW }, body: '{}' });
    assert.equal(write.status, 403);
    assert.match((await write.json()).error, /cross-site/);
    // The preview is not an allowed origin of the dashboard, however it was opened.
    const { loadConfig } = await import('../../src/config.mjs');
    assert.deepEqual(loadConfig().server.allowedOrigins || [], []);
    // The terminal websocket: the upgrade carries that origin.
    const status = await new Promise((resolve) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/ws/term?name=x', headers: { cookie, Origin: PREVIEW, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
      r.on('upgrade', (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      });
      r.on('response', (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      r.on('error', () => resolve('closed'));
      r.end();
    });
    assert.ok(status === 403 || status === 'closed', `refused, got ${status}`);
    assert.notEqual(status, 101);
    // And the dashboard's own origin is still accepted (the pin is not "refuse everything").
    const own = await fetch(`${origin}/api/me`, { headers: { cookie } });
    assert.equal(own.status, 200);
  }, { previewProxy: { port: 0 } });
});

test('the dashboard\'s listener never serves a preview host', async () => {
  await withDashboard(async ({ cookie, feature, port }) => {
    await feature.open({ id: 'p1', origin: PREVIEW, port: dev.address().port });
    const text = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers: { cookie, host: 'shop-box-preview.example.com' }, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks).toString()));
      }).on('error', reject);
    });
    assert.notEqual(text, 'shop', 'the dev server\'s page is never served by the dashboard\'s listener');
  }, { previewProxy: { port: 0 } });
});

test('the local way: Open signs in on the OTHER loopback name and the preview\'s own proxy port, never the dev server\'s', async () => {
  await withDashboard(async ({ origin, cookie, feature, port }) => {
    await feature.open({ id: 'p1-l', of: 'p1', local: true, port: dev.address().port });
    assert.equal(feature.proxy.listening, false, 'the local way needs no shared listener');
    const q = feature.proxy.byId.get('p1-l').listen;
    // the dashboard page is on 127.0.0.1 here: the preview opens on localhost, a site of its own
    const r = await go(origin, 'p1-l', { cookie });
    assert.equal(r.status, 302);
    const to = new URL(r.headers.get('location'));
    assert.equal(to.host, `localhost:${q}`);
    assert.notEqual(Number(to.port), dev.address().port);
    assert.equal(to.pathname, '/__hoprig/enter');
    // the same press from a page on localhost opens 127.0.0.1
    const r2 = await go(`http://localhost:${port}`, 'p1-l', { cookie });
    assert.equal(new URL(r2.headers.get('location')).host, `127.0.0.1:${q}`);
    // the ticket opens the app once, and its cookie is for that address only
    const at = (path, headers) => new Promise((resolve, reject) => {
      const q2 = http.request({ host: '127.0.0.1', port: q, path, headers: { host: to.host, ...headers }, agent: false }, (res) => {
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      q2.on('error', reject);
      q2.end();
    });
    const enter = await at(`${to.pathname}${to.search}`);
    assert.equal(enter.status, 302);
    const pv = enter.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
    assert.equal((await at('/', { cookie: pv })).text, 'shop');
    assert.equal(enter.headers['set-cookie'].some((c) => /^sid=/.test(c)), false, 'never the dashboard\'s sign-in');
    assert.deepEqual(feature.proxy.byId.get('p1-l').ancestors, [origin, `http://localhost:${port}`]);
  }, { previewProxy: { port: 0 } });
});

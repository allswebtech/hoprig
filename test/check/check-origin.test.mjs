// The Check looks at the running app through the private proxy's local address, as his tab does (src/check/feature.mjs,
// src/preview/address.mjs checkAddress). A Flutter debug web server (flutter run -d web-server) runs the app's main only in
// pages of the origin its first page came from: a page from another origin loads every script and stays white for ever.
// The stand-in dev server below keeps that rule (its page draws on a canvas, in animation frames, only when the server
// says "run"); his open tab (signed in by the sheet's Open ticket) is the first page.
// Real browser of this computer (skipped where there is none); nothing leaves the computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { findChrome } from '../../src/check/browser.mjs';

const skip = !findChrome() && 'no Chrome or Chromium here';
const box = sandbox('check-origin');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const { makeAddresses } = await import('../../src/preview/address.mjs');
const { previewProxyFeature } = await import('../../src/preview/proxyfeature.mjs');
const { PreviewProxy } = await import('../../src/preview/proxy.mjs');

/** One request to the proxy's local listener under the Host `host` → { status, headers, text }. */
const at = (port, host, pathName, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const q = http.request({ host: '127.0.0.1', port, path: pathName, method, headers: { host, ...headers }, agent: false }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
  });
  q.on('error', reject);
  q.end(body);
});

const PAGE = '<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#fff"><canvas id="c" style="display:block;width:100vw;height:100vh"></canvas><script>'
  + 'fetch("/connect", { method: "POST", body: location.origin }).then(function (r) { return r.text(); }).then(function (t) {'
  + ' if (t !== "run") return;'
  + ' requestAnimationFrame(function draw() { var c = document.getElementById("c"); c.width = innerWidth; c.height = innerHeight; var g = c.getContext("2d"); g.fillStyle = "#6750a4"; g.fillRect(0, 0, c.width, 56); g.beginPath(); g.arc(c.width - 40, c.height - 40, 28, 0, 7); g.fill(); });'
  + ' });</script>';

function devServer() {
  let first = null;
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/connect') {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        first = first || body;
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(body === first ? 'run' : 'wait');
      });
      return;
    }
    if (p === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
    res.writeHead(404);
    res.end();
  });
  return { server, first: () => first };
}

const project = path.join(box.root, 'counter');
fs.mkdirSync(project);
const ctx = { caller: () => 'page', authed: () => true, readJson: async (req) => req.body };
const chat = { recordOf: (id) => (id === 'c1' ? { cwd: project } : null) };

for (const dash of ['127.0.0.1:7433', 'localhost:7433']) {
  test(`a dashboard on ${dash}: after his tab opened the app, three Checks in a row see it drawn at every size`, { skip, timeout: 180_000 }, async () => {
    const dev = devServer();
    await new Promise((r) => dev.server.listen(0, '127.0.0.1', r));
    const port = dev.server.address().port;
    const previews = { state: () => ({ id: 'abc123abc123', state: 'running', port, command: ['flutter', 'run'], tail: [] }), portOf: () => port, async start() {}, async stop() {} };
    const proxyF = previewProxyFeature({ config: () => ({}) }, { port: 0 });
    const addresses = makeAddresses({ proxy: proxyF, fixed: { hostname: () => null, on: () => false, mode: () => null }, tunnels: { available: () => false } });
    const f = checkFeature(ctx, { chat, previews, addresses, dir: () => path.join(box.state, 'checks', dash.replace(/\W/g, '-')) });
    const route = (m, u) => f.routes.find(([mm, re]) => mm === m && re.test(u))[2];
    const call = (m, u, body) => route(m, u.split('?')[0])({ url: u, headers: { host: dash }, body }, []);
    try {
      await call('GET', '/api/preview?chat=c1');
      await addresses.idle();
      const st = await call('GET', '/api/preview?chat=c1');
      assert.ok(st.address, 'the sheet gives an address to open');
      const a = new URL(st.address);
      assert.notEqual(Number(a.port), port, 'the proxy\'s address, not the dev server\'s');
      // His tab: the sheet's Open (the ticket the dashboard makes for this page's name), then the app's first call. It is
      // the first page the dev server sees.
      const enter = new URL(proxyF.proxy.ticket(st.open.split('/').pop(), { name: PreviewProxy.localName(dash) }));
      assert.equal(enter.host, a.host);
      const signed = await at(Number(a.port), a.host, `${enter.pathname}${enter.search}`);
      const cookie = signed.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
      const tab = await at(Number(a.port), a.host, '/connect', { method: 'POST', headers: { cookie, origin: a.origin }, body: a.origin });
      assert.equal(tab.text, 'run');
      process.env.HOPRIG_SEAL_REAL = path.basename(findChrome() || 'none'); // seal: the Check drives a real browser at the stand-in dev server on this computer and nothing else
      try {
        for (let i = 1; i <= 3; i += 1) {
          const r = await call('POST', '/api/preview/check', { chat: 'c1' });
          assert.equal(r.reached, true);
          assert.deepEqual(r.lines.filter((l) => /stayed blank/.test(l)), [], `Check ${i}: drawn at every size, as in his tab (${r.headline})`);
        }
      } finally {
        delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is done
      }
      assert.equal(dev.first(), new URL(st.address).origin, 'his tab stayed the first page');
    } finally {
      await f.close();
      await addresses.close();
      await proxyF.close();
      dev.server.close();
    }
  });
}

// A Flutter app's bootstrap script is read whole by the proxy before it is sent (src/preview/proxy.mjs debugLink), on
// the private proxy and on a public preview's listener alike. Both listeners have no time limit, so an app whose line
// breaks while it sends that script must end the browser's request too: before, the public listener kept it open for
// ever. Over real sockets, against a stand-in app that sends part of the script and then drops its connection.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { PreviewProxy, openPublic } from '../../src/preview/proxy.mjs';

const app = http.createServer((req, res) => {
  if (req.url !== '/main_module.bootstrap.js') return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>app</h1>');
  res.writeHead(200, { 'content-type': 'text/javascript', 'content-length': '100000' });
  res.write('var scripts = [');
  setTimeout(() => req.socket.destroy(), 100);
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const appPort = app.address().port;

const PUBLIC_HOST = 'public-words.example.com';
const pub = await openPublic({ id: 'pv-pub', portOf: () => appPort, origin: `https://${PUBLIC_HOST}` });
const PRIVATE_HOST = 'pv.example.com';
const proxy = new PreviewProxy({ status: () => null });
const { port: proxyPort } = await proxy.listen(0);
proxy.add({ id: 'pv-priv', origin: `https://${PRIVATE_HOST}`, port: appPort });

test.after(async () => {
  await pub.close();
  await proxy.close();
  app.closeAllConnections();
  await new Promise((r) => app.close(r));
});

/** GET `path` on `port` under `host`: 'ended' when the answer ends or breaks, 'open' when it is still open after 5 s. */
const outcome = (port, host, path, headers = {}) => new Promise((resolve) => {
  const q = http.request({ host: '127.0.0.1', port, path, headers: { host, ...headers }, agent: false }, (res) => {
    res.resume();
    res.on('close', () => resolve('ended'));
  });
  q.on('error', () => resolve('ended'));
  q.setTimeout(5000, () => {
    resolve('open');
    q.destroy();
  });
  q.end();
});

test('public listener: an app that drops its line while it sends the bootstrap script ends the browser\'s request within 5 seconds', async () => {
  assert.equal(await outcome(pub.listen, PUBLIC_HOST, '/main_module.bootstrap.js'), 'ended');
});

test('private proxy: the same break ends the signed-in browser\'s request within 5 seconds', async () => {
  const t = new URL(proxy.ticket('pv-priv'));
  const cookie = await new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port: proxyPort, path: `${t.pathname}${t.search}`, headers: { host: PRIVATE_HOST }, agent: false }, (res) => {
      res.resume();
      resolve((res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; '));
    });
    q.on('error', reject);
    q.end();
  });
  assert.match(cookie, /^hoprig_pv=/);
  assert.equal(await outcome(proxyPort, PRIVATE_HOST, '/main_module.bootstrap.js', { cookie }), 'ended');
});

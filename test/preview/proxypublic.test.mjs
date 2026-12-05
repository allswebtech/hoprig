// The public listener of a preview on a quick tunnel (src/preview/proxy.mjs openPublic), over real sockets, against a
// small stand-in for the app. Anyone with the link reaches it, and it runs in the dashboard's own process: a request
// path that is not a parseable address (//) must still be passed on, never throw in the answer's handler.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { openPublic } from '../../src/preview/proxy.mjs';

const HOST = 'alpha-words.example.com';
const app = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<h1>shop</h1>${req.url}`));
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const appPort = app.address().port;
const pub = await openPublic({ id: 'pv-alpha', portOf: () => appPort, origin: `https://${HOST}` });

test.after(async () => {
  await pub.close();
  app.closeAllConnections();
  await new Promise((r) => app.close(r));
});

/** One request to the listener under the tunnel's name, with the request path exactly as given; no answer in 5 s fails. */
const ask = (path) =>
  new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port: pub.listen, path, headers: { host: HOST }, agent: false }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(parts).toString() }));
    });
    q.setTimeout(5000, () => q.destroy(new Error(`no answer to ${path} within 5 s`)));
    q.on('error', reject);
    q.end();
  });

test('a path that is no address (//) is passed on to the app and the listener stays up', async () => {
  for (const p of ['//', '//:x']) {
    const r = await ask(p);
    assert.equal(r.status, 200, p);
    assert.match(r.text, /<h1>shop<\/h1>/, p);
  }
  assert.equal((await ask('/after')).text, '<h1>shop</h1>/after', 'it still answers');
});

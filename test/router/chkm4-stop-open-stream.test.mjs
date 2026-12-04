// CHK-M4: the README says a stop or a restart of the router is done within seconds. A stop (SIGTERM, SIGINT:
// src/router.mjs routerExits) while a model answer still streams must not wait for that answer to end: after a short
// grace every connection is closed and the router exits. A stand-in endpoint that never ends its answer; made-up keys.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('chkm4-stop');

const held = new Set();
const upstream = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('event: message_start\ndata: {"type":"message_start"}\n\n'); // and then nothing: an answer that goes on
    held.add(res);
  });
});
const upPort = await new Promise((r) => upstream.listen(0, '127.0.0.1', () => r(upstream.address().port)));

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const R = await import('../../src/router.mjs');
P.writeProfile('slow', { label: 'Slow API', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${upPort}`, ANTHROPIC_AUTH_TOKEN: 'made-up-slow-0123456789' } });
A.setAutoSwitch({ enabled: true, order: ['slow'] });

test.after(() => {
  for (const r of held) r.destroy();
  upstream.close();
  upstream.closeAllConnections();
  box.cleanup();
});

test('CHK-M4: a stop while an answer streams ends the router within seconds', async () => {
  const router = R.createRouter({ key: 'k'.repeat(48), version: 'test' });
  const port = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
  const r = await fetch(`http://127.0.0.1:${port}/${'k'.repeat(48)}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 5, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(r.status, 200);
  const reader = r.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /message_start/, 'the answer has begun');
  reader.read().catch(() => {}); // the rest never comes; the cut is seen here

  let exited = null;
  const t0 = Date.now();
  const gone = new Promise((resolve) => {
    // version 27: no exit watcher is started by the test
    const stop = R.routerExits(router, { watch: { version: '27.0.0', exit: (code) => { if (exited === null) exited = Date.now() - t0; resolve(code); } } });
    stop();
  });
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve('still open'), 8000); });
  const got = await Promise.race([gone, late]);
  clearTimeout(timer);
  if (got === 'still open') { router.closeAllConnections(); await gone; }
  assert.equal(got, 0, 'the router exits while the answer would still stream');
  assert.ok(exited < 5000, `it exits within seconds (${exited} ms)`);
});

// The router's PRERUN wait (DESIGN-doctor-update section 5): a request for a provider whose gateway is inside an
// update's short stop waits for the update mark to end before its PRERUN runs, and then goes on to the new version.
// Without the wait the PRERUN (here a command that does nothing, as `addons start` does once the update started it)
// and the one retry both met a closed port, and the request failed. Stand-ins: the gateway is a small server that
// starts listening only when the update ends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ownPort } from '../preview/ownports.mjs';

const box = sandbox('prerun-update-wait');
const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const R = await import('../../src/router.mjs');
// The update mark as gatewaypress.mjs writes it: <state>/addons/<id>.update.json { pid, at, port }.
const markOn = (id, port) => {
  const f = path.join(process.env.HOPRIG_STATE_DIR, 'addons', `${id}.update.json`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ pid: process.pid, at: Date.now(), port }));
  return () => fs.rmSync(f, { force: true });
};

const gPort = await ownPort();
const gw = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] }));
  });
});
// The provider's PRERUN names the gateway "gwy"; the command itself does nothing (sh's `true` takes any words).
P.writeProfile('gwp', { prerun: 'true addons start gwy', env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${gPort}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-token' } });
A.setAutoSwitch({ enabled: true, order: ['gwp'] });
const gatewayOf = (prerun) => (/addons start gwy$/.test(prerun) ? { id: 'gwy', title: 'Gateway y', answering: async () => ({ up: true, mine: true }) } : null);
const key = 'k'.repeat(48);
const router = R.createRouter({ key, gatewayOf });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); gw.close(); router.closeAllConnections(); gw.closeAllConnections();
  box.cleanup();
});
const ask = () => fetch(`http://127.0.0.1:${rPort}/${key}/v1/messages`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
  body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
}).then(async (r) => ({ status: r.status, text: await r.text() }));

test('a request inside the gateway\'s update waits for the update to end, then reaches the new version', async () => {
  const markOff = markOn('gwy', gPort);
  const t0 = Date.now();
  const p = ask();
  await new Promise((r) => setTimeout(r, 1500)); // the stop: nothing listens on the gateway's port
  await new Promise((r) => gw.listen(gPort, '127.0.0.1', r));
  markOff();
  const r = await p;
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assert.ok(Date.now() - t0 >= 1400, 'it waited for the update');
});

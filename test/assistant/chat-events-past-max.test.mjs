// A conversation of hers keeps its last 2000 events (feature.mjs EVENTS_MAX). Past that, every new event still gets
// the next number: the page asks for the events from `next` on, and a number that came again (the length of the
// list once the oldest were cut off) would never reach it: her answers would stop showing in a long conversation.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

function request(base, method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...headers } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(t); } catch { return null; } })(), headers: res.headers }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('past 2000 events a new one still has the next number, and the page asking from `next` gets it', { timeout: 120_000 }, async (t) => {
  const box = sandbox('tia-events-max');
  const { saveConfig, loadConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  // She is off: each message is his event and her one-line notice, with no engine started.
  saveConfig({ ...loadConfig(), usage: false, server: { backend: 'pty', roots: [box.home], passwordHash: await hashPassword('pw-for-tests') }, assistant: { enabled: false } });
  const { createServer } = await import('../../src/server/server.mjs');
  const app = createServer({ watch: false, dashboardFile: false });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  const cookie = (await request(base, 'POST', '/api/login', { body: { password: 'pw-for-tests' } })).headers['set-cookie'][0].split(';')[0];
  const say = (text, conversation) => request(base, 'POST', '/api/assistant/chat', { body: { text, ...(conversation ? { conversation } : {}) }, headers: { Cookie: cookie } });
  const read = (id, from) => request(base, 'GET', `/api/assistant/chat/${id}?from=${from}`, { headers: { Cookie: cookie } }).then((r) => r.json);
  // Every turn has ended once her notice follows his last message.
  const settled = async (id, last) => {
    for (let i = 0; i < 600; i++) {
      const r = await read(id, 0);
      const at = r.events.findIndex((e) => e.kind === 'owner' && e.text === last);
      if (!r.busy && at >= 0 && r.events.slice(at + 1).some((e) => e.kind === 'notice')) return r;
      await new Promise((res) => setTimeout(res, 50));
    }
    assert.fail(`her notice after "${last}" did not come within 30 seconds`);
  };
  const first = await say('message 0');
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const id = first.json.conversation;
  for (let n = 1; n < 1005; n++) assert.equal((await say(`message ${n}`, id)).status, 200);
  const all = await settled(id, 'message 1004');
  assert.equal(all.events.length, 2000, 'the oldest were cut off at 2000');
  const numbers = all.events.map((e) => e.i);
  assert.equal(new Set(numbers).size, numbers.length, 'every kept event has a number of its own');
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), 'the numbers rise');
  assert.equal(all.next, numbers.at(-1) + 1);
  // The page's next poll after one more message of his.
  assert.equal((await say('one more', id)).status, 200);
  const r = await read(id, all.next);
  assert.ok(r.events.some((e) => e.kind === 'owner' && e.text === 'one more'), `his new message was not among the events from ${all.next}: ${JSON.stringify(r.events.map((e) => e.i))}`);
  assert.ok(r.next > all.next);
});

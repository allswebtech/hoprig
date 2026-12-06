// The old hub after the move: it sends a linked computer nothing but follow notices, whatever the route (relay.mjs), it keeps
// one duty (the outbox), and Stop clears it. Also what the Computers pages are told.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('moved');
const { A, B, N } = w;
test.after(() => w.cleanup());
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const R = await import('../../src/machines/relay.mjs');
const S = await import('../../src/machines/store.mjs');
const { saveConfig } = await import('../../src/config.mjs');

const seen = [];
const server = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end('{"ok":true}');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
test.after(() => server.close());
const ep = { protocol: 'http:', hostname: '127.0.0.1', port: server.address().port, basePath: '' };
const tok = `hop_${'b'.repeat(43)}`;

test('not moved: every relay call goes through as before', async () => {
  A.use();
  saveConfig({ movedTo: undefined });
  assert.equal(S.movedTo(), null);
  assert.equal((await R.callJson(ep, { machine: 'beta', path: '/api/state', token: tok })).status, 200);
});

test('moved: with the hub token only the notice goes out, every other call is refused with a word, and a call with no token passes', async () => {
  A.use();
  saveConfig({ movedTo: { label: 'nova', id: N.id, at: '2026-11-27T10:00:00Z', epoch: 1 } });
  seen.length = 0;
  assert.equal(S.movedTo().label, 'nova');
  for (const p of ['/api/state', '/api/sessions', '/api/files/raw?p=1', '/api/follow/notice/x', '/api/gateways', '/api/tokens']) {
    await assert.rejects(R.callJson(ep, { machine: 'beta', path: p, token: tok }), (e) => e.code === 'moved' && /no longer your main computer/.test(e.message), p);
  }
  assert.deepEqual(seen, [], 'nothing left this computer');
  assert.equal((await R.callJson(ep, { machine: 'beta', method: 'POST', path: R_NOTICE(), body: {}, token: tok, raw: true })).status, 200, 'the notice goes');
  assert.equal((await R.callJson(ep, { machine: 'nova', method: 'POST', path: '/api/link/claim', body: {} })).status, 200, 'joining the new hub is no command: no token');
  // An HTTP relay of a page: 409 with the code, nothing sent.
  const out = await new Promise((resolve) => {
    const front = http.createServer((req, res) => R.relayHttp(req, res, ep, { machine: 'beta', path: '/api/state', token: tok }));
    front.listen(0, '127.0.0.1', async () => {
      const r = await fetch(`http://127.0.0.1:${front.address().port}/x`);
      resolve({ status: r.status, json: await r.json() });
      front.close();
    });
  });
  assert.equal(out.status, 409);
  assert.equal(out.json.code, 'moved');
  assert.deepEqual(seen.filter((s) => s.includes('/api/state')), []);
  // A relayed WebSocket is refused the same way.
  const sock = { destroyed: false, ended: '', end(t) { this.ended = t; this.destroyed = true; } };
  assert.equal(await R.relayUpgrade({ headers: {} }, sock, Buffer.alloc(0), ep, { machine: 'beta', path: '/ws/term', token: tok }), false);
  assert.match(sock.ended, /^HTTP\/1\.1 409 /);
});

function R_NOTICE() {
  return F.NOTICE_PATH;
}

test('the outbox is the old hub only duty: sent again freshly signed, done when answered, kept when offline, Stop clears it', async () => {
  A.use();
  S.saveMachines([{ name: 'beta-box', label: 'Beta', via: 'url', url: 'http://127.0.0.1:9', token: tok }]);
  N.use();
  const grant = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1 });
  A.use();
  const to = { label: 'nova', id: N.id, url: 'https://nova.example.com' };
  assert.deepEqual(F.handOver({ to, epoch: 1, computers: [{ name: 'beta-box', label: 'beta', id: B.id }, { name: 'nobody', label: null, id: null }], grants: { beta: grant } }), { queued: 1, skipped: ['nobody'] });
  assert.deepEqual(F.followState().waiting, [{ name: 'beta-box', label: 'beta', state: 'waiting' }]);
  assert.equal(F.notFollowed(), 1);
  const bodies = [];
  const answer = (status, json) => async (e, o) => (bodies.push(o.body), { status, json });
  const endpointOf = async () => ep;
  await F.sendNotices({ endpointOf, send: async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); } });
  assert.equal(F.followState().waiting[0].state, 'offline');
  assert.equal(F.notFollowed(), 1, 'an offline computer stays in the outbox');
  await F.sendNotices({ endpointOf, now: Date.now() + 1000, send: answer(200, { waiting: 'ssh' }) });
  assert.equal(F.followState().waiting[0].state, 'ssh');
  await F.sendNotices({ endpointOf, now: Date.now() + 2000, send: answer(403, { code: 'notice-signature' }) });
  assert.equal(F.followState().waiting[0].state, 'refused');
  assert.equal(new Set(bodies.map((b) => b.sig)).size, bodies.length, 'every send is signed again');
  // Stop: the outbox is empty, the page says so, and nothing is sent any more.
  assert.deepEqual(F.stopFollowing(), { stopped: true, cleared: 1 });
  assert.equal(F.followState().stopped, true);
  assert.equal((await F.sendNotices({ endpointOf, send: async () => assert.fail('nothing to send after Stop') })).left, 0);
  // A new hand-over starts again and answers 200 following -> done; a token no longer accepted (401) -> done too.
  F.handOver({ to, epoch: 1, computers: [{ name: 'beta-box', label: 'beta', id: B.id }], grants: { beta: grant } });
  assert.equal((await F.sendNotices({ endpointOf, send: answer(200, { following: true }) })).done, 1);
  F.handOver({ to, epoch: 1, computers: [{ name: 'beta-box', label: 'beta', id: B.id }], grants: { beta: grant } });
  assert.equal((await F.sendNotices({ endpointOf, send: answer(401, { code: 'token' }) })).done, 1, 'the computer no longer takes this hub token: it follows already');
  assert.equal(F.notFollowed(), 0);
});

test('a used grant is asked for anew, once, from the new hub', async () => {
  A.use();
  N.use();
  const grant = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1 });
  A.use();
  const to = { label: 'nova', id: N.id, url: 'https://nova.example.com' };
  F.handOver({ to, epoch: 1, computers: [{ name: 'beta-box', label: 'beta', id: B.id }], grants: { beta: grant } });
  const r = await F.sendNotices({ endpointOf: async () => ep, send: async () => ({ status: 403, json: { code: 'grant-used' } }) });
  assert.equal(r.done, 0);
  assert.equal(F.followState().waiting[0].state, 'grant', 'with no link to the new hub there is no new grant yet; the state says so');
  F.stopFollowing();
});

test('the new hub: expects the computers it made grants for, gives a new grant only to one it expects, and forgets one that claimed', () => {
  N.use();
  const { grants } = F.expectFollowers({ computers: [{ label: 'beta', id: B.id, name: 'beta-box' }, { label: 'gamma', id: w.G.id }, { label: 'Bad Label', id: 'x' }], epoch: 1, from: { label: 'alpha', id: A.id } });
  const asker = { info: { workspace: 'alpha' } };
  assert.deepEqual(Object.keys(grants).sort(), ['beta', 'gamma']);
  assert.deepEqual(F.followState().expecting.map((e) => e.label).sort(), ['beta', 'gamma']);
  assert.ok(F.regrantFor({ asker, label: 'beta', id: B.id }), 'a new grant for beta');
  assert.equal(F.regrantFor({ asker, label: 'beta', id: w.G.id }), null, 'not for another id');
  assert.equal(F.regrantFor({ asker, label: 'alpha', id: A.id }), null, 'not for one it does not expect');
  F.markFollowed('beta');
  assert.deepEqual(F.followState().expecting.map((e) => e.label), ['gamma']);
  assert.equal(F.regrantFor({ asker, label: 'beta', id: B.id }), null);
});

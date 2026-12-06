// A new grant is given only to the computer the move came from, and a claim by grant never makes a not-own computer own.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { miniDashboard } from '../machines/harness.mjs';
import { followWorld } from './world.mjs';

const w = await followWorld('regrant');
const { B, N } = w;
test.after(() => w.cleanup());
const { createMachines } = await import('../../src/machines/index.mjs');
const F = await import('../../src/machines/follow.mjs');
const S = await import('../../src/machines/store.mjs');

N.use();
const nova = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null } }).listen();
nova.server.prependListener('request', () => N.use());
test.after(() => nova.close());
const post = (p, headers, body) => fetch(`${nova.base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
const link = (name, secret, extra) => ({ name, label: name, via: 'link', port: 40222, linkId: crypto.randomBytes(6).toString('hex'), linkHash: crypto.createHash('sha256').update(secret).digest('hex'), token: `hop_${'e'.repeat(43)}`, tokenId: null, ...extra });
const sec = (c) => `ccl_${c.repeat(43)}`;

test('only the computer the move came from gets a new grant; another linked computer, own or not, gets none', async () => {
  N.use();
  F.expectFollowers({ computers: [{ label: 'beta', id: B.id }], epoch: 1, from: { label: 'alpha', id: w.A.id } });
  S.saveMachines([
    link('dee', sec('d'), { own: false, info: { workspace: 'alpha' } }), // not his own, even with the right workspace
    link('eve', sec('f'), { info: { workspace: 'gamma' } }), // his own, but not the old hub
    link('old', sec('a'), { info: { workspace: 'alpha' } }),
  ]);
  for (const c of ['d', 'f']) assert.equal((await post('/api/follow/regrant', { 'x-hoprig-link': sec(c) }, { label: 'beta', id: B.id })).status, 404, c);
  const ok = await post('/api/follow/regrant', { 'x-hoprig-link': sec('a') }, { label: 'beta', id: B.id });
  assert.equal(ok.status, 200);
  assert.equal(typeof ok.json.grant, 'string');
});

test('a computer marked not own on the old hub is not own on the new hub after it follows', async () => {
  N.use();
  F.expectFollowers({ computers: [{ label: 'beta', id: B.id, own: false }], epoch: 1, from: { label: 'alpha', id: w.A.id } });
  S.saveMachines([link('old', sec('a'), { info: { workspace: 'alpha' } })]);
  const g = await post('/api/follow/regrant', { 'x-hoprig-link': sec('a') }, { label: 'beta', id: B.id });
  const c = await post('/api/link/claim', {}, { grant: g.json.grant, follow: { label: 'beta', id: B.id }, token: `hop_${'f'.repeat(43)}`, tokenId: 'aaaaaaaaaaaa', info: { hostname: 'beta-host', label: 'beta' } });
  assert.equal(c.status, 200);
  N.use();
  const m = S.loadMachines().find((x) => x.info && x.info.workspace === 'beta');
  assert.ok(m);
  assert.equal(m.own, false);
});

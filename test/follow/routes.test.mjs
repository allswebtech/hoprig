// Who may reach the follow routes, and the narrow ways open to the present hub's token (index.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { asBrowser, miniDashboard } from '../machines/harness.mjs';
import { followWorld } from './world.mjs';

const w = await followWorld('routes');
const { A, B, N } = w;
test.after(() => w.cleanup());
const { createMachines, tokenMayReach } = await import('../../src/machines/index.mjs');
const T = await import('../../src/machines/tokens.mjs');
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const { saveConfig } = await import('../../src/config.mjs');

B.use();
saveConfig({ server: { tokens: [] } });
const hubTok = T.createToken('alpha', { hub: true }); // the present hub's (an SSH add or a pairing code makes it so)
const plainTok = T.createToken('some script');
const hubOf = () => T.storedTokens().find((t) => t.id === hubTok.id);
const plainOf = () => T.storedTokens().find((t) => t.id === plainTok.id);

let asSelf = false;
const dash = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null, fromSelf: () => asSelf } }).listen();
test.after(() => dash.close());
const browser = asBrowser(dash.base);
const post = (p, token, body = {}) => fetch(dash.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

const goodBody = () => {
  N.use();
  const grant = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1 });
  A.use();
  const b = F.makeNotice({ to: { label: 'nova', id: N.id, url: 'https://nova.example.com' }, target: { label: 'beta', id: B.id }, epoch: 1, grant });
  B.use();
  return b;
};

test('only the present hub token reaches the notice: a plain token, another bearer, a cookie, a session and Tia are refused', async () => {
  const body = goodBody();
  // A plain machine token (not the hub's): the gate says it may not.
  const plain = await post('/api/follow/notice', plainTok.token, body);
  assert.equal(plain.status, 403);
  assert.equal(plain.json.code, 'token-forbidden');
  // A token that does not exist (a session's key, a link secret, a command token) is not accepted at all.
  assert.equal((await post('/api/follow/notice', `hop_${'a'.repeat(43)}`, body)).status, 401);
  assert.equal((await post('/api/follow/notice', `ccl_${'a'.repeat(43)}`, body)).status, 401);
  // The owner's page (a cookie) and Tia's door (in-process, so a cookie too): 403, never the work.
  assert.equal((await browser('/api/follow/notice', { body })).status, 403);
  asSelf = true;
  assert.equal((await browser('/api/follow/notice', { body })).status, 403);
  asSelf = false;
  // No credential at all.
  assert.equal((await post('/api/follow/notice', null, body)).status, 403);
});

test('the present hub token reaches the notice, and the notice is still checked: a forged one is refused with its own words', async () => {
  const forged = { ...goodBody(), sig: 'AAAA' };
  const r = await post('/api/follow/notice', hubTok.token, forged);
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'notice-signature');
  assert.equal((await post('/api/follow/notice', hubTok.token, { nonsense: true })).json.code, 'notice-shape');
});

test('state and Stop are the owner own page: a token, even the hub token, gets 403; Tia gets 403 on Stop', async () => {
  assert.equal((await post('/api/follow/stop', hubTok.token)).status, 403);
  assert.equal((await post('/api/follow/stop', plainTok.token)).status, 403);
  assert.equal((await fetch(`${dash.base}/api/follow/state`, { headers: { Authorization: `Bearer ${hubTok.token}` } })).status, 403);
  asSelf = true;
  assert.equal((await browser('/api/follow/stop', { body: {} })).status, 403, 'Tia cannot press Stop');
  asSelf = false;
  const ok = await browser('/api/follow/state');
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.json).sort(), ['expecting', 'moved', 'ssh', 'stopped', 'waiting']);
  assert.equal((await browser('/api/follow/stop', { body: {} })).json.stopped, true);
});

test('the gate: hubprov, move and follow are closed to a token; the present hub keeps three narrow ways and nothing else', () => {
  const hub = hubOf();
  const plain = plainOf();
  for (const p of ['/api/hubprov', '/api/hubprov/switch', '/api/move/look', '/api/move/start', '/api/move/receive', '/api/move/expect', '/api/follow/state', '/api/follow/stop', '/api/follow/regrant', '/api/follow/notice']) {
    assert.equal(tokenMayReach(p), false, `${p} without a token entry`);
    assert.equal(tokenMayReach(p, plain), false, `${p} for a plain token`);
  }
  for (const p of ['/api/follow/notice', '/api/move/expect', '/api/move/receive', '/api/accounts/claude-login/start', '/api/accounts/claude-login/code', '/api/accounts/claude-login/cancel', '/api/accounts/own-endpoint/remove', '/api/accounts/own-endpoint/restore']) assert.equal(tokenMayReach(p, hub), true, `${p} for the hub`);
  for (const p of ['/api/hubprov/switch', '/api/move/look', '/api/move/start', '/api/follow/state', '/api/follow/stop', '/api/follow/regrant', '/api/accounts/claude-login/logout', '/api/accounts/claude-login/account', '/api/accounts/claude-login', '/api/accounts/claude-login/start/x', '/api/accounts/other', '/api/accounts/own-endpoint/takeover', '/api/accounts', '/api/tokens', '/api/machines']) assert.equal(tokenMayReach(p, hub), false, `${p} stays closed to the hub token`);
  // Ordinary paths keep working for both.
  assert.equal(tokenMayReach('/api/state', plain), true);
  assert.equal(tokenMayReach('/api/state'), true);
});

// The re-link over a real connection: beta follows nova by claiming at nova with the grant in place of a code. Nova is a
// stand-in dashboard that wires createMachines as the server does; the two computers take turns in one process (the request
// hook makes nova current for the time nova answers, then beta again).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import { miniDashboard } from '../machines/harness.mjs';
import { followWorld } from './world.mjs';

const w = await followWorld('claim');
const { A, B, N, G } = w;
test.after(() => w.cleanup());
const { createMachines } = await import('../../src/machines/index.mjs');
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const T = await import('../../src/machines/tokens.mjs');
const J = await import('../../src/machines/join.mjs');
const S = await import('../../src/machines/store.mjs');
const { saveConfig } = await import('../../src/config.mjs');

// Beta's own dashboard: something that answers on its port (claiming checks that this computer's dashboard runs).
const own = net.createServer((s) => s.end());
await new Promise((r) => own.listen(0, '127.0.0.1', r));
test.after(() => own.close());
B.use();
saveConfig({ server: { port: own.address().port, tokens: [] } });

N.use();
const nova = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null } }).listen();
nova.server.prependListener('request', (req, res) => {
  N.use();
  res.on('finish', () => B.use());
});
test.after(() => nova.close());
B.use();

const URL_N = nova.base;
const noticeFor = (target, epoch = 1) => {
  N.use();
  const grant = Gr.issueGrant({ to: { label: target.label, id: target.id }, epoch });
  A.use();
  const b = F.makeNotice({ to: { label: 'nova', id: N.id, url: URL_N }, target: { label: target.label, id: target.id }, epoch, grant });
  B.use();
  return b;
};
const resetB = () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  fs.rmSync(J.joinedFile(), { force: true });
  return T.createToken('alpha', { hub: true });
};

test('beta follows nova over the link: nova lists beta once under its own name, its token works at beta, the old hub token does not', async () => {
  const oldTok = resetB();
  // Nova already lists beta (A added it by SSH and the move carried the list): the claim must not make a copy.
  N.use();
  S.saveMachines([{ name: 'beta-box', label: 'Beta box', via: 'ssh', target: 'u@example.com', remoteHost: '127.0.0.1', remotePort: 7433, token: oldTok.token, tokenId: oldTok.id, info: { workspace: 'beta' }, added: 1 }]);
  F.expectFollowers({ computers: [{ label: 'beta', id: B.id }], epoch: 1 });
  B.use();
  const body = noticeFor(B);
  const r = await F.applyNotice(body, { dir: B.ws, callerTokenId: oldTok.id });
  assert.equal(r.following, true);
  // At beta: only nova token, one joined entry for nova with a link secret, the epoch.
  const joined = J.loadJoined();
  assert.equal(joined.length, 1);
  assert.equal(joined[0].via, 'link');
  assert.equal(joined[0].hubLabel, 'nova');
  assert.equal(T.verifyToken(oldTok.token), null);
  assert.equal(T.storedTokens().length, 1);
  assert.equal(joined[0].tokenId, T.storedTokens()[0].id);
  // At nova: one entry, beta-box, now by link, holding the token beta made; nothing expected any more.
  N.use();
  const list = S.loadMachines();
  assert.equal(list.length, 1, 'no copy of beta');
  assert.equal(list[0].name, 'beta-box');
  assert.equal(list[0].via, 'link');
  B.use();
  assert.ok(T.verifyToken(list[0].token), 'the token nova holds opens beta');
  N.use();
  assert.deepEqual(F.followState().expecting, []);
  B.use();
});

test('the same grant a second time is refused at nova, and beta stays as it was; a new grant works', async () => {
  const oldTok = resetB();
  const body = noticeFor(B);
  const ok = await F.applyNotice(body, { dir: B.ws, callerTokenId: oldTok.id });
  assert.equal(ok.following, true);
  // Back to the old hub for this test, and the same notice again.
  const again = resetB();
  await assert.rejects(F.applyNotice(body, { dir: B.ws, callerTokenId: again.id }), (e) => e.code === 'grant-used' && e.status === 403);
  assert.ok(T.verifyToken(again.token), 'the old hub still works at beta');
  assert.equal(J.loadJoined().length, 0);
  assert.ok((await F.applyNotice(noticeFor(B), { dir: B.ws, callerTokenId: again.id })).following, 'a new grant works');
});

test('a claim with a grant of another computer, or no grant, is refused at nova', async () => {
  const oldTok = resetB();
  const forGamma = noticeFor(G);
  const asGamma = JSON.parse(forGamma.notice);
  // Beta presents the grant made for gamma (it cannot change the notice, so it claims by hand).
  await assert.rejects(
    (async () => {
      const { claimLink } = await import('../../src/machines/link.mjs');
      await claimLink(URL_N, null, { grant: asGamma.grant, made: T.makeTokenEntry('nova'), follow: { label: 'beta', id: B.id } });
    })(),
    (e) => e.code === 'grant',
  );
  await assert.rejects(
    (async () => {
      const { claimLink } = await import('../../src/machines/link.mjs');
      await claimLink(URL_N, 'AAAA-BBBB', { made: T.makeTokenEntry('nova') });
    })(),
    (e) => e.code === 'bad-code',
  );
  assert.ok(T.verifyToken(oldTok.token));
});

test('nova gives a new grant over the link of a computer it knows, only for a computer it expects', async () => {
  N.use();
  F.expectFollowers({ computers: [{ label: 'gamma', id: G.id }], epoch: 1, from: { label: 'alpha', id: A.id } });
  const secret = `ccl_${'z'.repeat(43)}`;
  const crypto = await import('node:crypto');
  S.saveMachines([{ name: 'alpha-box', via: 'link', port: 40111, linkId: 'abcdefabcdef', linkHash: crypto.createHash('sha256').update(secret).digest('hex'), token: `hop_${'c'.repeat(43)}`, tokenId: null, info: { workspace: 'alpha' } }]);
  const ask = (headers, body) => fetch(`${URL_N}/api/follow/regrant`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  B.use();
  const ok = await ask({ 'x-hoprig-link': secret }, { label: 'gamma', id: G.id });
  assert.equal(ok.status, 200);
  assert.match(ok.json.grant, /^[A-Za-z0-9_-]+\.[A-Za-z0-9+/=]+$/);
  assert.equal((await ask({ 'x-hoprig-link': secret }, { label: 'beta', id: B.id })).status, 404, 'not one it expects');
  assert.equal((await ask({ 'x-hoprig-link': `ccl_${'y'.repeat(43)}` }, { label: 'gamma', id: G.id })).status, 401, 'not a computer linked here');
  assert.equal((await ask({}, { label: 'gamma', id: G.id })).status, 401);
});

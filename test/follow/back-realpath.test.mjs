// The move back, the real follow path: alpha (the hub again) prepares with the real prepare, then the end of the move back
// drops its old outbox; nova (moved toward alpha) sends beta the notice; beta claims at alpha's own dashboard with the grant
// and holds alpha's hub token after. A refused notice keeps its code in nova's outbox, so the page can say why.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { miniDashboard } from '../machines/harness.mjs';
import { followWorld } from './world.mjs';

const w = await followWorld('backreal');
const { A, B, N } = w;
test.after(() => w.cleanup());
const { createMachines } = await import('../../src/machines/index.mjs');
const F = await import('../../src/machines/follow.mjs');
const FW = await import('../../src/move/followwire.mjs');
const T = await import('../../src/machines/tokens.mjs');
const S = await import('../../src/machines/store.mjs');
const { dropFollowing } = await import('../../src/move/moved.mjs');
const { saveConfig } = await import('../../src/config.mjs');

const own = net.createServer((s) => s.end());
await new Promise((r) => own.listen(0, '127.0.0.1', r));
test.after(() => own.close());
B.use();
saveConfig({ server: { port: own.address().port, tokens: [] }, follow: { epoch: 2, hub: { label: 'nova', id: N.id } } });
const novaTok = T.createToken('nova', { hub: true });

A.use();
const alpha = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null } }).listen();
alpha.server.prependListener('request', (req, res) => {
  A.use();
  res.on('finish', () => B.use());
});
test.after(() => alpha.close());

test('after a move back beta follows alpha by the real prepare, notice and claim', async () => {
  A.use();
  const links = [{ name: 'beta', label: 'beta', via: 'url', own: true, workspace: 'beta' }];
  const plan = await FW.prepare({ from: { label: 'nova', id: N.id }, epoch: 3, computers: links, url: alpha.base, ssh: null });
  await dropFollowing({ label: 'nova' });
  A.use();
  N.use();
  const body = F.makeNotice({ to: plan.to, target: { label: 'beta', id: B.id }, epoch: 3, grant: plan.grants.beta });
  B.use();
  const r = await F.applyNotice(body, { dir: B.ws, callerTokenId: novaTok.id });
  assert.equal(r.following, true, JSON.stringify(r));
  B.use();
  assert.equal(T.verifyToken(novaTok.token), null, 'nova commands beta no more');
  const t = T.storedTokens();
  assert.equal(t.length, 1);
  assert.equal(t[0].hub, true, 'the token beta made is a hub token');
  A.use();
  const m = S.loadMachines().find((x) => x.info && x.info.workspace === 'beta');
  assert.ok(m, 'alpha lists beta');
  B.use();
  assert.ok(T.verifyToken(m.token), 'the token alpha holds opens beta');
});

test('a refused notice keeps its code in the outbox', async () => {
  N.use();
  S.putMachine({ name: 'beta', label: 'beta', via: 'url', url: 'https://beta.example.test', token: 'hop_' + 'n'.repeat(40), info: { workspace: 'beta' } });
  F.handOver({ to: { label: 'alpha', id: A.id, url: alpha.base }, epoch: 4, computers: [{ name: 'beta', label: 'beta', id: B.id }], grants: { beta: 'g' } });
  await F.sendNotices({ endpointOf: async () => ({}), send: async () => ({ status: 403, json: { code: 'grant-other' } }) });
  N.use();
  const e = JSON.parse((await import('node:fs')).readFileSync((await import('node:path')).join(N.home, '.state', 'follow.json'), 'utf8')).outbox.find((x) => x.name === 'beta');
  assert.equal(e.state, 'refused');
  assert.equal(e.code, 'grant-other', 'the refusal says why');
});

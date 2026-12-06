// The label of a computer that follows by a grant claim (the setup of claim.test.mjs).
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


// A computer that follows by a grant claim and is not listed on the new hub yet gets the label of its brain (the grant
// names it), not its host name (second real run: A and B were shown as their host names on C).
test("a computer that follows and is new here is labelled by its workspace label", async () => {
  const oldTok = resetB();
  N.use();
  S.saveMachines([]);
  F.expectFollowers({ computers: [{ label: "beta", id: B.id }], epoch: 1 });
  B.use();
  const r = await F.applyNotice(noticeFor(B), { dir: B.ws, callerTokenId: oldTok.id });
  assert.equal(r.following, true);
  N.use();
  const list = S.loadMachines();
  assert.equal(list.length, 1);
  assert.equal(list[0].label, "beta");
});

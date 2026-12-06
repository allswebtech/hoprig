// The list of links in a move carries the SSH address of a computer linked by SSH (sealed for the new computer only), so the
// new hub can reach it to finish its follow when that computer cannot dial the new hub (found by the replay with real
// computers: the new hub had no way to reach a computer the old one had added by SSH).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { moveWorld } from './world.mjs';

const W = await moveWorld('hmove-linktarget');
const { A, N } = W;
test.after(() => W.cleanup());

test('an SSH link keeps its target in the staged list, a link by address does not get one', async () => {
  A.use();
  const { putMachine } = await import('../../src/machines/store.mjs');
  putMachine({ name: 'sigma', label: 'sigma', via: 'ssh', target: 'dev@sigma.example.test', remoteHost: '127.0.0.1', remotePort: 7433, token: 'hop_made-up-sigma-token-0000000000000000000', own: true });
  const look = await W.page(A, 'POST', '/api/move/look', {});
  const start = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen });
  assert.equal(start.status, 200, JSON.stringify(start));
  const list = JSON.parse(fs.readFileSync(path.join(N.home, '.state', 'move-in', 'stage', 'links', 'links.json'), 'utf8'));
  assert.equal(list.find((l) => l.name === 'sigma').target, 'dev@sigma.example.test');
  assert.equal('target' in list.find((l) => l.name === 'gamma'), false);
  assert.equal(JSON.stringify(list).includes('made-up-sigma-token'), false, 'still no token');
});

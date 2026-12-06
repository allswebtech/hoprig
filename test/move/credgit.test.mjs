// The receiver takes in the credentials group only what the credentials move itself carries: never a .git file.
import assert from 'node:assert/strict';
import test from 'node:test';
import { moveWorld } from './world.mjs';
import { makeParts, sampleEntries } from './helpers.mjs';

const W = await moveWorld('hmove-credgit');
const { A, N } = W;
test.after(() => W.cleanup());

const send = async (entries) => {
  const exp = (await W.hub(N, 'POST', '/api/move/expect', { from: 'alpha' })).json;
  const { parts } = await makeParts(W, { entries, nonce: exp.nonce, partBytes: 4096 });
  let r;
  for (const p of parts) r = await W.hub(N, 'POST', '/api/move/receive', { sealed: p.toString('base64') });
  return r;
};

test('a bundle with a file under credentials/.git is refused before anything is staged', async () => {
  const r = await send([...sampleEntries(A.home), { g: 'credentials', p: '.git/config', data: '[core]\n\tsample = 1\n' }]);
  assert.ok(r.status >= 400, JSON.stringify(r));
  const st = await W.page(N, 'GET', '/api/move/state');
  assert.equal(st.json.incoming, null);
});

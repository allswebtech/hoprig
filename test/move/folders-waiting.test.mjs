// On the new hub: the chats that moved in without their project folder are counted each time the state is asked, one line
// on the move card; the line goes when the folder is there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-folders-wait');
const { A, N } = W;
test.after(() => W.cleanup());

test('a moved chat whose folder is missing is one line on the new hub, gone when the folder is made', async () => {
  A.use();
  const cwd = path.join(A.home, 'Workspace', 'projects', 'demo');
  fs.writeFileSync(path.join(A.home, '.state', 'chats.json'), JSON.stringify([{ id: '12121212-1212-4121-8121-121212121212', cwd, profile: 'shop-api', at: 1 }]), { mode: 0o600 });
  await fullMove(W);
  const s = (await W.page(N, 'GET', '/api/move/state')).json;
  assert.equal(s.foldersWaiting && s.foldersWaiting.count, 1);
  assert.equal(s.foldersWaiting.words, '1 chat waits for its project folder: get it in Workspace.');
  fs.mkdirSync(path.join(N.home, 'Workspace', 'projects', 'demo'), { recursive: true });
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.foldersWaiting, undefined, 'the line is gone');
});

test('the move card shows the line', () => {
  const src = fs.readFileSync(new URL('../../web/move.js', import.meta.url), 'utf8');
  assert.match(src, /s\.foldersWaiting \? h\('p\.hint', s\.foldersWaiting\.words\)/);
});

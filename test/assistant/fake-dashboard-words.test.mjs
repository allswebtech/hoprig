// The stand-in dashboard of Tia's tests (fake-dashboard.mjs) refuses a folder outside in the real dashboard's words
// (src/chat/deletes.mjs OUTSIDE_FOLDERS), never "the allowed roots", a name the page does not use (lane yfix, item 8).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeOps } from './fake-dashboard.mjs';
import { OUTSIDE_FOLDERS } from '../../src/chat/deletes.mjs';

test('the stand-in refuses a session or a chat outside the folders in the page\'s words', async () => {
  const ops = new FakeOps();
  const profile = ops.s.profiles[0].name;
  await assert.rejects(ops.startSession({ computer: 'this', folder: '/not/allowed', profile, mode: 'new' }), (e) => e.status === 400 && e.message === OUTSIDE_FOLDERS);
  await assert.rejects(ops.startChat({ computer: 'this', folder: '/not/allowed', profile }), (e) => e.status === 400 && e.message === OUTSIDE_FOLDERS);
});

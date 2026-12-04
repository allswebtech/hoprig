// A chat whose provider refused the sign-in (v.limit.error 'auth', src/chat/providerlimit.mjs) is no usage limit: its
// state says so (web/chat/words.js chatState), in the title line and the session list of the App.
import assert from 'node:assert/strict';
import test from 'node:test';

const { chatState } = await import('../../web/chat/words.js');

test('LBL-21: a refused sign-in reads Sign-in refused, a usage limit stays Limit reached', () => {
  const v = { status: 'waiting', lastEnd: 'limit', hasMessage: true };
  assert.deepEqual(chatState({ ...v, limit: { error: 'auth', text: 'Failed to authenticate. API Error: 401' } }), { key: 'limit', text: 'Sign-in refused' });
  assert.deepEqual(chatState({ ...v, limit: { text: 'You have hit your limit' } }), { key: 'limit', text: 'Limit reached' });
  assert.equal(chatState({ ...v, status: 'working', turn: true, limit: { error: 'auth' } }).key, 'working', 'a new turn runs: Working');
});

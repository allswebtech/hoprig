// W2-6: on a phone Fork was under the folded More, three presses and a scroll away, though it is a step of the work
// like Rewind. It now stands under Now, right after Rewind (web/chat/header.js phoneGroups).
import assert from 'node:assert/strict';
import test from 'node:test';
import './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const { phoneGroups } = await import('../../web/chat/header.js');

test('W2-6: Fork is in sight under Now, right after Rewind; the rest of More stays folded', () => {
  const v = { title: 'Fix the cart', cwd: '/w/shop', short: '~/w/shop', status: 'waiting', profile: { name: 'p', label: 'P' }, engine: { id: 'claude', capabilities: { fork: true, rewind: true, compact: true } }, handsOff: { on: false } };
  const groups = phoneGroups(v, { view: 'normal' });
  const now = groups.find((g) => g.title === 'Now').items.map((x) => x.value);
  assert.ok(now.includes('fork'), now.join(','));
  assert.equal(now.indexOf('fork'), now.indexOf('rewind') + 1, 'beside Rewind');
  const more = groups.find((g) => g.title === 'More');
  assert.ok(!more.items.some((x) => x.value === 'fork'), 'no second Fork under More');
  assert.equal(more.fold, true);
});

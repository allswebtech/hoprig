// One seam for the screen socket over two devices (src/ios/simulator.mjs bothDevices): a preview's id reaches the
// Android emulator, the same id with -ios the iPhone simulator; either may be missing.
import assert from 'node:assert/strict';
import test from 'node:test';

const { bothDevices, IOS_ID } = await import('../../src/ios/simulator.mjs');

const dev = (name) => {
  const log = [];
  return { log, status: (id) => ({ state: 'ready', who: name, id }), screen: async (id) => log.push(['screen', id]), input: async (id, ev) => log.push(['input', id, ev.type]), shot: async (id) => log.push(['shot', id]) };
};

test('the -ios ids reach the simulator, the rest the emulator; none at all is null', async () => {
  const a = dev('android');
  const i = dev('iphone');
  const both = bothDevices(a, i);
  assert.equal(IOS_ID('a1b2c3d4e5f6'), 'a1b2c3d4e5f6-ios');
  assert.deepEqual(both.status('a1b2c3d4e5f6'), { state: 'ready', who: 'android', id: 'a1b2c3d4e5f6' });
  assert.deepEqual(both.status('a1b2c3d4e5f6-ios'), { state: 'ready', who: 'iphone', id: 'a1b2c3d4e5f6' });
  await both.input('a1b2c3d4e5f6-ios', { type: 'tap' });
  await both.shot('a1b2c3d4e5f6');
  assert.deepEqual(i.log, [['input', 'a1b2c3d4e5f6', 'tap']]);
  assert.deepEqual(a.log, [['shot', 'a1b2c3d4e5f6']]);
  const onlyAndroid = bothDevices(a, null);
  assert.equal(onlyAndroid.status('a1b2c3d4e5f6-ios'), null);
  await assert.rejects(onlyAndroid.shot('a1b2c3d4e5f6-ios'), /no such device here/);
  assert.equal(bothDevices(null, null), null);
});

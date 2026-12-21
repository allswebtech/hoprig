// A store card (do_act on store.p.upload, promote or submit) rests on the release it was made for: its version, and for
// an upload the sha256 of each build file. A rebuild or a new version between the card and his tap makes it stale.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('storecard');
test.after(() => box.cleanup());
const { do_act } = await import('../../src/assistant/catalogtools.mjs');

const write = (root, rel, text) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const ROOT = path.join(box.workspace, 'projects', 'phone', 'code', 'shop');
write(ROOT, 'pubspec.yaml', 'name: shop\nversion: 1.4.0+45\n');
write(ROOT, 'store/store.json', JSON.stringify({ android: { package: 'com.example.shop' }, ios: { appId: '1234567890' } }));
write(ROOT, 'build/app/outputs/bundle/release/app-release.aab', 'bundle 45');
write(ROOT, 'build/ios/ipa/shop.ipa', 'ipa 45');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const card = (act, args = {}) => do_act.before({}, { act, args: { target: 'shop', ...args } });
const rests = async (act, args) => (await card(act, args)).store;

test('a store card carries the version and the sha256 of each build file; a rebuild or a new version makes it stale', async () => {
  assert.deepEqual(await rests('store.p.upload'), { version: '1.4.0', aab: sha('bundle 45'), ipa: sha('ipa 45') });
  assert.equal((await rests('store.p.upload', { version: '1.3.0' })).version, '1.3.0', 'the version asked for');
  assert.deepEqual(await rests('store.p.promote', { share: 10 }), { version: '1.4.0' }, 'a promote sends no build file');
  assert.deepEqual(await rests('store.p.submit'), { version: '1.4.0' });

  const made = await card('store.p.upload');
  assert.deepEqual(await card('store.p.upload'), made, 'nothing changed: the same before-state');
  write(ROOT, 'build/app/outputs/bundle/release/app-release.aab', 'bundle 46');
  assert.notDeepEqual(await card('store.p.upload'), made, 'a rebuild between the card and the tap');
  const rebuilt = await card('store.p.upload');
  write(ROOT, 'pubspec.yaml', 'name: shop\nversion: 1.5.0+46\n');
  assert.equal((await rests('store.p.upload')).version, '1.5.0');
  assert.notDeepEqual(await card('store.p.upload'), rebuilt, 'a new version between the card and the tap');

  assert.equal(await rests('store.p.upload', { target: 'no-such-app' }), null, 'an app the workspace does not have: nothing to rest on');
});

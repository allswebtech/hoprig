// "API via TRouteAI" twice in a chat's provider menu. The built-in gateway add-on writes its provider under the name
// "api" (src/addons/gateways.mjs), so a computer with one gateway profile and the add-on has one entry. The second entry
// comes from the hub: its own gateway provider, with the same label and kind but another account (another address or
// key: src/hubprov/feature.mjs keeps such a row). The menu then says which one is the hub's, so the two entries differ.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { madeUpKey } from './helpers.mjs';
import '../chat/fakedom.mjs'; // the page's modules want a document

sandbox('hubprov-samelabel');
const { writeProfile, listProfiles, publicProfile } = await import('../../src/profiles.mjs');
const { findAddon } = await import('../../src/addons/index.mjs');
const { providerSub } = await import('../../web/chat/header.js');

test('one gateway profile and the built-in gateway add-on: one entry', () => {
  writeProfile('api', { label: 'API via TRouteAI', env: { ANTHROPIC_AUTH_TOKEN: madeUpKey('gw'), ANTHROPIC_BASE_URL: 'https://gateway.example.test' } });
  const addon = findAddon('trouteai');
  assert.ok(addon && typeof addon.profile === 'function', 'the add-on is built in');
  const p = addon.profile();
  assert.equal(p.name, 'api', 'the add-on writes the same provider file, not a second one');
  // What `addons setup` writes with Enter at its question ("Enter replaces"): the same name.
  writeProfile(p.name, { label: p.label, prerun: p.prerun, env: { ...p.env, [p.tokenVar]: madeUpKey('gw2') } });
  const labels = listProfiles().filter((x) => x.label === 'API via TRouteAI').map((x) => x.name);
  assert.deepEqual(labels, ['api'], 'one entry');
});

test('the hub\'s provider of the same label, kept as another account, is told apart in the menu', () => {
  const own = { ...publicProfile({ name: 'api', label: 'API via TRouteAI', kind: 'api', env: {} }), limited: null };
  const hub = { ...publicProfile({ name: 'hub-api', label: 'API via TRouteAI', kind: 'api', hub: true, env: {} }), limited: null };
  assert.equal(providerSub(own), 'API · Available');
  assert.equal(providerSub(hub), 'API · from your main computer · Available');
  assert.notEqual(providerSub(own), providerSub(hub), 'two entries of one label do not read the same');
  assert.equal(providerSub({ ...hub, hubOffline: true }), 'API · Your main computer is offline', 'offline: said once, in the words of the other pages');
  const sub = { ...publicProfile({ name: 'hub-subscription', label: 'Claude subscription', kind: 'subscription', hub: true, env: {} }), hubOffline: true, signedIn: false, limited: null };
  assert.equal(providerSub(sub), 'Plan · from your main computer · Not signed in', 'a state that does not say it: the word stays');
});

// The versions this Hoprig sets up, said once more in package.json (`hoprig.pins`): an update reads them from the
// package.json of the Hoprig it is about to install (src/setup/selfupdate.mjs pinsOf), to bring the gateway to
// the pin of the Hoprig that runs after the update. They must be the ones the code itself sets up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { GATEWAY_PIN } from '../src/addons/gateways.mjs';
import { CLOUDFLARED_VERSION } from '../src/addons/publiclink.mjs';
import { pinsOf } from '../src/setup/selfupdate.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('hoprig.pins in package.json equals the gateway pin and the link helper version', () => {
  assert.deepEqual(pkg.hoprig && pkg.hoprig.pins, { trouteai: GATEWAY_PIN, cloudflared: CLOUDFLARED_VERSION });
});

test('pinsOf reads only well-formed versions, and nothing from an older package.json', () => {
  assert.deepEqual(pinsOf(pkg), { trouteai: GATEWAY_PIN, cloudflared: CLOUDFLARED_VERSION });
  assert.deepEqual(pinsOf({ version: '0.4.27' }), {}, 'a Hoprig before the field says no pin');
  assert.deepEqual(pinsOf({ hoprig: { pins: { trouteai: '1.2.0; rm -rf ~', cloudflared: 7, other: '1.0.0' } } }), {});
  assert.deepEqual(pinsOf(null), {});
});

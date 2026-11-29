// The settings answer carries the one sentence that says why the provider in use was chosen (the Providers page shows
// it), and a stand-in of src/autoswitch.mjs without that function leaves it null instead of failing the answer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = fs.readFileSync(new URL('../../src/server/server.mjs', import.meta.url), 'utf8');
const at = src.indexOf('function settingsView()');
const view = src.slice(at, src.indexOf('backend: { kind: backend.kind', at));

test('settingsView holds autoSwitch and autoWhy beside it, null when the module has no such function', () => {
  assert.match(view, /autoSwitch: autoswitch\.getAutoSwitch\(\),/);
  assert.match(view, /autoWhy: typeof autoswitch\.autoWhy === 'function' \? autoswitch\.autoWhy\(\) : null,/);
});

test('the route that saves the Auto settings passes the mode on to setAutoSwitch', () => {
  assert.match(src, /autoswitch\.setAutoSwitch\(b\.autoSwitch\)/);
});

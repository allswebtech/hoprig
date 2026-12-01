// The browser module of the Check (src/check/browser.mjs), moved from tools/chrome.mjs: where it looks for a browser,
// and that the old address still hands out the same functions.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CHROME_PATHS, findChrome, launchChrome } from '../../src/check/browser.mjs';
import * as old from '../../tools/chrome.mjs';

test('it also looks for a snap Chromium and for Edge', () => {
  assert.ok(CHROME_PATHS.includes('/snap/bin/chromium'), 'a snap Chromium');
  assert.ok(CHROME_PATHS.some((p) => /microsoft-edge/.test(p)), 'Edge on Linux');
  assert.ok(CHROME_PATHS.some((p) => /Microsoft Edge/.test(p)), 'Edge on macOS or Windows');
});

test('tools/chrome.mjs still hands out the same functions', () => {
  assert.equal(old.launchChrome, launchChrome);
  assert.equal(old.findChrome, findChrome);
});

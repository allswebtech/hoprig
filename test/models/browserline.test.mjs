// How a session runs a browser check, said once where it is needed: one line in the working rules and in the running
// helper's prompt only (src/models/tiers.mjs BROWSER_CHECKS), tools first by the measured cost (the numbers and where
// they come from are in the coding kit's prove.md, test/skillhub/coding-kit-light.test.mjs), and the new-project
// skill's testing words ask for Playwright's default workers on a shared computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const { BROWSER_CHECKS, agentsFor, pickTiers } = await import('../../src/models/tiers.mjs');
const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('the line says tools first: a known flow as a script, exploring by text snapshot, a browser MCP only when asked; one browser for the matrix, files for results, Lighthouse one at a time; short', () => {
  for (const w of [/a known flow as a Playwright script \(sandbox on\)/, /exploring by text snapshot/, /a browser MCP only when asked/, /one browser, a context per size, theme and language/, /results and pictures to files/, /Lighthouse one at a time/]) assert.match(BROWSER_CHECKS, w);
  // The order is the measured cost (skills/coding-kit/references/prove.md): script, text snapshot, MCP.
  assert.ok(BROWSER_CHECKS.indexOf('script') < BROWSER_CHECKS.indexOf('text snapshot') && BROWSER_CHECKS.indexOf('text snapshot') < BROWSER_CHECKS.indexOf('MCP'));
  assert.ok(Buffer.byteLength(BROWSER_CHECKS) <= 240, `${Buffer.byteLength(BROWSER_CHECKS)} bytes: about 45 tokens`);
});

test('the line sends no session to a browser with the sandbox off, nor to the connector by default', () => {
  // Playwright's own chromium.launch() adds --no-sandbox unless chromiumSandbox is true: the script keeps it on.
  assert.match(BROWSER_CHECKS, /\(sandbox on\)/);
  assert.doesNotMatch(BROWSER_CHECKS, /the Playwright connector|full Chrome only/);
});

test('only the running helper\'s prompt has it, once, before its skill sentence', () => {
  const a = agentsFor(pickTiers({ models: [{ id: 'sonnet' }, { id: 'opus' }, { id: 'fable' }] }));
  assert.equal(a['hoprig-runner'].prompt.split(BROWSER_CHECKS).length, 2, 'once in the runner');
  assert.ok(a['hoprig-runner'].prompt.indexOf(BROWSER_CHECKS) < a['hoprig-runner'].prompt.indexOf('Where an installed skill fits'));
  for (const n of ['hoprig-coder', 'hoprig-thinker']) assert.ok(!a[n].prompt.includes('Browser checks'), n);
  for (const x of Object.values(a)) assert.ok(!x.description.includes('Browser checks'), 'never in a description, which every request carries');
});

test('the working rules carry the same line once', () => {
  const lines = read('templates/working-rules.md').split('\n');
  assert.deepEqual(lines.filter((l) => l.includes('Browser checks')), [`- ${BROWSER_CHECKS}`]);
});

test('the testing words: Playwright\'s default workers on a shared computer, more only in CI shards', () => {
  const t = read('templates/skills/new-project/references/testing.md').replace(/\s+/g, ' ');
  assert.match(t, /with Playwright's default workers \(half the processor cores\) on a computer others share; more only in CI shards\./);
  assert.doesNotMatch(t, /full parallelism|as many workers as the computer runs/);
});

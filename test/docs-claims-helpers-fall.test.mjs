// The lead's rule for the fall of helpers, said in one sentence wherever the fall is described: README (Lead model),
// docs/PROVIDERS.md (Helpers on another provider) and the page (web/leadswitch.js, under Helpers run on), and held to
// the code: neither the route (src/models/helpers.mjs) nor the router (src/router.mjs) lets a helper fall to a sign-in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (t) => t.replace(/\s*\n\s*/g, ' ');
const RULE = 'Helpers never fall to a Claude plan, this session\'s own sign-in neither: a Claude plan\'s limit is spent only by your choice, so with no API key or gateway left to fall to, the helper gets its provider\'s own answer and the lead goes on.';

test('helpers-fall words: one sentence in the README, the providers doc and the page', async () => {
  assert.ok(flat(read('README.md')).includes(RULE), 'README');
  assert.ok(flat(read('docs/PROVIDERS.md')).includes(RULE), 'docs/PROVIDERS.md');
  const { HELPERS_FALL } = await import('../web/leadswitch.js');
  assert.equal(HELPERS_FALL, RULE, 'the page');
});

test('helpers-fall words: the code holds it, in the route and in the router', () => {
  assert.match(read('src/models/helpers.mjs'), /if \(!q \|\| !takesHelpers\(q\)\) continue;/);
  assert.match(read('src/router.mjs'), /helperTargets\(route, helperName, profiles, \(p\) => mayCarry\(p\) && !billedOutOfOrder\(\[p\.name\]\)\.length\)/);
});

// What docs/PROVIDERS.md says about the Providers page, held to the page and the routes that do it (the walk of
// 2 Dec 2026). Each claim reads the page and the code as text: a sentence changed alone fails, and so does the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const DOC = flat(read('docs/PROVIDERS.md'));

test('PROVIDERS-3: the OpenAI chip shows wherever Hoprig knows a gateway, installed or not, and the docs say so once', () => {
  // The page: the chip is there with a gateway in the list the server sends, which holds a gateway that is not installed too.
  assert.match(read('web/addsheet.js'), /filter\(\(p\) => !p\.via \|\| \(data\.gateways \|\| \[\]\)\.length > 0\)/);
  const route = read('src/server/accounts.mjs');
  assert.match(route, /\.\.\.\(await g\.status\(\)\), defaults:/, 'a gateway is listed with its state (installed or not), never left out for it');
  assert.ok(!DOC.includes('OpenAI only on a computer that has a gateway'), 'the sentence that read as "only with a gateway installed" is gone');
  assert.ok(DOC.includes('The OpenAI chip is there before any gateway is installed: Claude Code speaks Claude\'s API, OpenAI\'s needs a gateway to translate, and **Add** sets TRouteAI up first when it is not there yet.'));
  assert.ok(DOC.includes('Where Hoprig does not set TRouteAI up itself, the chip opens the gateway steps of Add provider instead.'));
  assert.ok(!DOC.includes('Without such a TRouteAI the chip opens the gateway steps'));
});

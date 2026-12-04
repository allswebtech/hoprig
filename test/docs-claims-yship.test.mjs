// docs/OPERATOR.md and docs/GO-LIVE.md, the sentences the Go live and Tia acts walk found false or missing: each one
// is asked of the code it describes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { detectLimit } from '../src/operator/detect/limit.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('TIAACTS-1: the limit rule row says a chat is not moved, and the code moves none', () => {
  const raw = fs.readFileSync(new URL('../docs/OPERATOR.md', import.meta.url), 'utf8');
  const row = raw.split('\n').find((l) => l.startsWith('| limit | When a session stops at a usage limit'));
  assert.ok(row, 'the rules table has its limit row');
  assert.match(row, /\(a chat is not moved: its item says to open the chat and press \*\*Move to another provider\*\*\)/);
  const at = new Date(Date.now() - 60_000).toISOString();
  const chat = { name: 'chat-1', chatId: 'c1', provider: 'one', nextProvider: 'two', nextProviderLabel: 'Two', canSwitch: false, limitRuleOn: true, limit: { at, text: 'limit reached', source: 'hook' } };
  const [item] = detectLimit({ sessions: [chat] });
  assert.ok(!item.acts.some((a) => (a.id || a) === 'switch'), 'a chat item has no switch: the rule has nothing to do');
  assert.equal(item.target.to, null);
  assert.match(item.why, /open the chat and press Move to another provider/);
});

test('GOLIVE-7: GO-LIVE says how a running check is stopped, and what is kept of it', async () => {
  const page = read('docs/GO-LIVE.md');
  assert.doesNotMatch(page, /cannot be stopped from the page or the command line/);
  assert.match(page, /\*\*Stop the check\*\* on its card ends it \(its command and what that started\), and Ctrl\+C ends one started with `hoprig ship check`: the run is kept as "not counted: you stopped it", neither a pass nor a fail\./);
  const { STOPPED } = await import('../src/ship/check.mjs');
  assert.equal(STOPPED, 'you stopped it');
  const web = fs.readFileSync(new URL('../web/ship.js', import.meta.url), 'utf8');
  assert.match(web, /'Stop the check'/);
});

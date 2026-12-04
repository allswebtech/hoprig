// My order with a provider under the work's tier first (design E, E7): the order is his word, and the sentence of the
// Providers page and of `hoprig auto status` says what that means and what to do; a provider that serves the tier gets no such line.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-order-word-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');

test('a weaker provider first in My order: the sentence ends with what that means and what to do', () => {
  P.writeProfile('plank', { label: 'Plan K', models: 'opus=some-other-model', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_AUTH_TOKEN: 'made-up-k' } });
  P.writeProfile('planb', { label: 'Plan B', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_AUTH_TOKEN: 'made-up-b' } });
  A.setAutoSwitch({ enabled: true, order: ['plank', 'planb'], mode: 'order' });
  const why = A.autoWhy();
  assert.equal(why.sentence, 'Plan K: first in your order. It has no model as strong as Opus, so work runs on a weaker model there. To change that, move another provider to the top.');
  assert.ok(A.autoStatusLines().some((l) => l.includes('move another provider to the top')));
});

test('a provider that serves the tier first: no such line; where Hoprig chooses it is left out with its reason', () => {
  A.setAutoSwitch({ order: ['planb', 'plank'], mode: 'order' });
  assert.equal(A.autoWhy().sentence, 'Plan B: first in your order.');
  A.setAutoSwitch({ order: ['plank', 'planb'], mode: 'chooses' });
  const why = A.autoWhy();
  assert.equal(why.chosen, 'Plan B');
  assert.ok(why.left_out.some((l) => l.reason === 'Plan K serves no model of Opus level.'), JSON.stringify(why));
});

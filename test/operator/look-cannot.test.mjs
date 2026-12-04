// TIAACTS-19: Tia's look switch is on, yet no look can start on her provider (its models were never asked for). The
// item of the failed run says so on its card, with the provider's label and the place that mends it, not only the
// settings data. Made-up providers in a temporary home; no look starts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { texts } from '../chat/fakedom.mjs';

const box = sandbox('operator-look-cannot');
test.after(() => box.cleanup());

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = { hash: '#/operator', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const { looks } = await import('../../src/operator/look.mjs');
const { findingPart } = await import('../../web/operator-look.js');

const keyk = { name: 'keyk', kind: 'api', label: 'Key K', models: '', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_API_KEY: 'made-up-key-for-a-test' } };
const cfg = { assistant: { enabled: true, accounts: ['keyk'], level: 'handsoff', dailyCapUsd: 5 }, operator: { acts: true, look: { on: true } } };
const accounts = async () => ({ profiles: [keyk], autoSwitch: { enabled: false } });
const item = { id: 'unknown-00000000cafe', kind: 'unknown', subject: 'Work run 20261202-193418-926a5693', facts: [], target: { case: 'reason', project: 'app' } };

test('TIAACTS-19: with the switch on and the models of Key K not known, the item says the look waits for them', async () => {
  let cur = cfg;
  const lk = looks({ ctx: { config: () => cur }, runner: () => ({ start: () => assert.fail('no look may start') }), accounts });
  const v = await lk.view();
  assert.match(String(v.cannot), /^the models of Key K have not been asked for yet/);
  await lk.tick({ items: [item] });
  const f = lk.about(item.id);
  assert.equal(f.state, 'cannot');
  const part = findingPart(item, f, () => {});
  const words = texts(part).join(' ');
  assert.match(words, /Tia's look waits: Key K's models are not known yet/);
  assert.match(words, /Open Providers/);
  assert.doesNotMatch(words, /keyk/);
  cur = { ...cfg, operator: { acts: true, look: { on: false } } };
  assert.equal(lk.about(item.id), null, 'with the switch off nothing is said of a look');
});

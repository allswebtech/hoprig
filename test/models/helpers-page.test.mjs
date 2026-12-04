// M6 and M7 of helpers on another provider: the choice on the page and its words. GET /api/models/others also answers
// the providers "Helpers run on" lists (a sign-in with why it cannot), GET /api/models/lead with helpers= the line for
// helpers there; web/leadswitch.js draws the row above "Use other providers" while Lead is on, with Change beside a
// kind's line, and nothing of it for another coding tool or with Lead off.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { byClass, texts } from '../chat/fakedom.mjs';

const box = sandbox('helpers-page');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { modelsFeature } = await import('../../src/models/feature.mjs');
const { NO_HELPERS_PROVIDER, SIGNIN_WHY } = await import('../../src/models/helpers.mjs');

writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
writeProfile('max2', { label: 'Max two', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-klmnopqrst' } });
writeProfile('kimi', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8281', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'kimi-test-0123456789' } });
writeProfile('paid', { label: 'Paid key', env: { ANTHROPIC_API_KEY: 'sk-' + 'ant-api-test-abcdefghij' } });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fetchImpl = async (u) => new Response(JSON.stringify({ data: (String(u).includes('8281') ? ['kr/claude-sonnet-4.5', 'claude-opus-5-5'] : ['claude-sonnet-4-5', 'claude-opus-4-6']).map((id) => ({ id })) }));
const feature = modelsFeature({ HttpError, readJson: async () => ({}) }, { fetchImpl });
const route = (re) => feature.routes.find(([m, r]) => m === 'GET' && String(r) === String(re))[2];
const others = route(/^\/api\/models\/others$/);
const lead = route(/^\/api\/models\/lead$/);
const q = (s) => new URLSearchParams(s);

test('M6: the others route also lists Helpers run on: a key or gateway can, a sign-in says why; names only', async () => {
  const r = await others(null, null, q('provider=max'));
  assert.deepEqual(r.helpers.map((p) => [p.name, p.label, p.paid, p.can]).sort(), [['kimi', 'Kimi', false, true], ['max2', 'Max two', false, false], ['paid', 'Paid key', true, true]]);
  assert.equal(r.helpers.find((p) => p.name === 'max2').why, SIGNIN_WHY);
  assert.equal(r.helpersNone, undefined);
  assert.ok(Array.isArray(r.providers), 'the ticks of Use other providers as before');
  for (const bit of ['sk-', '127.0.0.1', '8281']) assert.ok(!JSON.stringify(r).includes(bit), bit);
});

test('M6: the lead route with helpers= says the line for helpers there; a sign-in is refused in M7\'s words', async () => {
  const r = await lead(null, null, q('provider=max&tool=claude&helpers=kimi'));
  assert.equal(r.can, true);
  assert.deepEqual(r.line.split('\n'), ['The lead stays on Max. Helpers run on Kimi:', 'Running and recording: kr/claude-sonnet-4.5, low effort', 'Writing and reviewing code: claude-opus-5-5, medium effort', 'Hard thinking: claude-opus-5-5, high effort (Fable is not served here)']);
  const paid = await lead(null, null, q('provider=max&tool=claude&helpers=paid'));
  assert.equal(paid.line.split('\n').at(-1), 'Every part the lead hands out is paid per token on Paid key.');
  const named = await lead(null, null, q('provider=max&tool=claude&helpers=kimi&models=coder%3Dkr%2Fclaude-sonnet-4.5'));
  assert.match(named.line, /Writing and reviewing code: kr\/claude-sonnet-4\.5, medium effort/, 'a kind\'s model named in its place');
  assert.match(named.line, /Hard thinking: claude-opus-5-5/, 'and only there');
  await assert.rejects(lead(null, null, q('provider=max&tool=claude&helpers=max2')), (e) => e.status === 400 && e.message === 'Helpers cannot run on Max two inside this chat: a Claude sign-in is used only by Claude Code signed in as it. Tick Max two under Use other providers: a part then runs there as a session of its own.');
  await assert.rejects(lead(null, null, q('provider=max&tool=claude&helpers=kimi&models=runner%3Dgpt-9')), (e) => e.status === 400 && /does not serve "gpt-9"/.test(e.message));
  assert.deepEqual(await lead(null, null, q('provider=max&tool=claude')), await lead(null, null, q('provider=max&tool=claude&helpers=max')), 'the own provider: Lead as today');
});

test('M7: no other provider that can take helpers: the one line that says so', async () => {
  const r = await others(null, null, q('provider=kimi'));
  assert.ok(r.helpers.some((p) => p.can), 'paid can');
  const lone = sandbox('helpers-page-lone');
  try {
    const { writeProfile: w } = await import('../../src/profiles.mjs');
    w('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
    const f = modelsFeature({ HttpError, readJson: async () => ({}) }, { fetchImpl }).routes.find(([, r]) => String(r) === String(/^\/api\/models\/others$/))[2];
    const none = await f(null, null, q('provider=max'));
    assert.equal(none.helpersNone, NO_HELPERS_PROVIDER);
    assert.equal(NO_HELPERS_PROVIDER, 'You have no API key or gateway provider for Claude Code, so helpers run on this chat\'s provider.');
  } finally {
    lone.cleanup();
  }
});

test('M6: the page: Helpers run on above Use other providers while Lead is on; a choice is told and its line asked', async () => {
  globalThis.location ||= { hash: '', search: '', pathname: '/' };
  const asked = [];
  globalThis.fetch = async (u) => {
    asked.push(String(u));
    const body = /\/api\/models\/others/.test(String(u))
      ? { providers: [{ name: 'kimi', label: 'Kimi', tools: ['claude'], paid: false, limited: null }], helpers: [{ name: 'kimi', label: 'Kimi', paid: false, limited: null, can: true, why: null }, { name: 'paid', label: 'Paid key', paid: true, limited: { until: null }, can: true, why: null }, { name: 'max2', label: 'Max two', paid: false, limited: null, can: false, why: SIGNIN_WHY }] }
      : /helpers=kimi/.test(String(u)) ? { can: true, line: 'The lead stays on Max. Helpers run on Kimi:\nWriting and reviewing code: claude-opus-5-5, medium effort' } : { can: true, line: 'Writing and reviewing code: Opus, medium effort' };
    return { ok: true, status: 200, json: async () => body };
  };
  const { HELPERS_LABEL, HELPERS_OWN, OTHERS_LABEL, leadSwitch } = await import('../../web/leadswitch.js');
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const told = [];
  const n = leadSwitch({ value: true, provider: 'max', onchange: () => {}, others: [], onothers: () => {}, helpers: null, onhelpers: (x) => told.push(x) });
  await settle();
  const all = texts(n);
  assert.ok(all.indexOf(HELPERS_LABEL) >= 0 && all.indexOf(HELPERS_LABEL) < all.indexOf(OTHERS_LABEL), 'above Use other providers');
  const sel = n.querySelector('select[data-key="lead-helpers"]');
  assert.deepEqual(texts(sel), [HELPERS_OWN, 'Kimi', 'Paid key · billed by use · at its limit'], 'only the ones that can be chosen');
  assert.ok(all.includes(`Max two · ${SIGNIN_WHY}`), 'a sign-in listed with why');
  sel.value = 'kimi';
  sel.listeners.change({ target: sel });
  await settle();
  assert.deepEqual(told, [{ provider: 'kimi' }]);
  assert.match(asked.at(-1), /\/api\/models\/lead\?provider=max&tool=claude&helpers=kimi$/);
  const line = texts(byClass(n, 'lead-helpers-line')[0]).join('');
  assert.match(line, /^The lead stays on Max\. Helpers run on Kimi:Writing and reviewing code: claude-opus-5-5, medium effort Change$/);
  assert.ok(n.querySelector('button[data-key="lead-helpers-coder"]'), 'Change beside the kind\'s line');
  // Settings → New sessions says it of the session to come.
  const { HELPERS_OWN_SETTINGS } = await import('../../web/leadswitch.js');
  const fresh = leadSwitch({ value: true, provider: 'max', forNew: true, onchange: () => {}, helpers: null, onhelpers: () => {} });
  await settle();
  assert.equal(texts(fresh.querySelector('select[data-key="lead-helpers"]'))[0], HELPERS_OWN_SETTINGS);
  assert.equal(HELPERS_OWN_SETTINGS, 'The session\'s own provider');
  // Lead off, or another coding tool: nothing of it.
  const off = leadSwitch({ value: false, provider: 'max', onchange: () => {}, helpers: null, onhelpers: () => {} });
  await settle();
  assert.ok(!texts(off).includes(HELPERS_LABEL));
  const oc = leadSwitch({ value: true, provider: 'max', tool: 'opencode', onchange: () => {}, helpers: null, onhelpers: () => {} });
  assert.ok(!texts(oc).includes(HELPERS_LABEL));
  assert.equal(byClass(oc, 'lead-line')[0].textContent, 'Only Claude Code can do this.');
  // A caller without onhelpers (Plan with AI, Tia's settings): as before.
  const before = leadSwitch({ value: true, provider: 'max', onchange: () => {}, others: [], onothers: () => {} });
  await settle();
  assert.ok(!texts(before).includes(HELPERS_LABEL));
});

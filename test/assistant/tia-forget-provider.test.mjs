// A removed provider leaves every list of Tia's that names it: "Providers she may use" (assistant.accounts), her own
// ticks (assistant.others) and "Tia runs on" (assistant.runsOn, back to Automatic). Both Remove routes do it; a name an
// older version left behind (a provider removed before this rule, or by `hoprig rm`) is forgotten at the next start.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('tiaforget');
test.after(() => box.cleanup());
const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { listProfiles, publicProfile, writeProfile } = await import('../../src/profiles.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const tia = await import('../../src/assistant/tia.mjs');

const sub = (name) => writeProfile(name, { label: name, env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + `test-value-${name}` } });
for (const n of ['alpha', 'beta', 'gamma']) sub(n);
// Saved by an older version: "gone" was removed then, and her lists still name it.
saveConfig({
  server: { passwordHash: await hashPassword('right-password') },
  assistant: { enabled: true, accounts: ['alpha', 'beta', 'gamma', 'gone'], others: ['beta', 'gone'], runsOn: 'gone' },
});
const backend = { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {} };
const app = createServer({ backend, watch: false, accounts: { gateways: [] } });
const { port } = await app.listen(0, '127.0.0.1');
test.after(() => app.close());
const base = `http://127.0.0.1:${port}`;
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
const post = (p) => fetch(base + p, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });

const lists = () => {
  const a = loadConfig().assistant;
  return { accounts: a.accounts, others: a.others, runsOn: a.runsOn ?? null };
};
// She resolves as Automatic: the provider she runs on is the one Automatic picks, and the page shows Automatic.
function resolvesAutomatic() {
  const accounts = { profiles: listProfiles().map(publicProfile), autoSwitch: { enabled: false, order: [] } };
  const raw = tia.tiaRaw(loadConfig());
  assert.equal(tia.resolveTia(raw, accounts).runsOn, tia.resolveTia({ ...raw, runsOn: null }, accounts).runsOn);
  assert.equal(tia.savedTiaChoice(raw, accounts).runsOnSet, null);
}

test('a provider removed before is gone from her lists after the next start', () => {
  assert.deepEqual(lists(), { accounts: ['alpha', 'beta', 'gamma'], others: ['beta'], runsOn: null });
  resolvesAutomatic();
});

test('Remove on the provider list: the provider leaves her ticks, her own ticks and Tia runs on', async () => {
  saveConfig({ assistant: { ...loadConfig().assistant, accounts: ['alpha', 'beta', 'gamma'], others: ['beta'], runsOn: 'beta' } });
  assert.equal((await post('/api/profiles/beta/delete')).status, 200);
  assert.deepEqual(lists(), { accounts: ['alpha', 'gamma'], others: [], runsOn: null });
  resolvesAutomatic();
});

test('Remove on the provider page: the same', async () => {
  saveConfig({ assistant: { ...loadConfig().assistant, accounts: ['alpha', 'gamma'], others: ['gamma'], runsOn: 'gamma' } });
  assert.equal((await post('/api/accounts/gamma/delete')).status, 200);
  assert.deepEqual(lists(), { accounts: ['alpha'], others: [], runsOn: null });
  resolvesAutomatic();
});

test('the start rule keeps Auto mode and a row of the hub, which can be missing while the hub is not reached', () => {
  assert.equal(typeof tia.forgetRemovedProviders, 'function', 'nothing forgets a provider removed before');
  saveConfig({ assistant: { ...loadConfig().assistant, accounts: ['auto', 'alpha', 'hub-far', 'lost'], others: ['lost'], runsOn: 'hub-far' } });
  assert.equal(tia.forgetRemovedProviders(), true);
  assert.deepEqual(lists(), { accounts: ['auto', 'alpha', 'hub-far'], others: [], runsOn: 'hub-far' });
  assert.equal(tia.forgetRemovedProviders(), false, 'a second pass changes nothing');
});

test('a provider whose file is there but was not read at this start stays in her lists; only a file that is gone leaves', () => {
  sub('delta');
  saveConfig({ assistant: { ...loadConfig().assistant, accounts: ['alpha', 'delta', 'lost'], others: ['delta'], runsOn: 'delta' } });
  // The list of this start misses alpha and delta (a file that could not be read for a moment): their files are there.
  assert.equal(tia.forgetRemovedProviders({ known: () => [] }), true);
  assert.deepEqual(lists(), { accounts: ['alpha', 'delta'], others: ['delta'], runsOn: 'delta' });
});

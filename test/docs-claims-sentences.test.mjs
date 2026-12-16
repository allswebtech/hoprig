// Sentences of the README and docs/ that were missing after the code changed: Source Control's amend and its stop of a
// merge, what Settings → New sessions holds, Test on a provider behind a stopped gateway and the two files of the
// gateway's state, and whose providers a chat on a linked computer uses. Each one is asked of the code it describes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const flat = (f) => read(f).replace(/\s+/g, ' ');

test('README: Source Control commits or amends the last commit and stops a merge under way', () => {
  assert.ok(flat('README.md').includes('**Source Control** (the changes side by side, stage, unstage, discard, commit or amend the last one, stop a merge under way, the log)'));
  const scm = read('web/editor/scm.js');
  assert.match(scm, /h\('span', 'Amend the last commit'\)/);
  assert.match(scm, /label: 'Stop the merge'/);
  assert.match(read('src/editor/feature.mjs'), /\['POST', \/\^\\\/api\\\/code\\\/git\\\/merge-abort\$\/, post\(\(b, roots\) => mergeAbort\(/);
});

test('README: Settings → New sessions holds the coding tools, quick messages and voice typing', () => {
  assert.ok(flat('README.md').includes('pages: New sessions (with the coding tools, quick messages and voice typing), Phones (connect your phone, and sign phones out), Notifications,'));
  const page = read('web/sessiondefaults.js');
  assert.match(page, /id: 'new-sessions', title: 'New sessions'/);
  assert.match(page, /codingToolsPanel\(\), bypass, quickPanel\(\(settings\.server \|\| \{\}\)\.quickActions \|\| \[\]\), voicePanel\(\),/);
  assert.match(page, /title: 'Quick messages'/);
  assert.match(read('web/voice.js'), /title: 'Voice typing'/);
});

test('PROVIDERS: Test starts a stopped gateway first; the two files of the gateway state, and Auto mode passes over a mark', async () => {
  const doc = flat('docs/PROVIDERS.md');
  assert.ok(doc.includes('**Test** on a provider whose gateway on this computer is stopped starts that gateway first, as the provider\'s first session does, and says so when it does not start.'));
  assert.ok(doc.includes('How many accounts a gateway held when it last answered is kept in `<state>/gateway-accounts.json`, so a restarted dashboard says the same of a stopped gateway;'));
  assert.ok(doc.includes('a provider whose gateway is not installed or holds no account turned on is marked in `<state>/gateway-needs.json`, and Auto mode passes over it while another provider of its order works.'));
  const acc = flat('src/server/accounts.mjs');
  assert.match(acc, /if \(gs && gs\.installed && !gs\.running\) \{ const st = await Promise\.resolve\(g\.start\(\)\)/);
  assert.match(acc, /is stopped and did not start/);
  assert.match(acc, /const knownFile = \(\) => path\.join\(stateDir\(\), 'gateway-accounts\.json'\);/);
  // The test's own state folder (the runner gives each file one): the mark is written there and read back.
  const { noteGatewayNeeds, gatewayLast, gatewayNeedOf } = await import('../src/defaultprovider.mjs');
  const { stateDir } = await import('../src/paths.mjs');
  noteGatewayNeeds({ beta: 'account', gamma: 'install' });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${stateDir()}/gateway-needs.json`, 'utf8')), { beta: 'account', gamma: 'install' });
  assert.deepEqual(gatewayLast(['alpha', 'beta', 'gamma', 'delta']), ['alpha', 'delta', 'beta', 'gamma']);
  assert.equal(gatewayNeedOf('alpha'), null);
  assert.match(read('src/router.mjs'), /const order = gatewayLast\(usableOrder\(\)\);/);
});

test('COMPUTERS: a chat on a linked computer uses that computer\'s own providers and sign-ins; a sign-in never travels', async () => {
  assert.ok(flat('docs/COMPUTERS.md').includes('A chat on a linked computer runs there and uses that computer\'s own providers and sign-ins; a computer you marked as your own is also offered the main computer\'s providers, without a key or a sign-in copied to it'));
  const { relayable } = await import('../src/hubprov/list.mjs');
  assert.equal(relayable({ kind: 'login', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'test-value' } }), false, 'a sign-in is never offered over the link');
  assert.equal(relayable({ kind: 'api', env: { ANTHROPIC_API_KEY: 'sk-' + 'test-value' } }), true, 'a key provider is, with the key kept on the main computer');
  assert.ok(flat('docs/PROVIDERS.md').includes('## The main computer\'s providers on your other computers'.replace(/\s+/g, ' ')));
});

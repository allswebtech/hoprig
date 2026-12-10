// A provider removed by `hoprig rm` or by the gateway's own removal of a provider it added (src/gateway/trouteai.mjs
// removeGatewayKey) leaves Tia's lists at once, as the page's Remove does (tia.mjs forgetProvider): before, her lists
// named it until the next start, and an Undo found it ticked again.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealed } from '../seal.mjs';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('tiaforgetrm');
test.after(() => box.cleanup());
const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { readProfile, writeProfile } = await import('../../src/profiles.mjs');
const { HOPRIG_COMBO, removeGatewayKey } = await import('../../src/gateway/trouteai.mjs');
const BIN = fileURLToPath(new URL('../../bin/hoprig.mjs', import.meta.url));

const lists = () => {
  const a = loadConfig().assistant;
  return { accounts: a.accounts, others: a.others, runsOn: a.runsOn ?? null };
};

test('hoprig rm <name> --yes takes the provider out of her lists', () => {
  writeProfile('gone', { label: 'gone', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'test-value-gone' } });
  writeProfile('kept', { label: 'kept', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'test-value-kept' } });
  saveConfig({ assistant: { enabled: true, accounts: ['gone', 'kept'], others: ['gone'], runsOn: 'gone' } });
  const env = sealed({
    PATH: process.env.PATH, HOME: box.home, USERPROFILE: box.home, HOPRIG_PROFILES_DIR: box.profiles,
    HOPRIG_CONFIG_DIR: box.config, HOPRIG_STATE_DIR: box.state, HOPRIG_WORKSPACE_DIR: box.workspace, CLAUDE_CONFIG_DIR: box.claude,
  });
  const r = spawnSync(process.execPath, [BIN, 'rm', 'gone', '--yes'], { env, cwd: box.home, encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readProfile('gone'), null);
  assert.deepEqual(lists(), { accounts: ['kept'], others: [], runsOn: null });
});

test('the gateway removal of a provider it added takes it out of her lists', async () => {
  writeProfile('gw-made', { label: 'made', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/v1', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'test-value-gw' }, models: `claude-*=${HOPRIG_COMBO}` });
  assert.ok(readProfile('gw-made'), 'the provider is there');
  saveConfig({ assistant: { enabled: true, accounts: ['gw-made', 'kept'], others: [], runsOn: 'gw-made' } });
  const empty = { '/api/providers': { accounts: [] }, '/api/keys': { keys: [] }, '/api/combos': { combos: [] }, '/api/combos/builder/options': {} };
  const call = async (method, p) => (method === 'GET' ? empty[p] : assert.fail(`${method} ${p}: nothing of the gateway is to change`));
  class ManageError extends Error {}
  assert.deepEqual(await removeGatewayKey({ call, name: 'gw-made', ManageError }), { ok: true });
  assert.equal(readProfile('gw-made'), null);
  assert.deepEqual(lists(), { accounts: ['kept'], others: [], runsOn: null });
  // A second removal finds no file: her lists are left as they are.
  saveConfig({ assistant: { enabled: true, accounts: ['kept'], others: [], runsOn: 'kept' } });
  await removeGatewayKey({ call, name: 'gw-made', ManageError, quiet: true });
  assert.deepEqual(lists(), { accounts: ['kept'], others: [], runsOn: 'kept' });
});

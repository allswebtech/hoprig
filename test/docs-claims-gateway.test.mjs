// What docs/PROVIDERS.md and the changelog say about the gateway Hoprig sets up, held to the code that does it (the
// fit run of 4 Dec 2026, its rows h1 to h7). Each claim reads the sentence and the code: a sentence changed alone
// fails, and so does the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GATEWAY_PIN, SHIPPED } from '../src/addons/gateways.mjs';
import { GATEWAY_NEEDS } from '../src/addons/owncopy.mjs';
import { classify } from '../src/providers/table.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const DOC = flat(read('docs/PROVIDERS.md'));
const LOG = read('site/content/changelog.md');
const GW = SHIPPED[0];

test('GWFIT-6 h1: the version the list, Open signed in and the public address need is the one the code checks', () => {
  assert.ok(DOC.includes(`need ${GW.title} ${GATEWAY_NEEDS} or newer: with an older copy the page says so, with **Update** beside it.`));
  assert.match(read('web/trouteaipage.js'), new RegExp(`export const GATEWAY_NEEDS = '${GATEWAY_NEEDS.replace(/\./g, '\\.')}'`), 'the page checks the same version');
});

test('GWFIT-6 h2: the set-up sentence names the flag, the key, the command and the provider the code uses', () => {
  assert.ok(DOC.includes('starts it with its data folder named (`--data-dir`), waits until it answers, makes the key "Hoprig sessions (<computer>)" with the gateway\'s own `key create` command and saves it as the provider `api`.'));
  assert.match(read('src/addons/localgateway.mjs'), /\['--data-dir', dataFolder\(\)\]/);
  const setup = read('src/gateway/trouteai.mjs');
  assert.match(setup, /export const sessionKeyName = \(computer\) => `Hoprig sessions \(\$\{computer\}\)`;/);
  assert.match(setup, /\['key', 'create', name, '--port', String\(port\)\]/);
  assert.equal(GW.profile.name, 'api');
});

test('GWFIT-6 h3: Update brings the tested version, never the newest, and leaves one at that version or newer', () => {
  assert.ok(DOC.includes('Update installs the tested version, never the newest, and leaves a copy at that version or newer as it is.'));
  // The staged update (gatewaystage.mjs, run by the add-on's Update) holds the rule since 10 Dec 2026.
  const code = read('src/addons/gatewaystage.mjs');
  assert.match(code, /const atTarget = from && \(target === ctx\.pin \? compareVersions\(from, ctx\.pin\) >= 0 : from === target\);/);
  assert.match(code, /if \(!force && atTarget && /);
  assert.match(code, /or newer: it was left as it is\./);
  assert.match(read('src/addons/localgateway.mjs'), /stagedUpdate\(ctx, \{ target: target \|\| def\.own\.pin, /);
  assert.equal(GW.own.pin, GATEWAY_PIN);
});

test('GWFIT-6 h4, h5 and the new rows: every gateway sample of the table is read as its row says', () => {
  const rows = [
    ['model', 'Model not found: no combo or account serves \'relay-small\'…', 404],
    ['model', 'Unable to determine provider for model \'relay-small\'…', 404],
    ['input', 'No model in combo relay-large accepts images, and this request has images (…)', 400],
    ['account', 'The Anthropic API key account connected in this gateway was refused by the provider (401: …). Connect that account again in the gateway\'s dashboard; the key you use for the gateway is fine.', 401],
    ['account', 'All 1 connection(s) authentication expired — please reconnect in the dashboard', 401],
  ];
  for (const [reason, said, status] of rows) {
    assert.ok(DOC.includes(`"${said}"`), `the doc quotes: ${said}`);
    assert.equal(classify({ status, text: said })?.reason, reason, said);
  }
});

test('GWFIT-6: the check reads the endpoint list as the doc says, only for a name its answer leaves untold', () => {
  assert.ok(DOC.includes("is looked up in the endpoint's own model list (`GET /v1/models` with the same key, read once and only then)"));
  const code = read('src/providers/check.mjs');
  assert.match(code, /replace\(\/\\\/v1\\\/messages\$\/, '\/v1\/models'\)/);
  assert.match(code, /const listed = unclear\.length \? await listedNames\(fetchImpl, ep\) : null;/);
});

test('GWFIT-6 h7: the changelog names the pinned version and says how long Claude Code takes to stop on a refused key', () => {
  const first = LOG.split('\n').find((l) => l.startsWith(`- **Hoprig now sets up ${GW.title} `));
  assert.ok(first, 'the line about the version Hoprig sets up');
  assert.ok(first.startsWith(`- **Hoprig now sets up ${GW.title} ${GATEWAY_PIN}.**`), first);
  // The newest line that says how a refused key ends (1.1.5 brought it; later versions keep it).
  const line = LOG.split('\n').find((l) => l.startsWith(`- **Hoprig now sets up ${GW.title} `) && /refused key/.test(l));
  assert.ok(line, 'a line says how a refused key ends');
  // The gateway refuses a wrong key at once; Claude Code itself tried again for 186 s by default before it stopped
  // (the fit run), so "a failed sign-in at once" was not what a person sees.
  assert.doesNotMatch(line, /as a failed sign-in at once/);
  // From 1.1.5 the gateway says x-should-retry: false on a refused key: Claude Code stops at once (live run with 1.1.5: 0 retries, about 0.7 s).
  assert.match(line, /a failed sign-in that Claude Code does not try again, so the session stops at once/);
  assert.doesNotMatch(line, /tries again for about three minutes/);
});

test('GWFIT-6 h6, h8, h9: the gateway sentences the pages say hold for the entry Hoprig ships', () => {
  // h6: "signed out" is said only after the gateway's own reset-password took the password, and its first-password file goes.
  const host = read('src/addons/gatewayhost.mjs');
  const at = host.indexOf('The new password is set. Every browser that was signed in to');
  assert.ok(at > 0);
  const before = host.slice(host.lastIndexOf("['reset-password', '--password-stdin']", at), at);
  assert.match(before, /if \(!r\.ok\) throw fail\(409/);
  assert.match(before, /'initial-admin-password\.txt'\), \{ force: true \}/);
  // h8: "listens on this computer only" is said where its start holds 127.0.0.1, which the entry's localOnly does.
  assert.match(read('src/gateway/trouteai.mjs'), /const local = \(rule\.args \|\| \[\]\)\.includes\('127\.0\.0\.1'\)/);
  assert.deepEqual(GW.localOnly, ['--host', '127.0.0.1']);
  // h9: the key hint names its own page at its port, the entry's default 20017 unless the settings say another.
  assert.match(read('src/addons/localgateway.mjs'), /tokenHint: page\(\) \? `Open \$\{page\(\)\} , sign in, create an API key and paste it here`/);
  assert.equal(GW.port, 20017);
  assert.equal(GW.dashboard, '/');
});

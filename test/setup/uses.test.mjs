// What this computer uses, from its files alone: a gateway is checked and updated only where something here uses it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
const { uses, localPort, RECENT_MS } = await import('../../src/setup/uses.mjs');

const NOW = 1_800_000_000_000;
const GW = [{ id: 'trouteai', port: 20128 }];
/** Facts that say nothing is there; `over` sets the ones a case needs. */
const facts = (over = {}) => ({ startedAt: () => null, serviceMade: () => false, shared: () => false, toolRanAt: () => null, fixedLink: () => false, ...over });
const look = (o = {}) => uses({ cfg: {}, profiles: [], gateways: GW, now: NOW, sys: { env: {} }, facts: facts(o.facts), ...o, ...(o.facts ? { facts: facts(o.facts) } : {}) });

test('nothing set up: Claude Code and the dashboard only; no gateway, no link, no other tool', () => {
  assert.deepEqual(look(), { trouteai: null, remoteGateways: [], claude: true, tools: [], link: false, dashboard: true, gateways: [] });
});

test('a provider whose PRERUN starts the gateway, or whose address is its local port: used here', () => {
  assert.equal(look({ profiles: [{ name: 'api', prerun: 'hoprig addons start trouteai', env: {} }] }).trouteai, 'here');
  assert.equal(look({ profiles: [{ name: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20128/v1' } }] }).trouteai, 'here');
  assert.equal(look({ profiles: [{ name: 'api', env: { ANTHROPIC_BASE_URL: 'http://localhost:20128' } }] }).trouteai, 'here');
  // Another port, or another computer's address: not this gateway.
  assert.equal(look({ profiles: [{ name: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999' } }] }).trouteai, null);
  assert.equal(look({ profiles: [{ name: 'api', env: { ANTHROPIC_BASE_URL: 'https://example.com:20128' } }] }).trouteai, null);
  // A hub's row offered here is not a provider of this computer.
  assert.equal(look({ profiles: [{ name: 'api', hub: true, prerun: 'hoprig addons start trouteai', env: {} }] }).trouteai, null);
});

test('its service made here, sharing it with other computers, or a start in the last 30 days: used here', () => {
  assert.equal(look({ facts: { serviceMade: (id) => id === 'trouteai' } }).trouteai, 'here');
  assert.equal(look({ facts: { shared: (id) => id === 'trouteai' } }).trouteai, 'here');
  assert.equal(look({ facts: { startedAt: () => NOW - 2 * 24 * 3600_000 } }).trouteai, 'here');
  assert.equal(look({ facts: { startedAt: () => NOW - RECENT_MS - 1 } }).trouteai, null, 'a start 31 days ago is not use');
});

test('another computer\'s gateway: "remote", with the computer named, and nothing installed here', () => {
  const key = `hop_gw_${'a'.repeat(43)}`;
  const u = look({ profiles: [{ name: 'gw', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:7433/gateway/m/box2/trouteai', ANTHROPIC_AUTH_TOKEN: key } }] });
  assert.equal(u.trouteai, 'remote');
  assert.deepEqual(u.remoteGateways, [{ machine: 'box2', gateway: 'trouteai' }]);
  assert.deepEqual(u.gateways, []);
  // A dashboard at an address: named by its host name, never by the address itself (doctor --json shows `uses`).
  const at = look({ profiles: [{ name: 'gw2', env: { ANTHROPIC_BASE_URL: 'https://box3.example.net:8443/base/gateway/trouteai', ANTHROPIC_AUTH_TOKEN: key } }] });
  assert.deepEqual(at.remoteGateways, [{ machine: 'box3.example.net', gateway: 'trouteai' }]);
});

test('a provider straight at the gateway on another computer, known by the gateway own key shape: "remote" there', () => {
  // TRouteAI's keys: sk-<16 hex>-<6 hex>-<8 hex> (made up here; joined, so no line of this file has a key's shape).
  const tkey = ['sk', '0123456789abcdef', 'a1b2c3', 'd4e5f607'].join('-');
  const at = (base, token = tkey, more = {}) => look({ profiles: [{ name: 'tai', env: { ANTHROPIC_BASE_URL: base, ANTHROPIC_AUTH_TOKEN: token }, ...more }] });
  const u = at('https://tai.example.com:8443/v1');
  assert.equal(u.trouteai, 'remote');
  assert.deepEqual(u.remoteGateways, [{ machine: 'tai.example.com', gateway: 'trouteai' }], 'its host name, never the address');
  assert.deepEqual(u.gateways, []);
  // As the key it was given in: ANTHROPIC_API_KEY too.
  assert.equal(look({ profiles: [{ name: 'tai', env: { ANTHROPIC_BASE_URL: 'https://tai.example.com', ANTHROPIC_API_KEY: tkey } }] }).trouteai, 'remote');
  // Another key, this computer's own address (the gateway here), a hub row, a key one sign off: not this use.
  assert.equal(at('https://tai.example.com', ['sk', 'other-provider-key-0123'].join('-')).trouteai, null);
  assert.equal(at('https://tai.example.com', `${tkey}0`).trouteai, null);
  assert.equal(at('https://tai.example.com', tkey.toUpperCase()).trouteai, null);
  assert.equal(at('http://127.0.0.1:20128').trouteai, 'here');
  assert.deepEqual(at('http://127.0.0.1:20128').remoteGateways, []);
  assert.equal(at('https://tai.example.com', tkey, { hub: true }).trouteai, null);
  assert.equal(at('not an address').trouteai, null);
});

test('a hub only: no Claude Code, no dashboard lines; tools and links by the settings and the run records', () => {
  assert.equal(look({ cfg: { hubOnly: true } }).claude, false);
  assert.equal(look({ cfg: { hubOnly: true } }).dashboard, false);
  const oc = look({ cfg: { codingTools: ['opencode'] } });
  assert.equal(oc.claude, false);
  assert.deepEqual(oc.tools, ['opencode']);
  assert.deepEqual(look({ facts: { toolRanAt: (_, t) => (t === 'codex' ? NOW - 3600_000 : null) } }).tools, ['codex']);
  assert.equal(look({ cfg: { publicLink: { on: true } } }).link, true);
  assert.equal(look({ facts: { fixedLink: () => true } }).link, true);
});

test('uses() starts nothing and knocks on nothing: its module loads no network or process module', () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/setup/uses.mjs'), 'utf8');
  assert.doesNotMatch(src, /node:(http|https|net|child_process|dgram|tls)|fetch\(/);
  assert.equal(localPort('http://[::1]:20128'), 20128);
  assert.equal(localPort('not a url'), null);
});

test('the real file reads: a pid file of a gateway Hoprig started counts, an old one does not', async () => {
  const { fileFacts } = await import('../../src/setup/uses.mjs');
  const f = fileFacts({ platform: 'linux', env: { HOME: s.env.HOME } });
  assert.equal(f.startedAt('trouteai'), null);
  const dir = path.join(s.env.HOPRIG_STATE_DIR, 'addons');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'trouteai.pid'), '{"pid":1}');
  assert.ok(Date.now() - f.startedAt('trouteai') < 60_000);
  assert.equal(uses({ gateways: GW, sys: { platform: 'linux', env: { HOME: s.env.HOME } } }).trouteai, 'here');
  const old = (Date.now() - RECENT_MS - 3600_000) / 1000;
  fs.utimesSync(path.join(dir, 'trouteai.pid'), old, old);
  assert.equal(uses({ gateways: GW, sys: { platform: 'linux', env: { HOME: s.env.HOME } } }).trouteai, null);
  fs.mkdirSync(path.join(s.env.HOME, '.config', 'systemd', 'user'), { recursive: true });
  fs.writeFileSync(path.join(s.env.HOME, '.config', 'systemd', 'user', 'hoprig-gateway-trouteai.service'), '[Unit]\n');
  assert.equal(uses({ gateways: GW, sys: { platform: 'linux', env: { HOME: s.env.HOME } } }).trouteai, 'here');
});

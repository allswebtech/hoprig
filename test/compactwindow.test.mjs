// The auto-compact window of a session Hoprig starts, by the provider it starts on (src/compactwindow.mjs). Shipped with
// no default: no provider gets a window unless the owner set one in `compactWindow` (one number for the built-in
// gateway's providers, or a window per provider he names). The built-in gateway's default is one constant, tested here
// in both states. An older or unknown Claude Code gets nothing; wherever the owner named a window himself (his
// environment, his user, project or local settings, --autocompact) nothing is written, because a value in the flag
// layer would beat his. Helpers whose requests go to another provider get that provider's window in their definition.
// His Claude Code settings file is never written.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('compactwindow');
test.after(() => box.cleanup());
delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;

const C = await import('../src/compactwindow.mjs');
const { saveConfig } = await import('../src/config.mjs');
const { binFile, claudeDir, stateDir } = await import('../src/paths.mjs');
const { writeProfile } = await import('../src/profiles.mjs');
const { claudeVersionKnown, forgetVersionAsked } = await import('../src/claudecode.mjs');

// A project folder of the test's own (a .git ends the walk to the folders above).
const project = (name) => {
  const d = path.join(box.root, name);
  fs.mkdirSync(path.join(d, '.git'), { recursive: true });
  return d;
};
const userFile = () => path.join(claudeDir(), 'settings.json');
const env = () => ({ CLAUDE_CONFIG_DIR: claudeDir() });
const KEY = `hop_gw_${'a'.repeat(43)}`;
// The built-in gateway's providers: on this computer (its port), a main computer's row, another computer's shared one.
const LOCAL_GW = { name: 'tr', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://localhost:20017', ANTHROPIC_AUTH_TOKEN: 'made-up-key-tttt' } };
const HUB_GW = { name: 'hub-main-tr', hub: true, queued: true, env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/hub/p/tr', ANTHROPIC_AUTH_TOKEN: 'made-up-key-hhhh' } };
const SHARED_GW = { name: 'gw', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/gateway/m/laptop/trouteai', ANTHROPIC_AUTH_TOKEN: KEY } };
// Not the built-in gateway: a subscription, an API key, a main computer's row of another provider, another gateway shared.
const SUB = { name: 'sub', kind: 'login', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-token' } };
const RELAY = { name: 'relay', kind: 'api', env: { ANTHROPIC_BASE_URL: 'https://api.example.com', ANTHROPIC_API_KEY: 'made-up-key-rrrr' } };
const HUB_OTHER = { name: 'hub-main-sub', hub: true, env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/hub/p/sub', ANTHROPIC_AUTH_TOKEN: 'made-up-key-oooo' } };
const SHARED_OTHER = { name: 'gw2', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/gateway/m/laptop/other', ANTHROPIC_AUTH_TOKEN: KEY } };
const at = (cfg, provider, more = {}) => C.compactSettings({ cfg, version: '2.1.339', env: env(), cwd: project('p-at'), provider, ...more });

test('shipped with no window: by default no provider gets one, the built-in gateway neither', () => {
  assert.equal(C.GATEWAY_WINDOW, null, 'the constant is shipped as none');
  for (const p of [LOCAL_GW, HUB_GW, SHARED_GW, SUB, RELAY, HUB_OTHER, SHARED_OTHER, null]) assert.deepEqual(at({}, p), {}, p ? p.name : 'no provider');
});

test('the built-in gateway is known by its owner in the code, never by a label', () => {
  for (const p of [LOCAL_GW, HUB_GW, SHARED_GW]) assert.equal(C.isGatewayProvider(p, {}), true, p.name);
  for (const p of [SUB, RELAY, HUB_OTHER, SHARED_OTHER, { ...RELAY, label: 'API via TRouteAI' }]) assert.equal(C.isGatewayProvider(p, {}), false, p.name);
  // its port as the owner moved it
  assert.equal(C.isGatewayProvider(LOCAL_GW, { addons: { trouteai: { port: 20999 } } }), false);
  assert.equal(C.isGatewayProvider({ ...LOCAL_GW, env: { ...LOCAL_GW.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:20999' } }, { addons: { trouteai: { port: 20999 } } }), true);
});

test('the constant set to a number: only the built-in gateway gets it, every other provider nothing', () => {
  const d = { gatewayDefault: 250000 };
  for (const p of [LOCAL_GW, HUB_GW, SHARED_GW]) assert.deepEqual(at({}, p, d), { autoCompactWindow: 250000 }, p.name);
  for (const p of [SUB, RELAY, HUB_OTHER, SHARED_OTHER]) assert.deepEqual(at({}, p, d), {}, p.name);
  // the owner's word beats the constant: his number, or the gateway off
  assert.deepEqual(at({ compactWindow: 300000 }, LOCAL_GW, d), { autoCompactWindow: 300000 });
  for (const off of [null, 'off']) {
    assert.deepEqual(at({ compactWindow: off }, LOCAL_GW, d), {}, String(off));
    assert.deepEqual(at({ compactWindow: { gateway: off } }, LOCAL_GW, d), {}, `gateway: ${off}`);
  }
});

test('one number: the window of the built-in gateway; a subscription session gets no window written', () => {
  const cfg = { compactWindow: 300000 };
  for (const p of [LOCAL_GW, HUB_GW, SHARED_GW]) assert.deepEqual(at(cfg, p), { autoCompactWindow: 300000 }, p.name);
  for (const p of [SUB, RELAY, HUB_OTHER, SHARED_OTHER]) assert.deepEqual(at(cfg, p), {}, p.name);
});

test('a window per provider: his name first, then "gateway"; a provider he did not name gets nothing', () => {
  const cfg = { compactWindow: { gateway: 300000, sub: 200000, tr: 400000 } };
  assert.deepEqual(at(cfg, SUB), { autoCompactWindow: 200000 }, 'a subscription he named');
  assert.deepEqual(at(cfg, LOCAL_GW), { autoCompactWindow: 400000 }, 'its own name beats "gateway"');
  assert.deepEqual(at(cfg, SHARED_GW), { autoCompactWindow: 300000 });
  assert.deepEqual(at(cfg, HUB_GW), { autoCompactWindow: 300000 });
  for (const p of [RELAY, HUB_OTHER, SHARED_OTHER]) assert.deepEqual(at(cfg, p), {}, p.name);
  assert.deepEqual(at({ compactWindow: { sub: 200000 } }, LOCAL_GW), {}, 'the gateway not named: the model\'s own');
  assert.deepEqual(at({ compactWindow: { gateway: 300000, tr: 'off' } }, LOCAL_GW), {}, 'his own name off');
  assert.deepEqual(at({ compactWindow: { gateway: 300000, relay: 300000 } }, RELAY), { autoCompactWindow: 300000 }, 'any provider he names');
});

test('a wrong value counts as not given: the provider falls back to its default', () => {
  for (const bad of [99999, 1000000, 2e6, '300000', 150000.5, -1, [], true, 'big']) {
    assert.deepEqual(at({ compactWindow: bad }, LOCAL_GW), {}, `${JSON.stringify(bad)}: the shipped none`);
    assert.deepEqual(at({ compactWindow: bad }, LOCAL_GW, { gatewayDefault: 250000 }), { autoCompactWindow: 250000 }, `${JSON.stringify(bad)}: the constant`);
    assert.deepEqual(at({ compactWindow: { gateway: 300000, tr: bad } }, LOCAL_GW), { autoCompactWindow: 300000 }, `${JSON.stringify(bad)} for its name: "gateway"`);
    assert.deepEqual(at({ compactWindow: { sub: bad } }, SUB), {}, `${JSON.stringify(bad)} for a subscription: nothing`);
  }
  assert.deepEqual(at({ compactWindow: 300000 }, LOCAL_GW, { gatewayDefault: 'big' }), { autoCompactWindow: 300000 });
  assert.deepEqual(at({}, LOCAL_GW, { gatewayDefault: 99999 }), {}, 'a wrong constant: none');
});

test('only a Claude Code that surely reads the setting gets it', () => {
  const cwd = project('p-version');
  const cfg = { compactWindow: 300000 };
  for (const version of ['2.1.300', '2.1.329']) assert.deepEqual(C.compactSettings({ cfg, version, env: env(), cwd, provider: LOCAL_GW }), {}, version);
  for (const version of [C.COMPACT_SINCE, '2.1.337', '2.1.339', '2.2.0']) assert.deepEqual(C.compactSettings({ cfg, version, env: env(), cwd, provider: LOCAL_GW }), { autoCompactWindow: 300000 }, version);
  // An unknown version is asked (claudeVersionKnown) only when a window would be written.
  const asked = [];
  const knownVersion = (o) => (asked.push(o), null);
  assert.deepEqual(C.compactSettings({ cfg, version: null, env: env(), cwd, provider: LOCAL_GW, knownVersion }), {}, 'still unknown: nothing');
  assert.equal(asked.length, 1);
  assert.deepEqual(C.compactSettings({ cfg, version: null, env: env(), cwd, provider: LOCAL_GW, knownVersion: () => '2.1.339' }), { autoCompactWindow: 300000 }, 'what an earlier ask kept');
  for (const p of [SUB, null]) C.compactSettings({ cfg, version: null, env: env(), cwd, provider: p, knownVersion });
  C.compactSettings({ cfg: {}, version: null, env: env(), cwd, provider: LOCAL_GW, knownVersion });
  assert.equal(asked.length, 1, 'no window to write: Claude Code is not asked');
});

test('a version its place does not tell is asked once, in the background, and kept for the next start', { skip: process.platform === 'win32' && 'a plain program file found by its path' }, () => {
  const dir = fs.mkdtempSync(path.join(box.root, 'plain-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
  forgetVersionAsked();
  const asks = [];
  let answer = '';
  const ask = (plan, o, done) => {
    asks.push(plan);
    done(answer);
  };
  const known = () => claudeVersionKnown({ bin, env: { PATH: process.env.PATH || '' }, platform: 'linux', ask }); // seal: no child is started, the ask is a stand-in
  assert.equal(known(), null, 'a failed ask: none');
  assert.equal(known(), null);
  assert.equal(asks.length, 2, 'a failed ask is asked again');
  assert.deepEqual(asks[0].args, ['--version']);
  answer = '2.1.339 (Claude Code)\n';
  assert.equal(known(), null, 'this start does not wait for the answer');
  assert.equal(known(), '2.1.339', 'the next start reads what was kept');
  assert.equal(asks.length, 3, 'asked once');
  const kept = JSON.parse(fs.readFileSync(path.join(stateDir(), 'claude-version.json'), 'utf8'));
  assert.equal(kept.version, '2.1.339');
  // a changed program is asked again
  fs.writeFileSync(bin, '#!/bin/sh\n# a newer one\n', { mode: 0o755 });
  answer = '2.1.340 (Claude Code)';
  assert.equal(known(), null);
  assert.equal(known(), '2.1.340');
  assert.equal(asks.length, 4);
});

test('a window the owner named himself always wins: nothing is written then', () => {
  const cwd = project('p-owner');
  const cfg = { compactWindow: 300000 };
  const none = () => C.compactSettings({ cfg, version: '2.1.339', env: env(), cwd, provider: LOCAL_GW });
  assert.deepEqual(none(), { autoCompactWindow: 300000 }, 'nobody named one');
  // His environment, and --autocompact
  assert.deepEqual(C.compactSettings({ cfg, version: '2.1.339', env: { ...env(), CLAUDE_CODE_AUTO_COMPACT_WINDOW: '700000' }, cwd, provider: LOCAL_GW }), {});
  assert.deepEqual(C.compactSettings({ cfg, version: '2.1.339', env: env(), cwd, args: ['--autocompact', '500k'], provider: LOCAL_GW }), {});
  assert.deepEqual(C.compactSettings({ cfg, version: '2.1.339', env: env(), cwd, args: ['--autocompact=auto'], provider: LOCAL_GW }), {});
  // His user settings: top level, per model (what /autocompact writes), and "auto" (his choice too)
  fs.mkdirSync(claudeDir(), { recursive: true });
  for (const s of [{ autoCompactWindow: 400000 }, { autoCompactWindow: 'auto' }, { modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 300000 } } }]) {
    fs.writeFileSync(userFile(), JSON.stringify(s));
    assert.deepEqual(none(), {}, JSON.stringify(s));
  }
  fs.writeFileSync(userFile(), JSON.stringify({ theme: 'light', modelSettings: { x: { effortLevel: 'high' } } }));
  assert.deepEqual(none(), { autoCompactWindow: 300000 }, 'other settings of his name no window');
  // Claude Code's own cache of its server's windows is not his choice: not read
  fs.writeFileSync(path.join(claudeDir(), '.claude.json'), JSON.stringify({ autoCompactWindowsCache: { 'claude-opus-5-5': 300000 } }));
  assert.deepEqual(none(), { autoCompactWindow: 300000 });
  // The project's settings and its local settings, also of a folder above the session's
  for (const f of ['settings.json', 'settings.local.json']) {
    fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.claude', f), JSON.stringify({ autoCompactWindow: 250000 }));
    assert.deepEqual(none(), {}, f);
    assert.deepEqual(C.compactSettings({ cfg, version: '2.1.339', env: env(), cwd: path.join(cwd, 'src', 'deep'), provider: LOCAL_GW }), {}, `${f} above`);
    fs.rmSync(path.join(cwd, '.claude', f));
  }
  fs.rmSync(userFile());
});

test('Auto mode: the window of the account it runs as, so the next start gets the next one\'s', () => {
  writeProfile('gw-a', { env: SHARED_GW.env });
  writeProfile('sub-a', { env: { ANTHROPIC_BASE_URL: 'https://api.example.com', ANTHROPIC_API_KEY: 'made-up-key-ssss' } });
  const cfg = { compactWindow: 300000 };
  const auto = (identity) => ({ name: 'auto', router: true, identity, env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${identity}` } });
  assert.equal(C.startProvider(auto('gw-a')).name, 'gw-a');
  assert.deepEqual(at(cfg, C.startProvider(auto('gw-a'))), { autoCompactWindow: 300000 }, 'starts on the gateway');
  assert.deepEqual(at(cfg, C.startProvider(auto('sub-a'))), {}, 'moved on to another account: nothing');
  assert.equal(C.startProvider({ name: 'auto', router: true }), null, 'no account: nothing known');
  // a chat names Auto as "auto" with its account in its address
  assert.equal(C.startProvider('auto', auto('gw-a').env).name, 'gw-a');
  assert.equal(C.startProvider('auto', {}), null);
  assert.equal(C.startProvider('gw-a').name, 'gw-a');
  assert.equal(C.startProvider('no-such'), null);
});

test('helpers whose requests go to a provider with a window get it in their definition; others nothing', () => {
  const agents = { 'hoprig-coder': { description: 'd', prompt: 'p', model: 'm' }, 'hoprig-runner': { description: 'd', prompt: 'p', model: 'n', effort: 'low' } };
  const w = { cfg: { compactWindow: 300000 }, version: '2.1.339', env: env(), cwd: project('p-helpers') };
  const on = C.helperAgents(agents, { ...w, provider: LOCAL_GW });
  assert.deepEqual(Object.values(on).map((a) => a.autoCompactWindow), [300000, 300000]);
  assert.equal(on['hoprig-runner'].effort, 'low', 'the rest of the definition stays');
  assert.equal(agents['hoprig-coder'].autoCompactWindow, undefined, 'the plan itself is not changed');
  assert.equal(C.helperAgents(agents, { ...w, provider: SUB }), agents, 'a subscription: as they are');
  assert.equal(C.helperAgents(agents, { ...w, version: '2.1.329', provider: LOCAL_GW }), agents, 'an older Claude Code');
  assert.equal(C.helperAgents(agents, { ...w, cfg: {}, provider: LOCAL_GW }), agents, 'shipped: none');
  assert.deepEqual(Object.values(C.helperAgents(agents, { ...w, cfg: {}, provider: LOCAL_GW, gatewayDefault: 250000 })).map((a) => a.autoCompactWindow), [250000, 250000], 'the constant set');
});

// A stand-in Claude Code where its version is read from (…/claude/versions/<version>): it writes down its settings.
function fakeClaude(version) {
  const root = fs.mkdtempSync(path.join(box.root, 'fake-'));
  const bin = path.join(root, 'claude', 'versions', version);
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs');
const i = process.argv.indexOf('--settings');
fs.writeFileSync(process.env.FAKE_OUT, JSON.stringify(JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8'))));
`, { mode: 0o755 });
  return { root, bin };
}

test('a terminal session gets the window of the provider it starts on; his own window wins and his file stays the same byte for byte', { skip: process.platform === 'win32' && 'the stand-in is started through its #! line' }, async () => {
  writeProfile('relay-w', { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/w', ANTHROPIC_API_KEY: 'made-up-key-wwww' } });
  writeProfile('gw-w', { env: SHARED_GW.env });
  const cwd = project('p-terminal');
  const run = (name, version, cfg = {}) => {
    const { root, bin } = fakeClaude(version);
    saveConfig({ claudeBin: bin, usage: false, compactWindow: undefined, ...cfg });
    const out = path.join(root, 'out.json');
    const r = spawnSync(process.execPath, [binFile(), name, '-p', 'hi'], { cwd, env: { ...process.env, FAKE_OUT: out }, encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  };
  const s = run('gw-w', '2.1.339');
  assert.equal(s.autoCompactWindow, undefined, 'shipped: no window, the gateway neither');
  assert.ok(s.hooks);
  const g = run('gw-w', '2.1.339', { compactWindow: 300000 });
  assert.equal(g.autoCompactWindow, 300000, 'the gateway: its number');
  assert.ok(g.hooks, 'beside the hooks, in the same file');
  assert.equal(run('relay-w', '2.1.339', { compactWindow: 300000 }).autoCompactWindow, undefined, 'another provider: nothing');
  assert.equal(run('relay-w', '2.1.339', { compactWindow: { 'relay-w': 200000 } }).autoCompactWindow, 200000, 'a provider he named');
  assert.equal(run('gw-w', '2.1.328', { compactWindow: 300000 }).autoCompactWindow, undefined, 'an older Claude Code gets nothing');
  fs.mkdirSync(claudeDir(), { recursive: true });
  fs.writeFileSync(userFile(), `${JSON.stringify({ autoCompactWindow: 400000, theme: 'light' }, null, 2)}\n`);
  const before = fs.readFileSync(userFile());
  assert.equal(run('gw-w', '2.1.339', { compactWindow: 300000 }).autoCompactWindow, undefined, 'his window wins: the flag layer would beat it');
  assert.ok(fs.readFileSync(userFile()).equals(before), 'his settings file is the same byte for byte');
  fs.rmSync(userFile());
});

test('a chat gets the window of the provider it starts on, its helpers that of theirs; his environment wins', async () => {
  const { claude } = await import('../src/chat/engines/claude.mjs');
  writeProfile('gw-c', { env: SHARED_GW.env });
  writeProfile('sub-c', { env: { ANTHROPIC_BASE_URL: 'https://api.example.com', ANTHROPIC_API_KEY: 'made-up-key-cccc' } });
  const seen = [];
  const spawnImpl = (command, args) => {
    seen.push(args);
    const child = new EventEmitter();
    Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 1, kill: () => true });
    return child;
  };
  const cwd = project('p-chat');
  const asEnv = (who) => ({ ...env(), ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${who}` });
  const open = (o) => claude.open({ cwd, env: asEnv('gw-c'), profile: 'auto', sessionId: '5e551011-0000-4000-8000-0000000000c1', resume: false, model: null, mode: 'default', grants: [], command: { command: 'x', args: [] }, spawnImpl, emit: () => {}, ...o });
  const settingsOf = (args) => {
    const v = args[args.indexOf('--settings') + 1];
    return args.includes('--settings') ? JSON.parse(fs.existsSync(v) ? fs.readFileSync(v, 'utf8') : v) : {};
  };
  const agentsOf = (args) => (args.includes('--agents') ? JSON.parse(args[args.indexOf('--agents') + 1]) : null);
  saveConfig({ compactWindow: undefined }); // saveConfig merges: an undefined key is dropped from the file
  open({ version: '2.1.339' }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, undefined, 'shipped: no window');
  saveConfig({ compactWindow: 300000 });
  open({ version: '2.1.339' }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, 300000, 'Auto on the gateway account: the settings argument');
  open({ version: '2.1.339', env: asEnv('sub-c') }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, undefined, 'Auto on another account: nothing');
  open({ version: '2.1.339', profile: 'sub-c', env: env() }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, undefined, 'a provider by its name: nothing');
  open({ version: '2.1.339', profile: 'gw-c', env: env() }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, 300000, 'the gateway by its name');
  const runFile = path.join(box.state, 'runs', 'c-compact.json');
  fs.mkdirSync(path.dirname(runFile), { recursive: true });
  open({ version: '2.1.339', runFile }).close?.();
  const filed = settingsOf(seen.at(-1));
  assert.equal(filed.autoCompactWindow, 300000, 'a chat with its record: the settings file, beside its hooks');
  assert.ok(filed.hooks);
  open({ version: '2.1.300' }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, undefined, 'an older Claude Code');
  open({ version: '2.1.339', env: { ...asEnv('gw-c'), CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500000' } }).close?.();
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, undefined, 'his environment wins');
  // Helpers: the window of the provider their requests go to
  const agents = { 'hoprig-coder': { description: 'd', prompt: 'p', model: 'm' } };
  const lead = (helpers) => ({ can: true, agents, words: 'lead', ...(helpers ? { helpers: { provider: helpers, label: helpers, paid: false } } : {}) });
  open({ version: '2.1.339', profile: 'sub-c', env: env(), lead: lead('gw-c') }).close?.();
  assert.equal(agentsOf(seen.at(-1))['hoprig-coder'].autoCompactWindow, 300000, 'lead elsewhere, helpers on the gateway');
  assert.equal(settingsOf(seen.at(-1)).autoCompactWindow, undefined, 'the lead itself: nothing');
  open({ version: '2.1.339', profile: 'gw-c', env: env(), lead: lead('sub-c') }).close?.();
  assert.equal(agentsOf(seen.at(-1))['hoprig-coder'].autoCompactWindow, undefined, 'helpers on another provider: nothing');
  open({ version: '2.1.339', profile: 'gw-c', env: env(), lead: lead(null) }).close?.();
  assert.equal(agentsOf(seen.at(-1))['hoprig-coder'].autoCompactWindow, undefined, 'helpers on the lead\'s own provider inherit the session\'s window');
  saveConfig({ compactWindow: undefined }); // saveConfig merges: an undefined key is dropped from the file
});

test('a run of Work passes the provider it runs on: the window in its settings argument, beside the folder entries it disables', async () => {
  const { aloneArgs } = await import('../src/work/alone.mjs');
  const settingsOf = (a) => (a.includes('--settings') ? JSON.parse(a[a.indexOf('--settings') + 1]) : null);
  assert.deepEqual(settingsOf(aloneArgs({ compact: { autoCompactWindow: 200000 } })), { autoCompactWindow: 200000 });
  assert.deepEqual(settingsOf(aloneArgs({ disabled: ['docs'], compact: { autoCompactWindow: 200000 } })), { disabledMcpjsonServers: ['docs'], autoCompactWindow: 200000 });
  assert.equal(settingsOf(aloneArgs({ compact: {} })), null, 'none: as before');
});

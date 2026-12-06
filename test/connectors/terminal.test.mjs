// K3 of Connectors: a Claude Code terminal session Hoprig starts in a folder with connectors of Hoprig's list gets
// --mcp-config <its run file>, which goes when Claude Code exits; his own --strict-mcp-config is left alone (no file);
// a folder without one starts with the arguments of today, byte for byte.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-terminal');
test.after(() => box.cleanup());
const { binFile } = await import('../../src/paths.mjs');
const P = await import('../../src/profiles.mjs');
const { addDef } = await import('../../src/connectors/store.mjs');
const { writeSecrets } = await import('../../src/connectors/secrets.mjs');

const KEY = 'standin-' + 'term-key-77aa';
const PROJ = path.join(box.workspace, 'acme');
const OTHER = path.join(box.workspace, 'other');
for (const d of [PROJ, OTHER]) fs.mkdirSync(d, { recursive: true });
const fake = path.join(box.root, 'fake-claude');
fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const a = process.argv.slice(2);
const i = a.indexOf('--mcp-config');
const run = i >= 0 ? a[i + 1] : null;
const si = a.indexOf('--settings');
const settings = si >= 0 ? JSON.parse(fs.readFileSync(a[si + 1], 'utf8')) : null;
fs.writeFileSync(process.env.FAKE_OUT, JSON.stringify({ args: a, run, disabled: settings ? settings.disabledMcpjsonServers || null : null, there: run ? fs.existsSync(run) : false, servers: run ? JSON.parse(fs.readFileSync(run, 'utf8')).mcpServers : null, mode: run ? fs.statSync(run).mode & 0o777 : null, envKey: Object.values(process.env).some((v) => v.includes(${JSON.stringify(KEY)})) }));
`, { mode: 0o755 });
fs.writeFileSync(path.join(box.config, 'config.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(box.config, 'config.json'), 'utf8')), claudeBin: fake, usage: false }));
P.writeProfile('api', { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'tok' } });
const out = path.join(box.root, 'out.json');
const start = (cwd, args = []) => {
  fs.rmSync(out, { force: true });
  const r = spawnSync(process.execPath, [binFile(), 'api', ...args], { cwd, env: { ...process.env, FAKE_OUT: out }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(fs.readFileSync(out, 'utf8'));
};
// The settings file is named after the run: the same start, another name.
const plain = (args) => args.map((a, i) => (args[i - 1] === '--settings' ? '<settings>' : a));

test('K3: a terminal session gets the run file of its folder, gone at its end; elsewhere and with --strict-mcp-config the arguments of today', () => {
  const today = start(PROJ);
  assert.equal(today.run, null);
  addDef({ name: 'tickets', kind: 'address', url: 'https://mcp.example.com/mcp', transport: 'http', secrets: [{ name: 'TICKETS_KEY', header: 'Authorization', prefix: 'Bearer ' }], scope: { project: PROJ } });
  writeSecrets('tickets', { TICKETS_KEY: KEY });

  const other = start(OTHER);
  assert.deepEqual(plain(other.args), plain(today.args), 'a folder without a connector: today\'s arguments, byte for byte');

  const got = start(PROJ);
  assert.ok(got.there, 'the run file is there while Claude Code runs');
  if (process.platform !== 'win32') assert.equal(got.mode, 0o600);
  assert.deepEqual(got.servers, { tickets: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: `Bearer ${KEY}` } } });
  assert.deepEqual(plain(got.args.filter((a) => a !== '--mcp-config' && a !== got.run)), plain(today.args), 'only the run file is added');
  assert.ok(!got.args.join(' ').includes(KEY), 'no key in an argument');
  assert.equal(got.envKey, false, 'no key in Claude Code\'s environment');
  assert.equal(fs.existsSync(got.run), false, 'the run file goes when Claude Code exits');

  const strict = start(PROJ, ['--strict-mcp-config']);
  assert.equal(strict.run, null, 'his own --strict-mcp-config: Hoprig adds none');
  assert.deepEqual(fs.readdirSync(path.join(box.state, 'connectors', 'run')), [], 'no file is left');
});

test('K3: a folder\'s .mcp.json entry without a yes is disabled in a terminal session too, and said once on its start', () => {
  const SHOP = path.join(box.workspace, 'shop');
  fs.mkdirSync(SHOP, { recursive: true });
  fs.writeFileSync(path.join(SHOP, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { command: 'node', args: ['./tickets-server.mjs'] } } }));
  fs.rmSync(out, { force: true });
  const r = spawnSync(process.execPath, [binFile(), 'api'], { cwd: SHOP, env: { ...process.env, FAKE_OUT: out }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).disabled, ['shared']);
  assert.match(r.stderr, /This folder brings 1 connector that waits for your yes: see Connectors on the dashboard\./);
  assert.equal(start(OTHER).disabled, null, 'no file there: nothing of it');
});

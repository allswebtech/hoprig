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

// HG6 (H6-20): the deploy recipe came only to App chats (feature.mjs startMore). A terminal session of a project with a
// panel connector on gets the same words at its start, beside the run file; his own --append-system-prompt keeps his
// words first; a folder with no panel, or the panel off there, gets no words.
test('HG6: a terminal session of a project with a panel connector gets the deploy recipe; elsewhere none', async () => {
  const { TOKEN_SECRET } = await import('../../src/connectors/pair.mjs');
  const { panelWords } = await import('../../src/connectors/panelwords.mjs');
  const { switchProject } = await import('../../src/connectors/store.mjs');
  const SITE = path.join(box.workspace, 'site');
  fs.mkdirSync(SITE, { recursive: true });
  const def = { name: 'sixpanel', kind: 'address', url: 'https://panel.example.com/mcp', secrets: [TOKEN_SECRET], scope: { project: SITE }, panel: 'sixpanel', link: { expires: null, reach: '' } };
  addDef(def);
  writeSecrets('sixpanel', { token: 'standin-' + 'panel-term-77' });
  const recipe = panelWords(def);
  const words = (got) => {
    const i = got.args.indexOf('--append-system-prompt');
    return i < 0 ? null : got.args[i + 1];
  };
  const got = start(SITE);
  assert.ok(got.servers && got.servers.sixpanel, 'the panel connector is given');
  assert.equal(words(got), recipe);
  assert.equal(got.args.filter((a) => a === '--append-system-prompt').length, 1);
  const own = start(SITE, ['--append-system-prompt', 'Answer in short lines.']);
  assert.equal(words(own), `Answer in short lines.\n\n${recipe}`, 'his words first, the recipe after them, in one flag');
  assert.equal(own.args.filter((a) => a === '--append-system-prompt').length, 1);
  assert.equal(words(start(PROJ)), null, 'a connector that is not a panel: no words');
  assert.equal(words(start(OTHER)), null, 'no connector: no words');
  switchProject('sixpanel', SITE, false);
  assert.equal(words(start(SITE)), null, 'the panel off for the project: no words');
});

test('his own --settings: the posting hold goes into a copy of his settings with the connectors; settings Hoprig cannot read get no connectors', async () => {
  const { postMatcher } = await import('../../src/posthold.mjs');
  const fake2 = path.join(box.root, 'fake-claude-own');
  fs.writeFileSync(fake2, `#!/usr/bin/env node
import fs from 'node:fs';
const a = process.argv.slice(2);
const i = a.indexOf('--settings');
let settings = null;
try {
  settings = JSON.parse(fs.readFileSync(a[i + 1], 'utf8'));
} catch {
  /* none, or his file is not there */
}
fs.writeFileSync(process.env.FAKE_OUT, JSON.stringify({ args: a, settings }));
`, { mode: 0o755 });
  const cfgFile = path.join(box.config, 'config.json');
  const before = fs.readFileSync(cfgFile, 'utf8');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(before), claudeBin: fake2 }));
  try {
    const his = path.join(box.root, 'his-settings.json');
    const own = { model: 'his-model', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }] } };
    fs.writeFileSync(his, JSON.stringify(own));
    const run = (args) => {
      fs.rmSync(out, { force: true });
      const r = spawnSync(process.execPath, [binFile(), 'api', ...args], { cwd: PROJ, env: { ...process.env, FAKE_OUT: out }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return { err: r.stderr, got: JSON.parse(fs.readFileSync(out, 'utf8')) };
    };
    for (const args of [['--settings', his], [`--settings=${his}`], ['--settings', JSON.stringify(own)]]) {
      const { got } = run(args);
      assert.equal(got.args.filter((x) => x === '--settings' || x.startsWith('--settings=')).length, 1, 'one settings flag');
      assert.equal(got.settings.model, 'his-model', 'his own settings, kept');
      const pre = got.settings.hooks.PreToolUse;
      assert.equal(pre[0].matcher, 'Bash', 'his entries first');
      assert.ok(pre.some((e) => e.matcher === postMatcher()), 'and the posting hold');
      assert.ok(got.args.includes('--mcp-config'), 'the connectors of the folder, with the hold');
      assert.deepEqual(JSON.parse(fs.readFileSync(his, 'utf8')), own, 'his file is not changed');
    }
    // Settings Hoprig cannot read: Claude Code is left to say so, and the session gets none of Hoprig's connectors.
    const { got, err } = run(['--settings', path.join(box.root, 'no-such-settings.json')]);
    assert.ok(!got.args.includes('--mcp-config'), 'no connectors');
    assert.match(err, /posting hold/);
  } finally {
    fs.writeFileSync(cfgFile, before);
  }
});

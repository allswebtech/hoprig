import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// Every location goes to a scratch folder BEFORE the modules read the environment.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-test-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../src/profiles.mjs');
const L = await import('../src/launch.mjs');

const KEY = 'sk-' + 'ant-api03-made-up-0000000000000000000000kkkk'; // seal: a value no program is started with
const settings = () => path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');

// The stand-in Claude Code writes down what its settings file said about the key when it started, then ends.
const fake = path.join(tmp, 'fake-claude-key'); // no extension: started through Node on Windows too
fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const f = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
let seen = null;
try { seen = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { seen = null; }
fs.writeFileSync(${JSON.stringify(path.join(tmp, 'seen.json'))}, JSON.stringify(seen));
process.exit(0);
`, { mode: 0o755 });
fs.mkdirSync(process.env.HOPRIG_CONFIG_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.HOPRIG_CONFIG_DIR, 'config.json'), JSON.stringify({ claudeBin: fake, usage: false }));
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });

const quiet = async (name) => {
  const write = process.stderr.write;
  process.stderr.write = () => true;
  try {
    return await L.launch(name, ['-p', 'hi']);
  } finally {
    process.stderr.write = write;
  }
};
const seen = () => JSON.parse(fs.readFileSync(path.join(tmp, 'seen.json'), 'utf8'));

// TIAACTS-7: a move or start on a key provider stopped at Claude Code's own question "Detected a custom API key in your
// environment … Do you want to use this API key? Yes / No (recommended)"; nothing answered it, and an Enter dropped the key.
test('TIAACTS-7: a start on a key provider finds its key approved in Claude Code settings, the rest kept', async () => {
  fs.writeFileSync(settings(), JSON.stringify({ hasCompletedOnboarding: true, projects: { '/x': { a: 1 } }, customApiKeyResponses: { approved: ['other-key-last-20-ch'], rejected: [KEY.slice(-20)] } }));
  P.writeProfile('keyk', { label: 'Key K', env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });
  assert.equal(await quiet('keyk'), 0);
  const s = seen();
  assert.ok(s, 'the settings file was there when Claude Code started');
  assert.deepEqual(s.customApiKeyResponses.approved, ['other-key-last-20-ch', KEY.slice(-20)], 'its last 20 characters approved, the other approval kept');
  assert.deepEqual(s.customApiKeyResponses.rejected, [], 'an earlier No for this key no longer holds');
  assert.equal(s.hasCompletedOnboarding, true);
  assert.deepEqual(s.projects, { '/x': { a: 1 } }, 'the rest of the file stays as it was');
  assert.ok(!JSON.stringify(s).includes(KEY), 'the whole key is never written there');
});

test('TIAACTS-7: an approved key leaves the file untouched, and a file that is not JSON is left alone', async () => {
  const before = fs.readFileSync(settings(), 'utf8');
  const t = fs.statSync(settings()).mtimeMs;
  assert.equal(await quiet('keyk'), 0);
  assert.equal(fs.readFileSync(settings(), 'utf8'), before);
  assert.equal(fs.statSync(settings()).mtimeMs, t);
  fs.writeFileSync(settings(), '{ not json');
  assert.equal(await quiet('keyk'), 0, 'the start goes on');
  assert.equal(fs.readFileSync(settings(), 'utf8'), '{ not json');
});

test('TIAACTS-7: no file yet gets one with the approval only; a sign-in provider writes nothing', async () => {
  fs.rmSync(settings(), { force: true });
  assert.equal(await quiet('keyk'), 0);
  assert.deepEqual(seen(), { customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] } });
  if (process.platform !== 'win32') assert.equal(fs.statSync(settings()).mode & 0o777, 0o600);
  fs.rmSync(settings(), { force: true });
  P.writeProfile('plan', { label: 'Plan', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat01-made-up-000' } });
  assert.equal(await quiet('plan'), 0);
  assert.equal(fs.existsSync(settings()), false);
});

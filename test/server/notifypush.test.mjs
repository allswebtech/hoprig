// The push address of server.notify (its url and headers: a push URL is a capability, a header may carry a token) is
// kept in a key file of its own, <config>/notify-push.json (src/notifypush.mjs), never in config.json, which a session
// may read; config.mjs gives it back in server.notify when it loads, splits it off when it saves, and moves it out of
// a config.json an older Hoprig wrote, once. A session's read of the key file is held (keywall.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-notifypush-')));
const home = path.join(tmp, 'home');
const cfgDir = path.join(home, '.config', 'hoprig');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: cfgDir, HOPRIG_STATE_DIR: path.join(home, '.local', 'state', 'hoprig') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { configFile } = await import('../../src/paths.mjs');
const { pushFile } = await import('../../src/notifypush.mjs');
const { keyHeld } = await import('../../src/keywall.mjs');

const URL1 = 'https://push.example/t-abc';
// Not a real token: two joined strings.
const HEADERS = { Authorization: ['Bearer', 'tok-123'].join(' ') };
const raw = () => JSON.parse(fs.readFileSync(configFile(), 'utf8'));
const keyFile = () => JSON.parse(fs.readFileSync(pushFile(), 'utf8'));

test('a saved push address and its headers go to the key file; config.json keeps the events and Work\'s settings only', () => {
  saveConfig({ server: { notify: { url: URL1, headers: HEADERS, events: ['waiting'], work: { failed: true } } } });
  assert.deepEqual(raw().server.notify, { events: ['waiting'], work: { failed: true } });
  assert.deepEqual(keyFile(), { url: URL1, headers: HEADERS });
  if (process.platform !== 'win32') assert.equal(fs.statSync(pushFile()).mode & 0o777, 0o600);
  assert.deepEqual(loadConfig().server.notify, { events: ['waiting'], work: { failed: true }, url: URL1, headers: HEADERS });
  assert.doesNotMatch(fs.readFileSync(configFile(), 'utf8'), /push\.example|tok-123/);
});

test('a save of other settings keeps the push address; a notify saved without it, or cleared, takes it away', () => {
  saveConfig({ server: { notify: { url: URL1, headers: HEADERS } } });
  saveConfig({ server: { publicUrl: 'https://pc.example/' } });
  assert.equal(loadConfig().server.notify.url, URL1);
  saveConfig({ server: { notify: { events: ['limit'] } } });
  assert.deepEqual(loadConfig().server.notify, { events: ['limit'] });
  assert.equal(fs.existsSync(pushFile()), false);
  saveConfig({ server: { notify: { url: URL1 } } });
  saveConfig({ server: { notify: null } });
  assert.equal(loadConfig().server.notify, null);
  assert.equal(fs.existsSync(pushFile()), false);
});

test('a config.json an older Hoprig wrote with the address in it is moved to the key file at the first load', () => {
  fs.rmSync(pushFile(), { force: true });
  fs.writeFileSync(configFile(), `${JSON.stringify({ server: { label: 'pc', notify: { url: URL1, headers: HEADERS, format: 'ntfy', events: ['attention'] } } }, null, 2)}\n`);
  assert.deepEqual(loadConfig().server.notify, { format: 'ntfy', events: ['attention'], url: URL1, headers: HEADERS });
  assert.deepEqual(raw().server, { label: 'pc', notify: { format: 'ntfy', events: ['attention'] } }, 'config.json holds no address any more');
  assert.deepEqual(keyFile(), { url: URL1, headers: HEADERS });
  assert.deepEqual(loadConfig().server.notify, { format: 'ntfy', events: ['attention'], url: URL1, headers: HEADERS }, 'the same after the move');
});

test('a session\'s Read of the key file is held; config.json stays readable', { skip: process.platform === 'win32' && 'Windows gets no key entry (SECURITY.md)' }, () => {
  const cwd = path.join(home, 'shop');
  assert.ok(keyHeld({ tool: 'Read', input: { file_path: pushFile() }, cwd, home }));
  assert.equal(keyHeld({ tool: 'Read', input: { file_path: configFile() }, cwd, home }), null);
});

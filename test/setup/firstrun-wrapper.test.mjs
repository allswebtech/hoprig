// The coding tool's first-run onboarding after an install by Hoprig, the login line on a computer of providers only,
// and the `hoprig` command against the copy the background service starts. Stand-in files only: never the real home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-firstrun-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude-default');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { markOnboarded } = await import('../../src/claudecode.mjs');
const { loginCheck } = await import('../../src/setup/checks.mjs');
const { commandCheck, refreshWrapper, wrapperText } = await import('../../src/setup/localbin.mjs');
const { serviceStarts } = await import('../../src/server/service/index.mjs');
const { unitText } = await import('../../src/server/service/systemd.mjs');
const { plistText } = await import('../../src/server/service/launchd.mjs');

test('after an install the onboarding is marked done, with the file as it was kept beside it', () => {
  const dir = path.join(tmp, 'c1');
  fs.mkdirSync(dir);
  const file = path.join(dir, '.claude.json');
  fs.writeFileSync(file, JSON.stringify({ projects: { '/w/a': { x: 1 } }, theme: 'dark' }), { mode: 0o600 });
  const env = { CLAUDE_CONFIG_DIR: dir };
  assert.equal(markOnboarded({ env, now: Date.UTC(2026, 0, 2, 3, 4, 5, 6) }), true);
  const now = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(now, { projects: { '/w/a': { x: 1 } }, theme: 'dark', hasCompletedOnboarding: true }, 'nothing else changes');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith('.claude.json.hoprig-backup-'));
  assert.deepEqual(backups, ['.claude.json.hoprig-backup-2026-01-02T03-04-05-006Z']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, backups[0]), 'utf8')).hasCompletedOnboarding, undefined);
  assert.equal(markOnboarded({ env }), false, 'marked already: nothing written, no second backup');
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('hoprig-backup')).length, 1);
});

test('onboarding: no file yet makes one; a file that is not a JSON object is left as it is', () => {
  const fresh = path.join(tmp, 'c2');
  assert.equal(markOnboarded({ env: { CLAUDE_CONFIG_DIR: fresh } }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fresh, '.claude.json'), 'utf8')), { hasCompletedOnboarding: true });
  assert.deepEqual(fs.readdirSync(fresh), ['.claude.json'], 'nothing to back up');
  const odd = path.join(tmp, 'c3');
  fs.mkdirSync(odd);
  for (const text of ['not json {', '[1,2]']) {
    fs.writeFileSync(path.join(odd, '.claude.json'), text);
    assert.equal(markOnboarded({ env: { CLAUDE_CONFIG_DIR: odd } }), false);
    assert.equal(fs.readFileSync(path.join(odd, '.claude.json'), 'utf8'), text);
  }
  // Without CLAUDE_CONFIG_DIR: the home's own file, as the tool keeps it.
  const home = path.join(tmp, 'h1');
  fs.mkdirSync(home);
  assert.equal(markOnboarded({ env: { HOME: home } }), true);
  assert.ok(fs.existsSync(path.join(home, '.claude.json')));
});

test('the login line: a fault only where a profile of this computer uses the stored login', () => {
  const no = { loggedIn: false };
  const providers = [{ name: 'api', kind: 'api' }, { name: 'sub2', kind: 'subscription' }];
  const hubSignin = { name: 'hub-subscription', kind: 'login', hub: true };
  assert.equal(loginCheck(no, providers).status, 'info');
  assert.match(loginCheck(no, providers).detail, /not needed/);
  assert.equal(loginCheck(no, [...providers, hubSignin]).status, 'info', "a hub's sign-in row is no profile of this computer");
  assert.equal(loginCheck(no, [hubSignin]).status, 'fail', 'nothing of its own: the login is needed');
  assert.equal(loginCheck(no, [...providers, { name: 'sub', kind: 'login' }]).status, 'fail');
  assert.equal(loginCheck(no, []).status, 'fail');
});

test('the service start file names the copy it starts (systemd and launchd)', () => {
  const xdg = path.join(tmp, 'xdg');
  const env = { XDG_CONFIG_HOME: xdg, PATH: '/usr/bin' }; // seal: only written into a unit file text, no process starts
  assert.equal(serviceStarts('linux', { env }), null, 'not installed');
  fs.mkdirSync(path.join(xdg, 'systemd', 'user'), { recursive: true });
  const bin = '/opt/n 1/lib/node_modules/hoprig/bin/hoprig.mjs';
  fs.writeFileSync(path.join(xdg, 'systemd', 'user', 'hoprig.service'), unitText({ node: '/opt/n 1/bin/node', bin, env }));
  assert.equal(serviceStarts('linux', { env }), bin);
  const plist = plistText({ node: '/n/node', bin: '/a&b/hoprig.mjs', env: {}, home: '/h', log: '/l' });
  assert.equal(serviceStarts('darwin', { readFileSync: () => plist }), '/a&b/hoprig.mjs');
  assert.equal(serviceStarts('win32', {}), null);
});

test('the hoprig command: named when it starts another copy than the service; written again for this one', () => {
  const home = path.join(tmp, 'h2');
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const mk = (name) => {
    const d = path.join(tmp, name, 'bin');
    fs.mkdirSync(d, { recursive: true });
    for (const f of ['node', 'hoprig.mjs']) fs.writeFileSync(path.join(d, f), '');
    return { node: path.join(d, 'node'), script: path.join(d, 'hoprig.mjs') };
  };
  const old = mk('old');
  const cur = mk('new');
  for (const n of ['hoprig', 'hop']) fs.writeFileSync(path.join(bin, n), wrapperText(old.node, old.script), { mode: 0o755 });
  assert.equal(commandCheck({ home, platform: 'linux' }).status, 'ok', 'no service: nothing to compare');
  assert.equal(commandCheck({ home, platform: 'linux', service: old.script }).status, 'ok');
  const off = commandCheck({ home, platform: 'linux', service: cur.script });
  assert.equal(off.status, 'warn');
  assert.match(off.detail, /another Hoprig than the background service/);
  assert.equal(off.fix, 'hoprig setup --only base');
  const wrote = refreshWrapper({ home, platform: 'linux', ...cur });
  assert.deepEqual(wrote.map((f) => path.basename(f)), ['hoprig', 'hop']);
  assert.equal(fs.readFileSync(path.join(bin, 'hop'), 'utf8'), wrapperText(cur.node, cur.script));
  assert.equal(commandCheck({ home, platform: 'linux', service: cur.script }).status, 'ok');
  assert.deepEqual(refreshWrapper({ home, platform: 'linux', ...cur }), [], 'the same already: nothing written');
  // A file there that is not ours, and a missing one, stay as they are.
  fs.writeFileSync(path.join(bin, 'hoprig'), '#!/bin/sh\necho mine\n');
  fs.rmSync(path.join(bin, 'hop'));
  assert.deepEqual(refreshWrapper({ home, platform: 'linux', ...old }), []);
  assert.equal(fs.readFileSync(path.join(bin, 'hoprig'), 'utf8'), '#!/bin/sh\necho mine\n');
  assert.equal(fs.existsSync(path.join(bin, 'hop')), false);
});

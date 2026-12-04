// The main menu and the top help say the dashboard's own words: each page's name is read from the page's own file in
// web/ and must stand, as written, in the menu's entries and in the help.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WORDS, screenOf } from '../../src/mainmenu/entries.mjs';
import { probeEnv } from '../../tools/build-skill.mjs';
import { sealed } from '../seal.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const web = (f) => fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
/** The title of a page or a Settings page, from its register line. */
const titleOf = (file, id) => {
  const m = new RegExp(`register(?:Settings)?Page\\(\\{\\s*id: '${id}', title: '([^']+)'`).exec(web(file));
  assert.ok(m, `${file}: the page ${id}`);
  return m[1];
};

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mainmenu-words-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'hoprig.mjs'), 'help'], { env: sealed({ ...probeEnv(home), PORT: '0' }), cwd: home, encoding: 'utf8' }).stdout;

const F = {
  folder: '~', enter: null, sessions: 0, dashboard: 'open', service: true, autoOn: false, publicOn: false, opencode: true, update: null, all: ['alpha'],
  providers: [{ name: 'alpha', label: 'A', state: 'signin' }],
};
const menuText = ['top', 'providers', 'more', 'get'].map((s) => {
  const sc = screenOf(F, s);
  return [...sc.title, ...sc.items.map((i) => i.text || ''), ...sc.notes].join('\n');
}).join('\n');

test('the page names of the dashboard, as its own files write them, in the menu and in the help', () => {
  const providers = titleOf('accounts.js', 'providers');
  const publicLink = titleOf('publiclink.js', 'public-link');
  const updates = titleOf('updates.js', 'updates');
  const health = (/\{ id: 'health', title: '([^']+)'/.exec(web('pc.js')) || [])[1];
  const computers = titleOf('computers.js', 'computers');
  const work = titleOf('work.js', 'work');
  assert.deepEqual([providers, publicLink, updates, health, computers, work], ['Providers', 'Public link', 'Version and updates', 'Health', 'Computers', 'Work']);
  assert.match(web('accounts.js'), /Auto mode/);
  // The menu
  for (const w of [providers, publicLink, 'Auto mode']) assert.ok(menuText.includes(w), `menu: ${w}`);
  assert.ok(menuText.includes(`${health} check`), 'menu: Health check');
  assert.ok(WORDS.signinThere('x').includes(`On the dashboard: ${providers}, Sign in.`));
  // The help
  for (const w of [`${health}: check`, `${publicLink}: open`, `Settings, ${updates}`, `${computers}: the other`, `${work}: your tasks`, 'Auto mode']) {
    assert.ok(help.includes(w), `help: ${w}`);
  }
  assert.match(help, /^Providers$/m, 'help: the Providers block');
});

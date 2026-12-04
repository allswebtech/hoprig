// What the walk of the desktop found, each case by its id: the words under Files reach, the tiles of the grid on a
// small screen, the Terminal address there, the names of systemd units, the log file box on a phone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('SETTINGS-11: the reach hint says nothing of an empty folder list, which Save refuses', () => {
  const desk = read('web/desktop/index.js');
  const hint = /h\('span\.hint', '(Only these folders:[^']*(?:\\'[^']*)*)'\)/.exec(desk);
  assert.ok(hint, 'the hint under the reach choice');
  assert.doesNotMatch(hint[1], /empty/, hint[1]);
  assert.match(hint[1], /^Only these folders: the list above\./);
  assert.match(read('src/server/settings.mjs'), /give at least one folder/, 'the list can never be empty');
});

test('DESKTOP-15: the grid names the Sessions app by the page it opens there, Home, with its icon', async () => {
  const { appById } = await import('../../web/desktop/apps.js');
  const s = appById('sessions');
  assert.equal(s.hash, '#/', 'on a small screen it opens Home, the sessions of every computer');
  assert.equal(s.grid && s.grid.title, 'Home');
  assert.equal(s.grid && s.grid.icon, 'home');
  assert.equal(s.title, 'Sessions', 'a window keeps the name Sessions: it shows the sessions of its computer');
  const grid = read('web/desktop/index.js').split('function appsGrid')[1].split('\n}\n')[0];
  assert.match(grid, /\(a\.grid \|\| a\)\.title/);
  assert.match(grid, /\(a\.grid \|\| a\)\.icon/);
});

test('DESKTOP-16: #/desktop/terminal on a small screen starts a shell, as the Terminal tile does', () => {
  const view = read('web/desktop/index.js').split('function viewDesktop')[1].split('\n}\n')[0];
  const sub = view.slice(view.indexOf('if (sub) {'));
  assert.match(sub, /a\.kind === 'terminal' && !wide/);
  assert.match(sub, /newShell\(machine\.current\)/);
  assert.match(sub, /location\.replace\(sessionHash\(/);
  assert.match(read('web/app.js'), /'#\/desktop\/terminal'/, 'the address stays in the route list');
});

test('DESKTOP-17: a unit name escaped by systemd is shown readable; actions keep the real name', async () => {
  const L = await import('../../src/server/platform/linux-system.mjs');
  const io = {
    run: async (cmd, args) => (args.includes('list-units')
      ? { ok: true, stdout: 'app-snap\\x2duserd\\x2dautostart.service loaded active running Autostart\ncron.service loaded active running Cron\n' }
      : { ok: true, stdout: 'cron.service enabled enabled\n' }),
  };
  const r = await L.services.list(io, 'user');
  const snap = r.services.find((s) => s.name.startsWith('app-snap'));
  assert.equal(snap.name, 'app-snap\\x2duserd\\x2dautostart.service', 'the name an action is sent with');
  assert.equal(snap.label, 'app-snap-userd-autostart.service');
  assert.equal(r.services.find((s) => s.name === 'cron.service').label, 'cron.service');
  const page = read('web/desktop/services.js');
  assert.match(page, /const shown = \(s\) => s\.label \|\| s\.name;/);
  assert.match(page, /h\('span\.dapp-link-text', shown\(x\)\)/);
  assert.match(page, /toast\(`\$\{shown\(s\)\} \$\{DONE\[action\]\}\.`\)/, 'the toast says the readable name');
});

test('DESKTOP-25: the log file box fits a phone: it shrinks to the width of its bar', () => {
  const css = read('web/desktop/desktop.css');
  const rule = /\.dapp select\.dapp-file \{([^}]*)\}/.exec(css);
  assert.ok(rule, 'the rule of the box');
  assert.match(rule[1], /min-width: 0/);
  assert.match(rule[1], /max-width: min\(520px, 100%\)/);
});

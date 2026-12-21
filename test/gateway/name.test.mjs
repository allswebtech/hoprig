// The gateway Hoprig ships today is named in ONE place of the product: its entry in src/addons/gateways.mjs. Pages,
// commands, routes, variables and comments elsewhere say "a gateway" or take its title from the definition, so it can
// be replaced by another gateway without touching them. Docs that describe it to a user, the tests and their fixtures
// may name it. Its own set-up files and their importers are listed below (a file path names it).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// The name in any case or spelling: "TRouteAI", "trouteai", "t-route ai", "T_ROUTE_AI".
const NAME = /t[\s._-]*route[\s._-]*a[\s._-]*i/i;
// The files that may hold it, and where in them.
// The files of its own set-up and management, and the ones that only import them (a file path names it), in the order found.
const ALLOWED = {
  'src/addons/localgateway.mjs': 'the import of the base file',
  'src/addons/cli.mjs': 'imports its set-up',
  'src/addons/fixedlink.mjs': 'its public name is made only by its own page: the generic steps refuse it (trouteaipublic.mjs)',
  'src/addons/gatewayhost.mjs': 'imports its set-up and its data folder rule',
  'src/addons/localservice.mjs': 'the one port check refuses its port for every other way to make a public name',
  'src/addons/trouteaipublic.mjs': 'its public address: the name, every refusal and what the gateway is told',
  'src/addons/gatewaymanage.mjs': 'the import of its management client',
  'src/addons/gateways.mjs': 'its entry in SHIPPED',
  'src/gateway/trouteai.mjs': 'its set-up, log and first password',
  'src/gateway/trouteaibase.mjs': 'where its data folder, command token and listener are read',
  'src/gateway/datafolder.mjs': 'its data folder rule alone, small enough for the key folders\' guard to load',
  'src/gateway/trouteaimanage.mjs': 'its management interface: the routes it answers, by name',
  'src/gateway/freecombo.mjs': 'its Free combo (from its 1.3.0) as a provider: the combo\'s name and its free-tier summary are its own',
  'src/gateway/trouteaimove.mjs': 'its data folder in a move to another computer: what is collected, checked and swapped in',
  'src/setup/movegateway.mjs': 'the import of the base file',
  'src/backup/gateway.mjs': 'a backup asks the running gateway for its settings export, never a stop',
  'src/move/bundle.mjs': 'the import of where its data folder is, for the move of Hoprig',
  'src/move/gw.mjs': 'the move of Hoprig starts a copy of its data on a free port to count its accounts',
  'src/server/accounts.mjs': 'imports its set-up',
  'web/accounts.js': 'the import of its panel',
  'web/addons.js': 'the import of its page address: its Install and Set up as a provider lead to that page',
  'web/app.js': 'its address on the list of pages of the dashboard',
  'web/errorways.js': 'the button of a refused stop that leads to its own page',
  'web/gatewayacts.js': 'its manage presses on its own page',
  'web/page-gatewaymanage.css': 'the look of its own page',
  'web/publiclink.js': 'the name of its public address in Settings, Public link, with its page as the place to change it',
  'web/providerhealth.js': 'the import of its combo sheet',
  'web/trouteai.js': 'its panel on Providers',
  'web/freewords.js': 'the words and the one read of its Free combo, a feature of its own',
  'web/freemodels.js': 'the step of its Free combo in Add provider, which opens its own page for the free keys',
  'web/trouteaipage.js': 'its own page',
};

function files(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.endsWith('.webp') && !e.name.endsWith('.png'))
    .map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'));
}

test('src/, bin/ and web/ name the shipped gateway only in its table entry and in the files of its own set-up', () => {
  const found = ['src', 'bin', 'web'].flatMap(files).filter((f) => NAME.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(found.sort(), Object.keys(ALLOWED).sort());
  // In that file, only between the start of SHIPPED and its end.
  const src = fs.readFileSync(path.join(ROOT, 'src/addons/gateways.mjs'), 'utf8');
  const start = src.indexOf('export const SHIPPED = [');
  const end = src.indexOf('\n];\n', start);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(src.slice(0, start) + src.slice(end), NAME);
});

test('the check itself finds every spelling', () => {
  for (const s of ['TRouteAI', 'trouteai', 'TROUTEAI', 't-route-ai', 'T_Route_AI', 't route ai']) assert.match(s, NAME);
  assert.doesNotMatch('the router of the gateway', NAME);
});

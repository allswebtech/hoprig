// The manage presses of TRouteAI's own page (web/gatewayacts.js): each asks first, names the computer, sends its
// confirmation and goes to a route the server answers; the password needs 12 characters, like Hoprig's public link.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('web-gwacts');
test.after(() => box.cleanup());
const src = fs.readFileSync(new URL('../../web/gatewayacts.js', import.meta.url), 'utf8');
const { gatewayHostFeature } = await import('../../src/addons/gatewayhost.mjs');
class HttpError extends Error {}
const feature = gatewayHostFeature({ HttpError, readJson: async () => ({}) }, { addons: () => [] });

test('every route the manage presses call is a route of the server', () => {
  const used = new Set([...src.matchAll(/\$\{base\(ctx\)\}\/([a-z/]+)/g)].map((m) => m[1]));
  for (const act of ['start', 'stop', 'restart', 'service', 'log', 'password', 'first']) assert.ok(used.has(act), `the page calls ${act}`);
  for (const act of used) assert.ok(feature.routes.some(([, re]) => re.test(`/api/gatewayhost/trouteai/${act}`)), `the server answers ${act}`);
  assert.match(src, /\/api\/addons\/\$\{ctx\.g\.id\}\/\$\{action\}/, 'Update and Remove are the add-on\'s own jobs');
});

test('every press asks first with the computer named, and sends confirm', () => {
  const press = src.slice(src.indexOf('async function press'), src.indexOf('export const startIt'));
  assert.match(press, /confirmSheet\(\{ title, text/);
  assert.match(press, /confirm: ctx\.computer/);
  for (const name of ['startIt', 'stopIt', 'showFirst']) assert.match(src, new RegExp(`export const ${name} = \\(ctx(, el = null)?\\) => press\\(ctx`));
  assert.match(src, /export async function restartIt\(ctx, el = null\) \{\n  const q = await restartQuestion\(ctx\);\n  return press\(ctx/, 'Restart: its question, then the same press');
  assert.match(src, /on \$\{ctx\.computer\}\?`/, 'a title names the computer');
  const job = src.slice(src.indexOf('export async function addonJob'), src.indexOf('export const updateIt'));
  assert.ok(job.indexOf('confirmSheet') < job.indexOf('api('), 'the question comes before the request');
  assert.match(job, /confirm: ctx\.computer/);
  const boot = src.slice(src.indexOf('export async function bootSheet'), src.indexOf('/** Services of this computer'));
  assert.ok(boot.indexOf('openSheet') < boot.indexOf('/service`, { on'), 'the service file is shown before it is written');
  assert.match(boot, /confirm: computer/);
});

test('Remove and Stop name what they do to sessions and data, and Remove is a danger press', () => {
  assert.match(src, /Sessions that use it stop working until it runs again\./);
  assert.match(src, /danger: action === 'remove'/);
  assert.match(src, /Its data \(your providers and keys\) and the provider/);
});

test('the new password has at least 12 characters, and goes only to the password route', () => {
  assert.match(src, /export const PASSWORD_MIN = 12;/);
  assert.equal([...src.matchAll(/password: pw/g)].length, 1);
  assert.match(src, /At least \$\{PASSWORD_MIN\} characters/);
});

test('PROVIDERS-23: Update says it puts the version this Hoprig was tested with, never the newest', async () => {
  const update = src.slice(src.indexOf('export function updateText'), src.indexOf('export const removeIt'));
  assert.doesNotMatch(update, /newest/, 'Update installs the tested version (docs/PROVIDERS.md)');
  assert.match(update, /the version this \$\{APP_NAME\} was tested with/);
  assert.match(update, /A copy at that version or newer is left as it is\./);
  const { runsLines } = await import('../../src/addons/gatewaycli.mjs');
  const { SHIPPED } = await import('../../src/addons/gateways.mjs');
  const lines = runsLines(SHIPPED.find((d) => d.id === 'trouteai')).join('\n');
  assert.doesNotMatch(lines, /newest/);
  assert.match(lines, /Update puts the version Hoprig was tested with there/);
  // Computer → Health → Gateways presses the same Update and Start: the same true words there.
  const health = fs.readFileSync(new URL('../../web/health.js', import.meta.url), 'utf8');
  assert.doesNotMatch(health, /newest version/, 'Health: Update puts the tested version');
  assert.match(health, /updateQuestion\(\{ g, /, 'Health asks with the same words (gatewayacts.js updateQuestion, which holds updateText)');
  assert.doesNotMatch(health, /listen on \$\{d\.computer\} only/, 'Health: a host name is not read as a network');
});

test('PROVIDERS-22: Start goes at once, Restart too while no session works through it (r32pd-2), both say so; the sheets that stay do not repeat the computer in their button', () => {
  const start = src.slice(src.indexOf('export const startIt'), src.indexOf('export const stopIt'));
  const restart = src.slice(src.indexOf('export async function restartIt'), src.indexOf('/** "Show what it printed first"'));
  assert.match(start, /ask: false/, 'Start asks nothing first');
  for (const [name, part, doing] of [['Start', start, 'Starting'], ['Restart', restart, 'Restarting']]) {
    assert.match(part, new RegExp(`doing: \`${doing} \\$\\{ctx\\.g\\.title\\}…\``), `${name} says what it does at once`);
  }
  const press = src.slice(src.indexOf('async function press'), src.indexOf('export const startIt'));
  assert.match(press, /if \(ask && !\(await confirmSheet/);
  assert.match(press, /tell = !ask/, 'a press that asks nothing tells');
  assert.match(press, /const wait = tell \? toast\(doing, \{ kind: 'busy', ms: UNTIL_ANSWER \}\) : null/, 'a press that tells shows at once that it works, until its answer (CHK-P6)');
  const lib = fs.readFileSync(new URL('../../web/lib.js', import.meta.url), 'utf8');
  assert.match(lib, /kind === 'busy' \? h\('span\.spinner\.small', \{ 'aria-hidden': 'true' \}\)/, 'a toast of work that goes on has a spinner, never the tick of a success');
  assert.match(press, /if \(tell\) toast\(say\(r\)\)/, 'and its result, also when Manage is closed');
  assert.match(press, /if \(tell\) toast\(e, \{ kind: 'error'/, 'and its failure');
  assert.doesNotMatch(src, /listen on \$\{ctx\.computer\} only/, 'a host name is not read as a network');
  assert.doesNotMatch(src, /ok: `[^`]*\$\{ctx\.computer\}`|`(Update on|Remove from) \$\{ctx\.computer\}`/, 'no button repeats the computer');
  for (const ok of ["ok: 'Stop'", "'Update', el);", "'Remove', el);", "ok: 'Show it'"]) assert.ok(src.includes(ok), ok);
  const page = fs.readFileSync(new URL('../../web/trouteaipage.js', import.meta.url), 'utf8');
  assert.match(page, /Start runs it on port \$\{ctx\.g\.port\}\.\$\{ctx\.g\.listens \? ` \$\{ctx\.g\.listens\}` : ''\}/, 'where it listens: the server\'s own sentence');
  assert.doesNotMatch(page, /listening on \$\{ctx\.computer\} only/);
});

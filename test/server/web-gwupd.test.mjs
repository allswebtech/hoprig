// Lane gwupd (a user's report: the gateway showed an old version as the newest, and Update seemed to do nothing). The
// page side (web/gatewayacts.js, used by TRouteAI's page and by Health → Gateways): one line says which version runs and
// which one this Hoprig sets up, never "latest"; a press shows itself on its button, its steps right beside it, refuses
// a second press, and ends in one sentence. A stand-in fetch answers the job route; no server runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', replace() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

let answers = [];
const seen = [];
globalThis.fetch = async (u) => {
  seen.push(String(u));
  const a = answers.length > 1 ? answers.shift() : answers[0];
  return { ok: true, status: 200, json: async () => a };
};

const { h, btn } = await import('../../web/lib.js');
const { versionWords, versionPart, followJob, jobBusy, placeBeside } = await import('../../web/gatewayacts.js');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const text = (n) => (typeof n === 'string' ? n : n.text !== undefined ? n.text : (n.children || []).map(text).join(''));
const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

const G = { id: 'trouteai', title: 'TRouteAI', pin: '1.1.6', running: true };

test('gwupd-2: one line says which version runs and which this Hoprig sets up; never "latest"', () => {
  const old = versionWords({ ...G, version: '1.1.2' });
  assert.equal(old.text, 'TRouteAI 1.1.2 runs. This Hoprig sets up 1.1.6: Update brings it.');
  assert.equal(old.update, true);
  const stopped = versionWords({ ...G, running: false, version: '1.1.2' });
  assert.equal(stopped.text, 'TRouteAI 1.1.2 is installed. This Hoprig sets up 1.1.6: Update brings it.');
  const same = versionWords({ ...G, version: '1.1.6' });
  assert.equal(same.text, 'TRouteAI 1.1.6 runs, the version this Hoprig sets up.');
  assert.equal(same.update, false);
  // npm has a newer one than the pin: it comes with a newer Hoprig, never with this Update.
  const out = versionWords({ ...G, version: '1.1.6', registry: '1.1.8' });
  assert.equal(out.text, 'TRouteAI 1.1.6 runs, the version this Hoprig sets up. TRouteAI 1.1.8 is out: it comes with a newer Hoprig.');
  assert.equal(out.newer, '1.1.8');
  // A copy newer than the pin (put there by hand): said, and Update leaves it.
  assert.equal(versionWords({ ...G, version: '1.1.7' }).text, 'TRouteAI 1.1.7 runs. This Hoprig sets up 1.1.6, an older one, so Update leaves it as it is.');
  assert.equal(versionWords({ ...G, version: '1.1.6', registry: '1.1.6' }).newer, null, 'npm has the pin: nothing newer');
  assert.equal(versionWords({ ...G, version: null }), null, 'no version known: no line');
  assert.equal(versionWords({ ...G, version: '1.1.2', pin: undefined }), null, 'an older server that names no pin: no line');
  for (const f of ['gatewayacts.js', 'trouteaipage.js', 'health.js']) assert.doesNotMatch(read(f), /\blatest\b|A newer TRouteAI is there/i, `${f} never says "latest"`);
});

test('gwupd-2: right after an update that worked, the line is not said twice; it stays when it still asks for something', () => {
  assert.equal(versionPart({ ...G, version: '1.1.6' }, { quiet: true }), null, 'the end sentence already names the version');
  assert.ok(versionPart({ ...G, version: '1.1.6' }), 'on any other look it is shown');
  assert.ok(versionPart({ ...G, version: '1.1.2' }, { quiet: true }), 'still older than the pin: shown');
  assert.ok(versionPart({ ...G, version: '1.1.6', registry: '1.1.8' }, { quiet: true }), 'a newer one on npm: shown');
});

test('gwupd-2: the pages show the line, and the newer one leads to the update of Hoprig, not a new one', () => {
  const page = read('trouteaipage.js');
  assert.match(page, /versionPart\(g, /, 'TRouteAI\'s page says the line');
  assert.match(read('health.js'), /versionWords\(g\)/, 'Health says the line in its gateway\'s row');
  const acts = read('gatewayacts.js');
  assert.match(acts, /'#\/settings\/updates'/, 'Update Hoprig opens the existing update of Hoprig');
  assert.match(acts, /api\('~\/api\/updates'\)/, 'whether a newer Hoprig is out is the Updates page\'s own answer');
});

test('gwupd-3: the press shows on its button and its steps beside it; a second press does nothing; the end is one sentence', async () => {
  const row = h('div.banner', h('span', 'x'));
  const page = h('div', row, h('div.far-away'));
  const button = btn('small secondary', { label: 'Update' });
  row.append(button);
  const out = placeBeside(button, h('div'));
  assert.equal(page.children[1], out, 'right after the part it was pressed in');
  answers = [
    { running: true, action: 'update', lines: ['Stopping TRouteAI…'], next: 1 },
    { running: true, action: 'update', lines: ['Downloading and installing TRouteAI 1.1.6…', '$ npm install trouteai@1.1.6'], next: 3 },
    { running: false, action: 'update', lines: ['Starting TRouteAI…'], next: 4, result: { ok: true, said: 'TRouteAI 1.1.6 runs.' } },
  ];
  let reloaded = 0;
  let go;
  const gate = new Promise((r) => (go = r));
  const done = followJob({ g: { ...G, version: '1.1.2' }, action: 'update', out, button, reload: () => { reloaded += 1; }, wait: () => gate });
  await flush();
  assert.equal(button.disabled, true, 'pressed: it cannot be pressed again');
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.match(text(button), /Updating to 1\.1\.6…/, 'its words say what runs');
  assert.equal(jobBusy('trouteai'), 'Updating TRouteAI to 1.1.6…', 'any other press of this gateway is refused meanwhile');
  go();
  await done;
  assert.match(text(out), /TRouteAI 1\.1\.6 runs\./, 'the end is said');
  assert.ok(out.querySelector('.ok-box'));
  assert.equal(out.querySelector('.spinner'), null, 'no spinner stays after the end');
  assert.equal(button.disabled, false);
  assert.equal(text(button), 'Update');
  assert.equal(jobBusy('trouteai'), null);
  assert.equal(reloaded, 1, 'the page is drawn again with the new version');
});

test('a row of Manage shows the busy words as its title, never in its icon box (seen at 1280 px wrapping one word a line)', async () => {
  // As web/trouteaipage.js manageRow draws it: the icon's box first, then the title and the line under it.
  const row = h('button.row', { type: 'button' }, h('span.row-icon', 'icon'), h('span.row-main', h('span.row-title', 'Update'), h('span.row-sub', 'Version 1.1.2 now')));
  const out = h('div');
  answers = [{ running: true, action: 'update', lines: ['Stopping TRouteAI…'], next: 1 }, { running: false, action: 'update', lines: [], next: 1, result: { ok: true, said: 'TRouteAI 1.1.6 runs.' } }];
  let go;
  const gate = new Promise((r) => (go = r));
  const done = followJob({ g: { ...G, version: '1.1.2' }, action: 'update', out, button: row, reload: () => {}, wait: () => gate });
  await flush();
  assert.equal(text(row.querySelector('.row-title')), 'Updating to 1.1.6…');
  assert.equal(text(row.querySelector('.row-icon')), 'icon', 'the icon box keeps its icon');
  go();
  await done;
  assert.equal(text(row.querySelector('.row-title')), 'Update');
});

test('gwupd-3: the step in plain words while it runs, the command folded', async () => {
  const out = h('div');
  let go;
  const gate = new Promise((r) => (go = r));
  answers = [
    { running: true, action: 'update', lines: ['Stopping TRouteAI…', 'Downloading and installing TRouteAI 1.1.6…', '$ npm install --prefix /x trouteai@1.1.6'], next: 3 },
    { running: false, action: 'update', lines: [], next: 3, result: { ok: true, said: 'TRouteAI 1.1.6 is installed. It is not running: Start runs it.' } },
  ];
  const done = followJob({ g: { ...G, version: '1.1.2' }, action: 'update', out, reload: () => {}, wait: () => gate });
  await flush();
  const step = out.querySelector('.inline-busy');
  assert.match(text(step), /^Downloading and installing TRouteAI 1\.1\.6…$/, 'the newest step, not npm\'s line');
  assert.match(text(out.querySelector('details')), /What it runs[^]*npm install/, 'npm\'s lines are in a fold');
  go();
  await done;
  assert.match(text(out), /TRouteAI 1\.1\.6 is installed\. It is not running: Start runs it\./);
});

test('gwupd-1b: a failed update ends in its one sentence, the last lines in a fold, never a spinner', async () => {
  const out = h('div');
  const why = 'TRouteAI was not updated: This computer could not reach npm to download TRouteAI 1.1.6 (ENOTFOUND). Check its internet connection or proxy, then press Update again.';
  answers = [{ running: false, action: 'update', lines: ['$ npm install trouteai@1.1.6', 'npm error code ENOTFOUND', "npm error   type: 'system',", 'npm error }', 'npm error', why], next: 6, result: { ok: false, error: why } }];
  await followJob({ g: { ...G, version: '1.1.2' }, action: 'update', out, reload: () => {}, wait: () => Promise.resolve() });
  assert.match(text(out.querySelector('.error-box')), /could not reach npm to download TRouteAI 1\.1\.6/);
  assert.match(text(out.querySelector('details')), /npm error code ENOTFOUND/, 'the log\'s last lines in a fold');
  assert.doesNotMatch(text(out.querySelector('details')), /could not reach npm/, 'the sentence is not said twice');
  assert.doesNotMatch(text(out.querySelector('details')), /type: 'system'|npm error \}/, 'npm\'s error object is left out');
  assert.equal(out.querySelector('.spinner'), null);
});

test('gwupd-1e: an answer that cannot be read ends in a sentence too, and the press is free again', async () => {
  const out = h('div');
  const button = btn('small secondary', { label: 'Remove' });
  const was = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    await followJob({ g: G, action: 'remove', out, button, reload: () => {}, wait: () => Promise.resolve() });
  } finally {
    globalThis.fetch = was;
  }
  assert.match(text(out.querySelector('.error-box')), /Cannot reach the computer/);
  assert.match(text(out), /It may still be running there: open this page again in a minute to see how it ended\./);
  assert.equal(button.disabled, false);
  assert.equal(jobBusy('trouteai'), null);
});

test('gwupd-2/3: docs/PROVIDERS.md says what the page does now', () => {
  const doc = fs.readFileSync(new URL('../../docs/PROVIDERS.md', import.meta.url), 'utf8').replace(/\n/g, ' ');
  assert.ok(doc.includes('"TRouteAI 1.1.2 runs. This Hoprig sets up 1.1.6: Update brings it."'), 'the line, in the words of versionWords');
  assert.equal(versionWords({ ...G, version: '1.1.2' }).text, 'TRouteAI 1.1.2 runs. This Hoprig sets up 1.1.6: Update brings it.');
  assert.ok(doc.includes('the line says it comes with a newer Hoprig, with **Update Hoprig** beside it when a newer Hoprig is out (it opens Settings → Updates)'));
  assert.ok(doc.includes('the button shows what runs ("Updating to 1.1.6…") and takes no second press'));
  assert.ok(doc.includes('one opened within ten minutes after shows how it ended'));
  const part = doc.slice(doc.indexOf('**Which version, and what Update does.**'), doc.indexOf('On a computer where it is not set up'));
  assert.ok(part.length > 100, 'the paragraph is there');
  assert.doesNotMatch(part, /\blatest\b/i, 'never "latest" for the version this Hoprig sets up');
});

test('gwupd-3: a reload of the page finds the job that runs and shows the same running state', () => {
  const page = read('trouteaipage.js');
  const load = page.slice(page.indexOf('async function load()'));
  assert.match(load, /api\(`\/api\/addons\/\$\{ID\}\/job\?from=0`\)/, 'TRouteAI\'s page asks for its job when it opens');
  assert.match(load, /jobPart\(/, 'and draws it: running, or how it ended');
  const health = read('health.js');
  assert.match(health, /api\(`\/api\/addons\/\$\{g\.id\}\/job\?from=0`\)/, 'Health asks too');
  assert.match(health, /placeBeside\(/, 'Health shows a press under its gateway, not at the bottom of the part');
  const acts = read('gatewayacts.js');
  assert.match(acts, /export function jobPart\(/);
  assert.match(acts, /10 \* 60_000/, 'how a job ended is said for ten minutes');
});

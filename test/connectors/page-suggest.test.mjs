// Connectors K12: Suggested (web/connectorsuggest.js): Fits <project> with the why, For every project, Yours, Well known
// folded above six, each row with what it needs and what it is, Review or "Added"; the public registry on a press only;
// a broken Yours file said in one line. And the sign-in sheet: the link, the host to check, the address pasted back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
const sent = [];
let answer = {};
globalThis.fetch = async (u, o = {}) => {
  sent.push({ u: String(u), body: o.body ? JSON.parse(o.body) : undefined });
  return { status: 200, ok: true, json: async () => answer };
};
const sug = await import('../../web/connectorsuggest.js');
const sheet = await import('../../web/connectorsheet.js');
const SUGGEST = JSON.parse(fs.readFileSync(new URL('./fixtures/suggest.json', import.meta.url), 'utf8'));
const LIST = JSON.parse(fs.readFileSync(new URL('./fixtures/list.json', import.meta.url), 'utf8'));
const by = (name) => LIST.connectors.find((c) => c.name === name);

test('K12: Suggested\'s groups in their order, each row with its sentence, why, needs and kind; Review or Added', () => {
  assert.deepEqual(sug.suggestGroups(SUGGEST, 'acme').map((g) => [g.title, g.rows.map((x) => x.id)]), [
    ['Fits acme', ['tickets']], ['For every project', ['docs-lookup']], ['Yours', ['acme-panel']], ['Well known', ['browser']]]);
  assert.deepEqual(sug.suggestGroups(SUGGEST, '').map((g) => g.title), ['Fits your projects', 'For every project', 'Yours', 'Well known']);
  assert.deepEqual(sug.pickLines(SUGGEST.fits[0]), ['Read the tickets of a made-up tracker.', 'package.json has @example/tickets-sdk 2.0.0', 'Needs a sign-in · An address']);
  assert.deepEqual(sug.pickLines(SUGGEST.yours[0]), ['Look at the Acme Panel of your team.', 'Needs a key · A program']);
  assert.deepEqual(sug.pickLines(SUGGEST.known[0]), ['Open your web app in a real browser.', 'Needs nothing · A program']);
  const el = sug.suggestedPart(SUGGEST, { projectName: 'acme', review() {}, registry() {} });
  const all = texts(el).join(' ');
  for (const w of ['Fits acme', 'For every project', 'Yours', 'Well known', 'Added', 'Review', 'Search the public registry']) assert.ok(all.includes(w), w);
  assert.equal(byClass(el, 'sk-done').length, 1, 'the one added has the badge, no button');
});

test('K12: Well known folds above six; the registry is asked only on a press, with the words said; a broken Yours file is one line', () => {
  const known = Array.from({ length: 7 }, (_, i) => ({ ...SUGGEST.known[0], id: `k${i}` }));
  assert.equal(sug.suggestGroups({ ...SUGGEST, known }, 'acme').at(-1).folded, true);
  assert.equal(sug.suggestGroups(SUGGEST, 'acme').at(-1).folded, false);
  assert.equal(sug.registryWords('tickets'), 'Asks registry.modelcontextprotocol.io for tickets.');
  assert.equal(sug.registryWords(''), 'Asks registry.modelcontextprotocol.io for connectors that fit what you type above.');
  sent.length = 0;
  sug.suggestedPart(SUGGEST, { projectName: 'acme', review() {}, registry() {} });
  assert.equal(sent.length, 0, 'drawing it asks nothing');
  const broke = texts(sug.suggestedPart({ ...SUGGEST, yours: [], note: 'line 3 is not JSON' }, { projectName: '', review() {}, registry() {} })).join(' ');
  assert.ok(broke.includes('Your own list could not be read: line 3 is not JSON'));
  const none = texts(sug.suggestedPart({ fits: [], every: [], yours: [], known: [], note: null }, { projectName: 'acme', review() {}, registry() {} })).join(' ');
  assert.ok(none.includes('Nothing to suggest for acme yet. Search the public registry, or add your own with Add connector.'));
});

test('K12: the sign-in sheet\'s steps, the host to check, and the pasted address checked before it is sent', () => {
  const s = sheet.signinSteps('tickets-web', 'https://auth.example.com/authorize?client=x');
  assert.equal(s.title, 'Sign in to tickets-web');
  assert.deepEqual(s.steps, ['1. Open the sign-in page.', 'It opens auth.example.com: check that this is the service you expect.', '2. Sign in there and allow access.',
    '3. Your browser then goes to an address that starts with http://localhost. On a phone or away from the server that page does not load: that is expected. Copy the whole address from the browser\'s address bar and paste it here.']);
  assert.equal(sheet.PASTE_LABEL, 'The address your browser ended on');
  assert.equal(sheet.pastedCheck('http://localhost:51234/callback?code=abc&state=s'), '');
  assert.equal(sheet.pastedCheck('https://auth.example.com/done'), 'That is not the address the sign-in ends on: it starts with http://localhost and holds code=.');
  assert.equal(sheet.pastedCheck('http://localhost:51234/callback?state=s'), 'That is not the address the sign-in ends on: it starts with http://localhost and holds code=.');
  assert.equal(sheet.SIGNED_IN, 'Signed in.');
  assert.equal(sheet.SIGNIN_LATE, 'The sign-in ran out of time. Start again.');
});

test('K12 FOLLOWS K10 ON PURPOSE: the sheet offers Sign in, Sign out, its key, and a Review for a project entry waiting for a yes', () => {
  const names = (c, o = {}) => sheet.sheetActions(c, { project: '/w/acme', ...o }).map((a) => a.label);
  assert.deepEqual(names(by('tickets-web')), ['Sign in', 'Test', 'Turn off for this project', 'Copy its config', 'Remove']);
  assert.deepEqual(names({ ...by('tickets-web'), signedIn: true, state: 'works' }), ['Test', 'Sign out', 'Turn off for this project', 'Copy its config', 'Remove']);
  assert.deepEqual(names(by('tracker')), ['Add its key', 'Test', 'Turn off for this project', 'Copy its config', 'Remove']);
  assert.deepEqual(names({ ...by('tracker'), state: 'works' }), ['Test', 'Replace its key', 'Turn off for this project', 'Copy its config', 'Remove']);
  assert.deepEqual(names(by('shared')), ['Review'], 'his yes, through the review card');
  // D5: a sign-in Hoprig cannot run says where it can be done, with no button.
  assert.equal(sheet.sheetNote({ ...by('local-tool'), state: 'signin', secret: 'signin', can: { ...by('local-tool').can, switch: true } }), 'Claude Code holds this one itself: sign in with claude mcp login local-tool --no-browser in a terminal session, or move it to Hoprig and sign in here.');
  assert.equal(sheet.sheetNote({ ...by('oc-own'), state: 'signin', secret: 'signin', can: { ...by('oc-own').can, switch: true } }), 'Sign in for OpenCode in a terminal session: opencode mcp auth oc-own.');
  assert.ok(!names({ ...by('local-tool'), state: 'signin', secret: 'signin' }).includes('Sign in'));
});

test('K12: a key typed on the sheet goes once to its route, from a password field, and is cleared', async () => {
  const key = 'made-up-' + 'value-9';
  const el = sheet.keyForm(by('tracker'), { done() {} });
  const field = el.querySelectorAll('input').find((i) => i.attrs.type === 'password');
  assert.ok(field);
  field.value = key;
  sent.length = 0;
  answer = { ok: true };
  await el.querySelectorAll('button').find((b) => texts(b).join('') === 'Keep it').listeners.click();
  assert.deepEqual(sent.map((s) => [s.u, s.body]), [['/api/connectors/tracker/secret', { secrets: { key } }]]);
  assert.equal(field.value, '');
});

test('K12: the page has the two parts Added and Suggested, each with its address; Suggested asks with its words', () => {
  const page = fs.readFileSync(new URL('../../web/connectors.js', import.meta.url), 'utf8');
  assert.match(page, /tabBar\('Parts of Connectors'/);
  assert.match(page, /\['added', 'Added'\], \['suggested', 'Suggested'\]/);
  assert.match(page, /placeholder: 'Search by name: GitHub, Sentry, Postgres…'/);
  assert.match(page, /\/api\/connectors\/suggest\?/);
  assert.match(page, /api\('\/api\/connectors\/registry', \{ q \}\)/);
});

test('K12: a Suggested row\'s Review is not pushed right by the Skills rows\' rule on a phone (seen at 393 px)', () => {
  const src = fs.readFileSync(new URL('../../web/connectorsuggest.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /sk-act/);
  assert.match(fs.readFileSync(new URL('../../web/page-connectors.css', import.meta.url), 'utf8'), /\.cn-act \{/);
});

// Skills (web/skillhub.js), round of 16 Dec (REDESIGN X2, X3, X4), drawn on the stand-in DOM (test/chat/fakedom.mjs)
// with the routes answered here: Find shows four example searches before a search, one tap on an example searches it
// and the results are shown; the brain note stands on Installed only; every Review button shows an eye, not a download.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from '../chat/fakedom.mjs';

FakeElement.prototype.removeEventListener ??= function removeEventListener(k) {
  delete this.listeners[k];
};
// The form's own submit, as a browser runs it for requestSubmit().
FakeElement.prototype.requestSubmit = function requestSubmit() {
  return this.listeners.submit?.({ preventDefault() {}, submitter: null, currentTarget: this, target: this });
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/skills/find', search: '', pathname: '/', origin: 'http://127.0.0.1', hostname: '127.0.0.1', href: '' };
globalThis.history = { replaceState() {} };
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

const asked = [];
const FOUND = {
  catalog: [{ name: 'flutter-add-widget-test', for: 'From the Flutter team: write widget tests.', source: 'flutter/agent-plugins', license: 'BSD-3-Clause', add: 'flutter/agent-plugins/skills/flutter-add-widget-test' }],
  hubs: [],
  online: [{ name: 'flutter-build-responsive-layout', source: 'flutter/agent-plugins', installs: 50463, license: 'BSD-3-Clause', add: 'flutter/agent-plugins' }],
};
const ROUTES = {
  '/api/skillhub': () => ({ user: { skills: [{ name: 'commit-messages', description: 'Short commit messages.', edited: [], dir: '/h/.claude/skills/commit-messages' }], dir: '/h/.claude/skills' }, project: null, settings: { weekly: false, lastCheck: null }, home: '/h', projects: [] }),
  '/api/operator/corrections': () => ({ week: { skill: {} } }),
  '/api/skillhub/suggest': () => ({ suggestions: [{ id: 'plan-work', name: 'plan-work', scope: 'user', for: 'Plans work.', why: ['useful in every project'], installed: false }], stacks: {}, ideas: [] }),
  '/api/skillhub/worth': () => ({ results: [], lines: [], at: null }),
  '/api/skills/learned': () => ({ drafts: [] }),
  '/api/skills/proposals': () => ({ waiting: [], accepted: [], put: [] }),
  '/api/pcsetup/projects': () => ({ workspaces: [], repos: [] }),
  '/api/workspace/link': () => ({ brain: '/h/ai_brain', entries: [{ id: 'claude:skills', action: 'link', tools: ['claude'], short: 'skills' }] }),
  '/api/skillhub/find': (u) => {
    asked.push(new URL(u, 'http://x').searchParams.get('q'));
    return FOUND;
  },
};
globalThis.fetch = async (u) => {
  const p = String(u).split('?')[0];
  const answer = ROUTES[p];
  if (!answer) return { ok: false, status: 404, json: async () => ({ error: 'not here' }) };
  const body = answer(String(u));
  return { ok: true, status: 200, json: async () => body };
};

const { pageById } = await import('../../web/registry.js');
const { EXAMPLES } = await import('../../web/skillhub.js');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const said = (n) => texts(n).join(' ').replace(/\s+/g, ' ');

async function openPage(sub) {
  let body = null;
  pageById('skills').render({ frame: (o) => (body = o.body), sub });
  await tick(30);
  return { body, part: body.find((n) => n instanceof FakeElement && /sk-part/.test(n.className)) };
}

test('X4: Find shows four example searches before a search; a tap on one searches it and shows the results', async () => {
  assert.deepEqual([...EXAMPLES], ['flutter', 'testing', 'deploy', 'design']);
  const { part } = await openPage('find');
  const chips = byClass(part, 'sk-example');
  assert.deepEqual(chips.map((c) => said(c).trim()), ['flutter', 'testing', 'deploy', 'design'], 'the four examples, before any search');
  assert.equal(byClass(part, 'sk-row').length, 0, 'no results yet');
  await chips[0].listeners.click({ currentTarget: chips[0], preventDefault() {} });
  await tick(30);
  assert.deepEqual(asked, ['flutter'], 'the example was searched');
  const rows = byClass(part, 'sk-row');
  assert.equal(rows.length, 2, 'one catalog result and one from skills.sh are shown');
  assert.match(said(part), /From the catalog \(reviewed\).*flutter-add-widget-test.*From skills\.sh.*flutter-build-responsive-layout/);
  assert.equal(byClass(part, 'sk-examples').length, 0, 'the examples go once a search was made');
});

test('X2: the brain note stands under the tabs on Installed only, never above the tabs', async () => {
  const inst = await openPage('installed');
  const top = inst.body.filter((n) => n instanceof FakeElement && /bl-note-slot/.test(n.className));
  assert.equal(top.length, 0, 'nothing of it in the page body above the parts');
  assert.equal(byClass(inst.part, 'bl-note-slot').length, 1, 'one row on Installed');
  assert.match(said(inst.part), /The skills in your AI brain are not used by Claude Code yet\..*Switch on/);
  for (const other of ['suggested', 'find']) {
    const p = await openPage(other);
    assert.equal(byClass(p.part, 'bl-note-slot').length, 0, `not on ${other}`);
  }
});

test('X3: every Review button of Skills shows an eye (it opens a look), none a download', () => {
  const src = fs.readFileSync(new URL('../../web/skillhub.js', import.meta.url), 'utf8');
  assert.equal((src.match(/icon: 'download', label: 'Review'/g) || []).length, 0);
  assert.equal((src.match(/icon: 'eye', label: 'Review'/g) || []).length, 5);
  const cat = JSON.parse(fs.readFileSync(new URL('../../src/skillhub/catalog.json', import.meta.url), 'utf8'));
  const said = JSON.stringify(cat.skills || cat);
  assert.doesNotMatch(said, /a proved copy|retires an original/, 'the adopt skill said in a person\'s words');
});

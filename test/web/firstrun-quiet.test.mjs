// H1, H2 and the first run of a new person (lane newuser): until the first session Home is the welcome card alone (no
// numbers in the menu, no computer chips); each choice says what happens next; New project is Workspace's New project
// (git and the workspace's files), so the card is not closed for good by a press before the sign-in, and Get started
// then counts the project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.window.dispatchEvent ||= () => true;
const { FIRST_WORDS, NEW_PROJECT, firstRunCard, isFirstRun } = await import('../../web/firstrun.js');
const { navBadge, quietNav } = await import('../../web/shell.js');

const out = { steps: [{ id: 'claude', done: false, action: { kind: 'claude-login', label: 'Sign in to Claude' } }, { id: 'tools', done: false }], done: 0, total: 2 };
const signed = { ...out, steps: [{ id: 'claude', done: true, action: null }, out.steps[1]] };
const find = (n, pred) => (!n || !n.children ? null : pred(n) ? n : n.children.map((c) => find(c, pred)).find(Boolean) || null);

test('H2: each choice says what happens next', () => {
  const text = texts(firstRunCard(signed, {})).join(' | ');
  assert.match(text, /New project: a new folder with git, ready in a minute/);
  assert.match(text, /My own folder: pick a folder already on this computer/);
  assert.equal(FIRST_WORDS.projectNext, 'a new folder with git, ready in a minute');
});

test('New project is the Workspace project maker, not an empty folder made at once', () => {
  const a = find(firstRunCard(signed, {}), (n) => n.tag === 'a' && texts(n).join('').trim() === 'New project');
  assert.ok(a, 'New project is a link');
  assert.equal(NEW_PROJECT, '#/new-project');
  assert.match(String(a.attrs.href), /#\/new-project$/);
  const src = fs.readFileSync(new URL('../../web/firstrun.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /onclick: newProject/, 'the card no longer calls the empty-folder route');
});

test('the card stays until a session exists or he closes it: no press of New project closes it', () => {
  const base = { onb: out, hub: false, dismissed: false, sessions: 0 };
  assert.equal(isFirstRun(base), true);
  const src = fs.readFileSync(new URL('../../web/firstrun.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /api\('~\/api\/onboarding\/first-chat'[^)]*\)[\s\S]{0,80}h\('li/, 'the card itself calls no route that closes it');
});

test('H1: a first run shows no numbers in the menu; they come back after it', () => {
  assert.ok(navBadge('operator', 3), 'a number shows');
  quietNav(true);
  assert.equal(navBadge('operator', 3), null);
  assert.equal(navBadge('home', 2), null);
  quietNav(false);
  assert.ok(navBadge('home', 2));
});

test('H1: Home draws no computer chips while the welcome card is all there is', () => {
  const src = fs.readFileSync(new URL('../../web/home.js', import.meta.url), 'utf8');
  assert.match(src, /fill\(filters, multi && !fixed && !\(gs\.first && gs\.first\(\)\)/);
  const css = fs.readFileSync(new URL('../../web/page-home.css', import.meta.url), 'utf8');
  assert.match(css, /body\.first-run \.use-week-area \{ display: none; \}/, 'no week line');
  assert.match(css, /body\.first-run \.pagehead-primary, body\.first-run \.page-intro, body\.first-run \.accountsline, body\.first-run \.home-groups \{ display: none; \}/);
});

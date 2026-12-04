// Settings → New sessions after the walk of 2 Dec 2026: the Model field never says "Choose a provider first." while
// providers exist (PROVIDERS-27, the page drawn before the list of providers arrived); the last coding tool that is on
// cannot be switched off and says why before a press (PROVIDERS-28); the coding tools card has its folds named by what
// is inside, not five times More (PROVIDERS-29).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/settings', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 1440;

const calls = [];
const answers = {
  '/api/codetools': { tools: [
    { id: 'claude', name: 'Claude Code', on: true, installed: '2.1', managed: false, providers: ['p'], command: 'claude', about: 'x' },
    { id: 'opencode', name: 'OpenCode', on: false, installed: '1', managed: true, providers: ['p'], command: 'opencode', about: 'y' },
  ] },
  '/api/updates': { mode: 'manual', notify: true, items: [] },
  '/api/settings/bypass': { allow: false, terminals: 0 },
  '/api/work/tell': { ok: true },
  '/api/state': { recommended: 'p' },
  '/api/models': { provider: 'p', source: 'endpoint', models: [{ id: 'm1', label: 'm1' }], why: null, typed: false, notListed: [] },
};
globalThis.fetch = async (u, opts = {}) => {
  const path = String(u).replace(/^https?:\/\/[^/]+/, '');
  calls.push({ path, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined });
  const key = path.split('?')[0];
  return { ok: true, status: 200, json: async () => (key in answers ? answers[key] : {}) };
};

const all = (n, out = []) => {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
};
const text = (n) => all(n).filter((x) => x instanceof FakeText).map((x) => x.text).join(' ').replace(/\s+/g, ' ');
const wrap = (nodes) => {
  const el = new FakeElement('div');
  el.append(...nodes.flat().filter(Boolean));
  return el;
};
const tick = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const SETTINGS = {
  version: '0.3.6', platform: 'linux', network: { host: '127.0.0.1', port: 7433, allowedOrigins: [], trustProxy: false },
  notifyEvents: ['waiting', 'attention', 'limit', 'ended', 'switched', 'automation'],
  sessionChoices: { permissionModes: ['manual', 'acceptEdits', 'bypassPermissions'], efforts: ['low', 'high'] },
  sessionDefaults: { permissionMode: 'manual' },
  uploads: { dir: '.hoprig-uploads', maxMB: 25 },
  server: { roots: ['/work/one'], reach: 'home', notify: { url: 'https://ntfy.example.invalid/t', format: 'json', events: ['attention'] }, quickActions: [] },
  backend: { kind: 'tmux' },
};

await import('../../web/settings.js');
await import('../../web/sessiondefaults.js');
const { registeredSettingsPages, SETTINGS_ORDER } = await import('../../web/registry.js');
const { chooseSettingsPage, SETTINGS_ALIASES, MOVED_OUT, movedOutHref, partFor } = await import('../../web/settings.js');
const page = (id) => registeredSettingsPages().find((p) => p.id === id);
const render = (id, extra = {}) => wrap(page(id).render({ settings: SETTINGS, state: {}, here: true, isAlive: () => true, ...extra }));
const pressed = (root, label) => all(root).find((x) => x instanceof FakeElement && x.tag === 'button' && text(x) === label);

// The model field's note is set as textContent (the test DOM keeps that as a property): read it with the page's words.
const noteOf = (root) => all(root).filter((x) => x instanceof FakeElement && /model-note/.test(x.className)).map((x) => x.textContent || '').join(' ');
const summaries = (root) => all(root).filter((x) => x instanceof FakeElement && x.tag === 'summary').map((x) => text(x).trim());
const card = (root) => all(root).find((x) => x instanceof FakeElement && x.attrs && x.attrs.id === 'coding-tools') || all(root).find((x) => x instanceof FakeElement && x.id === 'coding-tools');

test('PROVIDERS-27: opened before the providers arrived, the Model field asks the provider new sessions start on', async () => {
  calls.length = 0;
  const el = render('new-sessions');
  await tick();
  await tick();
  assert.ok(calls.some((c) => c.path.startsWith('/api/models?provider=p')), calls.map((c) => c.path).join(' '));
  assert.doesNotMatch(`${text(el)} ${noteOf(el)}`, /Choose a provider first/);
});

test('PROVIDERS-27: with no provider at all, the line says where one is added', async () => {
  answers['/api/state'] = { recommended: null };
  try {
    const el = render('new-sessions');
    await tick();
    await tick();
    assert.equal(noteOf(el), 'No provider yet: add one on the Providers page.');
  } finally {
    answers['/api/state'] = { recommended: 'p' };
  }
});

test('PROVIDERS-28: the only coding tool that is on is greyed, the others are not', async () => {
  const el = render('new-sessions');
  await tick();
  const sw = all(el).filter((x) => x instanceof FakeElement && x.tag === 'input' && x.attrs.role === 'switch' && x.dataset.tool);
  const off = (s) => s.disabled === true || 'disabled' in s.attrs;
  assert.deepEqual(sw.map((s) => [s.dataset.tool, off(s)]), [['claude', true], ['opencode', false]]);
});

test('PROVIDERS-29: the coding tools card has two folds named by what is in them, no More', async () => {
  const el = render('new-sessions');
  await tick();
  const c = card(el);
  assert.ok(c, 'the card');
  assert.deepEqual(summaries(c), ['Providers and how to start', 'What each tool can do here']);
  const page = fs.readFileSync(new URL('../../web/codingtools.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /moreFold/);
});

test('PROVIDERS-29: New sessions has no fold named More (the Lead model is on its own row, SETTINGS-14)', async () => {
  const el = render('new-sessions');
  await tick();
  const folds = all(el).filter((x) => x instanceof FakeElement && x.tag === 'details' && /\bfold\b/.test(x.className));
  assert.ok(!folds.some((d) => summaries(d)[0] === 'More'), 'no card fold named More');
});

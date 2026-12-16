// Settings → Security and sign-in, "Who can get in" (SETTINGS-9): other computers and Work tokens, each with its count
// and a link to the list where one is shut out; Phones only as a link to its own page (G8, F77); no second copy of
// those lists here. Driven in the page
// tests' small stand-in for the browser; the computer's answers are handed in.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.window.dispatchEvent ||= () => true; // a Saved mark tells the page

globalThis.location = { hash: '#/settings/security', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 393;

let answers = {};
globalThis.fetch = async (u) => {
  const path = String(u).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  if (!(path in answers)) return { ok: false, status: 404, json: async () => ({ error: 'no such route' }) };
  if (answers[path] instanceof Error) throw answers[path];
  return { ok: true, status: 200, json: async () => answers[path] };
};

const all = (n, out = []) => {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
};
const text = (n) => all(n).filter((x) => x instanceof FakeText).map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim();
const wrap = (nodes) => {
  const el = new FakeElement('div');
  el.append(...nodes.flat().filter(Boolean));
  return el;
};
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const SETTINGS = {
  network: { host: '127.0.0.1', port: 7433, allowedOrigins: [], trustProxy: false },
  server: { roots: ['/work/one'], reach: 'home' },
};

await import('../../web/settings.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const render = (here = true) => wrap(registeredSettingsPages().find((p) => p.id === 'security').render({ settings: SETTINGS, state: {}, here, isAlive: () => true }));
const part = (el) => all(el).find((x) => x instanceof FakeElement && x.attrs.id === 'who-can-get-in');
// A line filled later is set as textContent: read both.
const said = (n) => all(n).map((x) => (x instanceof FakeText ? x.text : x.textContent || '')).join(' ').replace(/\s+/g, ' ').trim();
const rows = (p) => all(p).filter((x) => x instanceof FakeElement && x.tag === 'a').map((a) => ({ href: a.attrs.href, words: said(a) }));

test('SETTINGS-9: Security says who can get in: each with its count and a link to where it is shut out', async () => {
  answers = {
    '/api/devices': { devices: [{ id: 'a', name: 'Phone A' }, { id: 'b', name: 'Phone B' }] },
    '/api/tokens': { tokens: [{ id: 't', name: 'desk' }] },
    '/api/work/access': { tokens: [], webhooks: [], limits: {}, events: [] },
  };
  const el = render();
  const p = part(el);
  assert.ok(p, 'a part of its own, ?show=who-can-get-in opens at it');
  assert.match(text(p), /^Who can get in/);
  await tick();
  assert.deepEqual(rows(p), [
    { href: '#/settings/phones', words: 'Settings → Phones' },
    { href: '#/computers/add?show=who-may-control', words: 'Other computers 1 may see and drive the sessions here' },
    { href: '#/work/tasks?show=work-access', words: 'Work tokens None' },
  ]);
  assert.ok(!all(p).some((x) => x instanceof FakeElement && x.tag === 'button'), 'links only: no Revoke here');
  assert.doesNotMatch(text(p), /Phone A|desk|signed in/, 'no second copy of the lists, and no phone count repeated');
  assert.match(text(p), /Phones are connected and signed out on their own page: Settings → Phones \./, 'one line, its link the page name');
  assert.match(registeredSettingsPages().find((x) => x.id === 'security').desc, /who can get in/);
});

test('SETTINGS-9: a list that cannot be read says so on its line, and never a count of none', async () => {
  answers = { '/api/devices': { devices: [] }, '/api/tokens': new TypeError('Failed to fetch'), '/api/work/access': { tokens: [{ id: 'w' }, { id: 'v' }] } };
  const p = part(render());
  await tick();
  assert.deepEqual(rows(p).map((r) => r.words), ['Settings → Phones', 'Other computers Not read now: open the list', 'Work tokens 2 programs may add tasks']);
});

test('SETTINGS-9: the settings of another computer: no such part (its phones and tokens are on that computer)', () => {
  answers = {};
  assert.equal(part(render(false)), undefined);
});

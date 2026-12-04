// Settings while the computer cannot be reached (SETTINGS-18): the error and Try again are where a phone looks (the
// list at #/settings, the page at #/settings/<page>), and the settings come back by themselves once it answers.
// Driven in the page tests' small stand-in for the browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.window.dispatchEvent ||= () => true; // a Saved mark tells the page

globalThis.location = { hash: '#/settings', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 393;

const SETTINGS = {
  version: '0.4.8', platform: 'linux', network: { host: '127.0.0.1', port: 7433, allowedOrigins: [], trustProxy: false },
  notifyEvents: ['waiting', 'attention'], sessionChoices: { permissionModes: ['manual'], efforts: ['low'] }, sessionDefaults: { permissionMode: 'manual' },
  uploads: { dir: '.hoprig-uploads', maxMB: 25 },
  server: { roots: ['/work/one'], reach: 'home', notify: null, quickActions: [] },
  backend: { kind: 'tmux' },
};
let down = true;
globalThis.fetch = async (u) => {
  if (down) throw new TypeError('Failed to fetch');
  const path = String(u).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  const body = path === '/api/settings' ? SETTINGS : path === '/api/work/tell' ? { ok: true } : {};
  return { ok: true, status: 200, json: async () => body };
};

const all = (n, out = []) => {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
};
const text = (n) => all(n).filter((x) => x instanceof FakeText).map((x) => x.text).join(' ').replace(/\s+/g, ' ');
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await import('../../web/settings.js');
const { pageById } = await import('../../web/registry.js');

const open = (sub) => {
  let shown = null;
  const leave = pageById('settings').render({ frame: (o) => (shown = o), sub, query: new URLSearchParams('') });
  const split = shown.body[0];
  const [list, pane] = split.children;
  return { list, pane, leave };
};

test('SETTINGS-18: the list page says it cannot reach the computer where the list is, and fills by itself after', async () => {
  down = true;
  const { list, pane, leave } = open('');
  await tick();
  assert.match(text(list), /Cannot reach the computer\. Check the connection\./, 'the phone shows the list alone here');
  assert.ok(all(list).some((x) => x instanceof FakeElement && x.tag === 'button' && text(x) === 'Try again'));
  assert.doesNotMatch(text(pane), /Cannot reach|Loading settings/, 'said once, and no endless Loading beside it');
  down = false;
  await wait(3500);
  await tick();
  assert.match(text(list), /Notifications/, 'the list is drawn again once the computer answers');
  assert.doesNotMatch(text(list), /Cannot reach/);
  leave();
});

test('SETTINGS-18: a page of Settings says it in the page, and comes back by itself too', async () => {
  down = true;
  const { list, pane, leave } = open('notifications');
  await tick();
  assert.match(text(pane), /Cannot reach the computer\. Check the connection\./);
  assert.doesNotMatch(text(list), /Cannot reach/);
  down = false;
  await wait(3500);
  await tick();
  assert.match(text(pane), /Tell me when/);
  leave();
});

test('SETTINGS-18: after leaving the page nothing is asked again', async () => {
  down = true;
  let asked = 0;
  const was = globalThis.fetch;
  globalThis.fetch = async (...a) => {
    asked++;
    return was(...a);
  };
  const { leave } = open('');
  await tick();
  leave();
  const before = asked;
  await wait(3500);
  assert.equal(asked, before);
  globalThis.fetch = was;
});

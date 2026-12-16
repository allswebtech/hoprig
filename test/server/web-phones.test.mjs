// Settings → Phones: Connect a phone (the code, where the phone will connect, the ways when it cannot) and the list of
// signed-in phones with Sign out. Driven in the page tests' small stand-in for the browser; the answers are handed in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/settings/phones', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 393;
FakeElement.prototype.click = function () {
  this.listeners.click?.({ currentTarget: this, preventDefault() {}, stopPropagation() {} });
};

const calls = [];
const now = Date.now();
const state = {
  devices: [
    { id: 'aaaaaaaaaaaa', name: 'Pixel 8', platform: 'android', created: now - 86400000, lastUsed: now - 120000, current: false },
    { id: 'bbbbbbbbbbbb', name: 'iPhone 15', platform: 'ios', created: now - 5 * 86400000, lastUsed: null, current: false },
  ],
  link: { id: 'k1', url: 'http://192.168.1.20:7433/login#link=x', expires: now + 900000, qr: null, local: false },
  linkError: null,
  publicLink: { on: false, kind: 'temporary', state: 'off', custom: { state: 'none' }, kinds: [], progress: [] },
  // The codes that still sign in, as the server keeps them: a new one is added, the one it replaces ends.
  live: new Set(),
};
// Every code made so far has run out (a test that wants the page to make its first code).
const expireAll = () => state.live.clear();
globalThis.fetch = async (u, opts = {}) => {
  const path = String(u).replace(/^https?:\/\/[^/]+/, '');
  const body = opts.body ? JSON.parse(opts.body) : undefined;
  calls.push({ path, method: opts.method || 'GET', body });
  let status = 200;
  let out = {};
  if (path === '/api/devices') out = { devices: state.devices };
  else if (/^\/api\/devices\/[0-9a-f]{12}\/revoke$/.test(path)) {
    const id = path.split('/')[3];
    out = { revoked: state.devices.find((d) => d.id === id) };
    state.devices = state.devices.filter((d) => d.id !== id);
  } else if (path === '/api/login/links' && opts.method === 'POST') {
    if (state.linkError) { status = state.linkError.status; out = state.linkError.body; } else {
      out = state.link;
      state.live.add(state.link.id);
      if (body && body.replaces) state.live.delete(body.replaces);
    }
  } else if (/^\/api\/login\/links\//.test(path)) out = { status: state.live.has(path.split('/').pop()) ? 'waiting' : 'expired' };
  else if (path === '/api/public-link') out = state.publicLink;
  return { ok: status < 400, status, json: async () => out };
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
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const pressed = (root, label) => all(root).find((x) => x instanceof FakeElement && x.tag === 'button' && text(x) === label);

await import('../../web/settings.js');
await import('../../web/phones.js');
const { registeredSettingsPages, SETTINGS_ORDER } = await import('../../web/registry.js');
const page = (id) => registeredSettingsPages().find((p) => p.id === id);
const render = () => wrap(page('phones').render({ settings: {}, state: {}, here: true, isAlive: () => true }));

test('the page: Phones sits right after New sessions (R-19), on this computer only; Security no longer holds the code', async () => {
  const ids = registeredSettingsPages().map((p) => p.id);
  assert.ok(ids.indexOf('phones') >= 0 && ids.indexOf('phones') < ids.indexOf('notifications'), 'before Notifications');
  assert.ok(SETTINGS_ORDER.phones > SETTINGS_ORDER['new-sessions'] && SETTINGS_ORDER.phones < SETTINGS_ORDER.notifications);
  assert.equal(page('phones').title, 'Phones');
  assert.equal(page('phones').onlyHere, true);
  // M3: a phone icon of its own, not the person icon Providers uses.
  assert.equal(page('phones').icon, 'phone');
  const { ICON_NAMES } = await import('../../web/icons.js');
  assert.ok(ICON_NAMES.includes('phone'));
  const sec = wrap(page('security').render({ settings: { network: { host: '127.0.0.1', port: 7433, allowedOrigins: [], trustProxy: false }, server: { roots: [] } }, state: {}, here: true, isAlive: () => true }));
  assert.doesNotMatch(text(sec), /Sign in another device|Show a sign-in code/);
  assert.doesNotMatch(page('security').summary({ settings: { network: { host: '127.0.0.1' } }, here: true }) || '', /phone/);
});

test('the summary says how many phones are signed in', async () => {
  state.devices = [{ id: 'aaaaaaaaaaaa', name: 'Pixel 8', platform: 'android', created: now, lastUsed: now, current: false }];
  assert.equal(await page('phones').summary({ here: true }), '1 phone signed in');
  state.devices = [];
  assert.equal(await page('phones').summary({ here: true }), 'No phone signed in');
  state.devices = [{ id: 'aaaaaaaaaaaa', name: 'A', platform: 'ios', created: now }, { id: 'bbbbbbbbbbbb', name: 'B', platform: 'ios', created: now }];
  assert.equal(await page('phones').summary({ here: true }), '2 phones signed in');
});

test('the list: each phone has its name, when it was last used and Sign out; Sign out ends that one only', async () => {
  state.devices = [
    { id: 'aaaaaaaaaaaa', name: 'Pixel 8', platform: 'android', created: now - 86400000, lastUsed: now - 120000, current: false },
    { id: 'bbbbbbbbbbbb', name: 'iPhone 15', platform: 'ios', created: now - 5 * 86400000, lastUsed: null, current: false },
  ];
  const el = render();
  await tick();
  const said = text(el);
  assert.match(said, /Pixel 8/);
  assert.match(said, /Last used 2 min ago/);
  assert.match(said, /iPhone 15/);
  assert.match(said, /Not used yet/);
  const outs = all(el).filter((x) => x instanceof FakeElement && x.tag === 'button' && text(x) === 'Sign out');
  assert.equal(outs.length, 2);
  calls.length = 0;
  outs[0].click();
  await tick();
  assert.deepEqual(calls.filter((c) => c.method === 'POST').map((c) => c.path), ['/api/devices/aaaaaaaaaaaa/revoke']);
  assert.doesNotMatch(text(el), /Pixel 8/, 'the row is gone');
  assert.match(text(el), /iPhone 15/);
});

test('no phone yet: one plain line', async () => {
  state.devices = [];
  const el = render();
  await tick();
  assert.match(text(el), /No phone is signed in\./);
});

test('ROOTUPD-7: no phone yet: the line is a plain hint, not inside the outlined list', async () => {
  state.devices = [];
  const el = render();
  await tick();
  const hint = all(el).find((x) => x instanceof FakeElement && x.tag === 'p' && text(x) === 'No phone is signed in.');
  assert.ok(hint, 'the hint');
  const inList = (n) => all(n).includes(hint);
  assert.ok(!all(el).some((x) => x instanceof FakeElement && x.className.split(' ').includes('rows') && inList(x)), 'not inside div.rows');
  state.devices = [{ id: 'aaaaaaaaaaaa', name: 'Pixel 8', platform: 'android', created: now, lastUsed: now, current: false }];
  const two = render();
  await tick();
  const list = all(two).find((x) => x instanceof FakeElement && x.className.split(' ').includes('phones-list'));
  assert.ok(list && /Pixel 8/.test(text(list)), 'a phone still shows in the list');
});

test('ROOTUPD-2: the page line names no phone app', () => {
  assert.equal(page('phones').desc, 'Connect your phone, and sign phones out.');
});

test('Connect a phone: the code is made as the page opens, for a phone address, and says where the phone will connect', async () => {
  state.devices = [];
  state.link = { id: 'k1', url: 'http://192.168.1.20:7433/login#link=x', expires: now + 900000, qr: null, local: false };
  state.linkError = null;
  expireAll();
  calls.length = 0;
  const el = render();
  await tick();
  assert.ok(pressed(el, 'New code'), 'the button makes a new one');
  assert.ok(!pressed(el, 'Connect a phone'), 'no press is needed for the first');
  const made = calls.find((c) => c.path === '/api/login/links');
  assert.equal(made.body.for, 'phone');
  const said = text(el);
  assert.match(said, /Scan the code with your phone's camera\. .*It works once, for 15 minutes\./);
  assert.doesNotMatch(said, /Hoprig app/, 'ROOTUPD-2: there is no phone app; the code is a web address');
  assert.match(said, /Your phone will use http:\/\/192\.168\.1\.20:7433 \(this Wi-Fi only\)/);
});

// Pressed again, the new code replaces the one on the screen: the server ends that one (POST /api/login/links takes
// `replaces`), so only the code shown signs in. A code that was used or ran out is not named again.
test('ROOTUPD-3: New code names the code shown before, which then ends', async () => {
  state.devices = [];
  state.linkError = null;
  state.link = { id: 'a1a1a1a1a1a1', url: 'http://192.168.1.20:7433/login#link=x', expires: now + 900000, qr: null, local: false };
  expireAll();
  calls.length = 0;
  const el = render();
  await tick();
  assert.deepEqual(calls.filter((c) => c.path === '/api/login/links').map((c) => c.body.for), ['phone']);
  state.link = { id: 'b2b2b2b2b2b2', url: 'http://192.168.1.20:7433/login#link=y', expires: now + 900000, qr: null, local: false };
  pressed(el, 'New code').click();
  await tick();
  state.link = { id: 'c3c3c3c3c3c3', url: 'http://192.168.1.20:7433/login#link=z', expires: now + 900000, qr: null, local: false };
  pressed(el, 'New code').click();
  await tick();
  assert.deepEqual(calls.filter((c) => c.path === '/api/login/links').map((c) => c.body).slice(1), [{ for: 'phone', replaces: 'a1a1a1a1a1a1' }, { for: 'phone', replaces: 'b2b2b2b2b2b2' }]);
  // A refusal leaves the code made before working, so the next press still names it.
  state.linkError = { status: 500, body: { error: 'made up' } };
  pressed(el, 'New code').click();
  await tick();
  state.linkError = null;
  state.link = { id: 'd4d4d4d4d4d4', url: 'http://192.168.1.20:7433/login#link=w', expires: now + 900000, qr: null, local: false };
  pressed(el, 'New code').click();
  await tick();
  const last = calls.filter((c) => c.path === '/api/login/links').map((c) => c.body).slice(-2);
  assert.deepEqual(last, [{ for: 'phone', replaces: 'c3c3c3c3c3c3' }, { for: 'phone', replaces: 'c3c3c3c3c3c3' }]);
});

test('Connect a phone: an address from anywhere is said so', async () => {
  state.link = { id: 'k2', url: 'https://hop.example.com/login#link=x', expires: now + 900000, qr: null, local: false };
  expireAll();
  const el = render();
  await tick();
  assert.match(text(el), /Your phone will use https:\/\/hop\.example\.com \(from anywhere\)/);
});

test('Connect a phone: a computer that only opens to itself gets the three ways, not a code a phone cannot use', async () => {
  for (const reply of [
    { link: { id: 'k3', url: 'http://127.0.0.1:7433/login#link=x', expires: now + 900000, qr: null, local: true }, linkError: null },
    { link: null, linkError: { status: 409, body: { error: 'no address', code: 'phone-address' } } },
  ]) {
    Object.assign(state, reply);
    expireAll();
    const el = render();
    await tick();
    const said = text(el);
    assert.match(said, /Your phone cannot reach this computer yet\./);
    assert.match(said, /On this Wi-Fi/);
    assert.match(said, /hoprig setup --access network/);
    assert.match(said, /From anywhere/);
    assert.match(said, /Your own domain/);
    assert.doesNotMatch(said, /scan this code/);
    assert.match(said, /Its switch is step 2 below\./, 'the public link way points at the switch on this page');
  }
});

test('the old name of the page (the Get started step) lands on Phones', async () => {
  const { SETTINGS_ALIASES } = await import('../../web/settings.js');
  assert.equal(SETTINGS_ALIASES['signin-device'], 'phones');
});

test('the sign-in page names the new place and button', () => {
  const login = fs.readFileSync(new URL('../../web/login.js', import.meta.url), 'utf8');
  assert.match(login, /Settings → Phones: Connect a phone shows a code to scan/);
  assert.doesNotMatch(login, /Show a sign-in code/);
});

// M1 of the round of 16 Dec 2026 (walk F77, R-06): the way to the phone was spread over two pages. Phones now shows the
// code first and, as step 2 for a phone on another network, the public link's own switch (the one of Settings →
// Public link, not a copy), with a link to that page for the rest. The public link turning on makes a new code.
test('M1: Phones is one path: 1 the code, 2 the public link switch; the switch turned on makes a new code', async () => {
  state.devices = [];
  state.linkError = null;
  state.link = { id: 'e5e5e5e5e5e5', url: 'http://192.168.1.20:7433/login#link=x', expires: now + 900000, qr: null, local: false };
  state.publicLink = { on: false, kind: 'temporary', state: 'off', custom: { state: 'none' }, kinds: [], progress: [] };
  calls.length = 0;
  const el = render();
  await tick();
  const steps = all(el).find((x) => x instanceof FakeElement && x.tag === 'ol' && x.className.split(' ').includes('numbered'));
  assert.ok(steps, 'numbered steps');
  const [one, two] = steps.children;
  assert.match(text(one), /^1 Scan the code with your phone's camera\./);
  assert.match(text(two), /^2 Phone not on the same network as this computer\? Turn on the public link, then scan the new code\./);
  assert.match(text(two), /Public link Off/, 'the switch with its state');
  assert.ok(all(two).some((x) => x instanceof FakeElement && x.tag === 'input' && x.attrs.role === 'switch'), 'the switch itself');
  assert.match(text(two), /Public link settings : the address, the kind and the rest\./);
  assert.ok(!all(two).some((x) => x instanceof FakeElement && x.attrs && x.attrs.id === 'public-link-switch'), 'inside the Phones card, not a card of its own');
  const src = fs.readFileSync(new URL('../../web/phones.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ publicLinkSwitch \} from '\.\/publiclink\.js'/, 'the same switch, imported');
  // The page looks at the link again by itself: it is on now, so the phone's address changed and a new code is made.
  const before = calls.filter((c) => c.path === '/api/login/links').length;
  state.publicLink = { on: true, kind: 'temporary', state: 'on', url: 'https://made-up.example.com', custom: { state: 'none' }, kinds: [], progress: [] };
  // The Settings list is told that the link's line changed.
  globalThis.window ??= {};
  if (typeof globalThis.window.dispatchEvent !== 'function') globalThis.window.dispatchEvent = () => true;
  const sw = all(two).find((x) => x instanceof FakeElement && x.tag === 'input' && x.attrs.role === 'switch');
  sw.listeners.change?.({ target: { checked: true }, currentTarget: sw });
  await tick();
  assert.deepEqual(calls.filter((c) => c.path === '/api/public-link' && c.method === 'POST').map((c) => c.body), [{ on: true, kind: 'temporary' }]);
  assert.equal(calls.filter((c) => c.path === '/api/login/links').length, before + 1, 'a new code for the new address');
});

// The final review of 16 Dec 2026 (notes 3 and 4): Phones made a new one-time code at every open, and the codes of
// earlier opens stayed valid until they ran out; and on a phone signed in with its own key the server refuses a new
// code (server.mjs DEVICE_FORBIDDEN_POST), so the page opened with an error. Now one code of this page works at a
// time, and such a phone asks nothing the server refuses.
test('Phones opened twice leaves one code that signs in; New code ends the one before', async () => {
  state.devices = [];
  state.linkError = null;
  state.link = { id: 'f6f6f6f6f6f6', url: 'http://192.168.1.20:7433/login#link=f', expires: now + 900000, qr: null, local: false };
  expireAll();
  calls.length = 0;
  render();
  await tick();
  render();
  await tick();
  const made = () => calls.filter((c) => c.path === '/api/login/links' && c.method === 'POST');
  assert.equal(made().length, 1, 'the second open shows the code of the first');
  assert.deepEqual([...state.live], ['f6f6f6f6f6f6'], 'one code signs in');
  const el = render();
  await tick();
  assert.match(text(el), /login#link=f/, 'the same code on the screen');
  state.link = { id: 'a7a7a7a7a7a7', url: 'http://192.168.1.20:7433/login#link=g', expires: now + 900000, qr: null, local: false };
  pressed(el, 'New code').click();
  await tick();
  assert.deepEqual(made().at(-1).body, { for: 'phone', replaces: 'f6f6f6f6f6f6' });
  assert.deepEqual([...state.live], ['a7a7a7a7a7a7'], 'still one code that signs in');
  // A code that ran out is not shown again: the next open makes a new one.
  expireAll();
  state.link = { id: 'b8b8b8b8b8b8', url: 'http://192.168.1.20:7433/login#link=h', expires: now + 900000, qr: null, local: false };
  render();
  await tick();
  assert.equal(made().length, 3);
  assert.deepEqual([...state.live], ['b8b8b8b8b8b8']);
});

test('Phones on a phone signed in with its own key: no request the server refuses, and where the code is', async () => {
  const { CODE_ON_COMPUTER } = await import('../../web/computers.js');
  assert.equal(CODE_ON_COMPUTER, 'The code is on the computer: open Hoprig there and go to Settings → Phones.');
  state.devices = [{ id: 'cccccccccccc', name: 'My phone', platform: 'android', created: now, lastUsed: now, current: true }];
  state.linkError = null;
  expireAll();
  calls.length = 0;
  const el = render();
  await tick();
  assert.deepEqual(calls.filter((c) => c.method === 'POST'), [], 'nothing is asked that the server refuses');
  assert.ok(!calls.some((c) => c.path.startsWith('/api/login/links')), 'not even a look at a code');
  const said = text(el);
  assert.match(said, /The code is on the computer: open Hoprig there and go to Settings → Phones\./);
  assert.match(said, /Turn it on at the computer: Settings → Public link\./);
  assert.ok(!all(el).some((x) => x instanceof FakeElement && /form-error|mrow-error/.test(x.className)), 'no error');
  assert.ok(!pressed(el, 'New code'), 'no button that would be refused');
  assert.ok(!all(el).some((x) => x instanceof FakeElement && x.tag === 'input' && x.attrs.role === 'switch'), 'no switch that would be refused');
  // A browser signed in by a code is a phone too, but its own session may make codes: it gets the code.
  state.devices = [{ id: 'dddddddddddd', name: 'Browser', platform: 'browser', created: now, lastUsed: now, current: true }];
  state.link = { id: 'e9e9e9e9e9e9', url: 'http://192.168.1.20:7433/login#link=i', expires: now + 900000, qr: null, local: false };
  expireAll();
  const el2 = render();
  await tick();
  assert.match(text(el2), /login#link=i/);
  state.devices = [];
});

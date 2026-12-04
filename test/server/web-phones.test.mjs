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
};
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
    if (state.linkError) { status = state.linkError.status; out = state.linkError.body; } else out = state.link;
  } else if (/^\/api\/login\/links\//.test(path)) out = { status: 'waiting' };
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

test('the page: Phones sits right after Security, on this computer only; Security no longer holds the code', async () => {
  const ids = registeredSettingsPages().map((p) => p.id);
  assert.ok(ids.indexOf('phones') === ids.indexOf('security') + 1, 'next to Security');
  assert.ok(SETTINGS_ORDER.phones > SETTINGS_ORDER.security && SETTINGS_ORDER.phones < SETTINGS_ORDER['public-link']);
  assert.equal(page('phones').title, 'Phones');
  assert.equal(page('phones').onlyHere, true);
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

test('Connect a phone: one press makes the code, asks for a phone address, and says where the phone will connect', async () => {
  state.devices = [];
  state.link = { id: 'k1', url: 'http://192.168.1.20:7433/login#link=x', expires: now + 900000, qr: null, local: false };
  state.linkError = null;
  const el = render();
  await tick();
  calls.length = 0;
  assert.ok(pressed(el, 'Connect a phone'), 'the button');
  pressed(el, 'Connect a phone').click();
  await tick();
  const made = calls.find((c) => c.path === '/api/login/links');
  assert.deepEqual(made.body, { for: 'phone' });
  const said = text(el);
  assert.match(said, /Scan this code with your phone's camera\. It works once, for 15 minutes\./);
  assert.doesNotMatch(said, /Hoprig app/, 'ROOTUPD-2: there is no phone app; the code is a web address');
  assert.match(said, /Your phone will use http:\/\/192\.168\.1\.20:7433 \(this Wi-Fi only\)/);
});

// Pressed again, the new code replaces the one on the screen: the server ends that one (POST /api/login/links takes
// `replaces`), so only the code shown signs in. A code that was used or ran out is not named again.
test('ROOTUPD-3: Connect a phone pressed again names the code shown before, which then ends', async () => {
  state.devices = [];
  state.linkError = null;
  state.link = { id: 'a1a1a1a1a1a1', url: 'http://192.168.1.20:7433/login#link=x', expires: now + 900000, qr: null, local: false };
  const el = render();
  await tick();
  calls.length = 0;
  pressed(el, 'Connect a phone').click();
  await tick();
  assert.deepEqual(calls.filter((c) => c.path === '/api/login/links').map((c) => c.body), [{ for: 'phone' }]);
  state.link = { id: 'b2b2b2b2b2b2', url: 'http://192.168.1.20:7433/login#link=y', expires: now + 900000, qr: null, local: false };
  pressed(el, 'Connect a phone').click();
  await tick();
  state.link = { id: 'c3c3c3c3c3c3', url: 'http://192.168.1.20:7433/login#link=z', expires: now + 900000, qr: null, local: false };
  pressed(el, 'Connect a phone').click();
  await tick();
  assert.deepEqual(calls.filter((c) => c.path === '/api/login/links').map((c) => c.body), [{ for: 'phone' }, { for: 'phone', replaces: 'a1a1a1a1a1a1' }, { for: 'phone', replaces: 'b2b2b2b2b2b2' }]);
  // A refusal leaves the code made before working, so the next press still names it.
  state.linkError = { status: 500, body: { error: 'made up' } };
  pressed(el, 'Connect a phone').click();
  await tick();
  state.linkError = null;
  state.link = { id: 'd4d4d4d4d4d4', url: 'http://192.168.1.20:7433/login#link=w', expires: now + 900000, qr: null, local: false };
  pressed(el, 'Connect a phone').click();
  await tick();
  const last = calls.filter((c) => c.path === '/api/login/links').map((c) => c.body).slice(-2);
  assert.deepEqual(last, [{ for: 'phone', replaces: 'c3c3c3c3c3c3' }, { for: 'phone', replaces: 'c3c3c3c3c3c3' }]);
});

test('Connect a phone: an address from anywhere is said so', async () => {
  state.link = { id: 'k2', url: 'https://hop.example.com/login#link=x', expires: now + 900000, qr: null, local: false };
  const el = render();
  await tick();
  pressed(el, 'Connect a phone').click();
  await tick();
  assert.match(text(el), /Your phone will use https:\/\/hop\.example\.com \(from anywhere\)/);
});

test('Connect a phone: a computer that only opens to itself gets the three ways, not a code a phone cannot use', async () => {
  for (const reply of [
    { link: { id: 'k3', url: 'http://127.0.0.1:7433/login#link=x', expires: now + 900000, qr: null, local: true }, linkError: null },
    { link: null, linkError: { status: 409, body: { error: 'no address', code: 'phone-address' } } },
  ]) {
    Object.assign(state, reply);
    const el = render();
    await tick();
    pressed(el, 'Connect a phone').click();
    await tick();
    const said = text(el);
    assert.match(said, /Your phone cannot reach this computer yet\./);
    assert.match(said, /On this Wi-Fi/);
    assert.match(said, /hoprig setup --access network/);
    assert.match(said, /From anywhere/);
    assert.match(said, /Your own domain/);
    assert.doesNotMatch(said, /scan this code/);
  }
});

test('the old name of the page (the Get started step) lands on Phones', async () => {
  const { SETTINGS_ALIASES } = await import('../../web/settings.js');
  assert.equal(SETTINGS_ALIASES['signin-device'], 'phones');
});

test('the sign-in page names the new place and button', () => {
  const login = fs.readFileSync(new URL('../../web/login.js', import.meta.url), 'utf8');
  assert.match(login, /Settings → Phones and press Connect a phone/);
  assert.doesNotMatch(login, /Show a sign-in code/);
});

// The TRouteAI page is reached from the one row on Providers (#/providers/trouteai), and the old address of the gateway
// cards (#/providers?show=gateways) lands on it; the page is drawn once and no gateway card is drawn on Providers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', replace() {} };
globalThis.history ||= { replaceState() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
const { pageById } = await import('../../web/registry.js');
await import('../../web/accounts.js');
const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');
const all = (n, ok) => (n && n.children ? [...(ok(n) ? [n] : []), ...n.children.flatMap((c) => all(c, ok))] : []);

test('the row on Providers links to #/providers/trouteai, and that address draws the page of its own once', () => {
  const acc = read('accounts.js');
  assert.match(acc, /listRow\(\{ href: link\('#\/providers\/trouteai'\)/);
  let drawn = [];
  const stop = pageById('providers').render({ frame: (o) => drawn.push(o), sub: 'trouteai', query: new URLSearchParams() });
  assert.equal(drawn.length, 1, 'one frame');
  assert.equal(drawn[0].title, 'TRouteAI');
  assert.equal(drawn[0].back, '#/providers');
  const body = drawn[0].body.filter(Boolean);
  assert.equal(body.length, 1);
  assert.ok(body[0].className.includes('tr-page') || all(body[0], (n) => n.className.includes('tr-page')).length === 1, 'the page of its own, once');
  assert.equal(typeof stop, 'function');
  stop();
});

test('#/providers?show=gateways and ?show=trouteai land on the page; nothing else draws a gateway card', () => {
  for (const part of ['gateways', 'trouteai']) {
    const went = [];
    const was = globalThis.location.replace;
    globalThis.location.replace = (u) => went.push(u);
    pageById('providers').render({ frame() {}, sub: '', query: new URLSearchParams(`show=${part}`) });
    globalThis.location.replace = was;
    assert.deepEqual(went, ['#/providers/trouteai'], part);
  }
  for (const f of fs.readdirSync(new URL('../../web/', import.meta.url)).filter((x) => x.endsWith('.js'))) {
    const src = read(f);
    assert.doesNotMatch(src, /trouteaiPanel/, `${f}: the old TRouteAI card is gone`);
  }
  assert.ok(FakeElement);
});

test('the panel of the gateways on your computers has Use here; the gateway page does not repeat it', () => {
  const gateways = read('gateways.js');
  assert.match(gateways, /panel\(\{ id: 'gateways', icon: 'swap', title: 'Gateways on your computers'/);
  assert.match(gateways, /label: 'Use here'/);
  assert.doesNotMatch(read('trouteaipage.js'), /otherComputers|Gateways on your computers/);
});

test('Install of a gateway in Add provider asks in the sheet itself, so its next step shows there', async () => {
  FakeElement.prototype.showModal ||= function () {
    this.open = true;
  };
  FakeElement.prototype.close ||= function () {
    this.open = false;
    this.listeners.close?.();
  };
  const relay = (st) => ({ id: 'relay', title: 'Relay', words: { choice: 'A made-up gateway.', what: 'Relay is a made-up gateway.' }, installable: true, setup: false, ...st });
  let installed = false;
  const posts = [];
  const was = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    const p = String(u).split('?')[0];
    if (o.method === 'POST') posts.push(p);
    const answer = {
      '/api/accounts': () => ({ accounts: [], gateways: [relay({ installed, running: false })] }),
      '/api/settings': () => ({ autoSwitch: { order: [] } }),
      '/api/addons': () => ({ computer: 'alpha' }),
      '/api/addons/relay/install': () => ((installed = true), { ok: true }),
      '/api/addons/relay/job': () => ({ lines: ['added 1 package'], next: 1, running: false, result: { ok: true } }),
    }[p];
    return answer ? { ok: true, status: 200, json: async () => answer() } : { ok: false, status: 404, json: async () => ({}) };
  };
  const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const sheet = () => document.body.querySelector('dialog');
  const said = () => texts(sheet()).join(' ');
  const button = (ok) => sheet().querySelectorAll('button').find((b) => ok(texts(b).join('').trim()));
  const click = (b) => b.listeners.click({ currentTarget: b, preventDefault() {}, stopPropagation() {} });
  const stop = pageById('providers').render({ frame() {}, sub: '', query: new URLSearchParams('show=add') });
  try {
    await settle();
    click(button((t) => t.startsWith('Other providers through Relay')));
    await settle();
    click(button((t) => t === 'Install Relay'));
    await settle();
    assert.match(said(), /Install Relay on alpha\?/, 'it asks first, naming the computer');
    click(button((t) => t === 'Install on alpha'));
    await settle(1300);
    assert.deepEqual(posts, ['/api/addons/relay/install']);
    assert.equal(sheet().open, true, 'the Add provider sheet is still open');
    assert.ok(button((t) => t === 'Start Relay'), 'the next step is in the sheet');
  } finally {
    stop();
    globalThis.fetch = was;
  }
});

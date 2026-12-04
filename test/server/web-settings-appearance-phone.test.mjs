// Settings → Appearance on a phone (SETTINGS-12): the Desktop card, which only a screen of at least 1024 × 600 uses, is
// folded away on a smaller one and open on a larger one; the cards kept on the device say it in one sentence.
// Driven in the page tests' small stand-in for the browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.window.dispatchEvent ||= () => true; // a Saved mark tells the page

let wide = false;
globalThis.location = { hash: '#/settings/appearance', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = (q) => ({ matches: /min-width: 1024px/.test(q) ? wide : false, addEventListener() {}, removeEventListener() {} });
globalThis.innerWidth = 393;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

await import('../../web/settings.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const SETTINGS = { server: { quickActions: [], notify: null }, notifyEvents: ['waiting'], backend: { kind: 'tmux' } };
const render = (id) => wrap(registeredSettingsPages().find((p) => p.id === id).render({ settings: SETTINGS, state: {}, here: true, isAlive: () => true }));
const byId = (el, id) => all(el).find((x) => x instanceof FakeElement && x.attrs.id === id);
const foldAround = (x) => {
  for (let p = x.parentNode; p; p = p.parentNode) if (p.tag === 'details') return p;
  return null;
};

test('SETTINGS-12: on a phone the Desktop card is folded away, named in its fold; on a large screen it is open', () => {
  wide = false;
  const phone = byId(render('appearance'), 'desktop');
  assert.ok(phone, 'the Desktop card is still there (Desktop settings opens it)');
  const fold = foldAround(phone);
  assert.ok(fold, 'folded on a phone');
  assert.match(text(fold.children[0]), /^Desktop, for a screen at least 1024 × 600$/);
  wide = true;
  assert.equal(foldAround(byId(render('appearance'), 'desktop')), null, 'open on a large screen');
});

test('SETTINGS-12: what is kept on this device says it in the same words', () => {
  wide = false;
  const desc = (el) => all(el).filter((x) => x instanceof FakeElement && x.className.includes('panel-desc')).map(text);
  const look = desc(render('appearance'));
  const notify = desc(render('notifications'));
  assert.ok(look.some((d) => d === 'Saved on this device only.'), 'Colours and text size');
  assert.ok(notify.some((d) => /Saved on this device only\.$/.test(d)), 'Notifications, On this device');
  assert.ok(![...look, ...notify].some((d) => /Kept on this device only/.test(d)));
});

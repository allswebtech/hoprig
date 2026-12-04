// Settings → Appearance, Terminal text size at its ends (SETTINGS-13): at the smallest size Smaller is greyed, at the
// largest Larger is, and each comes back once the size moves off the end. Driven in the page tests' small stand-in
// for the browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.window.dispatchEvent ||= () => true; // a Saved mark tells the page

const kept = new Map();
globalThis.location = { hash: '#/settings/appearance', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 393;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

await import('../../web/settings.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const SETTINGS = { server: { quickActions: [] }, backend: { kind: 'tmux' } };
const render = () => wrap(registeredSettingsPages().find((p) => p.id === 'appearance').render({ settings: SETTINGS, state: {}, here: true, isAlive: () => true }));
const button = (root, title) => all(root).find((x) => x instanceof FakeElement && x.tag === 'button' && x.attrs.title === title);
const size = (root) => all(root).find((x) => x instanceof FakeElement && x.className.includes('fontsize')).textContent;
const off = (b) => b.disabled === true;

test('SETTINGS-13: at 9 px Smaller is greyed, at 22 px Larger is; a step off the end brings it back', () => {
  kept.set('pref:term.font', '10');
  const el = render();
  const smaller = button(el, 'Smaller');
  const larger = button(el, 'Larger');
  assert.ok(smaller && larger, 'the two buttons');
  assert.equal(off(smaller), false);
  smaller.listeners.click({});
  assert.equal(kept.get('pref:term.font'), '9');
  assert.equal(off(smaller), true, 'the smallest size: Smaller greyed');
  assert.equal(off(larger), false);
  larger.listeners.click({});
  assert.equal(off(smaller), false, 'off the end: Smaller back');

  kept.set('pref:term.font', '22');
  const big = render();
  assert.match(size(big), /22 px/);
  assert.equal(off(button(big, 'Larger')), true, 'the largest size: Larger greyed when the page opens');
  assert.equal(off(button(big, 'Smaller')), false);
});

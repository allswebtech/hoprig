// Settings rows of the round of 16 Dec (REDESIGN G1, G2, G7): a phone shows one title on a Settings page, Appearance
// lists both colour choices in one order, and Notifications puts the browser first with the phone push under Advanced.
// Driven in the page tests' small stand-in for the browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, FakeText } from '../chat/fakedom.mjs';

globalThis.window.dispatchEvent ||= () => true;
globalThis.location = { hash: '#/settings/notifications', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 393;
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({ error: 'no such route' }) });

const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');
const all = (n, out = []) => {
  if (n && typeof n === 'object') {
    out.push(n);
    for (const c of n.children || []) all(c, out);
  }
  return out;
};
const said = (n) => all(n).map((x) => (x instanceof FakeText ? x.text : x.textContent || '')).join(' ').replace(/\s+/g, ' ').trim();

await import('../../web/settings.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const notify = (url) => {
  const el = new FakeElement('div');
  el.append(...registeredSettingsPages().find((p) => p.id === 'notifications').render({
    settings: { server: { notify: url ? { url } : null, publicUrl: '' }, notifyEvents: ['waiting', 'attention'] }, state: {}, here: true, isAlive: () => true,
  }).filter(Boolean));
  return el;
};

test('G1: on a phone a Settings page has one title; the head keeps "‹ Settings" as the way back', () => {
  const s = read('settings.js');
  assert.match(s, /title: h\('span\.settings-word', 'Settings'\),\n\s*place: 'Settings',/, 'the head title is a word the phone can hide, the way back still says Settings');
  assert.match(s, /backLabel: 'Settings',\n\s*backOnPhoneOnly: true,/);
  const css = read('style.css');
  const phone = css.slice(css.indexOf('/* A phone with a page open: one title'));
  assert.match(phone, /^[^}]*@media \(max-width: 899px\) \{\n\s*\.page:has\(> \.split\.has-page\) \.settings-word \{ display: none; \}/, 'hidden only with a page open, only on a phone');
  assert.match(phone, /\.page:has\(> \.split\.has-page\) \.pagehead-back-label \{ display: inline; \}/, 'the way back shows its word');
});

test('G2: Page colours and Terminal colours list System, Light, Dark in that order; the terminal keeps Dark as its default', () => {
  const s = read('settings.js');
  const order = (name) => [.../\[\['([a-z]+)', '[A-Za-z]+', '[a-z]+'\], \['([a-z]+)', '[A-Za-z]+', '[a-z]+'\], \['([a-z]+)'/.exec(s.slice(s.indexOf(`group('${name}'`)))].slice(1);
  assert.deepEqual(order('Page colours'), ['system', 'light', 'dark']);
  assert.deepEqual(order('Terminal colours'), ['system', 'light', 'dark']);
  assert.match(s, /seg\('term\.theme', 'dark',/);
});

test('G7: Notifications says the browser first; the phone push address is under Advanced, open once it is set', () => {
  const el = notify('');
  const first = all(el).find((x) => x instanceof FakeElement && /panel/.test(x.className));
  const words = said(first);
  assert.match(words, /^On this device/);
  assert.ok(words.indexOf('This browser') >= 0 && words.indexOf('This browser') < words.indexOf('Sound'), 'the browser line before Sound');
  assert.doesNotMatch(words, /Push address|ntfy/, 'no push address on the first card');
  const folds = all(el).filter((x) => x instanceof FakeElement && x.tag === 'details');
  const adv = folds.find((d) => said(d).startsWith('Advanced'));
  assert.ok(adv, 'one Advanced fold');
  assert.match(said(adv), /Push address/);
  assert.match(said(adv), /Tell me when/, 'what the push tells goes with it');
  assert.ok(!adv.open, 'closed with no address');
  assert.equal(notifyAdv(notify('https://ntfy.sh/abc')).open, true, 'open with an address');
});

function notifyAdv(el) {
  return all(el).filter((x) => x instanceof FakeElement && x.tag === 'details').find((d) => said(d).startsWith('Advanced'));
}

test('G6: every switch on Automations says in one sentence what will happen ("When …, Hoprig …"), on one line', () => {
  const s = read('automation.js');
  const part = s.slice(s.indexOf('function mendsRow('), s.indexOf('export function pausedBanner('));
  const lines = [...part.matchAll(/line: '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.equal(lines.length, 6, 'mends, retry, restore, idle terminals, gateway, pause');
  for (const l of lines) {
    assert.match(l, /^(When|While|In a Claude Code session: when) /, l);
    assert.ok(l.length <= 130, `fits one line: ${l}`);
    assert.ok(!/[.!?]\s+\S/.test(l), `one sentence: ${l}`);
  }
});

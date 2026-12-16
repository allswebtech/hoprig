// H4 and H5: Get started has one name and one count, the same closed and open; done steps are ticked in one list;
// "Not needed now" holds only the steps not done; Working rules says what it is; after the first session the card's
// next line is the way to the phone (Settings → Phones), inside the card.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { PHONE_LINE, RULES_PLAIN, getStartedCard, planGetStarted, withRulesWords } = await import('../../web/getstarted.js');

const STEPS = [
  { id: 'claude', title: 'Claude Code installed and signed in', optional: false, done: true, detail: 'Claude Code 2.1', action: null },
  { id: 'tools', title: 'Tools for coding', optional: false, done: true, detail: 'here', action: null },
  { id: 'rules', title: 'Working rules', optional: true, done: true, detail: 'added', action: null },
  { id: 'project', title: 'A first project', optional: false, done: false, detail: 'none yet', action: { kind: 'page', target: 'pc/projects' } },
  { id: 'phone', title: 'Your phone signed in', optional: true, done: false, detail: 'scan a code', action: { kind: 'page', target: 'settings/signin-device' } },
  { id: 'skills', title: 'Skills', optional: true, done: false, detail: 'none yet', action: { kind: 'page', target: 'settings/skills' } },
];
const onb = withRulesWords({ steps: STEPS, done: 2, total: 3 });
const say = (n) => texts(n).join(' ');
const find = (n, pred) => (!n || !n.children ? null : pred(n) ? n : n.children.map((c) => find(c, pred)).find(Boolean) || null);

test('one list: the steps a first session needs and the steps done; the count is of that list', () => {
  const p = planGetStarted(onb);
  assert.deepEqual(p.steps.map((s) => s.id), ['claude', 'tools', 'rules', 'project']);
  assert.deepEqual(p.later.map((s) => s.id), ['phone', 'skills'], 'only steps not done');
  assert.deepEqual([p.done, p.total], [3, 4]);
  assert.equal(p.next.id, 'project');
});

test('the same count closed and open, under one name', () => {
  const open = say(getStartedCard(onb, { expanded: true }));
  const compact = say(getStartedCard(onb, {}));
  assert.match(open, /Get started\s+· 3 of 4 done/);
  assert.match(compact, /Get started\s+· 3 of 4 done/);
  const all = { steps: STEPS.map((s) => (s.id === 'project' ? { ...s, done: true, action: null } : s)) };
  const closed = say(getStartedCard(all, {}));
  assert.match(closed, /Get started\s+· 4 of 4 done/);
  const fold = find(getStartedCard(onb, { expanded: true }), (n) => n.tag === 'details');
  assert.ok(fold && /Not needed now/.test(say(fold)));
  assert.doesNotMatch(say(fold), /Working rules|Tools for coding/, 'no step done in the fold');
});

test('Working rules says what it is, also when done', () => {
  const text = say(getStartedCard(onb, { expanded: true }));
  assert.ok(text.includes(`Added. ${RULES_PLAIN}`), text);
});

test('after the first session: Open it on your phone, to Settings → Phones, inside the card', () => {
  for (const card of [getStartedCard(onb, { phone: true }), getStartedCard(onb, { phone: true, expanded: true }), getStartedCard({ steps: STEPS.map((s) => (s.id === 'project' ? { ...s, done: true } : s)) }, { phone: true })]) {
    const a = find(card, (n) => n.tag === 'a' && say(n).trim() === PHONE_LINE);
    assert.ok(a, 'the line is in the card');
    assert.equal(a.attrs.href, '#/settings/phones');
  }
  assert.equal(PHONE_LINE, 'Open it on your phone');
  assert.equal(find(getStartedCard(onb, {}), (n) => n.tag === 'a' && say(n).trim() === PHONE_LINE), null, 'not before the first session');
  const phoneDone = { steps: STEPS.map((s) => (s.id === 'phone' ? { ...s, done: true } : s)) };
  assert.equal(find(getStartedCard(phoneDone, { phone: true }), (n) => n.tag === 'a' && say(n).trim() === PHONE_LINE), null, 'a phone is signed in already');
});

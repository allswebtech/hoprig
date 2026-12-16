// The status set (one word per state, with a dot in its colour): Home's session cards say one word of the closed set,
// and the detail of the state goes on the line under it. lib.js STATUS is the one list; the pages that show a state
// take their words and classes from it (statusMark).
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { STATUS, sessionStatus, statusClass, statusMark } = await import('../../web/lib.js');
const { sessionCard } = await import('../../web/sessionitem.js');

const SET = new Set(Object.values(STATUS).flat());
const base = { name: 'app', kind: 'claude', tool: 'claude', profile: { name: 'keyk', label: 'Key K' }, cwd: '/w/projects/app', short: '/w/projects/app', statusAt: Date.now() - 60_000 };
// Every state a session card can draw (lib.js stateOf), as the demo and the server give them.
const STATES = {
  'needs an OK': { status: 'attention', note: 'Claude needs your permission to use Bash' },
  'a question': { status: 'attention', ask: { type: 'question' } },
  'a plan': { status: 'attention', ask: { type: 'plan' } },
  'a folder to trust': { status: 'attention', askCard: { kind: 'notice', notice: { type: 'trust' } } },
  'at its limit': { status: 'waiting', limit: { until: Date.now() + 3600_000 } },
  'sign-in refused': { status: 'waiting', limit: { error: 'auth' } },
  'did not start': { status: 'waiting', startFailed: true },
  'stopped with an error': { status: 'waiting', lastMessage: 'x', endedInError: true },
  'waits for a message': { status: 'waiting', lastMessage: 'Done, the tests pass.' },
  'nothing yet': { status: 'waiting', lastMessage: '' },
  starting: { status: 'starting' },
  'a long start': { status: 'starting', statusAt: Date.now() - 15 * 60_000 },
  working: { status: 'working' },
  'working in the background': { status: 'working', background: true },
  ended: { status: 'ended' },
};

test('the closed set: sessions, computers and providers, one word each', () => {
  assert.deepEqual(STATUS.session, ['Working', 'Needs you', 'At its limit', 'Stopped', 'Done', 'Ready']);
  assert.deepEqual(STATUS.computer, ['Online', 'Offline', 'Setting up']);
  assert.deepEqual(STATUS.provider, ['Ready', 'At its limit', 'Sign in']);
  assert.equal(statusClass('Needs you'), 'st-needs-you');
  assert.equal(statusClass('At its limit'), 'st-at-its-limit');
  assert.equal(statusClass('Setting up'), 'st-setting-up');
});

test('every state a session card can draw says a word of the set, with its class', () => {
  for (const [what, st] of Object.entries(STATES)) {
    const s = { ...base, ...st };
    const { word } = sessionStatus(s);
    assert.ok(SET.has(word), `${what}: ${word}`);
    const card = sessionCard(s, [], () => {}, false);
    const mark = card.querySelector(`.st.${statusClass(word)}`);
    assert.ok(mark, `${what}: the card has the mark of ${word}`);
    assert.match(texts(mark).join(''), new RegExp(`^${word}`), what);
  }
});

test('the words of the states: red only for Stopped, the detail under the word', () => {
  const say = (st) => sessionStatus({ ...base, ...st });
  assert.deepEqual(say(STATES['stopped with an error']), { word: 'Stopped', detail: null });
  assert.deepEqual(say(STATES['did not start']), { word: 'Stopped', detail: 'Did not start' });
  assert.deepEqual(say(STATES['waits for a message']), { word: 'Done', detail: 'Waits for your message' });
  assert.deepEqual(say(STATES['a question']), { word: 'Needs you', detail: 'Needs your answer' });
  assert.deepEqual(say(STATES['needs an OK']), { word: 'Needs you', detail: null });
  assert.deepEqual(say(STATES['sign-in refused']), { word: 'Needs you', detail: 'Sign-in refused' });
  assert.deepEqual(say(STATES['at its limit']), { word: 'At its limit', detail: null });
  assert.deepEqual(say(STATES.starting), { word: 'Working', detail: 'Starting' });
  assert.deepEqual(say(STATES['a long start']), { word: 'Needs you', detail: 'Not started yet' });
  assert.deepEqual(say(STATES['working in the background']), { word: 'Working', detail: 'Working in the background' });
  assert.deepEqual(say(STATES['nothing yet']), { word: 'Ready', detail: null });
  // A terminal is a kind, not a state: its card keeps saying Terminal.
  assert.equal(sessionStatus({ ...base, kind: 'shell', status: 'working' }), null);
});

test('a card shows the detail on the line under the word, once', () => {
  const words = texts(sessionCard({ ...base, ...STATES['waits for a message'] }, [], () => {}, false)).join(' ');
  assert.equal(words.split('Waits for your message').length - 1, 1, words);
  const failed = texts(sessionCard({ ...base, ...STATES['stopped with an error'] }, [], () => {}, false)).join(' ');
  assert.doesNotMatch(failed, /Stopped with an error/, 'the group heading says it; the card says Stopped');
});

test('statusMark: a word of the set with its class, a dot by the class; any other word gets no colour', () => {
  const m = statusMark('Online');
  assert.ok(m.classList.contains('st') && m.classList.contains('st-online'));
  assert.equal(texts(m).join(''), 'Online');
  const other = statusMark('Fine');
  assert.equal(other.className.trim(), 'st', 'a word outside the set carries no state colour');
  assert.equal(texts(statusMark('Done', { at: Date.now() - 120_000 })).join(''), 'Done · 2 min ago');
});

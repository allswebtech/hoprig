// TIAACTS-8: a session that is still "starting" minutes after its start runs nothing: Claude Code waits at a question
// of its own on its screen (an API key, a folder to trust). Home files it under Needs you, never under Working.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { groupOf, homeGroupOf } = await import('../../web/home.js');
const { longStart, sessionCard } = await import('../../web/sessionitem.js');

const base = { name: 'app', kind: 'claude', tool: 'claude', profile: { name: 'keyk', label: 'Key K' }, cwd: '/w/projects/app', short: '/w/projects/app' };

test('TIAACTS-8: a start that lasts more than two minutes is no longer Working: it needs you', () => {
  const now = Date.now();
  const fresh = { ...base, status: 'starting', statusAt: now - 20_000 };
  const held = { ...base, status: 'starting', statusAt: now - 15 * 60_000 };
  assert.equal(longStart(fresh, now), false);
  assert.equal(groupOf(fresh), 'working');
  assert.equal(longStart(held, now), true);
  assert.equal(groupOf(held), 'needs');
  assert.equal(homeGroupOf(held), 'needs');
  assert.equal(longStart({ ...held, status: 'working' }, now), false, 'only a start');
});

test('TIAACTS-8: the card of a long start says it has not begun and to open it', () => {
  const held = { ...base, status: 'starting', statusAt: Date.now() - 15 * 60_000 };
  const words = texts(sessionCard(held, [], () => {}, false)).join(' ');
  assert.match(words, /Not started yet/);
  assert.match(words, /It has been starting for 15 min: open it to see what its screen asks\./);
  assert.doesNotMatch(words, /\bStarting\b/);
});

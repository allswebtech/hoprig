// PROVIDERS-17: an Auto chat whose provider meets its limit inside a reply says ONE line for the move. The router passed
// the reply on ("Moved to Max 2 at the end of this reply: …"); the look after it ends the process that still runs as the
// old provider, and says nothing again ("The next reply goes to Max 2: …" was the second line of the same move).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TaskTable } from '../../src/chat/tasks.mjs';

const CONV = 'c0ffee00-0000-4000-8000-0000000000c7';
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', auto: 'Auto' }[n] || n);
const words = (c) => c.pushed.filter((e) => e.kind === 'notice').map((e) => e.text);

function chat(extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile: 'auto', engine: { id: 'claude' }, conversationId: CONV, autoAs: 'sub', session: {}, turn: null, tasks: new TaskTable(),
    queue: { items: [], get length() { return this.items.length; } }, pending: new Map(), held: new Map(), lastEnd: 'ok', limit: null, limits: {},
    usage: { contextUsed: 20_000, contextWindow: 200_000 }, lastAnswer: 'sub',
    pushed: [], stops: 0, busy() { return !!this.turn || this.tasks.busy(); },
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; this.session = null; this.autoAs = null; },
    setProfile(name) { this.profile = name; this.session = null; },
  }, extra);
  return c;
}

test('PROVIDERS-17: one Auto move inside a reply, then the look: one line, and the old process still ends', async (t) => {
  const box = sandbox('onemove');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const R = await import('../../src/routerstate.mjs');
  writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
  writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order' });
  const c = chat();
  const o = { auto: 'auto', label, send: async () => {} };
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  R.saveRouterSessions({ [CONV]: { profile: 'sub2', at: Date.now() } });
  assert.equal(M.noteAnswer(c, { ok: true }, o), true);
  assert.deepEqual(words(c), ['Moved to Max 2 at the end of this reply: Max reached its limit.']);
  assert.equal(await M.carryOn(c, { ok: false }, { ...o, looked: true }), true);
  assert.equal(c.stops, 1, 'the process that runs as Max ends, as before');
  assert.deepEqual(words(c), ['Moved to Max 2 at the end of this reply: Max reached its limit.'], 'one line for one move');
  // A later move of its own is said again.
  const d = chat({ conversationId: 'c0ffee00-0000-4000-8000-0000000000c8', lastAnswer: 'sub' });
  assert.equal(await M.carryOn(d, { ok: false }, { ...o, looked: true }), true);
  assert.deepEqual(words(d), ['The next reply goes to Max 2: Max reached its limit.']);
});

test('PROVIDERS-17: the docs say one move gets one line', async () => {
  const fs = await import('node:fs');
  const doc = fs.readFileSync(new URL('../../docs/PROVIDERS.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(doc.includes('When the reply that met the limit already went to Kimi and its line said so, the process ends without a second line: one move, one line.'));
});

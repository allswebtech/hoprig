// HLOG-5: every move of a chat to another provider, and every carry-on of a cut turn, leaves ONE record in the record of
// moves (src/movelog.mjs, <state>/moves.json): when, which chat by its id, from which provider to which, the cause in a
// closed word, whether the turn was carried on and by which sentence (a name, never the text of a message). Bounded as
// before: the last day, 200 records at most.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const LIMIT = "You've hit your usage limit · resets 5pm";
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', auto: 'Auto' }[n] || n);

async function setup(t, order = ['sub', 'sub2']) {
  const box = sandbox('hlog5-moves');
  t.after(() => box.cleanup());
  const P = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const L = await import('../../src/movelog.mjs');
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-a' } });
  P.writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-b' } });
  A.setAutoSwitch({ enabled: true, order });
  const file = path.join(box.state, 'moves.json');
  const records = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
  return { A, M, L, P, box, file, records };
}
function chat(profile, extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    id: 'c0ffee12', profile, engine: { id: 'claude' }, lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: LIMIT }, limits: {},
    pushed: [], stops: 0, busy: () => false,
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; },
    setProfile(name) { this.profile = name; this.limit = null; },
  }, extra);
  return c;
}
const KEYS = ['at', 'carried', 'cause', 'chat', 'from', 'kind', 'sentence', 'session', 'to'];

test('HLOG-5 limit: a chat moved at a usage limit and carried on leaves one record, with no message text', async (t) => {
  const { A, M, records } = await setup(t);
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c = chat('sub');
  const sent = [];
  assert.equal(await M.carryOn(c, { ok: false }, { auto: 'auto', label, send: async (x, text) => sent.push(text) }), true);
  const r = records();
  assert.equal(r.length, 1, JSON.stringify(r));
  assert.deepEqual({ ...r[0], at: 0 }, { session: 'chat:c0ffee12', chat: 'c0ffee12', from: 'sub', to: 'sub2', at: 0, kind: 'move', cause: 'limit', carried: true, sentence: 'continue' });
  assert.ok(Object.keys(r[0]).every((k) => KEYS.includes(k)));
  assert.ok(!JSON.stringify(r).includes(sent[0]), 'the sentence by its name, never its text');
});

test('HLOG-5 sign-in: a refused sign-in moves the chat with the cause sign-in; a new sign-in that carries on on the same provider is one carry record', async (t) => {
  const { A, M, records, file } = await setup(t);
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'auth' });
  const c = chat('sub', { limit: { at: Date.now(), error: 'auth', text: 'OAuth token has expired' } });
  await M.carryOn(c, { ok: false }, { auto: 'auto', label, send: async () => {} });
  assert.deepEqual(records().map((x) => [x.from, x.to, x.cause, x.kind, x.carried]), [['sub', 'sub2', 'signin', 'move', true]]);
  fs.rmSync(file);
  // The same provider signed in again while a turn was cut under the old sign-in: it starts again there and carries on.
  const S = await import('../../src/routerstate.mjs');
  const P = await import('../../src/profiles.mjs');
  A.clearLimited('sub');
  const startTag = S.tokenTag('made-up-a');
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-a2' } });
  const again = chat('sub', { session: {}, startTag, conversationId: 'conv-1', limit: { at: Date.now(), error: 'auth', text: 'OAuth token has expired' }, setProfile() { assert.fail('no move'); } });
  const sent = [];
  await M.carryOn(again, { ok: false }, { auto: 'auto', label, send: async (x, text) => sent.push(text) });
  assert.equal(sent.length, 1);
  assert.deepEqual(records().map((x) => [x.from, x.to, x.cause, x.kind, x.carried]), [['sub', 'sub', 'signin', 'carry', true]]);
});

test('HLOG-5 Auto: the way back to the first provider of the order is one record with the cause Auto', async (t) => {
  const { A, M, records, file } = await setup(t);
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c = chat('sub');
  await M.carryOn(c, { ok: false }, { auto: 'auto', label, send: async () => {} });
  fs.rmSync(file);
  A.clearLimited('sub');
  assert.equal(M.backTo(c, { label }), true);
  assert.deepEqual(records().map((x) => [x.from, x.to, x.cause, x.kind, x.carried]), [['sub2', 'sub', 'auto', 'move', false]]);
});

test('HLOG-5 the own provider free again: the cut turn carried on there is one carry record', async (t) => {
  const { A, M, records } = await setup(t);
  A.markLimited('sub', { until: Date.now() + 200 });
  A.markLimited('sub2', { until: Date.now() + 200 });
  const c = chat('sub');
  const o = { auto: 'auto', label, send: async () => {}, waitMinMs: 10 };
  await M.carryOn(c, { ok: false }, o);
  assert.deepEqual(records(), [], 'nothing moved yet: nobody was free');
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(records().map((x) => [x.from, x.to, x.cause, x.kind, x.carried]), [['sub', 'sub', 'limit', 'carry', true]]);
});

test('HLOG-5 restart and by hand: the record takes them by their closed word; an unknown word, a missing chat id or a text is not kept', async (t) => {
  const { L, records } = await setup(t);
  L.noteChat({ chat: 'c0ffee12', from: 'sub', to: 'sub2', cause: 'restart', carried: true, sentence: 'restart' });
  L.noteChat({ chat: 'c0ffee12', from: 'sub2', to: 'sub', cause: 'hand' });
  L.noteChat({ chat: 'c0ffee12', from: 'sub', to: 'sub2', cause: 'Continue from where you stopped.' });
  L.noteChat({ chat: '', from: 'sub', to: 'sub2', cause: 'limit' });
  L.noteChat({ chat: 'c0ffee12', from: 'sub', to: 'sub2', cause: 'limit', carried: true, sentence: 'Continue from where you stopped.' });
  const r = records();
  assert.deepEqual(r.map((x) => [x.cause, x.carried, x.sentence]), [['restart', true, 'restart'], ['hand', false, null], ['limit', true, null]]);
  // The rule "never back within the hour" still reads the moves (a carry on one provider is no leaving of it).
  L.noteChat({ chat: 'c0ffee12', from: 'sub2', to: 'sub2', cause: 'limit', carried: true, sentence: 'continue' });
  assert.ok(L.recentMoves().every((m) => m.from !== m.to));
  assert.ok(L.recentMoves().some((m) => m.session === 'chat:c0ffee12' && m.from === 'sub' && m.to === 'sub2'));
});

test('HLOG-5 bounded as before: 200 records at most, the last day only; a terminal move keeps its record', async (t) => {
  const { L, records } = await setup(t);
  const old = Date.now() - 25 * 3600_000;
  L.noteChat({ chat: 'old', from: 'sub', to: 'sub2', cause: 'limit', at: old });
  for (let i = 0; i < 205; i++) L.noteChat({ chat: `c${i}`, from: 'sub', to: 'sub2', cause: 'limit' });
  L.noteMove({ session: 'alpha', from: 'sub', to: 'sub2' });
  const r = records();
  assert.equal(r.length, 200);
  assert.ok(!r.some((x) => x.chat === 'old'));
  assert.deepEqual(r.at(-1).session, 'alpha');
  assert.equal(r.at(-2).chat, 'c204', 'the chat records written before it are kept whole');
  assert.equal(r.at(-2).cause, 'limit');
});

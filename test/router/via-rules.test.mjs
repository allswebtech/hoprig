// The pure rules of helpers on another provider (src/router/via.mjs): the address, the route file made safe, which
// request is a helper's, where it may go, and the notes of who answered.
import assert from 'node:assert/strict';
import test from 'node:test';

const V = await import('../../src/router/via.mjs');
const ID = 'ab'.repeat(16);

test('via-rules: the address', () => {
  assert.deepEqual(V.parseVia(`/via/${ID}/as/a/v1/messages`), { id: ID, rest: '/as/a/v1/messages', good: true });
  assert.equal(V.parseVia('/as/a/v1/messages'), null, 'today\'s address is not a route');
  assert.equal(V.parseVia(`/via/${ID.toUpperCase()}/as/a`).good, false);
  assert.equal(V.parseVia('/via/../as/a').good, false);
});

test('via-rules: a route file made safe; names only', () => {
  const r = V.cleanRoute({ v: 1, chat: 'c', lead: 'a', pinned: true, helpers: { provider: 'b', models: { 'glm-4.6': 'coder', x: 'boss', '': 'runner' } }, fall: [{ provider: 'c', models: { 'glm-4.6': 'c-1', other: 'c-2' } }, { provider: 'b', models: { 'glm-4.6': 'b' } }, { provider: 'c', models: { 'glm-4.6': 'c-3' } }, { provider: 'BAD!', models: { 'glm-4.6': 'z' } }] });
  assert.deepEqual(r, { v: 1, chat: 'c', lead: 'a', pinned: true, helpers: { provider: 'b', models: { 'glm-4.6': 'coder' } }, fall: [{ provider: 'c', models: { 'glm-4.6': 'c-1' } }] });
  assert.equal(V.cleanRoute({ v: 2 }), null);
  assert.equal(V.cleanRoute({ v: 1, helpers: { provider: 'b', models: {} } }), null);
});

test('via-rules: a helper is a request with an agent id for one of the route\'s names', () => {
  const r = V.cleanRoute({ v: 1, helpers: { provider: 'b', models: { 'glm-4.6': 'coder' } } });
  assert.equal(V.helperModel(r, { agent: 'x', model: 'glm-4.6' }), 'glm-4.6');
  assert.equal(V.helperModel(r, { agent: '', model: 'glm-4.6' }), '', 'the main thread is never a helper');
  assert.equal(V.helperModel(r, { agent: 'x', model: 'claude-haiku-4-5' }), '');
  assert.equal(V.helperModel(r, { agent: 'x', model: 'toString' }), '', 'only the route\'s own names');
});

test('via-rules: the trust rule and the targets', () => {
  const sub = { name: 's', kind: 'subscription', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-x' } };
  const pasted = { name: 'p', kind: 'api', env: { ANTHROPIC_API_KEY: 'sk-ant-oat-x' } };
  const gw = { name: 'b', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', ANTHROPIC_AUTH_TOKEN: 'k' } };
  const c = { name: 'c', kind: 'api', env: { ANTHROPIC_API_KEY: 'k2' } };
  assert.equal(V.mayCarry(sub), false);
  assert.equal(V.mayCarry(pasted), false);
  assert.equal(V.mayCarry({ name: 'n', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://x' } }), false, 'no key of its own');
  assert.equal(V.mayCarry(gw), true);
  assert.equal(V.helpersProblem(gw), '');
  assert.match(V.helpersProblem({ ...sub, label: 'Max' }), /^Helpers cannot run on Max inside this chat/);
  const r = V.cleanRoute({ v: 1, helpers: { provider: 'b', models: { m: 'coder' } }, fall: [{ provider: 's', models: { m: 'opus' } }, { provider: 'c', models: { m: 'c-1' } }] });
  assert.deepEqual(V.helperTargets(r, 'm', [sub, gw, c], V.mayCarry).map((t) => [t.profile.name, t.model]), [['b', 'm'], ['c', 'c-1']]);
});

test('via-rules: notes of who answered a helper, the newest 500, and of a move', () => {
  let parts = {};
  for (let i = 0; i < 505; i++) parts = V.notePart(parts, `h${i}`, 'b');
  assert.equal(Object.keys(parts).length, 500);
  assert.ok(!('h0' in parts) && 'h504' in parts);
  assert.equal(V.notePart(parts, 'h504', 'b'), null, 'nothing new');
  assert.deepEqual(Object.keys(V.notePart(parts, 'h10', 'c')).at(-1), 'h10', 'a change is the newest');
  assert.equal(V.noteMove(null, { from: 'b', to: 'b' }), undefined);
  const m = V.noteMove(null, { from: 'b', to: 'c', why: 'rate_limit', until: 5 });
  assert.deepEqual(m, { from: 'b', to: 'c', why: 'rate_limit', until: 5 });
  assert.equal(V.noteMove(m, { from: 'b', to: 'c', why: 'rate_limit', until: 5 }), m, 'the same: once per change');
});

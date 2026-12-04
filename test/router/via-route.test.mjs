// Helpers on another provider, in the router (src/router.mjs and src/router/via.mjs): the twin of
// tools/multiprov-real-run.mjs with a scripted client in place of Claude Code. A chat's process talks to the router under
// /via/<route id>/as/<lead>: a helper's model request (x-claude-code-agent-id) for one of the route's names goes to the
// helpers' provider with its own key, then to the route's fall list at its limit; everything else of a pinned route goes
// to the lead and is never moved. Stand-in providers on ports of the test's own (test/standin/claude-sse.mjs).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('via-route');
const { claudeSse, limitAnswer } = await import('../standin/claude-sse.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { createRouter } = await import('../../src/router.mjs');
const { clearLimited, setAutoSwitch } = await import('../../src/autoswitch.mjs');
const { routerSessions } = await import('../../src/routerstate.mjs');
const { helpersRefused } = await import('../../src/router/via.mjs');

const keys = { A: 'standin-a-key-0123456789', B: 'standin-b-key-0123456789', C: 'standin-c-key-0123456789', P: 'standin-p-key-0123456789' };
const mode = { B: 'ok' };
const resetS = Math.floor(Date.now() / 1000) + 3600;
const A = await claudeSse({ name: 'A', keys, answer: () => ({ text: 'on A' }) });
const B = await claudeSse({ name: 'B', keys, answer: () => (mode.B === 'limit' ? limitAnswer(resetS) : { text: 'on B' }) });
const C = await claudeSse({ name: 'C', keys, answer: () => ({ text: 'on C' }) });
const P = await claudeSse({ name: 'P', keys, answer: () => ({ text: 'on P' }) });
writeProfile('a', { label: 'Max', env: { ANTHROPIC_BASE_URL: A.url, ANTHROPIC_API_KEY: keys.A } });
writeProfile('b', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: B.url, ANTHROPIC_API_KEY: keys.B } });
writeProfile('c', { label: 'Third', env: { ANTHROPIC_BASE_URL: C.url, ANTHROPIC_AUTH_TOKEN: keys.C } });
writeProfile('paid', { label: 'Paid', billing: 'metered', env: { ANTHROPIC_BASE_URL: P.url, ANTHROPIC_API_KEY: keys.P } });
writeProfile('team', { label: 'Team plan', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
writeProfile('pasted', { label: 'Pasted', env: { ANTHROPIC_BASE_URL: B.url, ANTHROPIC_API_KEY: 'sk-' + 'ant-oat-test-pasted-0123' } });

const routerKey = 'k'.repeat(48);
const router = createRouter({ key: routerKey, version: 'test' });
await new Promise((r) => router.listen(0, '127.0.0.1', r));
const at = `http://127.0.0.1:${router.address().port}/${routerKey}`;
test.after(async () => {
  router.close();
  router.closeAllConnections?.();
  await Promise.all([A.close(), B.close(), C.close(), P.close()]);
  box.cleanup();
});

const HELPER = 'kr/claude-sonnet-4.5';
function routeOf(o = {}) {
  const id = crypto.randomBytes(16).toString('hex');
  const route = { v: 1, chat: 'c1', lead: 'a', pinned: true, helpers: { provider: 'b', models: { [HELPER]: 'coder' } }, fall: [], ...o };
  fs.mkdirSync(path.join(box.state, 'routes'), { recursive: true });
  fs.writeFileSync(path.join(box.state, 'routes', `${id}.json`), JSON.stringify(route));
  return id;
}
const clear = () => {
  for (const s of [A, B, C, P]) s.log.length = 0;
  for (const n of ['a', 'b', 'c', 'paid']) clearLimited(n);
  mode.B = 'ok';
};
/** One request as Claude Code sends it, signed in as A (its own key). */
async function ask(address, { model = 'claude-sonnet-5-5', agent = null, sid = crypto.randomUUID(), pathname = '/v1/messages', method = 'POST' } = {}) {
  const headers = { 'content-type': 'application/json', 'x-api-key': keys.A, 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': sid, ...(agent ? { 'x-claude-code-agent-id': agent } : {}) };
  const r = await fetch(address + pathname, { method, headers, body: method === 'POST' ? JSON.stringify({ model, stream: true, max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }) : undefined });
  return { status: r.status, text: await r.text(), sid };
}
const models = (s) => s.log.map((r) => [r.model, r.key, r.agent ? 'helper' : 'main']);

test('via-route: a helper for the route\'s name goes to B with B\'s key and its name as it came; the rest stays on A', async () => {
  clear();
  const id = routeOf();
  const base = `${at}/via/${id}/as/a`;
  const sid = crypto.randomUUID();
  assert.equal((await ask(base, { sid })).status, 200);
  const h = await ask(base, { sid, model: HELPER, agent: 'a845659fc57249597' });
  assert.equal(h.status, 200);
  assert.match(h.text, /on B/);
  assert.equal((await ask(base, { sid, model: HELPER, agent: 'a845659fc57249597', pathname: '/v1/messages/count_tokens' })).status, 200, 'counting tokens goes with it');
  assert.equal((await ask(base, { sid, model: 'claude-haiku-4-5', agent: 'title' })).status, 200, 'a helper with another model');
  assert.equal((await ask(base, { sid })).status, 200);
  assert.deepEqual(models(B), [[HELPER, 'B', 'helper'], [HELPER, 'B', 'helper']]);
  assert.deepEqual(models(A), [['claude-sonnet-5-5', 'A', 'main'], ['claude-haiku-4-5', 'A', 'helper'], ['claude-sonnet-5-5', 'A', 'main']]);
  assert.ok(!B.log.some((r) => r.key.includes('A')), 'B never sees A\'s key');
  const s = routerSessions()[sid];
  assert.equal(s.profile, 'a', 'the main thread\'s provider stays the lead\'s');
  assert.deepEqual(s.parts, { a845659fc57249597: 'b', title: 'a' }, 'who answered each helper');
  assert.equal(s.helpers, undefined, 'no move');
});

test('via-route: at B\'s limit a helper goes to the fall list with that provider\'s model and key, and the move is noted', async () => {
  clear();
  mode.B = 'limit';
  const id = routeOf({ fall: [{ provider: 'c', models: { [HELPER]: 'c-coder-1' } }] });
  const base = `${at}/via/${id}/as/a`;
  const sid = crypto.randomUUID();
  await ask(base, { sid });
  const h = await ask(base, { sid, model: HELPER, agent: 'x1' });
  assert.equal(h.status, 200);
  assert.match(h.text, /on C/);
  assert.deepEqual(models(B), [[HELPER, 'B', 'helper']]);
  assert.deepEqual(models(C), [['c-coder-1', 'C', 'helper']]);
  const s = routerSessions()[sid];
  assert.equal(s.parts.x1, 'c');
  assert.deepEqual({ ...s.helpers, until: typeof s.helpers.until }, { from: 'b', to: 'c', why: 'rate_limit', until: 'number' });
  assert.equal(s.helpers.until, resetS * 1000, 'until B\'s own reset');
  B.log.length = 0;
  await ask(base, { sid, model: HELPER, agent: 'x2' });
  assert.equal(B.log.length, 0, 'B is out: not asked again while its mark holds');
  assert.equal(routerSessions()[sid].parts.x2, 'c');
});

test('via-route: at B\'s limit with no fall, Claude Code gets B\'s own answer and nothing else is asked', async () => {
  clear();
  mode.B = 'limit';
  const id = routeOf();
  const base = `${at}/via/${id}/as/a`;
  const sid = crypto.randomUUID();
  await ask(base, { sid });
  const h = await ask(base, { sid, model: HELPER, agent: 'x1' });
  assert.equal(h.status, 429);
  assert.match(h.text, /rate_limit_error/);
  assert.equal(A.log.filter((r) => r.model === HELPER).length, 0, 'never the lead\'s provider');
  assert.equal(C.log.length, 0);
  assert.deepEqual(routerSessions()[sid].helpers, { from: 'b', to: null, why: 'rate_limit', until: resetS * 1000 });
  const again = await ask(base, { sid, model: HELPER, agent: 'x2' });
  assert.equal(again.status, 429, 'B already out: asked anyway, its answer goes back');
});

test('via-route: the trust rule: a helpers\' provider that is a sign-in, or whose key is a sign-in token, gets nothing', async () => {
  clear();
  for (const [name, label] of [['team', 'Team plan'], ['pasted', 'Pasted']]) {
    B.log.length = 0;
    const id = routeOf({ helpers: { provider: name, models: { [HELPER]: 'coder' } } });
    const h = await ask(`${at}/via/${id}/as/a`, { model: HELPER, agent: 'x1' });
    assert.equal(h.status, 503, name);
    assert.equal(JSON.parse(h.text).error.message, helpersRefused(label));
    assert.equal(B.log.length + A.log.filter((r) => r.agent).length, 0, 'nothing sent on');
  }
  assert.equal(helpersRefused('Team plan'), 'Helpers cannot run on Team plan inside this chat: a Claude sign-in is used only by Claude Code signed in as it. Tick Team plan under Use other providers: a part then runs there as a session of its own.');
});

test('via-route: a provider billed by use is in fall only while Also use pay-per-use providers is on; a sign-in never', async () => {
  clear();
  mode.B = 'limit';
  const id = routeOf({ fall: [{ provider: 'team', models: { [HELPER]: 'opus' } }, { provider: 'paid', models: { [HELPER]: 'p-coder' } }] });
  const base = `${at}/via/${id}/as/a`;
  setAutoSwitch({ payPerUse: false });
  assert.equal((await ask(base, { model: HELPER, agent: 'x1' })).status, 429);
  assert.equal(P.log.length, 0, 'switch off: not asked');
  clearLimited('b');
  setAutoSwitch({ payPerUse: true });
  const h = await ask(base, { model: HELPER, agent: 'x2' });
  assert.equal(h.status, 200);
  assert.deepEqual(models(P), [['p-coder', 'P', 'helper']]);
  setAutoSwitch({ payPerUse: false });
});

test('via-route: a pinned lead is never moved: at A\'s limit Claude Code gets A\'s answer', async () => {
  clear();
  const id = routeOf({ fall: [{ provider: 'c', models: { [HELPER]: 'c-coder-1' } }] });
  setAutoSwitch({ order: ['a', 'c'] });
  const lim = await claudeSse({ name: 'L', keys, answer: () => limitAnswer(resetS) });
  writeProfile('a', { label: 'Max', env: { ANTHROPIC_BASE_URL: lim.url, ANTHROPIC_API_KEY: keys.A } });
  try {
    const r = await ask(`${at}/via/${id}/as/a`, {});
    assert.equal(r.status, 429);
    assert.deepEqual(lim.log.map((x) => x.path), ['/v1/messages'], 'the lead got the request as Claude Code sent it, once');
    assert.equal(C.log.length, 0, 'nothing of the main thread went to C');
  } finally {
    writeProfile('a', { label: 'Max', env: { ANTHROPIC_BASE_URL: A.url, ANTHROPIC_API_KEY: keys.A } });
    setAutoSwitch({ order: [] });
    await lim.close();
  }
});

test('via-route: an unknown or malformed route id answers 404 and sends nothing on', async () => {
  clear();
  for (const id of [crypto.randomBytes(16).toString('hex'), 'nothex', '']) {
    const r = await ask(`${at}/via/${id}/as/a`, { model: HELPER, agent: 'x1' });
    assert.equal(r.status, 404, id);
    assert.equal(JSON.parse(r.text).error.message, 'not found');
  }
  assert.equal(A.log.length + B.log.length + C.log.length, 0);
});

test('via-route: a changed route file is read again', async () => {
  clear();
  const id = routeOf();
  const base = `${at}/via/${id}/as/a`;
  await ask(base, { model: HELPER, agent: 'x1' });
  assert.equal(B.log.length, 1);
  const f = path.join(box.state, 'routes', `${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ v: 1, chat: 'c1', lead: 'a', pinned: true, helpers: { provider: 'c', models: { [HELPER]: 'coder' } }, fall: [] }));
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(f, later, later);
  await ask(base, { model: HELPER, agent: 'x1' });
  assert.equal(B.log.length, 1);
  assert.deepEqual(models(C), [[HELPER, 'C', 'helper']]);
});

test('via-route: helpers never fall to a subscription, the chat\'s own sign-in neither: B\'s own answer goes back', async () => {
  clear();
  mode.B = 'limit';
  const T = await claudeSse({ name: 'T', keys, answer: () => ({ text: 'on T' }) });
  // A sign-in whose address the router could reach: only the rule keeps a helper off it.
  writeProfile('team', { label: 'Team plan', env: { ANTHROPIC_BASE_URL: T.url, CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
  try {
    const id = routeOf({ lead: 'team', helpers: { provider: 'b', models: { [HELPER]: 'coder' } }, fall: [{ provider: 'team', models: { [HELPER]: 'claude-opus-4-6' } }] });
    const h = await ask(`${at}/via/${id}/as/team`, { model: HELPER, agent: 'x1' });
    assert.equal(h.status, 429, 'the helpers\' provider\'s own answer');
    assert.equal(T.log.filter((r) => r.agent).length, 0, 'no helper request reached the sign-in');
  } finally {
    writeProfile('team', { label: 'Team plan', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
    await T.close();
  }
});

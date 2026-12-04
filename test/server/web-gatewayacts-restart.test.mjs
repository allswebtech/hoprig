// Lane r32pd item 2: Restart on TRouteAI's page cuts the current step of every session working through it. It goes at
// once while none is (with its Restarting toast), and asks first, saying how many, while one is: a session or chat
// whose provider goes through this gateway, or an Auto session that runs on such a provider now (GET /api/state).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', replace() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

let state = null;
let asked = 0;
globalThis.fetch = async (u) => {
  if (String(u) !== '/api/state') return { ok: false, status: 404, json: async () => ({}) };
  asked += 1;
  if (!state) return { ok: false, status: 500, json: async () => ({ error: 'no state' }) };
  return { ok: true, status: 200, json: async () => structuredClone(state) };
};
const { restartQuestion } = await import('../../web/gatewayacts.js');
const ctx = { g: { id: 'trouteai', title: 'TRouteAI' }, computer: 'test-pc', via: ['api', 'api-2'] };
const card = (name, status, more = {}) => ({ name: `s-${Math.random()}`, status, profile: { name }, ...more });

test('r32pd-2: Restart goes at once while no session works through the gateway', async () => {
  state = { sessions: [card('api', 'waiting'), card('claude-api', 'working'), card('auto', 'working', { autoOn: { name: 'claude-api' } })] };
  assert.equal(await restartQuestion(ctx), null);
  assert.equal(await restartQuestion({ ...ctx, via: [] }), null, 'no provider goes through it: nothing to ask');
});

test('r32pd-2: Restart asks first and says how many while sessions work through it, an Auto one counted by where it runs now', async () => {
  state = { sessions: [card('api', 'working'), card('api-2', 'working', { kind: 'chat', background: true }), card('auto', 'working', { autoOn: { name: 'api' } }), card('api', 'waiting')] };
  const q = await restartQuestion(ctx);
  assert.equal(q.title, 'Restart TRouteAI on test-pc?');
  assert.equal(q.text, '3 sessions are working through it: their current step is lost.');
  assert.equal(q.ok, 'Restart');
  state = { sessions: [card('api', 'working')] };
  assert.equal((await restartQuestion(ctx)).text, '1 session is working through it: its current step is lost.');
});

test('r32pd-2: an Auto session whose provider is not known now counts as one that may go through it, while Auto may use it', async () => {
  state = { sessions: [card('auto', 'working', { kind: 'chat' })], autoSwitch: { order: ['claude-api', 'api'] } };
  assert.equal((await restartQuestion(ctx)).text, '1 session on Auto mode is working and may go through it: its current step may be lost.');
  state = { sessions: [card('api', 'working'), card('auto', 'working')], autoSwitch: { order: ['api'] } };
  assert.equal((await restartQuestion(ctx)).text, '2 sessions are working through it (1 of them on Auto mode, which may use another provider): their current step may be lost.');
  state = { sessions: [card('auto', 'working')], autoSwitch: { order: ['claude-api'] } };
  assert.equal(await restartQuestion(ctx), null, 'Auto may not use it: nothing to ask');
});

test('r32pd-2: when the sessions cannot be read, Restart asks, and says it could not see them', async () => {
  state = null;
  assert.match((await restartQuestion(ctx)).text, /^Hoprig cannot see now whether a session is working through it/);
  assert.match((await restartQuestion({ ...ctx, via: null })).text, /^Hoprig cannot see now/, 'the providers were not read either');
});

test('r32pd-2: the press uses the question, keeps its toast either way, and the page hands it the providers of this gateway', () => {
  const src = fs.readFileSync(new URL('../../web/gatewayacts.js', import.meta.url), 'utf8');
  const restart = src.slice(src.indexOf('export async function restartIt'), src.indexOf('/** "Show what it printed first"'));
  assert.match(restart, /const q = await restartQuestion\(ctx\)/);
  assert.match(restart, /ask: q !== null/);
  assert.match(restart, /tell: true/);
  assert.match(restart, /doing: `Restarting \$\{ctx\.g\.title\}…`/);
  const page = fs.readFileSync(new URL('../../web/trouteaipage.js', import.meta.url), 'utf8');
  assert.match(page, /via: accts \? \(accts\.accounts \|\| \[\]\)\.filter\(\(a\) => a\.viaGateway && a\.viaGateway\.id === ID\)\.map\(\(a\) => a\.name\) : null/);
  assert.ok(asked > 0);
});

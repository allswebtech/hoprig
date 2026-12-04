// Lane gwupd case (d): Update stops a running gateway, like Restart, so the current step of every session working through
// it is lost. Its question says Restart's own sentence about those sessions while one works through it, and nothing more
// while none does or the gateway is not running. A stand-in fetch answers /api/state; no server runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', replace() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

let state = null;
let asked = 0;
globalThis.fetch = async (u) => {
  if (!String(u).endsWith('/api/state')) return { ok: false, status: 404, json: async () => ({}) };
  asked += 1;
  if (!state) return { ok: false, status: 500, json: async () => ({ error: 'no state' }) };
  return { ok: true, status: 200, json: async () => structuredClone(state) };
};
const { restartQuestion, updateQuestion, updateText } = await import('../../web/gatewayacts.js');
const g = { id: 'trouteai', title: 'TRouteAI', pin: '1.1.5', version: '1.1.2', copy: 'own', running: true };
const ctx = { g, computer: 'test-pc', via: ['api'] };
const card = (name, status, more = {}) => ({ name: `s-${Math.random()}`, status, profile: { name }, ...more });

test('gwupd-1d: while a session works through the running gateway, Update says Restart\'s sentence about it', async () => {
  state = { sessions: [card('api', 'working')] };
  const restart = await restartQuestion(ctx);
  assert.equal(restart.text, '1 session is working through it: its current step is lost.');
  assert.equal(await updateQuestion(ctx), `${updateText(g)} ${restart.text}`);
  state = { sessions: [card('api', 'working'), card('api', 'working')] };
  assert.equal(await updateQuestion(ctx), `${updateText(g)} 2 sessions are working through it: their current step is lost.`);
});

test('gwupd-1d: nothing more while no session works through it, or while the gateway does not run', async () => {
  state = { sessions: [card('api', 'waiting'), card('claude-api', 'working')] };
  assert.equal(await updateQuestion(ctx), updateText(g), 'none works through it');
  assert.equal(await updateQuestion({ ...ctx, via: [] }), updateText(g), 'no provider goes through it');
  state = { sessions: [card('api', 'working')] };
  const before = asked;
  assert.equal(await updateQuestion({ ...ctx, g: { ...g, running: false } }), updateText({ ...g, running: false }), 'a stopped gateway: nothing is stopped');
  assert.equal(asked, before, 'and the sessions are not asked for');
});

test('gwupd-1d: when the sessions cannot be read, Update says so as Restart does', async () => {
  state = null;
  const restart = await restartQuestion(ctx);
  assert.match(restart.text, /^Hoprig cannot see now whether a session is working through it/);
  assert.equal(await updateQuestion(ctx), `${updateText(g)} ${restart.text}`);
});

test('gwupd-1d: docs/PROVIDERS.md says it', () => {
  const doc = fs.readFileSync(new URL('../../docs/PROVIDERS.md', import.meta.url), 'utf8').replace(/\n/g, ' ');
  assert.ok(doc.includes('Update stops a gateway that runs, so while a session works through it its question says the same as Restart\'s.'));
});

test('gwupd-1d: both pages ask Update with this question', () => {
  const acts = fs.readFileSync(new URL('../../web/gatewayacts.js', import.meta.url), 'utf8');
  assert.match(acts, /export const updateIt = async \(ctx, el = null\) => addonJob\(ctx, 'update', `Update \$\{ctx\.g\.title\} on \$\{ctx\.computer\}\?`, await updateQuestion\(ctx\)/);
  const health = fs.readFileSync(new URL('../../web/health.js', import.meta.url), 'utf8');
  assert.match(health, /await updateQuestion\(/, 'Health → Gateways asks the same');
});

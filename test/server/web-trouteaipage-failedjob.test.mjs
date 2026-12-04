// PROVIDERS one-press set-up, lane r32pd item 1: a set-up whose install worked but whose later step failed (the start, the
// ready wait, the token, the key) is shown on a page opened later (a reload, another browser) in every state of the page:
// stopped, running, running but not working, running but not answering. Its sentence once, "Tried … ago." and Set up
// again, until the set-up's goal is reached (sessions use it) or a new set-up runs. The page is drawn in a stand-in
// document against the routes it reads.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', replace() {} };
globalThis.history ||= { replaceState() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

const FAILED = 'TRouteAI started but did not say ready within 60 seconds. Next step: wait a minute and press Set up again; if it repeats, read the log under Providers → TRouteAI.';
let routes = {};
globalThis.fetch = async (u) => {
  const path = String(u).split('?')[0];
  const hit = routes[path];
  if (!hit) return { ok: false, status: 404, json: async () => ({ error: 'not here' }) };
  return { ok: true, status: 200, json: async () => structuredClone(hit) };
};
const { trouteaiPage } = await import('../../web/trouteaipage.js');

const job = (result) => ({ running: false, lines: ['Starting TRouteAI…', 'Waiting until TRouteAI is ready…'], next: 2, result, endedAt: Date.now() - 120_000 });
const gwRow = (g) => ({ id: 'trouteai', title: 'TRouteAI', installed: true, running: false, port: 8823, version: '1.1.2', service: { kind: 'none', made: false }, ...g });

async function draw({ g, used = false, answers = true, result = { ok: false, error: FAILED } }) {
  routes = {
    '/api/gatewayhost': { computer: 'test-pc', signedIn: [], gateways: [gwRow(g)] },
    '/api/gateways/all': { computers: [{ gateways: [{ id: 'trouteai', version: '1.1.2', running: answers, ...(used ? { usedAs: { name: 'trouteai', label: 'TRouteAI' } } : {}) }] }] },
    '/api/accounts': { accounts: [] },
    '/api/gatewayhost/trouteai/setup/job': job(result),
    '/api/gatewayhost/trouteai/log': { lines: [] },
  };
  let body;
  const stop = trouteaiPage({ frame: (o) => { body = o.body[0]; } });
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 5));
  stop();
  return texts(body).join(' ');
}
const count = (t, s) => t.split(s).length - 1;

for (const [state, g, more] of [
  ['installed and stopped', { running: false }, {}],
  ['installed and running, not used yet', { running: true, works: true }, {}],
  ['running but not working', { running: true, works: false, worksWhy: 'TRouteAI runs, but it does not say it is ready (its health check: HTTP 404).', mend: 'restart' }, {}],
  ['running but not answering', { running: true, works: true }, { answers: false }],
]) {
  test(`r32pd-1: a failed set-up after a working install shows on a page opened later: ${state}`, async () => {
    const t = await draw({ g, ...more });
    assert.equal(count(t, FAILED), 1, `the failure's sentence, once: ${t}`);
    assert.match(t, /Tried \d+ min ago\./);
    assert.match(t, /Set up again/);
  });
}

test('r32pd-1: once sessions use it, an older failed set-up is not shown; a set-up that worked shows nothing', async () => {
  assert.doesNotMatch(await draw({ g: { running: true, works: true }, used: true }), /did not say ready|Tried /);
  const ok = await draw({ g: { running: false }, result: { ok: true, error: null } });
  assert.doesNotMatch(ok, /Tried |Set up again/);
});

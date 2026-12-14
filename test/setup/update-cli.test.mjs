// `hoprig update [item] [--now] [--check] [--last]`: with a dashboard running, the plan goes to its updater (the routes
// only this user's key opens, src/server/server.mjs localRoutes) and the command follows its log, also through the
// dashboard's restart; --now asks once, in a terminal only, when it cuts working turns; --last reads the kept log.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
const { selfUpdate, jobFile } = await import('../../src/setup/selfupdate.mjs');

/** A dashboard's updater as the command reaches it: preview, run, log (with a restart in the middle), cancel. */
function dashboardStandIn({ cuts = null, lines = [], restartAfter = 1, joined = false } = {}) {
  const calls = [];
  let polls = 0;
  const call = async (method, p, body) => {
    calls.push([method, p.replace(/\?.*$/, ''), body]);
    if (p === '/api/local/updates/preview') return { ids: ['trouteai', 'hoprig'], skipped: [{ id: 'codex', title: 'Codex', why: 'not used on this computer' }], items: [{ id: 'trouteai', title: 'TRouteAI', from: '1.1.13', to: '1.2.0' }, { id: 'hoprig', title: 'Hoprig', from: '0.4.27', to: '0.4.28' }], cuts, unknown: [] };
    if (p === '/api/local/updates/run') return { started: true, ids: ['trouteai', 'hoprig'], skipped: [], ...(joined ? { joined: true } : {}) };
    if (p.startsWith('/api/local/updates/log')) {
      polls += 1;
      const from = Number(new URL(`http://x${p}`).searchParams.get('from'));
      if (polls === restartAfter + 1) throw Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' });
      const upto = polls <= restartAfter ? 2 : lines.length;
      return { running: polls <= restartAfter + 1, runId: 'r1', lines: lines.slice(from, upto), next: upto, results: { trouteai: { ok: true }, hoprig: { ok: true } } };
    }
    return {};
  };
  return { local: { call }, calls };
}

const LINES = ['--- 1/2 TRouteAI ---', 'TRouteAI 1.2.0: ready beside the old one', '--- 2/2 Hoprig ---', 'Hoprig 0.4.28: ready beside the old one · the dashboard restarts now', 'Hoprig 0.4.28: the dashboard restarted and runs 0.4.28 ✓'];

test('with a dashboard: the plan goes to its updater and the command follows its log through the restart', async () => {
  const d = dashboardStandIn({ lines: LINES });
  let out = '';
  const code = await selfUpdate([], { write: (t) => { out += t; }, local: d.local, sleep: async () => {} });
  assert.equal(code, 0, out);
  assert.deepEqual(d.calls.filter(([m]) => m === 'POST').map(([, p, b]) => [p, b]), [['/api/local/updates/preview', { id: 'all', now: false }], ['/api/local/updates/run', { id: 'all', now: false }]]);
  assert.match(out, /^ {2}left out: Codex: not used on this computer\nTRouteAI 1\.1\.13 → 1\.2\.0 · Hoprig 0\.4\.27 → 0\.4\.28\n/);
  for (const l of LINES) assert.ok(out.includes(`${l}\n`), l);
  assert.equal(out.split('\n').filter((l) => l === LINES[0]).length, 1, 'no line twice');
  assert.match(out, /\(the dashboard does not answer for now, as when it restarts; this waits for it\)/);
  assert.match(out, /Everything is up to date\.\n$/);
});

test('--now asks once, only in a terminal, when it cuts working turns; without a terminal it changes nothing', async () => {
  const cuts = 'This cuts 2 working turns; Hoprig carries them on.';
  let d = dashboardStandIn({ cuts, lines: LINES });
  let out = '';
  assert.equal(await selfUpdate(['--now'], { write: (t) => { out += t; }, local: d.local, tty: false, sleep: async () => {} }), 1);
  assert.match(out, /This cuts 2 working turns; Hoprig carries them on\. Nothing was changed: run it in a terminal to answer/);
  assert.equal(d.calls.some(([, p]) => p === '/api/local/updates/run'), false);
  for (const yes of [false, true]) {
    d = dashboardStandIn({ cuts, lines: LINES });
    const asked = [];
    out = '';
    const code = await selfUpdate(['--now'], { write: (t) => { out += t; }, local: d.local, tty: true, ask: async (q) => (asked.push(q), yes), sleep: async () => {} });
    assert.deepEqual(asked, [cuts]);
    assert.equal(code, yes ? 0 : 1);
    assert.deepEqual(d.calls.filter(([, p]) => p === '/api/local/updates/run').map(([, , b]) => b), yes ? [{ id: 'all', now: true }] : []);
  }
  // Nothing working: --now asks nothing.
  d = dashboardStandIn({ lines: LINES });
  assert.equal(await selfUpdate(['hoprig', '--now'], { write: () => {}, local: d.local, tty: true, ask: async () => assert.fail('nothing to ask'), sleep: async () => {} }), 0);
});

test('--now while an update of the same items waits for a quiet moment: after the same question, that update goes now and is followed', async () => {
  const cuts = 'This cuts 1 working turn; Hoprig carries it on.';
  const d = dashboardStandIn({ cuts, lines: LINES, joined: true });
  const asked = [];
  let out = '';
  const code = await selfUpdate(['--now'], { write: (t) => { out += t; }, local: d.local, tty: true, ask: async (q) => (asked.push(q), true), sleep: async () => {} });
  assert.equal(code, 0, out);
  assert.deepEqual(asked, [cuts], 'the same one question');
  assert.match(out, /The update that waited for a quiet moment goes now\.\n/);
  for (const l of LINES) assert.ok(out.includes(`${l}\n`), l);
});

test('--last shows the log of the last run from the kept job, with no dashboard asked', async () => {
  let out = '';
  assert.equal(await selfUpdate(['--last'], { write: (t) => { out += t; }, local: null }), 1);
  assert.match(out, /No update has run on this computer yet/);
  const f = jobFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ runId: 'r2', at: Date.UTC(2026, 11, 10, 9, 30), running: false, ids: ['trouteai'], lines: ['--- TRouteAI ---', 'TRouteAI 1.2.0 did not become ready in 60 s. 1.1.13 and its database are back and ready.'], results: { trouteai: { ok: false } } }));
  out = '';
  assert.equal(await selfUpdate(['--last'], { write: (t) => { out += t; }, local: { call: async () => assert.fail('the dashboard is not asked') } }), 1);
  assert.match(out, /^The last update \(2026-12-10 09:30 UTC\):\n {2}--- TRouteAI ---\n {2}TRouteAI 1\.2\.0 did not become ready/);
});

test('the dashboard answers the update routes only to this user\'s key, from this computer', { timeout: 60_000 }, async (t) => {
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  const { runningKey } = await import('../../src/server/dashboardfile.mjs');
  const { fakeItem } = await import('../automation/helpers.mjs');
  saveConfig({ server: { backend: 'pty', passwordHash: await hashPassword('first-password') }, updates: { mode: 'manual', notify: false } });
  const backend = { kind: 'pty', capabilities: { persistent: false }, list: async () => [], capture: async () => '' };
  const item = fakeItem('claude', { title: 'Claude Code', info: { installed: '2.1.0', latest: '2.2.0', updateAvailable: true, canUpdate: true } });
  const app = createServer({ backend, watch: false, automation: { updateItems: [item] }, serverFacts: { publicIps: [], dmi: {}, localDisplay: false } });
  const { port } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const key = runningKey();
  const base = `http://127.0.0.1:${port}`;
  const ask = (p, { body, headers = { 'x-hoprig-local-key': key } } = {}) => fetch(`${base}${p}`, { method: body ? 'POST' : 'GET', headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  for (const headers of [{}, { 'x-hoprig-local-key': 'x'.repeat(key.length) }, { 'x-hoprig-local-key': key, 'x-forwarded-for': '203.0.113.9' }]) {
    const r = await ask('/api/local/updates/run', { body: { id: 'all' }, headers });
    // Refused as a cross-site request (no page Origin) or as not found: either way nothing is told and nothing runs.
    assert.ok([403, 404].includes(r.status), `${r.status} ${JSON.stringify(Object.keys(headers))}`);
    assert.equal((await ask('/api/local/updates/log?from=0', { headers })).status, 404);
  }
  assert.equal(item.calls.update, 0, 'nothing ran without the key');
  // The dashboard looked before (a page, the automatic rule): the command's preview asks again, not that look.
  await (await ask('/api/local/updates/log?from=0')).json();
  const looked = item.calls.info;
  const pv = await (await ask('/api/local/updates/preview', { body: { id: 'all' } })).json();
  assert.deepEqual(pv.ids, ['claude']);
  await (await ask('/api/local/updates/preview', { body: { id: 'all' } })).json();
  assert.equal(item.calls.fresh, 2, 'each preview of the command looked afresh');
  assert.ok(item.calls.info >= looked + 2);
  const r = await (await ask('/api/local/updates/run', { body: { id: 'all', now: false } })).json();
  assert.equal(r.started, true);
  let l;
  for (let i = 0; i < 200; i++) {
    l = await (await ask('/api/local/updates/log?from=0')).json();
    if (!l.running) break;
    await new Promise((res) => setTimeout(res, 10));
  }
  assert.deepEqual([l.running, l.results.claude.ok, item.calls.update], [false, true, 1]);
  assert.equal((await ask('/api/local/updates/run', { body: { id: 'all', bogus: 1 } })).status, 400);
  assert.equal((await ask('/api/local/nothing')).status, 404);
});

// Health's Fix and "Do not wait" (src/server/doctorroutes.mjs): POST /api/doctor/fix { ids, confirm } runs only the
// by-itself and asks-once fixes this computer's own look asks for, from the owner's own page only (Tia is refused, also
// with a card), with confirm naming this computer; a fix that restarts the dashboard is held until the answer is sent.
// POST /api/doctor/update-now says what it cuts first and only goes with go. Stand-ins only: nothing real runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { doctorFeature } from '../../src/server/doctorroutes.mjs';

// A state folder of its own: the other doctor test files write and remove the same note side by side.
process.env.HOPRIG_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'doctorroutes-'));
test.after(() => fs.rmSync(process.env.HOPRIG_STATE_DIR, { recursive: true, force: true }));
import { withRepairs } from '../../src/setup/fixes.mjs';

const NAME = 'test-pc';
const checks = () => withRepairs([
  { id: 'dir-config', group: 'This computer', label: 'Settings folder', status: 'warn', detail: 'others can read it' },
  { id: 'service-files', group: 'Dashboard', label: 'Background service', status: 'warn', detail: 'its files differ from this version', fix: 'hoprig service install' },
  { id: 'ownendpoint', group: 'Claude Code and providers', label: 'Its own address', status: 'warn', detail: 'ANTHROPIC_BASE_URL is set in its settings', fix: 'Providers' },
  { id: 'clock', group: 'This computer', label: 'Clock', status: 'warn', detail: 'not in sync', fix: 'sudo timedatectl set-ntp true' },
  { id: 'node', group: 'This computer', label: 'Node.js', status: 'ok', detail: '24.13.1' },
]);

function rig({ caller = 'page', quiet = true, restart = { ok: true, restarting: true } } = {}) {
  const ran = [];
  const calls = { service: [], hop: [], restart: 0, logged: [] };
  const ops = {
    tty: false,
    hop: async (args) => (calls.hop.push(args), { ok: true }),
    service: async (sub) => (calls.service.push(sub), 0),
    serviceRuns: async () => true,
    inside: async () => true, // the route must not ask: it is the dashboard itself
    quiet: async () => (quiet ? { quiet: true, why: '' } : { quiet: false, why: '1 chat is working' }),
    sleep: async () => {},
    run: async () => ({ ok: true }),
    gateway: { repair: async () => ({ ok: true }), quiet: async () => ({ quiet: true }) },
  };
  const f = doctorFeature({ caller: () => caller, readJson: async (req) => req.body }, {
    name: () => NAME, tick: false, tokenId: () => null, sys: { platform: 'linux', env: {} }, platform: 'linux',
    look: async () => checks(), ops,
    restart: async () => (calls.restart++, restart),
    log: { add: (e) => calls.logged.push(e) },
    runFixes: async (ids, o) => {
      ran.push({ ids, yes: o.yes });
      // The real runner's work on the held ops: a restart kind asks for the restart through ops.service.
      for (const id of ids) if (id === 'service-files') await o.ops.service('restart');
      return ids.map((id) => ({ id, ok: true, said: 'done' }));
    },
  });
  const route = (path) => f.routes.find(([, re]) => re.test(path))[2];
  return { f, ran, calls, fix: (body, headers = {}) => route('/api/doctor/fix')({ body, headers }), now: (body, headers = {}) => route('/api/doctor/update-now')({ body, headers }) };
}

const refused = async (p, status, re) => {
  await assert.rejects(p, (e) => e.status === status && re.test(e.message));
};

test('Tia is refused, also with a confirmed card, and so is a token that is no hub of the owner', async () => {
  await refused(rig().fix({ ids: ['dirs-private'], confirm: NAME }, { authorization: 'Bearer tia_abc' }), 403, /own page|Tia|sheet/i);
  await refused(rig({ caller: 'self' }).fix({ ids: ['dirs-private'], confirm: NAME }), 403, /./);
  await refused(rig({ caller: 'computer' }).fix({ ids: ['dirs-private'], confirm: NAME }), 403, /own page/);
  await refused(rig({ caller: 'self' }).now({ confirm: NAME }), 403, /./);
});

test('confirm must be this computer; ids must be fix ids; nothing else may be sent', async () => {
  const r = rig();
  await refused(r.fix({ ids: ['dirs-private'] }), 400, /test-pc/);
  await refused(r.fix({ ids: ['dirs-private'], confirm: 'other-pc' }), 400, /test-pc/);
  await refused(r.fix({ ids: [], confirm: NAME }), 400, /ids/);
  await refused(r.fix({ ids: ['rm -rf /'], confirm: NAME }), 400, /ids/);
  await refused(r.fix({ ids: ['dirs-private'], confirm: NAME, yes: true }), 400, /unknown key "yes"/);
  assert.equal(r.ran.length, 0, 'nothing ran');
});

test('only by-itself and asks-once fixes of its own look run; only you and unknown ids are left and said so', async () => {
  const r = rig();
  const out = await r.fix({ ids: ['dirs-private', 'ownendpoint', 'clock', 'gateway-restart:nope'], confirm: NAME });
  assert.deepEqual(r.ran, [{ ids: ['dirs-private', 'ownendpoint'], yes: ['ownendpoint'] }], 'the asks-once fix named is the yes; the owner line and the unknown id never run');
  const by = Object.fromEntries(out.results.map((x) => [x.id, x]));
  assert.equal(by['dirs-private'].ok, true);
  assert.equal(by['dirs-private'].label, 'Settings folder');
  assert.equal(by.clock.skipped, true);
  assert.equal(by['gateway-restart:nope'].skipped, true);
  assert.equal(out.restarting, false);
  assert.deepEqual(r.calls.logged.map((e) => e.did), ['fixed Settings folder (Health → Fix)', 'fixed Its own address (Health → Fix)'], 'one Activity line per fix that ran');
});

test('a fix that restarts the dashboard is held: no restart inside the request, the restart helper once after', async () => {
  const r = rig();
  const out = await r.fix({ ids: ['service-files'], confirm: NAME });
  assert.deepEqual(r.calls.service, [], 'the real service manager was never asked to restart');
  assert.equal(r.calls.restart, 1, 'the dashboard\'s own restart, once');
  assert.equal(out.restarting, true);
  const no = rig({ restart: { ok: false, why: 'This dashboard is not running as a background service.' } });
  const said = await no.fix({ ids: ['service-files'], confirm: NAME });
  assert.equal(said.restarting, false);
  assert.match(said.results.find((x) => x.id === 'dashboard-restart').said, /not running as a background service/);
});

test('one fix run at a time', async () => {
  let release;
  const gate = new Promise((res) => (release = res));
  // A second press while the first runs is refused.
  const slow = doctorFeature({ caller: () => 'page', readJson: async (req) => req.body }, { name: () => NAME, tick: false, tokenId: () => null, sys: { platform: 'linux', env: {} }, look: async () => (await gate, checks()), runFixes: async (ids) => ids.map((id) => ({ id, ok: true })), log: { add() {} } });
  const fix = slow.routes.find(([, re]) => re.test('/api/doctor/fix'))[2];
  const first = fix({ body: { ids: ['dirs-private'], confirm: NAME }, headers: {} });
  await refused(fix({ body: { ids: ['dirs-private'], confirm: NAME }, headers: {} }), 409, /runs already/);
  release();
  assert.equal((await first).results[0].ok, true);
});

test('Do not wait: without go it only says what it cuts; with go the waiting update stops and starts again without waiting', async () => {
  const seen = [];
  let running = true;
  const updater = {
    log: () => ({ running, waiting: running ? '1 chat is working' : null }),
    preview: async (which, o) => (seen.push(['preview', which, o.now]), { ids: ['trouteai'], items: [{ id: 'trouteai', title: 'TRouteAI', from: '1.1.11', to: '1.1.12' }], cuts: 'This cuts 1 working turn; Hoprig carries it on.' }),
    cancel: () => (seen.push(['cancel']), (running = false), { cancelled: true }),
    start: async (which, o) => (seen.push(['start', which, o.now]), { started: true, ids: ['trouteai'], skipped: [] }),
  };
  const f = doctorFeature({ caller: () => 'page', readJson: async (req) => req.body }, { name: () => NAME, tick: false, tokenId: () => null, updater: () => updater, log: { add() {} } });
  const now = f.routes.find(([, re]) => re.test('/api/doctor/update-now'))[2];
  const look = await now({ body: { confirm: NAME }, headers: {} });
  assert.equal(look.cuts, 'This cuts 1 working turn; Hoprig carries it on.');
  assert.equal(look.waiting, '1 chat is working');
  assert.deepEqual(seen, [['preview', 'all', true]], 'nothing started, nothing stopped');
  await refused(now({ body: { confirm: 'other-pc', go: true }, headers: {} }), 400, /test-pc/);
  const went = await now({ body: { confirm: NAME, go: true }, headers: {} });
  assert.equal(went.started, true);
  assert.deepEqual(seen.slice(1), [['cancel'], ['start', 'all', true]]);
});

test('the feature looks by itself only when it ticks, and its look keeps the note for Needs you', async () => {
  const { readDoctorNote, noteFile } = await import('../../src/machines/doctornote.mjs');
  fs.rmSync(noteFile(), { force: true });
  // The fixes by itself after the look: test/server/doctor-byitself.test.mjs (here they are off).
  const f = doctorFeature({ caller: () => 'page', readJson: async () => ({}) }, { name: () => NAME, tick: false, look: async () => checks(), log: { add() {} }, fixesOn: async () => false });
  f.start();
  f.close();
  assert.equal(readDoctorNote(), null, 'no look without its tick');
  await f.look();
  const n = readDoctorNote();
  assert.deepEqual(n.ask, ['Its own address']);
  assert.deepEqual(n.owner, ['Clock']);
});

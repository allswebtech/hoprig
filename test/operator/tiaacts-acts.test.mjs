// Tia's acts by herself as a person reads them (walk of 2 Dec 2026): the provider by its name on the page, the
// continue sentence after her move, and a decision cut by a restart of the dashboard. Made-up sources, stand-in acts
// and a stand-in model: nothing here moves, types into or calls anything real.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { NOW, ago, session } from './fixtures/cases.mjs';

const box = sandbox('operator-tiaacts');
test.after(() => box.cleanup());

const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { operatorFeature } = await import('../../src/operator/feature.mjs');
const { cutHolds } = await import('../../src/operator/decide-store.mjs');
const { SpendLedger, heldList, spendFile } = await import('../../src/assistant/spend.mjs');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const projects = path.join(box.workspace, 'projects');
fs.mkdirSync(path.join(projects, 'shop'), { recursive: true });
const opDir = path.join(box.state, 'operator');
const lines = () => {
  try {
    return fs.readFileSync(path.join(opDir, 'timeline.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const MIN = 60_000;

/** A fresh state folder, the given settings, a made-up world, providers with labels, stand-in acts. */
function rig({ rules = { limit: true }, decide = null, world: w = {}, turn = null, nudge = null, keep = false, assistant = {} } = {}) {
  if (!keep) fs.rmSync(opDir, { recursive: true, force: true });
  saveConfig({ projectsDir: projects, assistant: { enabled: true, ...assistant }, operator: { mends: false, acts: true, rules, ...(decide ? { decide } : {}) } });
  const world = { sessions: [], gateways: [], live: null, leftovers: [], ...w };
  const calls = [];
  const clock = { t: NOW };
  const accounts = { profiles: [{ name: 'plana', label: 'Plan A', kind: 'subscription' }, { name: 'planb', label: 'Plan B', kind: 'subscription' }], autoSwitch: { enabled: false, prompt: 'Continue from where you stopped.' } };
  const ticker = { fn: null };
  const ctx = { HttpError, caller: () => 'page', readJson: async (req) => req.body ?? {}, config: () => loadConfig(), saveConfig, state: async () => ({}), onTick: (fn) => { ticker.fn = fn; return () => {}; } };
  const f = operatorFeature(ctx, {
    sources: { sessions: () => world.sessions, gateways: () => world.gateways, live: () => world.live, leftovers: () => world.leftovers },
    now: () => clock.t,
    cacheMs: 0,
    accounts: async () => accounts,
    ...(turn ? { turn } : {}),
    session: {
      move: async (name, to) => {
        calls.push(['move', name, to]);
        // The terminal starts again on the new provider: a moment later its coding tool waits for input.
        world.sessions = world.sessions.map((s) => (s.name === name ? { ...s, provider: to, providerLabel: to === 'planb' ? 'Plan B' : 'Plan A', limit: null, state: 'working', nextProvider: s.provider } : s));
      },
      stop: async (name) => calls.push(['stop', name]),
      nudge: async (name, text) => {
        calls.push(['type', name, text]);
        if (nudge) await nudge(name, text);
      },
    },
  });
  const route = (method, p) => f.routes.find(([m, re]) => m === method && re.test(p))[2];
  const call = (method, p, body, who = 'page') => {
    ctx.caller = () => who;
    return route(method, p)({ url: p, body, socket: {} });
  };
  const tick = async () => {
    await ticker.fn();
    await f.deciding?.();
  };
  return { f, world, calls, clock, accounts, call, tick, ctx, raw: () => ticker.fn() };
}
// A limit Claude Code reported itself, on Plan A, with Plan B next in the order.
const limited = (over = {}) => session({ name: 'shop', provider: 'plana', providerLabel: 'Plan A', nextProvider: 'planb', nextProviderLabel: 'Plan B', folder: path.join(projects, 'shop'), state: 'waiting', limit: { at: ago(1), text: 'Usage limit reached', source: 'hook' }, ...over });

test('TIAACTS-4: the line of the limit rule\'s move names the provider as the page does (Plan B), the record keeps its file name', async () => {
  const r = rig({ world: { sessions: [limited()] } });
  assert.deepEqual(await r.f.reflex.round(), { acted: 1 });
  const l = lines().find((x) => x.act === 'switch');
  assert.equal(l.result, 'moved to Plan B');
  const rec = JSON.parse(fs.readFileSync(path.join(opDir, 'reflexes.json'), 'utf8'));
  assert.deepEqual(rec.acts.at(-1).move, { session: 'shop', from: 'plana', to: 'planb' }, 'the record keeps the file names');
  // His Undo, once Plan A is free: the line and the answer name Plan A.
  const u = await r.call('POST', '/api/operator/undo', { id: l.undo });
  assert.equal(u.said, 'session shop: moved back to Plan A');
  assert.equal(lines().at(-1).result, 'Undo: moved back to Plan A');
});

test('TIAACTS-5: Undo refused while the old provider is at its limit says it in one sentence, by the provider\'s name, with a full stop', async () => {
  const r = rig({ world: { sessions: [limited()] } });
  await r.f.reflex.round();
  const l = lines().find((x) => x.act === 'switch');
  r.accounts.profiles[0].limited = { until: NOW + 109 * MIN };
  await assert.rejects(r.call('POST', '/api/operator/undo', { id: l.undo }), (e) => e.status === 409 && e.message === 'Plan A is still at its limit for about 1 h 49 min: Undo can move the session back after that.');
  r.accounts.profiles[0].limited = { until: null };
  await assert.rejects(r.call('POST', '/api/operator/undo', { id: l.undo }), (e) => e.status === 409 && e.message === 'Plan A is still at its limit: Undo can move the session back once it is free again.');
  // Moved since: the provider it is on now, by its name.
  r.accounts.profiles[0].limited = null;
  r.world.sessions = r.world.sessions.map((s) => ({ ...s, provider: 'plana', providerLabel: 'Plan A' }));
  await assert.rejects(r.call('POST', '/api/operator/undo', { id: l.undo }), (e) => e.status === 409 && e.message === 'Session shop is no longer on Plan B: it was moved since, so Undo would not put it back.');
  r.world.sessions = [];
  await assert.rejects(r.call('POST', '/api/operator/undo', { id: l.undo }), (e) => e.status === 409 && e.message === 'Session shop ended: there is nothing to move back.');
});

test('TIAACTS-2: after the limit rule moved a session, the continue sentence is typed once it waits on the new provider, and one line says so', async () => {
  const r = rig({ world: { sessions: [limited()] } });
  await r.f.reflex.round();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb']]);
  // Still starting on Plan B: nothing is typed yet.
  await r.tick();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb']]);
  // The coding tool waits for input on Plan B: the sentence of Auto mode, once.
  r.world.sessions = r.world.sessions.map((s) => ({ ...s, state: 'waiting' }));
  r.clock.t += 10_000;
  await r.tick();
  await r.tick();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb'], ['type', 'shop', 'Continue from where you stopped.']]);
  const l = lines().at(-1);
  assert.equal(l.by, 'limit');
  assert.equal(l.ok, true);
  assert.equal(l.subject, 'session shop');
  assert.equal(l.result, 'typed "Continue from where you stopped." on Plan B, so the work goes on');
});

test('TIAACTS-2: a session that never waits on the new provider within 3 min, or that cannot be typed into, gets one line: it waits for you to type continue', async () => {
  const r = rig({ world: { sessions: [limited()] } });
  await r.f.reflex.round();
  r.clock.t += 3 * MIN + 1000;
  await r.tick();
  await r.tick();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb']], 'nothing typed');
  const said = lines().filter((x) => x.act === 'continue');
  assert.equal(said.length, 1);
  assert.equal(said[0].ok, false);
  assert.equal(said[0].result, 'moved to Plan B, but nothing could be typed there: it waits for you to type continue');
  // Typing refused (the coding tool is not in front): the same line, once.
  const t = rig({ world: { sessions: [limited()] }, nudge: async () => { throw new Error('the coding tool is not in front'); } });
  await t.f.reflex.round();
  t.world.sessions = t.world.sessions.map((s) => ({ ...s, state: 'waiting' }));
  await t.tick();
  await t.tick();
  assert.deepEqual(lines().filter((x) => x.act === 'continue').map((x) => x.result), ['moved to Plan B, but nothing could be typed there: it waits for you to type continue']);
});

test('TIAACTS-2: after a move onto a provider billed by use nothing is typed (a turn there costs money): one line says it waits for you', async () => {
  const r = rig({ world: { sessions: [limited()] } });
  r.accounts.profiles[1] = { name: 'planb', label: 'Plan B', kind: 'api', paid: true };
  saveConfig({ assistant: { ...loadConfig().assistant, level: 'handsoff', dailyCapUsd: 5, accounts: ['plana', 'planb'] } });
  await r.f.reflex.round();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb']]);
  r.world.sessions = r.world.sessions.map((s) => ({ ...s, state: 'waiting' }));
  await r.tick();
  await r.tick();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb']], 'nothing typed');
  assert.deepEqual(lines().filter((x) => x.act === 'continue').map((x) => x.result), ['moved to Plan B, which is billed by use, so Tia types nothing there: it waits for you to type continue']);
  assert.equal(lines().find((x) => x.act === 'continue').refused, true, 'the page says the rule did not act, not that it failed');
});

test('TIAACTS-2: his own tap on Continue on the next provider is the move of the provider menu: nothing is typed for him', async () => {
  const r = rig({ rules: {}, world: { sessions: [limited()] } });
  const it = (await r.call('GET', '/api/operator/attention')).items.find((x) => x.kind === 'limit');
  await r.call('POST', '/api/operator/act', { item: it.id, act: 'switch', seen: it.rev });
  r.world.sessions = r.world.sessions.map((s) => ({ ...s, state: 'waiting' }));
  await r.tick();
  assert.deepEqual(r.calls, [['move', 'shop', 'planb']]);
});

// A decision call that never comes back while the dashboard runs; the next start of the dashboard is a new feature on
// the same state folder (the old one is left as a stopped process leaves it: its call open, its locks in place).
const hanging = () => {
  const calls = [];
  return { calls, turn: (a) => { calls.push(a); return new Promise(() => {}); } };
};
const answering = (text = 'switch-provider\nThe next provider can go on now.') => {
  const calls = [];
  return { calls, turn: async (a) => { calls.push(a); return { ok: true, text, tokens: 900, usd: 0 }; } };
};
const until = async (ok) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((z) => setTimeout(z, 5));
  assert.ok(ok(), 'it came');
};
const decisions = () => JSON.parse(fs.readFileSync(path.join(opDir, 'decisions.json'), 'utf8'));
// A stopped dashboard leaves its files naming its process, which no longer runs. The old dashboard here is this test's
// own process, so its number in them is swapped for one that does not run.
const gonePid = () => {
  for (let p = 4_000_000; ; p--) {
    try {
      process.kill(p, 0);
    } catch (e) {
      if (e.code === 'ESRCH') return p;
    }
  }
};
function stopped() {
  const pid = gonePid();
  const flight = path.join(opDir, 'decide-flight.json');
  const f = JSON.parse(fs.readFileSync(flight, 'utf8'));
  for (const e of Object.values(f)) e.pid = pid;
  fs.writeFileSync(flight, JSON.stringify(f));
  fs.writeFileSync(path.join(opDir, 'decide.lock'), `${pid}\n`);
}

test('TIAACTS-13: a decision cut by a restart of the dashboard is in her record, one line says so, and she decides it again', async () => {
  const a = hanging();
  const r = rig({ rules: {}, decide: { on: true }, world: { sessions: [limited()] }, turn: a.turn });
  await r.raw();
  await r.f.deciding?.();
  r.clock.t += 6000;
  await r.raw();
  await until(() => a.calls.length === 1);
  stopped();
  // The dashboard stops here and starts again: the same world, the same state folder.
  const b = answering();
  const r2 = rig({ rules: {}, decide: { on: true }, world: { sessions: r.world.sessions }, turn: b.turn, keep: true });
  r2.clock.t = r.clock.t + 2000;
  await r2.tick();
  const cut = lines().filter((l) => l.by === 'decide' && l.cutOff);
  assert.equal(cut.length, 1);
  assert.equal(cut[0].subject, 'session shop');
  assert.equal(cut[0].result, 'nothing was done: it is yours for now');
  const c = decisions().calls;
  assert.equal(c.length, 1, 'the cut call counts today');
  assert.equal(c[0].cut, true);
  assert.equal(c[0].pick, 'ask_owner');
  // Decided again once its rev held, with no second line about the cut.
  r2.clock.t += 6000;
  await r2.tick();
  await r2.tick();
  assert.equal(b.calls.length, 1, 'one new call');
  assert.deepEqual(r2.calls, [['move', 'shop', 'planb']]);
  assert.equal(decisions().calls.length, 2);
  assert.equal(lines().filter((l) => l.by === 'decide' && l.cutOff).length, 1);
});

test('TIAACTS-13: the hold of a paid decision cut by a restart says so, stays counted for the day, and spend can tell it by its id', async () => {
  fs.rmSync(spendFile(), { force: true });
  const a = hanging();
  const paid = { assistant: { level: 'handsoff', dailyCapUsd: 5, accounts: ['keyk'] } };
  const r = rig({ rules: {}, decide: { on: true }, world: { sessions: [limited()] }, turn: a.turn, ...paid });
  r.accounts.profiles.push({ name: 'keyk', label: 'Key K', kind: 'api' });
  await r.raw();
  await r.f.deciding?.();
  r.clock.t += 6000;
  await r.raw();
  await until(() => a.calls.length === 1);
  stopped();
  const hold = fs.readFileSync(spendFile(), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.kind === 'hold');
  assert.match(hold.id, /^decide-[0-9a-f]{8}$/, 'a decision hold says its kind by its id');
  const r2 = rig({ rules: {}, decide: { on: true }, world: { sessions: r.world.sessions }, turn: hanging().turn, keep: true, ...paid });
  r2.accounts.profiles.push({ name: 'keyk', label: 'Key K', kind: 'api' });
  r2.clock.t = r.clock.t + 2000;
  await r2.raw();
  await until(() => lines().some((l) => l.by === 'decide' && l.cutOff));
  assert.equal(lines().find((l) => l.by === 'decide' && l.cutOff).result, 'nothing was done: it is yours for now. The $0.50 held for the call stays counted today, as it may have spent');
  assert.deepEqual([...cutHolds(r2.clock.t)], [hold.id]);
  // Where the hold is shown (Settings → Tia, the words of the daily limit): a decision a restart cut, not one still open.
  const kinds = new Map();
  const shown = new SpendLedger({ file: spendFile(), now: () => r2.clock.t }).detail(null, kinds);
  assert.equal(heldList(kinds, shown.unmeasured), "one decision of Tia's cut by a restart of the dashboard");
  const after =fs.readFileSync(spendFile(), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(after.filter((e) => e.kind === 'spent' && e.hold === hold.id).length, 0, 'never settled as spent: it may have cost');
});

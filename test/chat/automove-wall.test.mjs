// R1 in the chat (design E with the chat side of design G): at a reply's end a chat whose provider is near its wall
// moves on by itself, through the one place that decides (src/chat/automove.mjs moveDue, kind 'on', why 'wall'), never
// at a look or in the middle of a turn, never during another move (one move at a time), never onto a provider the swing
// guard holds, never after the person's own Stop. E8 before such a move: the tool's own /compact on the old provider,
// its end waited for with a bound; when it fails, or the provider is out already, the move goes on without it and says
// so. Labels: Max, Max 2.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TaskTable } from '../../src/chat/tasks.mjs';

const CONV = 'c0ffee00-0000-4000-8000-0000000000b2';
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token, built so that no source line looks like a key
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', auto: 'Auto' }[n] || n);
const words = (c) => c.pushed.filter((e) => e.kind === 'notice').map((e) => e.text);
const WALL = 'Max had 3% of its 5-hour limit left';

async function setup(t) {
  const box = sandbox('autowall');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const R = await import('../../src/routerstate.mjs');
  writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
  writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order' });
  const used = (name, pct) => R.saveProfileUsage(name, { at: Date.now(), fiveHour: { pct, resetsAt: Date.now() + 2 * 3600_000 } });
  used('sub', 97);
  used('sub2', 20);
  return { A, M, R };
}

function table(...list) {
  const tt = new TaskTable();
  tt.running(list.filter((w) => w.status === 'running').map((w) => w.taskId));
  for (const w of list) tt.apply({ kind: 'task', background: true, ...w });
  return tt;
}

/** A chat at its reply's end (no turn runs), its process running as `as` (Auto) or on provider `as`. */
function chat(as, { auto = true, tasks = table(), ...extra } = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile: auto ? 'auto' : as, engine: { id: 'claude' }, conversationId: CONV, autoAs: auto ? as : null, session: {}, turn: null, tasks,
    queue: { items: [], get length() { return this.items.length; } }, pending: new Map(), held: new Map(), lastEnd: 'ok', limit: null, limits: {},
    usage: { contextUsed: 20_000, contextWindow: 200_000 },
    pushed: [], stops: 0, busy() { return !!this.turn || this.tasks.busy(); },
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; this.session = null; this.autoAs = null; },
    setProfile(name) { this.stops++; this.profile = name; this.session = null; },
  }, extra);
  return c;
}

// The real chat's send: a message starts a turn (c.turn, with that message's id) that ends later (hear.mjs: the turn is
// cleared, then 'turn' is emitted); Stop (c.interrupt) ends that turn as stopped. `after` ms, then `ev`; null: never.
function turnSend(sent, after, ev) {
  return async (x, text) => {
    sent.push(text);
    const id = `m${sent.length}`;
    const t = { messageId: id, auto: false, at: Date.now() };
    x.turn = t;
    const finish = (e) => {
      if (x.turn !== t) return;
      x.turn = null;
      x.emit('turn', e);
    };
    x.interrupt = () => (x.turn ? (setTimeout(() => finish({ ok: false, error: 'stopped' }), 5), true) : false);
    if (after !== null) setTimeout(() => finish(ev), after);
    return { id, queued: false };
  };
}

const opts = (sent, extra = {}) => ({ auto: 'auto', label, send: async (x, text) => sent.push(text), recheckMs: 20, waitMinMs: 10, ...extra });
const END = { ok: true, usage: { output: 20 } };

test('at a reply end near the wall, at rest: the next reply goes to Max 2, no prompt, the wall kept, the restart skips Max', async (t) => {
  const { M, R } = await setup(t);
  const c = chat('sub');
  const sent = [];
  assert.equal(M.moveDue(c, opts(sent)), null, 'a look is no reply end: R1 is not asked there');
  const d = M.moveDue(c, opts(sent, { replyEnd: true }));
  assert.equal(d.kind, 'on');
  assert.equal(d.why, 'wall');
  assert.equal(d.to, 'sub2');
  assert.equal(await M.carryOn(c, END, opts(sent, { replyEnd: true })), true);
  assert.equal(c.stops, 1);
  assert.deepEqual(sent, [], 'the reply had ended: nothing to carry on');
  assert.deepEqual(words(c), [`The next reply goes to Max 2: ${WALL}.`]);
  assert.deepEqual(c.avoidAs, ['sub'], 'its next start skips Max (run.mjs)');
  assert.ok(R.wallsNow().sub, 'the wall is kept: no way back onto it');
  assert.ok(!c.moving, 'the move is over');
});

test('never in the middle of a turn, never during another move, not after the person pressed Stop, not onto a held swing', async (t) => {
  const { M } = await setup(t);
  const sent = [];
  assert.equal(M.moveDue(chat('sub', { turn: { id: 't' } }), opts(sent, { replyEnd: true })), null, 'a turn runs');
  assert.equal(M.moveDue(chat('sub', { moving: true }), opts(sent, { replyEnd: true })), null, 'one move at a time');
  assert.equal(M.moveDue(chat('sub', { handStop: true }), opts(sent, { replyEnd: true })), null, 'his Stop holds');
  assert.equal(M.moveDue(chat('sub', { swing: { to: 'sub2', at: Date.now() } }), opts(sent, { replyEnd: true })), null, 'the swing guard');
  const c = chat('sub', { moving: true });
  assert.equal(await M.carryOn(c, END, opts(sent, { replyEnd: true })), false);
  assert.equal(c.stops, 0);
});

test('room left: nothing moves at the reply end', async (t) => {
  const { M, R } = await setup(t);
  R.saveProfileUsage('sub', { at: Date.now(), fiveHour: { pct: 40, resetsAt: Date.now() + 2 * 3600_000 } });
  const c = chat('sub');
  assert.equal(await M.carryOn(c, END, opts([], { replyEnd: true })), false);
  assert.equal(c.stops, 0);
});

test('near the wall with an agent at work: moved now, the agent named in the continue prompt, the line says why', async (t) => {
  const { M } = await setup(t);
  const c = chat('sub', { tasks: table({ taskId: 'a1', type: 'agent', title: 'Worker one', status: 'running' }) });
  const sent = [];
  assert.equal(await M.carryOn(c, END, opts(sent, { replyEnd: true })), true);
  assert.equal(c.stops, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Continue from where you stopped\. The move ended this work: agent a1\. Resume it/);
  assert.equal(c.pendingMove.reason, 'had 3% of its 5-hour limit left', 'said when Max 2 answers (noteAnswer)');
  assert.ok(words(c).includes('The move ended 1 agent: Worker one. Max 2 is told to resume it.'), words(c).join(' | '));
});

test('a chat on one provider near its wall moves to Max 2 and does not go back onto the wall', async (t) => {
  const { M } = await setup(t);
  const c = chat('sub', { auto: false });
  assert.equal(await M.carryOn(c, END, opts([], { replyEnd: true })), true);
  assert.equal(c.profile, 'sub2');
  assert.deepEqual(c.carried, { from: 'sub' });
  assert.equal(M.backTo(c, opts([])), false, 'Max is free but at its wall');
  assert.equal(c.profile, 'sub2');
});

test('E8: a big conversation is compacted on Max first, its end waited for, then moved', async (t) => {
  const { M } = await setup(t);
  const c = chat('sub', { usage: { contextUsed: 150_000, contextWindow: 200_000 } });
  const sent = [];
  const order = [];
  const send = async (x, text, how) => {
    sent.push(text);
    order.push(`send ${text} stops=${x.stops}${how && how.by ? ` by ${how.by}` : ''}`);
    if (text === '/compact') setTimeout(() => x.emit('turn', { ok: true, usage: { output: 5 } }), 20);
  };
  assert.equal(M.moveDue(c, opts(sent, { replyEnd: true })).compact, true);
  // The model's window as the page shows it (1M) and the auto-compact window apart (controls.mjs): weighed against the latter, as before.
  assert.equal(M.moveDue(chat('sub', { usage: { contextUsed: 150_000, contextWindow: 1_000_000, compactWindow: 200_000 } }), opts([], { replyEnd: true })).compact, true);
  assert.equal(await M.carryOn(c, END, opts(sent, { replyEnd: true, send })), true);
  assert.deepEqual(order, ['send /compact stops=0 by hoprig'], 'the compact ran on the old process, before the stop, sent as Hoprig\'s');
  assert.equal(c.stops, 1);
  assert.deepEqual(words(c), [`The next reply goes to Max 2: ${WALL}; compacted on Max before the move, so Max 2 starts from the shorter conversation.`], 'one line for a move with a compact');
});

test('E8: the compact fails or takes too long: moved without it, said so', async (t) => {
  const { M } = await setup(t);
  const big = { usage: { contextUsed: 150_000, contextWindow: 200_000 } };
  const c = chat('sub', big);
  const send = turnSend([], 10, { ok: false, error: 'compact failed' });
  assert.equal(await M.carryOn(c, END, opts([], { replyEnd: true, send })), true);
  assert.equal(c.stops, 1);
  assert.ok(words(c).includes(`The next reply goes to Max 2: ${WALL}; the compact on Max before the move did not work (compact failed): moved without it.`), words(c).join(' | '));
  const slow = chat('sub', big);
  const t0 = Date.now();
  assert.equal(await M.carryOn(slow, END, opts([], { replyEnd: true, send: turnSend([], null), compactMs: 40 })), true);
  assert.ok(Date.now() - t0 < 2000, 'the bound holds');
  assert.equal(slow.stops, 1);
  assert.ok(words(slow).some((w) => w === `The next reply goes to Max 2: ${WALL}; the compact on Max before the move did not work (it did not end within 1 minute): moved without it.`), words(slow).join(' | '));
});

test('E8: one compact per wall: a compact past its bound is stopped, said once, and the move happens (no loop)', async (t) => {
  const { M } = await setup(t);
  const big = { usage: { contextUsed: 150_000, contextWindow: 200_000 } };
  for (const after of [null, 150]) {
    // never ends; or ends with an error after its bound, its end running the turn handler as the real chat does
    const c = chat('sub', big);
    const sent = [];
    const o = opts(sent, { send: turnSend(sent, after, { ok: false, error: 'compact failed' }), compactMs: 40, compactStopMs: 200 });
    c.on('turn', (ev) => void M.carryOn(c, ev, { ...o, replyEnd: true }));
    await M.carryOn(c, END, { ...o, replyEnd: true });
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(sent.filter((x) => x === '/compact'), ['/compact'], `exactly one compact (${after})`);
    assert.equal(c.stops, 1, `the move happened (${after})`);
    const said = words(c).filter((w) => w.startsWith(`The next reply goes to Max 2: ${WALL}; the compact on Max before the move did not work`));
    assert.equal(said.length, 1, words(c).join(' | '));
    assert.equal(words(c).filter((w) => /compact/.test(w)).length, 1, 'one line for the move with its compact');
    assert.equal(c.turn, null, 'its own compact turn was stopped');
    assert.ok(!c.moving);
  }
});

test('E8: a compact turn that outlives even the stop: no second compact at its end, the move goes on there', async (t) => {
  const { M } = await setup(t);
  const c = chat('sub', { usage: { contextUsed: 150_000, contextWindow: 200_000 } });
  const sent = [];
  const send = turnSend(sent, 120, { ok: false, error: 'compact failed' });
  const o = opts(sent, { send: async (x, text) => { const r = await send(x, text); x.interrupt = () => true; return r; }, compactMs: 20, compactStopMs: 20 });
  c.on('turn', (ev) => void M.carryOn(c, ev, { ...o, replyEnd: true }));
  assert.equal(await M.carryOn(c, END, { ...o, replyEnd: true }), false, 'its turn still runs: its end decides');
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(sent, ['/compact'], 'one compact per wall');
  assert.equal(c.stops, 1);
  assert.ok(words(c).includes(`The next reply goes to Max 2: ${WALL}.`), words(c).join(' | '));
  assert.equal(c.compactTried, null, 'cleared once it left Max');
});

test('E8: the provider is out already (a limit): moved without a compact, said so', async (t) => {
  const { A, M } = await setup(t);
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c = chat('sub', { usage: { contextUsed: 150_000, contextWindow: 200_000 }, tasks: table({ taskId: 'a1', type: 'agent', status: 'running' }) });
  const sent = [];
  assert.equal(await M.carryOn(c, { ok: false }, opts(sent, { replyEnd: true })), true);
  assert.ok(!sent.includes('/compact'), 'no compact on a provider that is out');
  assert.equal(c.pendingMove.compact, 'Moved without a compact first: Max reached its limit, so it could not compact.', 'said in the move\'s one line when Max 2 answers (noteAnswer)');
});

test('his message queued at the reply end: nothing moves, his turn starts and its end decides again', async (t) => {
  const { M } = await setup(t);
  const c = chat('sub');
  c.queue.items.push({ id: 'q1', text: 'sent' });
  const sent = [];
  assert.equal(M.moveDue(c, opts(sent, { replyEnd: true })), null);
  assert.equal(await M.carryOn(c, END, opts(sent, { replyEnd: true })), false);
  assert.equal(c.stops, 0, 'the process is not ended under his turn');
});

test('taken out of the order: no word about a compact (that provider still serves)', async (t) => {
  const { A, M } = await setup(t);
  A.setAutoSwitch({ order: ['sub2'] });
  const c = chat('sub', { usage: { contextUsed: 150_000, contextWindow: 200_000 } });
  assert.equal(await M.carryOn(c, { ok: false }, opts([], { looked: true })), true);
  assert.ok(!words(c).some((w) => /compact/.test(w)), words(c).join(' | '));
});

test('the line names where the start goes: past a walled first provider to Max 3', async (t) => {
  const { A, M, R } = await setup(t);
  const { writeProfile } = await import('../../src/profiles.mjs');
  writeProfile('sub3', { label: 'Max 3', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('c') } });
  A.setAutoSwitch({ order: ['sub', 'sub2', 'sub3'] });
  R.saveProfileUsage('sub', { at: Date.now(), fiveHour: { pct: 93, resetsAt: Date.now() + 2 * 3600_000 } });
  R.noteWall('sub', { left: 7, until: Date.now() + 3600_000 });
  R.saveProfileUsage('sub2', { at: Date.now(), fiveHour: { pct: 97, resetsAt: Date.now() + 2 * 3600_000 } });
  R.saveProfileUsage('sub3', { at: Date.now(), fiveHour: { pct: 50, resetsAt: Date.now() + 2 * 3600_000 } });
  const lab = (n) => ({ sub3: 'Max 3' }[n] || label(n));
  const c = chat('sub2');
  assert.equal(await M.carryOn(c, END, opts([], { replyEnd: true, label: lab })), true);
  assert.deepEqual(words(c), ['The next reply goes to Max 3: Max 2 had 3% of its 5-hour limit left.']);
  assert.equal(c.autoTo, 'sub3', 'the start goes there (run.mjs, launch.mjs prefer)');
});

test('the first provider signed in again: read once, then one line while it has less than the reserve left', async (t) => {
  const { M, R } = await setup(t);
  R.newSignIn('sub');
  const reads = [];
  const c = chat('sub2');
  const o = opts([], { readUsage: async (n) => { reads.push(n); R.saveProfileUsage('sub', { at: Date.now(), fiveHour: { pct: 99, resetsAt: Date.now() + 4 * 60_000 } }); } });
  assert.equal(M.backTo(c, o), false, 'not back before the new account is read');
  assert.equal(M.backTo(c, o), false);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(reads, ['sub'], 'one read');
  assert.equal(M.backTo(c, o), false, 'it has 1% left');
  assert.equal(M.backTo(c, o), false);
  assert.equal(c.stops, 0);
  const lines = words(c);
  assert.equal(lines.length, 1, lines.join(' | '));
  assert.match(lines[0], /^Max is signed in again but has 1% of its window left: this chat stays on Max 2 until \d\d:\d\d\.$/);
});

// R2 (back to a plan) through the same reply-end path: the true reason in the words of the record of moves, no wall kept
// and no avoid for the key it left (a key has no window). Labels: Max, Key K.
async function keyToPlan(t) {
  const s = await setup(t);
  const { writeProfile } = await import('../../src/profiles.mjs');
  writeProfile('billed', { label: 'Key K', billing: 'metered', env: { ANTHROPIC_API_KEY: 'test-value' } });
  s.A.setAutoSwitch({ enabled: true, order: ['sub', 'billed'], mode: 'chooses', payPerUse: true });
  s.R.saveProfileUsage('sub', { at: Date.now(), fiveHour: { pct: 20, resetsAt: Date.now() + 2 * 3600_000 } });
  return { ...s, lab: (n) => (n === 'billed' ? 'Key K' : label(n)) };
}

test('R2 at a reply end from a key to a plan: the true line, no wall noted, the key not avoided at the next start', async (t) => {
  const { A, M, R, lab } = await keyToPlan(t);
  const c = chat('billed');
  const d = M.moveDue(c, opts([], { replyEnd: true, label: lab }));
  assert.equal(d.why, 'billed');
  assert.equal(d.to, 'sub');
  assert.equal(await M.carryOn(c, END, opts([], { replyEnd: true, label: lab })), true);
  assert.deepEqual(words(c), ['The next reply goes to Max: it has room again, and Key K is billed by use.']);
  assert.equal(c.avoidAs, undefined, 'no avoid for the key');
  assert.ok(!('billed' in R.wallsNow()), 'no wall noted for the key');
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  assert.equal(M.moveDue(chat('sub'), opts([], { label: lab })).to, 'billed', 'the plan out: the key takes the work again');
});

test('R2 with an agent at work: the line said when Max answers carries the same true reason', async (t) => {
  const { M, lab } = await keyToPlan(t);
  const c = chat('billed', { tasks: table({ taskId: 'a1', type: 'agent', title: 'Worker one', status: 'running' }) });
  assert.equal(await M.carryOn(c, END, opts([], { replyEnd: true, label: lab })), true);
  assert.equal(c.avoidAs, undefined);
  c.tasks = table();
  assert.equal(M.noteAnswer(c, END, opts([], { label: lab })), true);
  assert.ok(words(c).includes('Moved to Max at the end of this reply: it has room again, and Key K is billed by use.'), words(c).join(' | '));
});

test('a carried chat (not on Auto): its own provider signed in again with 1% left: no way back, one line; after the reset: back', async (t) => {
  const { M, R } = await setup(t);
  R.newSignIn('sub');
  const reads = [];
  const c = chat('sub2', { auto: false, carried: { from: 'sub' } });
  const o = opts([], { readUsage: async (n) => { reads.push(n); R.saveProfileUsage('sub', { at: Date.now(), fiveHour: { pct: 99, resetsAt: Date.now() + 4 * 60_000 } }); } });
  assert.equal(M.backTo(c, o), false, 'not back before the new account is read');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(reads, ['sub'], 'one read');
  assert.equal(M.backTo(c, o), false, 'it has 1% left');
  assert.equal(M.backTo(c, o), false);
  assert.equal(c.profile, 'sub2');
  assert.equal(c.stops, 0);
  const lines = words(c);
  assert.equal(lines.length, 1, lines.join(' | '));
  assert.match(lines[0], /^Max is signed in again but has 1% of its window left: this chat stays on Max 2 until \d\d:\d\d\.$/);
  R.saveProfileUsage('sub', { at: Date.now(), fiveHour: { pct: 0, resetsAt: Date.now() + 5 * 3600_000 } }); // its window reset
  assert.equal(M.backTo(c, o), true);
  assert.equal(c.profile, 'sub');
  assert.equal(c.carried, null);
  assert.equal(words(c).at(-1), 'Back on Max: it is free again.');
});

// E8 weighs the conversation against the window it will have on the provider it goes to: Hoprig's per-provider
// `compactWindow` for that one (compactwindow.mjs), not the window of the one it leaves. His general line (700000, from
// his own settings: source env) holds on the gateway; a subscription named "off" there compacts at Claude Code's own.
test('E8: from the gateway (700000) back to a subscription named "off": compacted for the subscription\'s window', async (t) => {
  const { A, M } = await setup(t);
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { saveConfig } = await import('../../src/config.mjs');
  writeProfile('gw', { label: 'Gateway', billing: 'metered', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/k', ANTHROPIC_AUTH_TOKEN: 'made-up' } });
  A.setAutoSwitch({ order: ['sub2', 'gw'] });
  const onGateway = (used) => chat('gw', { auto: false, usage: { contextUsed: used, contextWindow: 1_000_000, compactWindow: 700_000, compactSource: 'env' } });
  const due = (used) => M.moveDue(onGateway(used), opts([], { replyEnd: true }));
  // Named nothing for it: the same settings hold there, so the window known now (as before).
  let d = due(300_000);
  assert.equal(d.kind, 'on');
  assert.equal(d.to, 'sub2');
  assert.equal(d.why, 'billed');
  assert.equal(d.compact, false, '300000 is under half of 700000');
  saveConfig({ compactWindow: { sub2: 'off' } });
  assert.equal(due(300_000).compact, true, 'over half of Claude Code\'s own 400000 there');
  assert.equal(due(150_000).compact, false, 'under half of it');
  assert.equal(due(450_000).compact, false, 'past 400000 a resumed conversation keeps the model\'s 1000000');
  saveConfig({ compactWindow: { sub2: 250_000 } });
  assert.equal(due(150_000).compact, true, 'a number named for it: over half of 250000');
  // The move itself: the compact runs on the gateway before it, and its one line says so.
  saveConfig({ compactWindow: { sub2: 'off' } });
  const c = onGateway(300_000);
  const sent = [];
  const send = async (x, text) => {
    sent.push(text);
    if (text === '/compact') setTimeout(() => x.emit('turn', { ok: true, usage: { output: 5 } }), 20);
  };
  assert.equal(await M.carryOn(c, END, opts(sent, { replyEnd: true, send })), true);
  assert.deepEqual(sent, ['/compact']);
  assert.equal(c.profile, 'sub2');
  assert.ok(words(c).some((w) => /; compacted on gw before the move, so Max 2 starts from the shorter conversation\.$/.test(w)), words(c).join(' | '));
});

// The window known now is Hoprig's own line for the provider it leaves (its session's settings file carries it): a
// provider the config does not name gets no such line, so there Claude Code's own window holds, not the one left.
test('E8: from a gateway Hoprig names (700000) to a subscription it does not name: weighed against Claude Code\'s own', async (t) => {
  const { A, M } = await setup(t);
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { saveConfig } = await import('../../src/config.mjs');
  const kept = process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW; // the owner names no window himself
  t.after(() => { if (kept !== undefined) process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = kept; });
  writeProfile('gw', { label: 'Gateway', billing: 'metered', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/k', ANTHROPIC_AUTH_TOKEN: 'made-up' } });
  A.setAutoSwitch({ order: ['sub2', 'gw'] });
  saveConfig({ compactWindow: { gw: 700_000 } });
  const due = (used) => M.moveDue(chat('gw', { auto: false, usage: { contextUsed: used, contextWindow: 1_000_000, compactWindow: 700_000, compactSource: 'settings' } }), opts([], { replyEnd: true }));
  assert.equal(due(300_000).to, 'sub2');
  assert.equal(due(300_000).compact, true, 'over half of Claude Code\'s own 400000 on the subscription');
  assert.equal(due(150_000).compact, false, 'under half of it');
  assert.equal(due(450_000).compact, false, 'past 400000 a resumed conversation keeps the model\'s 1000000');
  // The owner's own window (here his variable) reaches the subscription: its number is not read, the known one holds.
  process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '700000';
  assert.equal(due(300_000).compact, false, 'his own line: the window known now, as before');
});

test('E8: out already (a limit), the next named "off": the line says it could not compact, weighed for the next one', async (t) => {
  const { A, M } = await setup(t);
  const { saveConfig } = await import('../../src/config.mjs');
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const big = () => chat('sub', { usage: { contextUsed: 300_000, contextWindow: 1_000_000, compactWindow: 700_000, compactSource: 'env' }, tasks: table({ taskId: 'a1', type: 'agent', status: 'running' }) });
  const c1 = big();
  assert.equal(await M.carryOn(c1, { ok: false }, opts([], { replyEnd: true })), true);
  assert.equal(c1.pendingMove.compact, undefined, 'named nothing: under half of 700000, nothing to say');
  saveConfig({ compactWindow: { sub2: 'off' } });
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c2 = big();
  assert.equal(await M.carryOn(c2, { ok: false }, opts([], { replyEnd: true })), true);
  assert.equal(c2.pendingMove.compact, 'Moved without a compact first: Max reached its limit, so it could not compact.');
});

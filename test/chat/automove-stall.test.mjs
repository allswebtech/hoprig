// An Auto chat whose provider is out (its sign-in refused, its limit reached, signed out, taken out of the order) goes
// on under the next one by itself, also while background work runs and outside any turn, and every move carries the
// work on: the continue prompt is Hoprig's own and names the agents, workflows and shells the move ended
// (src/chat/automove.mjs moveDue, carryOn, lookOn, noteExit, backTo). Labels: Max, Max 2.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TaskTable } from '../../src/chat/tasks.mjs';

const CONV = 'c0ffee00-0000-4000-8000-0000000000a1';
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token, built so that no source line looks like a key
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', auto: 'Auto' }[n] || n);
const words = (c) => c.pushed.filter((e) => e.kind === 'notice').map((e) => e.text);

async function setup(t, extra = {}) {
  const box = sandbox('autostall');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const M = await import('../../src/chat/automove.mjs');
  const R = await import('../../src/routerstate.mjs');
  writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
  writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', ...extra });
  return { A, M, R };
}

/** The router refused Max's sign-in for this conversation: its marks, as the real run wrote them. */
function refuse({ A, R }, name = 'sub', to = 'sub2') {
  A.markLimited(name, { until: Date.now() + 10 * 60_000, reason: 'auth', text: 'Claude answered 401' });
  R.noteRefused(name, 'Claude answered 401', Date.now() + 50); // after the token file was written (its time may round up)
  R.saveRouterSessions({ [CONV]: { profile: name, at: Date.now(), handoff: { to, at: Date.now() } } });
}

/** A task table as the coding tool lists it. */
function table(...list) {
  const tt = new TaskTable();
  tt.running(list.filter((w) => w.status === 'running').map((w) => w.taskId));
  for (const w of list) tt.apply({ kind: 'task', background: true, ...w });
  return tt;
}

/** An Auto chat whose process runs as `as`, no turn running. */
function chat(as, tasks = table(), extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile: 'auto', engine: { id: 'claude' }, conversationId: CONV, autoAs: as, session: {}, turn: null, tasks,
    queue: { items: [], get length() { return this.items.length; } }, pending: new Map(), held: new Map(), lastEnd: 'ok', limit: null, limits: {},
    pushed: [], stops: 0, busy() { return !!this.turn || this.tasks.busy(); },
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops++; this.session = null; this.autoAs = null; },
  }, extra);
  return c;
}

const HANDOFF = (R) => `Agent terminated early due to an API error: API Error: Server is temporarily limiting requests (not your usage limit) · ${R.handoffMessage('Max 2')}`;

test('live case: no turn, agents and a shell at work, Max refused: the chat goes on under Max 2 at once and names the work', async (t) => {
  const S = await setup(t);
  const { M, R } = S;
  refuse(S);
  const tasks = table(
    { taskId: 'a1', type: 'agent', title: 'Worker one', status: 'failed', summary: HANDOFF(R) },
    { taskId: 'a2', type: 'agent', title: 'Worker two', status: 'failed', summary: HANDOFF(R) },
    { taskId: 'a3', type: 'agent', title: 'Worker three', status: 'failed', summary: HANDOFF(R) },
    { taskId: 'b1', type: 'shell', title: 'background loop', status: 'running' },
  );
  tasks.turnStarted(); // the notification turns came
  // the self-started turn ended with the router's hand-off sentence (hear.mjs: a limit)
  const c = chat('sub', tasks, { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: `API Error: ${R.handoffMessage('Max 2')}` } });
  assert.equal(c.busy(), true, 'the shell keeps the chat busy');
  const sent = [];
  const o = { auto: 'auto', label, send: async (x, text) => sent.push(text), recheckMs: 20 };
  assert.equal(await M.carryOn(c, { ok: false }, o), true, 'the move does not wait for the shell');
  assert.equal(c.stops, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Continue from where you stopped\. The limit stopped this work: agent a1; agent a2; agent a3\. Resume it \(for a workflow, Workflow resume with its id\) and do not start it over\. Ended by the move: shell b1 \(run it again if it is still needed\)\.$/);
  assert.equal(c.pendingMove.reason, 'refused its sign-in', 'the line said when Max 2 answers names a refusal, not a limit');
  assert.deepEqual(words(c), ['The refused sign-in stopped 3 agents: Worker one, Worker two, Worker three. Max 2 is told to resume them. The move ended 1 shell (background loop): Max 2 is told to run it again if needed.']);
  assert.ok(!words(c).some((w) => /reached its limit|when its background work has ended/.test(w)), 'no waiting line');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sent.length, 1, 'no timer moves it twice');
});

const o = (sent, extra = {}) => ({ auto: 'auto', label, send: async (x, text) => sent.push(text), recheckMs: 20, waitMinMs: 10, ...extra });
const settle = () => new Promise((r) => setTimeout(r, 30));

test('no turn, two workflows, Max refused: the first notification turn moves the chat, a workflow that ended completed is named too', async (t) => {
  const S = await setup(t);
  refuse(S);
  const tasks = table(
    { taskId: 'w1', type: 'workflow', title: 'Review', status: 'completed', summary: 'Dynamic workflow completed' },
    { taskId: 'w2', type: 'workflow', title: 'Build', status: 'running' },
  );
  const c = chat('sub', tasks, { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: `API Error: ${S.R.handoffMessage('Max 2')}` } });
  const sent = [];
  assert.equal(await S.M.carryOn(c, { ok: false }, o(sent)), true);
  assert.equal(c.stops, 1);
  assert.match(sent[0], /The limit stopped this work: workflow w1; workflow w2\. Resume it/);
  assert.equal(c.carryTimer, null, 'no timer left');
});

test('an agent the real limit answer ended is named, also behind the coding tool\'s own words before it', async (t) => {
  const S = await setup(t);
  S.A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'rate_limit' });
  const said = "Agent terminated early due to an API error: You've hit your 5-hour limit · resets 5:26pm (UTC) (error type rate_limit, HTTP 429)";
  const tasks = table({ taskId: 'a5', type: 'agent', title: 'Worker two', status: 'failed', summary: said }, { taskId: 'a6', type: 'agent', title: 'Broke', status: 'failed', summary: 'TypeError: x is not a function' });
  tasks.turnStarted();
  const c = chat('sub', tasks, { session: null, lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: "You've hit your 5-hour limit · resets 5:26pm" } });
  c.profile = 'sub'; // a chat on one provider
  c.setProfile = function (n) { this.profile = n; };
  const sent = [];
  assert.equal(await S.M.carryOn(c, { ok: false }, o(sent)), true);
  assert.match(sent[0], /The limit stopped this work: agent a5\. Resume it/);
  assert.ok(!/a6/.test(sent[0]), 'an agent that broke on its own is not named');
});

test('the process ends after a hand-off: the next look continues under Max 2', async (t) => {
  const S = await setup(t);
  const { M } = S;
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  assert.equal(M.noteExit(c, { as: 'sub', work: c.tasks.work() }, o([])), false, 'a provider that is fine owes nothing');
  refuse(S);
  assert.equal(M.noteExit(c, { as: 'sub', work: c.tasks.work() }, o([])), true);
  Object.assign(c, { session: null, autoAs: null }); // what hear.mjs exited leaves
  c.tasks.lost();
  assert.deepEqual(c.owed.lost.map((x) => x.id), ['agent a1']);
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /The limit stopped this work: agent a1\. Resume it/);
  assert.equal(c.owed, null);
  assert.equal(M.lookOn(c, o(sent)), false, 'once');
});

test('one move at a time: two looks and a turn end during a slow send give one continue prompt', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M } = S;
  refuse(S);
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  M.noteExit(c, { as: 'sub', work: c.tasks.work() }, o([]));
  Object.assign(c, { session: null, autoAs: null }); // what hear.mjs exited leaves: the move is owed
  c.tasks.lost();
  const sent = [];
  let let_go;
  const slow = o(sent, { send: async (x, text) => { sent.push(text); await new Promise((r) => (let_go = r)); } }); // the start of the new process takes its time
  assert.equal(M.lookOn(c, slow), true, 'the first look moves');
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(M.lookOn(c, slow), false, 'a second look while the prompt is on its way');
  assert.equal(await M.carryOn(c, { ok: true, usage: { output: 0 } }, slow), false, 'a turn end in between');
  assert.equal(M.backTo(c, slow), false);
  assert.equal(M.wakeIfFree({ ...c, limitWait: { until: 0 } }, slow), false);
  assert.equal(M.moveDue(c, slow), null, 'nothing is due while a move runs');
  let_go();
  await settle();
  assert.equal(sent.length, 1, 'one continue prompt');
  assert.equal(c.moving, false, 'the hold ends with the send');
  assert.equal(M.lookOn(c, slow), false, 'and the move is done');
});

test('the process ends by itself at rest on an out provider: nothing owed, no prompt', async (t) => {
  const S = await setup(t);
  const { M } = S;
  refuse(S); // out, and handed off within the quarter hour
  const c = chat('sub');
  assert.equal(M.noteExit(c, { as: 'sub', work: [], cut: false }, o([])), false, 'no turn and no work: nothing to carry on');
  assert.equal(c.owed, undefined);
  Object.assign(c, { session: null, autoAs: null }); // what hear.mjs exited leaves
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), false);
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(M.noteExit(c, { as: 'sub', work: [], cut: true }, o([])), true, 'a turn it cut is owed');
});

test('the send fails after the stop: one line, retried by the look, three tries at most', async (t) => {
  const S = await setup(t);
  const { M } = S;
  refuse(S);
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }), { lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'Failed to authenticate' } });
  let tries = 0;
  const bad = o([], { send: async () => { tries++; throw new Error('another chat runs this conversation right now'); } });
  assert.equal(await M.carryOn(c, { ok: false }, bad), false);
  assert.equal(c.owed.tries, 1);
  for (let i = 0; i < 4; i++) {
    M.lookOn(c, bad);
    await settle();
  }
  assert.equal(tries, 3, 'the first send and two retries: three tries per change of the marks');
  assert.deepEqual(words(c).filter((w) => w.startsWith('Could not')), ['Could not continue under Max 2: another chat runs this conversation right now. Hoprig tries again.']);
  const sent = [];
  S.A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'auth' }); // a new mark: tried again
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /agent a1/, 'the owed work is still named');
});

test('idle process as an out provider: the look ends it, no prompt, the next message goes to Max 2', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  const c = chat('sub');
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), false, 'Max is fine');
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'rate_limit' });
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.deepEqual(sent, []);
  assert.deepEqual(words(c), ['The next reply goes to Max 2: Max reached its limit.']);
  assert.equal(M.lookOn(c, o(sent)), false, 'no process left: nothing more');
  const r = chat('sub');
  refuse(S);
  M.lookOn(r, o(sent));
  await settle();
  assert.deepEqual(words(r), ['The next reply goes to Max 2: Max refused its sign-in.']);
});

test('stored login signed out, no request: the idle process ends at the next look', async (t) => {
  const S = await setup(t);
  const { M, R } = S;
  const { writeProfile } = await import('../../src/profiles.mjs');
  writeProfile('sub', { label: 'Max' }); // the stored sign-in of the coding tool's own folder
  const c = chat('sub');
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), false);
  R.rememberLogin({ loggedIn: false });
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.deepEqual(words(c), ['The next reply goes to Max 2: Max is not signed in.']);
});

test('removed from the order: moved at once with resume, words say no longer in your order', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  A.setAutoSwitch({ order: ['sub2'] });
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.match(sent[0], /The move ended this work: agent a1\. Resume it/);
  assert.equal(c.pendingMove.reason, 'is no longer in your order');
  assert.deepEqual(words(c), ['The move ended 1 agent: Worker. Max 2 is told to resume it.']);
  const idle = chat('sub');
  assert.equal(M.backTo(idle, o(sent)), false, 'the way back leaves it to the move');
  await settle();
  assert.deepEqual(words(idle), ['The next reply goes to Max 2: Max is no longer in your order.']);
  assert.ok(![...words(c), ...words(idle)].some((w) => /free again/.test(w)));
});

test('every provider out, timer fires while busy: the wait stays and the look carries on later', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  A.markLimited('sub', { until: Date.now() + 300 });
  A.markLimited('sub2', { until: Date.now() + 5000 });
  const c = chat('sub', table({ taskId: 'b1', type: 'shell', title: 'watch', status: 'running' }), { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: "You've hit your usage limit · resets 5pm" } });
  const sent = [];
  assert.equal(await M.carryOn(c, { ok: false }, o(sent)), false);
  assert.ok(c.limitWait, 'it waits for the first one');
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(c.limitWait, 'the timer fired while the shell ran: the wait stays');
  assert.equal(M.wakeIfFree(c, o(sent)), true, 'the look carries on');
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(c.stops, 0, 'Max is free and the process runs as Max: the shell goes on');
  assert.deepEqual(words(c), ['Max is free again: carried on.']);
});

test('idle, every provider out: the look sets the wait and the card, no failed turn', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  A.markLimited('sub2', { until: Date.now() + 7200_000 });
  const c = chat('sub');
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.ok(c.limitWait, 'the wait, from the look');
  assert.match(c.limit.every, /^Every provider in the order is at its limit\./);
  assert.equal(M.lookOn(c, o(sent)), false, 'once');
  assert.deepEqual(sent, []);
  M.clearWait(c);
});

test('idle, every provider out, Max free again: no prompt, no carried-on line', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  A.markLimited('sub2', { until: Date.now() + 7200_000 });
  const c = chat('sub');
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.ok(c.limitWait && c.limitWait.idle, 'the wait of a chat at rest');
  assert.ok(!/carries on by itself/.test(c.limit.every), c.limit.every);
  A.clearLimited('sub');
  assert.equal(M.wakeIfFree(c, o(sent)), true);
  await settle();
  assert.deepEqual(sent, [], 'a chat at rest needs no prompt');
  assert.ok(!words(c).some((w) => /carried on/.test(w)), words(c).join(' | '));
  assert.equal(c.limit, null, 'the card the look set is gone');
  assert.equal(c.limitWait, null);
  // the same at rest, its process runs as Max 2 which is still out: it ends, the next reply goes to Max
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const r = chat('sub2');
  M.lookOn(r, o(sent));
  await settle();
  A.clearLimited('sub');
  assert.equal(M.wakeIfFree(r, o(sent)), true);
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(r.stops, 1);
  assert.deepEqual(words(r), ['The next reply goes to Max: Max 2 reached its limit.']);
});

test('Max at its limit, a pay-per-use key of the order serves: no wait, no red card', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  const { writeProfile } = await import('../../src/profiles.mjs');
  writeProfile('paid', { label: 'Plan B', billing: 'metered', env: { ANTHROPIC_API_KEY: 'test-value' } });
  A.setAutoSwitch({ order: ['sub', 'paid'], payPerUse: true });
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'rate_limit' });
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  assert.equal(M.moveDue(c, { auto: 'auto' }), null, 'the router serves its requests by the key');
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), false);
  await settle();
  assert.equal(c.limitWait, undefined);
  assert.equal(c.limit, null, 'no card');
  assert.deepEqual(sent, []);
  A.markLimited('paid', { until: Date.now() + 3600_000, reason: 'rate_limit' });
  assert.equal(M.moveDue(c, { auto: 'auto' })?.kind, 'wait', 'every provider out: it waits');
});

test('an agent question open on an out provider: closed, agent resumed under Max 2', async (t) => {
  const S = await setup(t);
  const { M } = S;
  refuse(S);
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }), { pending: new Map([['r1', { type: 'question', agentTask: 'a1' }]]) });
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.equal(c.pending.size, 0);
  assert.ok(c.pushed.some((e) => e.kind === 'ask-closed' && e.request === 'r1'));
  assert.match(sent[0], /agent a1\. Resume it/);
});

test('a message queued at the limit goes with the chat to Max 2', async (t) => {
  const S = await setup(t);
  const { M } = S;
  refuse(S);
  const c = chat('sub', table(), { lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'Failed to authenticate' } });
  c.queue.items.push({ id: 'q1', text: 'and the docs too', images: [], attachments: [], state: 'sent' });
  c.stop = function () { this.stops++; this.queueAtStop = this.queue.items.length; this.session = null; this.autoAs = null; };
  const sent = [];
  const resent = [];
  assert.equal(await M.carryOn(c, { ok: false }, o(sent, { resend: async (x, q) => resent.push(q.text) })), true);
  assert.equal(c.queueAtStop, 0, 'nothing of it is lost with the process');
  assert.deepEqual(sent, ['Continue from where you stopped.']);
  assert.deepEqual(resent, ['and the docs too'], 'after the continue prompt, as the person\'s own');
});

test('backWhen now: first free with agents and a workflow running: back at once, resumed', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M, A } = S;
  assert.equal(A.getAutoSwitch().backWhen, 'now');
  const c = chat('sub2', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }, { taskId: 'w1', type: 'workflow', title: 'Build', status: 'running' }));
  const sent = [];
  assert.equal(M.backTo(c, o(sent)), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.deepEqual(words(c), ['Back on Max: it is free again.', 'The move back ended 1 agent and 1 workflow: Worker, Build. Max is told to resume them.']);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Continue from where you stopped\. The move back ended this work: agent a1; workflow w1\. Resume it/);
});

test('backWhen now: a shell runs: waits, one line, Go back now offered', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const c = chat('sub2', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }, { taskId: 'b1', type: 'shell', title: 'watch', status: 'running' }));
  const sent = [];
  for (let i = 0; i < 3; i++) assert.equal(S.M.backTo(c, o(sent)), false);
  assert.equal(c.stops, 0);
  assert.equal(c.backWait, 'sub', 'the page offers Go back now (feature.mjs about backWait)');
  assert.deepEqual(words(c), ['Max is free again. This chat goes back to it when its background work has ended: 1 agent, 1 shell.']);
});

test('backWhen now: an agent question is open when the first is free: nothing ends, the waiting line names it (6E)', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const c = chat('sub2', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }), { pending: new Map([['r1', { type: 'question', agentTask: 'a1' }]]) });
  const sent = [];
  for (let i = 0; i < 3; i++) assert.equal(S.M.backTo(c, o(sent)), false);
  await settle();
  assert.equal(c.stops, 0, 'the question the person is asked is not ended');
  assert.equal(c.pending.size, 1);
  assert.deepEqual(sent, []);
  assert.deepEqual(words(c), ['Max is free again. This chat goes back to it when you have answered and its background work has ended: 1 question waiting for your answer, 1 agent.']);
  c.pending.delete('r1'); // answered: backWhen now ends the agent and goes back
  assert.equal(S.M.backTo(c, o(sent)), true);
  await settle();
  assert.equal(c.stops, 1);
  assert.equal(sent.length, 1);
});

test('backWhen idle (returnToPreferred false): waits for the work as today, and the setting is checked', async (t) => {
  const S = await setup(t);
  const { M, A } = S;
  assert.equal(A.getAutoSwitch().backWhen, 'idle');
  const c = chat('sub2', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  assert.equal(M.backTo(c, o([])), false);
  assert.equal(c.stops, 0);
  A.setAutoSwitch({ backWhen: 'now' });
  assert.equal(A.getAutoSwitch().backWhen, 'now', 'his own choice beats the default');
  assert.throws(() => A.setAutoSwitch({ backWhen: 'later' }), /"backWhen" must be "now" or "idle"/);
});

test('back to Max fails at once: forward once, no second back until a newer fact', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M, A } = S;
  const c = chat('sub2');
  const sent = [];
  assert.equal(M.backTo(c, o(sent)), true, 'back 1');
  Object.assign(c, { session: {}, autoAs: 'sub' }); // the next start runs as Max, which fails at once
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'auth' });
  Object.assign(c, { lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'Failed to authenticate' } });
  const kept = [];
  c.on('record', () => kept.push(c.swing ? c.swing.to : null));
  assert.equal(await M.carryOn(c, { ok: false }, o(sent)), true, 'forward 1');
  assert.equal(kept.at(-1), 'sub', 'the hold is written to the chat\'s record when it is set');
  Object.assign(c, { session: {}, autoAs: 'sub2', lastEnd: 'ok', limit: null });
  for (let i = 0; i < 3; i++) {
    assert.equal(M.backTo(c, o(sent)), false);
    assert.equal(M.lookOn(c, o(sent)), false);
  }
  assert.equal(c.stops, 2, 'exactly two moves');
  assert.deepEqual(words(c).filter((w) => /not usable/.test(w)).map((w) => w.replace(/\d\d:\d\d/, 'HH:MM')), ['Max was not usable after all: this chat stays on Max 2 until HH:MM at least.'], 'said once');
  A.clearLimited('sub'); // a newer fact one minute later: signed in again
  for (let i = 0; i < 3; i++) assert.equal(M.backTo(c, o(sent)), false, 'no second swing before the ten minutes');
  assert.equal(c.stops, 2);
  c.swing.at -= 10 * 60_000; // the ten minutes since the failed return have passed
  assert.equal(M.backTo(c, o(sent)), true, 'both: a newer fact and ten minutes: back');
});

test('the swing guard: ten minutes alone are not enough while Max is still out; a return that answered first is no swing', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M, A } = S;
  const c = chat('sub2');
  const sent = [];
  assert.equal(M.backTo(c, o(sent)), true, 'back 1');
  Object.assign(c, { session: {}, autoAs: 'sub' });
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  Object.assign(c, { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: "You've hit your usage limit · resets 5pm" } });
  assert.equal(await M.carryOn(c, { ok: false }, o(sent)), true, 'forward 1');
  Object.assign(c, { session: {}, autoAs: 'sub2', lastEnd: 'ok', limit: null });
  c.swing.at -= 11 * 60_000;
  assert.equal(M.backTo(c, o(sent)), false, 'Max is still marked: no newer fact');
  A.clearLimited('sub');
  assert.equal(M.backTo(c, o(sent)), true, 'back 2');
  // back on Max, and its first turn answered: a limit later is an ordinary move, no hold
  Object.assign(c, { session: {}, autoAs: 'sub' });
  await M.carryOn(c, { ok: true, usage: { output: 12 } }, o(sent));
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  Object.assign(c, { lastEnd: 'limit', limit: { at: Date.now(), error: 'rate_limit', text: "You've hit your usage limit · resets 5pm" } });
  const before = words(c).filter((w) => /not usable/.test(w)).length;
  assert.equal(await M.carryOn(c, { ok: false }, o(sent)), true, 'forward 2');
  assert.equal(words(c).filter((w) => /not usable/.test(w)).length, before, 'no swing line');
  Object.assign(c, { session: {}, autoAs: 'sub2', lastEnd: 'ok', limit: null });
  A.clearLimited('sub');
  assert.equal(M.backTo(c, o(sent)), true, 'back at once when Max is free again');
});

test('the auth pause ends, sign-in still refused: nothing goes back over three looks', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M, R } = S;
  R.noteRefused('sub', 'Claude answered 401', Date.now() + 50); // the ten-minute mark is gone, the record of the refusal stays
  const c = chat('sub2');
  for (let i = 0; i < 3; i++) {
    assert.equal(M.backTo(c, o([])), false);
    assert.equal(M.lookOn(c, o([])), false);
  }
  assert.equal(c.stops, 0);
});

test('the way back with agents, then empty notification turns: no false move line, no second Back on', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M, R } = S;
  R.saveRouterSessions({ [CONV]: { profile: 'sub2', at: Date.now() } }); // the old process's last requests
  const c = chat('sub2', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  const sent = [];
  assert.equal(M.backTo(c, o(sent)), true);
  await settle();
  for (let i = 0; i < 3; i++) assert.equal(M.noteAnswer(c, { ok: true, usage: { output: 0 } }, o(sent)), false, 'a turn that asked nothing');
  R.saveRouterSessions({ [CONV]: { profile: 'sub', at: Date.now() + 5 } }); // Max answers the continue
  assert.equal(M.noteAnswer(c, { ok: true, usage: { output: 20 } }, o(sent)), false);
  assert.deepEqual(words(c), ['Back on Max: it is free again.', 'The move back ended 1 agent: Worker. Max is told to resume it.']);
});

test('the forward move, the router hand-offs move the record on: the line names Max 2, never Max', async (t) => {
  const S = await setup(t);
  const { M, R } = S;
  refuse(S);
  const c = chat('sub', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  const sent = [];
  assert.equal(M.lookOn(c, o(sent)), true);
  await settle();
  assert.ok(c.pendingMove && c.pendingMove.from === 'sub');
  R.saveRouterSessions({ [CONV]: { profile: 'sub', at: Date.now() + 5, handoff: { to: 'sub2', at: Date.now() + 5 } } });
  assert.equal(M.noteAnswer(c, { ok: true, usage: { output: 20 } }, o(sent)), true);
  assert.deepEqual(words(c).filter((w) => w.startsWith('Moved')), ['Moved to Max 2: Max refused its sign-in.']);
  R.saveRouterSessions({ [CONV]: { profile: 'sub2', at: Date.now() + 10 } });
  assert.equal(M.noteAnswer(c, { ok: true, usage: { output: 20 } }, o(sent)), false, 'no second line');
});

test('both refused, then Max 2 signs in: one line for the carry, and the agents the first prompt named are named again', async (t) => {
  const S = await setup(t);
  const { M, A, R } = S;
  refuse(S);
  const c = chat('sub', table(
    { taskId: 'a1', type: 'agent', title: 'Worker one', status: 'failed', summary: HANDOFF(R) },
    { taskId: 'a2', type: 'agent', title: 'Worker two', status: 'failed', summary: HANDOFF(R) },
  ), { lastAnswer: 'sub', lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'Failed to authenticate' } });
  const sent = [];
  assert.equal(await M.carryOn(c, { ok: false }, o(sent)), true);
  assert.match(sent[0], /agent a1; agent a2\./);
  // the next process runs as Max 2, which refuses too: the prompt's turn is cut
  Object.assign(c, { session: {}, autoAs: 'sub2', tasks: table(), pendingMove: null, lastEnd: 'limit', limit: { at: Date.now(), error: 'auth', text: 'Failed to authenticate' } });
  A.markLimited('sub2', { until: Date.now() + 10 * 60_000, reason: 'auth' });
  assert.equal(await M.carryOn(c, { ok: false }, o(sent)), false, 'nobody to move to: it waits');
  assert.ok(c.limitWait);
  const before = words(c).length;
  A.clearLimited('sub2');
  assert.equal(M.wakeIfFree(c, o(sent)), true);
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /The limit stopped this work: agent a1; agent a2\. Resume it/);
  R.saveRouterSessions({ [CONV]: { profile: 'sub2', at: Date.now() + 5 } });
  M.noteAnswer(c, { ok: true, usage: { output: 20 } }, o(sent));
  assert.deepEqual(words(c).slice(before), ['Max 2 is free again: carried on.'], 'one line');
});

test('the move back prompt is cut by a new limit of Max: the next move names the agents again', async (t) => {
  const S = await setup(t, { returnToPreferred: true });
  const { M, A } = S;
  const c = chat('sub2', table({ taskId: 'a1', type: 'agent', title: 'Worker', status: 'running' }));
  const sent = [];
  assert.equal(M.backTo(c, o(sent)), true);
  await settle();
  assert.match(sent[0], /The move back ended this work: agent a1\./);
  Object.assign(c, { session: {}, autoAs: 'sub', tasks: table() }); // the next process runs as Max; the agent is not resumed yet
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'rate_limit' }); // Max answered once, then its limit
  await M.carryOn(c, { ok: true, usage: { output: 20 } }, o(sent)); // the router served the cut turn on Max 2
  await settle();
  assert.equal(sent.length, 2, 'the move owes the prompt');
  assert.match(sent[1], /agent a1\. Resume it/);
  // a turn that answered where it stays takes the list up
  Object.assign(c, { session: {}, autoAs: 'sub2' });
  await M.carryOn(c, { ok: true, usage: { output: 20 } }, o(sent));
  assert.equal(c.resumeOwed, null);
});

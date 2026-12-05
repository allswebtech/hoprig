// "Carry on after a restart" (src/chat/restart.mjs, feature.mjs resumeCut): a chat that was working when the dashboard
// stopped goes on by itself once the dashboard is up again: one line, and Hoprig's own continue message that names the
// work the restart stopped. On the stand-in Claude Code (fixtures/fake-claude.mjs) and the dashboard's own chat
// feature, stopped and started again on the same chats file. Labels: Max, Max 2.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('restartcarry');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const { restartWay, restartPrompt } = await import('../../src/chat/restart.mjs');
const { claude } = await import('../../src/chat/engines/claude.mjs');
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token, built so that no source line looks like a key
writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });
const POSIX = { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 90_000 };
const PROMPT = /^The dashboard restarted while you were working\. A step that was running may already have been done: check before you repeat it\. Continue from where you stopped\./;
const LINE = /^The dashboard restarted at \d\d:\d\d\. Carrying on\.$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fn();
    if (r) return r;
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** A dashboard's chat feature on its own chats file; restart() stops it (as the dashboard's own stop does) and starts it again. */
function dashboard(t, name, extra = {}) {
  const proj = path.join(box.root, 'proj', name);
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const file = path.join(box.root, `${name}.json`);
  const starts = [];
  const resolveEnv = async (profile) => {
    const as = profile === 'auto' ? ['sub', 'sub2'].find((n) => !(n in A.unavailableProfiles())) : profile;
    starts.push({ as, at: Date.now() });
    return { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${as}` };
  };
  const make = () => {
    const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page', onTick: () => () => {} };
    const f = chatFeature(ctx, { file, command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv, restartGapMs: 400, ...extra });
    f.start();
    return f;
  };
  const d = { f: make(), starts, file, proj };
  t.after(() => d.f.close());
  d.route = (method, url, req = {}) => {
    const r = d.f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  d.events = async (id) => (await d.route('GET', `/api/chats/${id}`)).events;
  d.notices = async (id) => (await d.events(id)).filter((e) => e.kind === 'notice').map((e) => e.text);
  d.prompts = async (id) => (await d.events(id)).filter((e) => e.kind === 'user' && PROMPT.test(e.text || ''));
  d.restart = async (between = () => {}) => {
    await d.f.close();
    await between();
    d.f = make();
  };
  d.open = async (text, profile = 'sub') => {
    const c = await d.f.open({ dir: proj, profile, text });
    await until('the first turn', async () => (await d.events(c.id)).some((e) => e.kind === 'turn-end'));
    return c.id;
  };
  return d;
}

const agentOf = async (d, id) => until('the background agent', async () => {
  const r = JSON.parse(fs.readFileSync(d.file, 'utf8')).find((x) => x.id === id);
  return r && r.working && r.working.work.find((w) => w.type === 'agent');
});

test('on: a background agent runs at the restart: one line, and the continue message names the agent', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order' });
  assert.equal(A.getAutoSwitch().carryRestart, true, 'on by default where Auto mode is on');
  const d = dashboard(t, 'agent');
  const id = await d.open('bgagent 60000');
  const agent = await agentOf(d, id);
  await d.restart();
  const [p] = await until('the continue message', async () => (await d.prompts(id)).length && d.prompts(id));
  assert.match(p.text, new RegExp(`${PROMPT.source.slice(1)} The restart stopped this work: agent ${agent.taskId}\\. Resume it \\(for a workflow, Workflow resume with its id\\) and do not start it over\\.$`));
  await sleep(600);
  assert.equal((await d.prompts(id)).length, 1, 'once');
  assert.equal((await d.notices(id)).filter((x) => LINE.test(x)).length, 1, (await d.notices(id)).join(' | '));
  assert.ok(!(await d.notices(id)).some((x) => /during this turn/.test(x)), 'not the line of before');
  assert.deepEqual(d.starts.map((s) => s.as), ['sub', 'sub'], 'started again by Hoprig itself');
});

test('a dashboard that ended without its own stop: what the record kept at the last change carries the chat on', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'crash');
  const id = await d.open('bgagent 60000');
  const agent = await agentOf(d, id);
  const kept = fs.readFileSync(d.file, 'utf8'); // the file as a killed dashboard left it: no cut in it
  assert.ok(!JSON.parse(kept)[0].cut);
  await d.restart(() => fs.writeFileSync(d.file, kept));
  const [p] = await until('the continue message', async () => (await d.prompts(id)).length && d.prompts(id));
  assert.match(p.text, new RegExp(`agent ${agent.taskId}\\. Resume it`));
});

test('a chat at rest gets nothing after a restart', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'rest');
  const id = await d.open('hello');
  await d.restart();
  await sleep(800);
  assert.equal((await d.prompts(id)).length, 0);
  assert.ok(!(await d.notices(id)).some((x) => /restarted/.test(x)));
  assert.equal(d.starts.length, 1, 'nothing started');
});

test('off: the one line of before, nothing sent', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: false });
  const d = dashboard(t, 'off');
  const id = await d.open('bgagent 60000');
  await agentOf(d, id);
  await d.restart();
  await until('the line', async () => (await d.notices(id)).some((x) => /^The dashboard restarted at \d\d:\d\d during this turn\.$/.test(x)));
  await sleep(800);
  assert.equal((await d.prompts(id)).length, 0);
  assert.equal(d.starts.length, 1);
});

test('a record from an older close with only a cut (no working): the one line of before, nothing sent', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'onlycut');
  const id = await d.open('bgagent 60000');
  await agentOf(d, id);
  await d.restart(() => {
    // as an older close wrote it: whether a question for the person was open is not known
    const list = JSON.parse(fs.readFileSync(d.file, 'utf8'));
    for (const r of list) delete r.working;
    assert.ok(list.find((r) => r.id === id).cut, 'the close wrote its cut');
    fs.writeFileSync(d.file, JSON.stringify(list));
  });
  await until('the line', async () => (await d.notices(id)).some((x) => /^The dashboard restarted at \d\d:\d\d during this turn\.$/.test(x)));
  await sleep(800);
  assert.equal((await d.prompts(id)).length, 0, 'nothing sent');
  assert.ok(!(await d.notices(id)).some((x) => LINE.test(x)), (await d.notices(id)).join(' | '));
  assert.equal(d.starts.length, 1, 'nothing started');
});

test('stopped by the person before the restart: it stays stopped', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'handstop');
  const id = await d.open('bgagent 60000');
  await agentOf(d, id);
  await d.route('POST', `/api/chats/${id}/stop`, { body: {} });
  await d.restart();
  await sleep(800);
  assert.equal((await d.prompts(id)).length, 0);
  assert.equal(d.starts.length, 1);
});

test('a second restart within a minute sends nothing again', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'twice');
  const id = await d.open('bgagent 60000');
  await agentOf(d, id);
  await d.restart();
  await until('the continue message', async () => (await d.prompts(id)).length);
  await until('its answer', async () => {
    const ev = await d.events(id);
    return ev.slice(ev.findIndex((e) => e.kind === 'user' && PROMPT.test(e.text || ''))).some((e) => e.kind === 'turn-end');
  });
  await d.route('POST', `/api/chats/${id}/send`, { body: { text: 'bgagent 60000' } });
  await until('working again', async () => JSON.parse(fs.readFileSync(d.file, 'utf8'))[0].working);
  await d.restart();
  await sleep(800);
  assert.equal((await d.prompts(id)).length, 1, 'one continue message for the two restarts');
});

test('a second stop before a chat is carried on: that chat keeps its work and goes on at the next start', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'late', { restartGapMs: 4000 });
  const one = await d.open('bgagent 60000');
  const two = await d.open('bgagent 60000');
  await agentOf(d, one);
  const agent = await agentOf(d, two);
  await d.restart();
  await until('the first chat carried on', async () => (await d.prompts(one)).length);
  assert.ok(!(await d.notices(two)).some((x) => LINE.test(x)), 'no "Carrying on." before its own turn came');
  const rec = JSON.parse(fs.readFileSync(d.file, 'utf8')).find((x) => x.id === two);
  assert.ok(rec.working && !rec.restartCarried, 'its record still says it was working');
  await d.restart(); // within the gap: the late chat's turn never came
  const [p] = await until('the late chat carried on', async () => (await d.prompts(two)).length && d.prompts(two));
  assert.match(p.text, new RegExp(`agent ${agent.taskId}\\. Resume it`));
  assert.equal((await d.notices(two)).filter((x) => LINE.test(x)).length, 1);
});

test('off, a long conversation: the line of before is said after its read (which starts the page over)', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: false });
  const d = dashboard(t, 'offlong');
  const id = await d.open('bgagent 60000');
  await agentOf(d, id);
  const rec = JSON.parse(fs.readFileSync(d.file, 'utf8')).find((x) => x.id === id);
  const file = claude.file(d.proj, rec.conversationId || id);
  await d.restart(() => fs.appendFileSync(file, JSON.stringify({ type: 'x-pad', pad: 'x'.repeat(40_000) }) + '\n')); // over WHOLE_MAX: read later, in pieces
  await sleep(1500); // the read of its last part is done by now
  assert.ok((await d.notices(id)).some((x) => /^The dashboard restarted at \d\d:\d\d during this turn\.$/.test(x)), (await d.notices(id)).join(' | '));
});

/** A chat whose reply streams `words` and then waits (the stand-in's "halftext"): open, not waited to its end. */
const halfReply = async (d, words) => {
  const c = await d.f.open({ dir: d.proj, profile: 'sub', text: `halftext ${words}` });
  await until('the reply streams', async () => (await d.route('GET', `/api/chats/${c.id}`)).live.some((b) => b.kind === 'text' && b.text === words));
  return c.id;
};
const shown = async (d, id) => (await d.events(id)).filter((e) => e.kind === 'text' || e.kind === 'notice').map((e) => e.text);

test('off: a reply cut in the middle by a stop shows its text up to the cut, then the line of the restart', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: false });
  const d = dashboard(t, 'halfoff');
  const words = 'The cart total is now 12 euros and the next step';
  const id = await halfReply(d, words);
  await d.restart();
  await until('the line', async () => (await d.notices(id)).some((x) => /during this turn/.test(x)));
  const said = await shown(d, id);
  assert.equal(said.length, 2, said.join(' | '));
  assert.equal(said[0], words, 'the text up to the cut');
  assert.match(said[1], /^The dashboard restarted at \d\d:\d\d during this turn\.$/);
  const rec = JSON.parse(fs.readFileSync(d.file, 'utf8')).find((x) => x.id === id);
  assert.ok(!rec.cut, 'kept once: the record has nothing of it after the start');
});

test('on: a reply cut in the middle by a stop shows its text up to the cut, then the line, then goes on', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'halfon');
  const words = 'Part one of the plan is written, part two';
  const id = await halfReply(d, words);
  await d.restart();
  await until('the continue message', async () => (await d.prompts(id)).length);
  const said = await shown(d, id);
  assert.equal(said[0], words, said.join(' | '));
  assert.match(said[1], LINE);
  assert.equal(said.filter((x) => x === words).length, 1, 'once');
});

test('a provider out at the start: the chat goes on under the next one; two chats start one after the other', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'two');
  const one = await d.open('bgagent 60000');
  const two = await d.open('bgagent 60000', 'sub2');
  await agentOf(d, one);
  await agentOf(d, two);
  await d.restart(() => A.markLimited('sub', { until: Date.now() + 3600_000 }));
  await until('both continue messages', async () => (await d.prompts(one)).length && (await d.prompts(two)).length);
  const again = d.starts.slice(2);
  assert.deepEqual(again.map((s) => s.as).sort(), ['sub2', 'sub2'], 'Max is out: the chat on Max went on under Max 2');
  assert.ok(again[1].at - again[0].at >= 350, `a gap between the two starts: ${again[1].at - again[0].at} ms`);
  assert.equal((await d.route('GET', `/api/chats/${one}`)).profile.name, 'sub2');
  A.clearLimited('sub');
});

test('the provider it ran as is out at the start: the one line says where it carries on, and why', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const d = dashboard(t, 'under');
  const id = await d.open('bgagent 60000');
  await agentOf(d, id);
  await d.restart(() => A.markLimited('sub', { until: Date.now() + 3600_000 }));
  await until('the continue message', async () => (await d.prompts(id)).length);
  const lines = (await d.notices(id)).filter((x) => /^The dashboard restarted/.test(x));
  assert.equal(lines.length, 1, lines.join(' | '));
  assert.match(lines[0], /^The dashboard restarted at \d\d:\d\d\. Carrying on under Max 2: Max reached its limit\.$/);
  A.clearLimited('sub');
});

test('an Auto chat whose account refused its sign-in: carried on under Max 2, said once (not again at its answer)', POSIX, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', carryRestart: true });
  const { saveRouterSessions } = await import('../../src/routerstate.mjs');
  let conv = null;
  // The router writes down who serves the conversation: the stand-in start does it here.
  const resolveEnv = async (profile) => {
    const as = profile === 'auto' ? ['sub', 'sub2'].find((n) => !(n in A.unavailableProfiles())) : profile;
    if (conv) saveRouterSessions({ [conv]: { profile: as, at: Date.now() } });
    return { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${as}` };
  };
  const d = dashboard(t, 'underauto', { resolveEnv });
  const id = await d.open('bgagent 60000', 'auto');
  await agentOf(d, id);
  const rec = JSON.parse(fs.readFileSync(d.file, 'utf8')).find((x) => x.id === id);
  conv = rec.conversationId || id;
  saveRouterSessions({ [conv]: { profile: 'sub', at: Date.now() } });
  await d.restart(() => A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'auth' }));
  await until('the continue message and its answer', async () => {
    const ev = await d.events(id);
    const i = ev.findIndex((e) => e.kind === 'user' && PROMPT.test(e.text || ''));
    return i >= 0 && ev.slice(i).some((e) => e.kind === 'turn-end');
  });
  await sleep(300);
  const notices = await d.notices(id);
  const lines = notices.filter((x) => /^The dashboard restarted/.test(x));
  assert.equal(lines.length, 1, notices.join(' | '));
  assert.match(lines[0], /^The dashboard restarted at \d\d:\d\d\. Carrying on under Max 2: Max refused its sign-in\.$/);
  assert.ok(!notices.some((x) => /^(Moved to|Back on|Answered by)/.test(x)), notices.join(' | '));
  A.clearLimited('sub');
});

test('who is never carried on: switch off, Tia, another coding tool, a question open, carried a moment ago', () => {
  A.setAutoSwitch({ carryRestart: true });
  const c = (o = {}) => ({ engine: { id: 'claude' }, byTia: false, restoredMark: null, handStop: false, restartCarried: null, ...o });
  const was = { turn: true, asked: false, work: [] };
  assert.equal(restartWay(c(), was), 'carry');
  assert.equal(restartWay(c({ byTia: true }), was), 'old');
  assert.equal(restartWay(c({ hers: true }), was), 'old', 'a chat marked hers (her door, Do it, her schedule)');
  assert.equal(restartWay(c({ hers: true, paidBudget: true }), was), 'old', 'a part of her Lead on her paid budget');
  assert.equal(restartWay(c({ paidBudget: true }), was), 'old');
  assert.equal(restartWay(c({ restoredMark: { at: 1 } }), was), 'old');
  assert.equal(restartWay(c({ engine: { id: 'opencode' } }), was), 'old');
  assert.equal(restartWay(c({ handStop: true }), was), 'old');
  assert.equal(restartWay(c(), { ...was, asked: true }), 'old', 'a question open for the person: only the question');
  assert.equal(restartWay(c({ restartCarried: Date.now() - 30_000 }), was), 'old');
  assert.equal(restartWay(c({ restartCarried: Date.now() - 61_000 }), was), 'carry');
  A.setAutoSwitch({ carryRestart: false });
  assert.equal(restartWay(c(), was), 'old');
  assert.equal(restartPrompt({ work: [{ type: 'workflow', taskId: 'w1' }, { type: 'shell', taskId: 'b1' }, { type: 'agent', taskId: 'bad id' }] }).replace(PROMPT, ''), ' The restart stopped this work: workflow w1. Resume it (for a workflow, Workflow resume with its id) and do not start it over. Ended by the restart: shell b1 (run it again if it is still needed).');
});

test('the default: on for a new install (kept at its first save) and where Auto mode is on, off where it is off', () => {
  saveConfig({ autoSwitch: null });
  assert.equal(A.getAutoSwitch().carryRestart, true, 'a new install');
  A.setAutoSwitch({ enabled: false });
  assert.equal(A.getAutoSwitch().carryRestart, true, 'its first save keeps it on');
  saveConfig({ autoSwitch: { enabled: false, order: [] } });
  assert.equal(A.getAutoSwitch().carryRestart, false, 'an install with Auto mode off');
  saveConfig({ autoSwitch: { enabled: true, order: [] } });
  assert.equal(A.getAutoSwitch().carryRestart, true, 'an install with Auto mode on');
});

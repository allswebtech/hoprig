// Auto goes back to the first free provider, on the stand-in Claude Code (fixtures/fake-claude.mjs): a chat STARTED on the
// second provider while the first was at its limit; the first is free again while a background agent runs: nothing is
// ended; when the agent and its result turn are over, the watcher's look ends the idle process, and the next message
// starts as the first provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('autobacklive');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token, built so that no source line looks like a key
writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });
A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'] });

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw new Error(`timed out waiting for ${what}`);
};

test('back 12: started while the first was marked; the mark clears while a background agent runs: no restart; it ends: one restart as the first', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 90_000 }, async (t) => {
  const proj = path.join(box.root, 'proj', 'shop');
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  let tick = null;
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page', onTick: (fn) => { tick = fn; return () => { tick = null; }; } };
  const starts = [];
  const resolveEnv = async () => {
    const first = ['sub', 'sub2'].find((n) => !(n in A.unavailableProfiles()));
    starts.push(first);
    return { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${first}` };
  };
  const f = chatFeature(ctx, { file: path.join(box.root, 'chats.json'), command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv });
  t.after(() => f.close());
  f.start();
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  const events = async (id) => (await route('GET', `/api/chats/${id}`)).events;
  const turnEnds = async (id) => (await events(id)).filter((e) => e.kind === 'turn-end').length;
  const said = async (id) => (await events(id)).filter((e) => e.kind === 'notice').map((e) => e.text);

  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c = await f.open({ dir: proj, profile: 'auto', text: 'bgagent 2500' });
  await until('the first turn', async () => (await turnEnds(c.id)) >= 1);
  assert.deepEqual(starts, ['sub2'], 'started as the second provider');
  A.clearLimited('sub'); // the first is free again, an agent runs
  for (let i = 0; i < 3; i++) await tick([]);
  assert.deepEqual(starts, ['sub2']);
  const seen = await route('GET', `/api/chats/${c.id}`);
  assert.equal(seen.autoAs, 'Max 2', 'the page learns which account the process runs as');
  assert.deepEqual(seen.backWait, { name: 'auto', label: 'Max', work: '1 agent' }, 'and what the way back waits for');
  assert.equal((await said(c.id)).filter((x) => /goes back to it when its background work has ended: 1 agent/.test(x)).length, 1, 'one waiting line');
  await until('the agent\'s own turn', async () => (await turnEnds(c.id)) >= 2);
  await until('the move', async () => { await tick([]); return (await said(c.id)).includes('Back on Max: it is free again.'); });
  await route('POST', `/api/chats/${c.id}/send`, { body: { text: 'hello' } });
  await until('the next turn', async () => (await turnEnds(c.id)) >= 3);
  assert.deepEqual(starts, ['sub2', 'sub'], 'one restart, as the first provider');
});

test('back 7/8 on the route: background work refuses with its list; end:true ends it, and the agents are named to the model', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 90_000 }, async (t) => {
  const proj = path.join(box.root, 'proj', 'shop2');
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page' };
  const f = chatFeature(ctx, { file: path.join(box.root, 'chats2.json'), command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv: async () => ({ ...process.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/as/sub2' }) });
  t.after(() => f.close());
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  const events = async (id) => (await route('GET', `/api/chats/${id}`)).events;
  const turnEnds = async (id) => (await events(id)).filter((e) => e.kind === 'turn-end').length;
  const c = await f.open({ dir: proj, profile: 'auto', text: 'bgagent 60000' });
  await until('the first turn', async () => (await turnEnds(c.id)) >= 1);
  await assert.rejects(route('POST', `/api/chats/${c.id}/provider`, { body: { profile: 'sub' } }), (e) => e.status === 409 && e.details.code === 'background' && e.details.tasks.length === 1 && e.details.tasks[0].type === 'agent');
  const r = await route('POST', `/api/chats/${c.id}/provider`, { body: { profile: 'sub', end: true } });
  assert.equal(r.ended, '1 agent');
  await until('the continue message', async () => (await turnEnds(c.id)) >= 2);
  const ev = await events(c.id);
  assert.ok(ev.some((e) => e.kind === 'notice' && e.text === 'You ended 1 agent.'));
  assert.ok(ev.some((e) => e.kind === 'user' && /Resume it .* agent [A-Za-z0-9_-]+\./.test(e.text || '')), 'the model is told which agent to resume');
});

test('Go back now with an agent running: one line for the way back, the answer of Max says nothing again', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 90_000 }, async (t) => {
  const { saveRouterSessions } = await import('../../src/routerstate.mjs');
  const proj = path.join(box.root, 'proj', 'shop3');
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page' };
  const resolveEnv = async () => ({ ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${['sub', 'sub2'].find((n) => !(n in A.unavailableProfiles()))}` });
  const f = chatFeature(ctx, { file: path.join(box.root, 'chats3.json'), command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv });
  t.after(() => f.close());
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  const events = async (id) => (await route('GET', `/api/chats/${id}`)).events;
  const turnEnds = async (id) => (await events(id)).filter((e) => e.kind === 'turn-end').length;
  const said = async (id) => (await events(id)).filter((e) => e.kind === 'notice').map((e) => e.text);
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c = await f.open({ dir: proj, profile: 'auto', text: 'hello' });
  await until('the first turn', async () => (await turnEnds(c.id)) >= 1);
  const conv = (await route('GET', `/api/chats/${c.id}`)).conversationId;
  assert.ok(conv);
  saveRouterSessions({ [conv]: { profile: 'sub2', at: Date.now() } }); // the router served it as Max 2
  await route('POST', `/api/chats/${c.id}/send`, { body: { text: 'bgagent 60000' } });
  await until('the second turn', async () => (await turnEnds(c.id)) >= 2);
  A.clearLimited('sub');
  saveRouterSessions({ [conv]: { profile: 'sub', at: Date.now() + 1000 } }); // what the router writes when Max answers the continue
  const r = await route('POST', `/api/chats/${c.id}/provider`, { body: { profile: 'auto', end: true } });
  assert.equal(r.ended, '1 agent');
  await until('the continue message', async () => (await turnEnds(c.id)) >= 3);
  await new Promise((res) => setTimeout(res, 100));
  assert.deepEqual((await said(c.id)).filter((x) => /^Back on|^Moved to/.test(x)), ['Back on Max. You ended 1 agent.']);
});

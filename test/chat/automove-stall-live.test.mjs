// The stall of an Auto chat, on the stand-in Claude Code (fixtures/fake-claude.mjs) and the dashboard's own chat
// feature: no turn runs, a background shell runs, the first provider's sign-in is refused. The watcher's look moves the
// chat to the next provider by itself, Hoprig sends the continue prompt naming the shell, and nobody types anything.
// And the way back with backWhen "now": the agent that runs is ended, the process starts as the first provider, and
// the continue prompt names the agent. Labels: Max, Max 2.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('autostalllive');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const R = await import('../../src/routerstate.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token, built so that no source line looks like a key
writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('a') } });
writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: tail('b') } });

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw new Error(`timed out waiting for ${what}`);
};

function dashboard(t, name) {
  const proj = path.join(box.root, 'proj', name);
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
  const f = chatFeature(ctx, { file: path.join(box.root, `${name}.json`), command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv });
  t.after(() => f.close());
  f.start();
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  const events = async (id) => (await route('GET', `/api/chats/${id}`)).events;
  return { f, starts, route, events, tick: () => tick && tick([]), proj };
}

test('the live stall: no turn, a background shell, Max refused: the look moves the chat to Max 2 and Hoprig carries on', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 90_000 }, async (t) => {
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', returnToPreferred: false });
  const d = dashboard(t, 'stall');
  const c = await d.f.open({ dir: d.proj, profile: 'auto', text: 'bgsleep' });
  await until('the first turn', async () => (await d.events(c.id)).some((e) => e.kind === 'turn-end'));
  assert.deepEqual(d.starts, ['sub']);
  // the router refused Max for this conversation (its marks, as the real run wrote them); no turn runs, the shell does
  A.markLimited('sub', { until: Date.now() + 10 * 60_000, reason: 'auth', text: 'Claude answered 401' });
  R.noteRefused('sub', 'Claude answered 401', Date.now() + 50);
  await d.tick();
  const prompt = await until('the continue prompt', async () => (await d.events(c.id)).find((e) => e.kind === 'user' && /^Continue from where you stopped\./.test(e.text || '')));
  assert.match(prompt.text, /Ended by the move: shell [A-Za-z0-9_-]+ \(run it again if it is still needed\)\.$/);
  await until('the restart', async () => d.starts.length >= 2);
  assert.deepEqual(d.starts, ['sub', 'sub2'], 'one restart, as Max 2');
  await until('the line', async () => (await d.events(c.id)).some((e) => e.kind === 'notice' && e.text === 'Moved to Max 2: Max refused its sign-in.'));
  const notices = (await d.events(c.id)).filter((e) => e.kind === 'notice').map((e) => e.text);
  assert.ok(notices.includes('The move ended 1 shell (wait in the background): Max 2 is told to run it again if needed.'), notices.join(' | '));
  assert.ok(!notices.some((x) => /when its background work has ended|send it again/.test(x)), 'no waiting line, nothing lost');
  for (let i = 0; i < 3; i++) await d.tick();
  assert.deepEqual(d.starts, ['sub', 'sub2'], 'no second move');
});

test('the way back with backWhen now: an agent runs on Max 2, Max is free again: back at once, the agent resumed', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 90_000 }, async (t) => {
  R.clearRefused('sub');
  A.clearLimited('sub');
  A.setAutoSwitch({ enabled: true, order: ['sub', 'sub2'], mode: 'order', returnToPreferred: true });
  assert.equal(A.getAutoSwitch().backWhen, 'now', 'an install that asked for the first provider goes back at once');
  const d = dashboard(t, 'back');
  A.markLimited('sub', { until: Date.now() + 3600_000 });
  const c = await d.f.open({ dir: d.proj, profile: 'auto', text: 'bgagent 60000' });
  await until('the first turn', async () => (await d.events(c.id)).some((e) => e.kind === 'turn-end'));
  assert.deepEqual(d.starts, ['sub2']);
  A.clearLimited('sub');
  await d.tick();
  const prompt = await until('the continue prompt', async () => (await d.events(c.id)).find((e) => e.kind === 'user' && /The move back ended this work: agent [A-Za-z0-9_-]+\. Resume it/.test(e.text || '')));
  assert.ok(prompt);
  await until('the restart', async () => d.starts.length >= 2);
  assert.deepEqual(d.starts, ['sub2', 'sub'], 'one restart, as Max');
  const notices = (await d.events(c.id)).filter((e) => e.kind === 'notice').map((e) => e.text);
  assert.ok(notices.includes('Back on Max: it is free again.'), notices.join(' | '));
  assert.ok(notices.some((x) => /^The move back ended 1 agent/.test(x)), notices.join(' | '));
  assert.ok(!notices.some((x) => /goes back to it when its background work has ended/.test(x)), 'it did not wait for the agent');
});

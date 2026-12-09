// The model's context window a result named is kept in the chat's record with the model setting and the provider it
// was named for (src/chat/chat.mjs knownWindow): after a restart of the dashboard an existing chat's page data has it
// before any answer (the used size comes with the first reply), a fork takes it along, and another model or another provider shows none until its own answer, never the old one.
// The routes run against the stand-in Claude Code (fixtures/fake-claude.mjs), whose result names a window of 200000.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('modelwindow');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const { Chat, windowRecord } = await import('../../src/chat/chat.mjs');
const { hear } = await import('../../src/chat/hear.mjs');
writeProfile('work', { label: 'Work', env: { ANTHROPIC_API_KEY: 'sk-test-not-real' } });

const until = async (what, fn, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw new Error(`timed out waiting for ${what}`);
};

test('a result\'s window is kept with its model and provider; another model or provider shows none, never the old one', () => {
  const c = new Chat({ id: crypto.randomUUID(), cwd: box.root, profile: 'gw', model: 'opus', command: { command: process.execPath, args: [] } });
  const records = [];
  c.on('record', () => records.push(c.record().modelWindow));
  assert.equal(c.usageView().contextWindow, undefined, 'a new chat: not known until its first answer');
  hear(c, { kind: 'usage', costTotal: 0.1, contextWindow: 1000000 });
  assert.deepEqual(c.record().modelWindow, { window: 1000000, model: 'opus', profile: 'gw' });
  assert.equal(records.length, 1, 'the record is written when it changes');
  hear(c, { kind: 'usage', costTotal: 0.2, contextWindow: 1000000 });
  assert.equal(records.length, 1, 'the same window again: not written again');
  assert.equal(c.usageView().contextWindow, 1000000);
  c.model = 'sonnet';
  assert.equal(c.usageView().contextWindow, undefined, 'another model: none until its answer');
  c.model = 'opus';
  c.profile = 'sub';
  assert.equal(c.usageView().contextWindow, undefined, 'another provider: none until its answer');
  c.profile = 'gw';
  assert.equal(c.usageView().contextWindow, 1000000);
  // A record: kept whole, or not at all
  const back = new Chat({ id: crypto.randomUUID(), cwd: box.root, profile: 'gw', model: 'opus', modelWindow: { window: 1000000, model: 'opus', profile: 'gw' }, command: { command: process.execPath, args: [] } });
  assert.equal(back.usageView().contextWindow, 1000000, 'restored: shown at once');
  const auto = new Chat({ id: crypto.randomUUID(), cwd: box.root, profile: 'gw', modelWindow: { window: 1000000, model: null, profile: 'gw' }, command: { command: process.execPath, args: [] } });
  assert.equal(auto.usageView().contextWindow, 1000000, 'the tool\'s own model (no model set) is a model setting too');
  for (const bad of [null, 5, { window: '1000000', model: 'opus', profile: 'gw' }, { window: 0, model: 'opus', profile: 'gw' }, { window: 1000000, model: 3, profile: 'gw' }, { window: 1000000, model: 'opus' }]) assert.equal(windowRecord(bad), null, JSON.stringify(bad));
});

test('after a restart an existing chat\'s page data has its model window before any answer; a fork takes it along', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 60_000 }, async (t) => {
  const proj = path.join(box.root, 'proj', 'shop');
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page' };
  const file = path.join(box.root, 'chats.json');
  const feature = () => chatFeature(ctx, { file, command: { command: process.execPath, args: [FAKE] }, idleMs: 400, resolveEnv: async () => ({ ...process.env }) });
  const routeOf = (f) => (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  const f1 = feature();
  const route1 = routeOf(f1);
  const opened = await f1.open({ dir: proj, profile: 'work', text: 'look over the shop' });
  await until('the first turn', async () => (await route1('GET', `/api/chats/${opened.id}`)).events.some((e) => e.kind === 'turn-end'));
  assert.deepEqual(f1.recordOf(opened.id).modelWindow, { window: 200000, model: null, profile: 'work' }, 'kept in the record');
  const fork = await route1('POST', `/api/chats/${opened.id}/fork`, { body: {} });
  assert.deepEqual(f1.recordOf(fork.id).modelWindow, { window: 200000, model: null, profile: 'work' }, 'a fork takes it along');
  await until('the records written', () => {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(saved) ? saved : saved.chats || [];
    return list.filter((r) => r.modelWindow).length >= 2;
  });
  await f1.close();
  // A restart: the chats come back from the file, no process runs, no answer came yet
  const f2 = feature();
  t.after(() => f2.close());
  const route2 = routeOf(f2);
  await until('the chats restored', async () => !!f2.recordOf(opened.id));
  for (const id of [opened.id, fork.id]) {
    const v = await route2('GET', `/api/chats/${id}`);
    assert.equal(v.running, false, 'no process yet');
    assert.equal(v.usage.contextWindow, 200000, `${id === fork.id ? 'the fork' : 'the chat'}: its model window, before any answer`);
  }
});

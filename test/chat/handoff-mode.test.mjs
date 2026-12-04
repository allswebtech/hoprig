// Continue in Terminal starts Claude Code in the mode the chat showed. A chat with no saved mode shows Manual (web/chat/words.js
// modeOf) and its process reports Claude Code's "default"; the terminal must start in it too, never in what Claude Code
// picks by itself in a terminal (auto mode, on newer versions). The route driven with stand-ins.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-handoffmode-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_PROFILES_DIR = path.join(tmp, 'profiles');
process.env.HOPRIG_WORKSPACE_DIR = path.join(tmp, 'ws');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { handoffRoutes } = await import('../../src/chat/handoff.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { hoprigVersion } = await import('../../src/handsoff.mjs');
writeProfile('work', { label: 'Work', env: { ANTHROPIC_API_KEY: 'sk-test-not-real' } });

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const CONV = 'c0ffee00-0000-4000-8000-00000000016a';

async function start(permissionMode, { config = { handsOff: { offered: false } }, chat: extra = {} } = {}) {
  const started = [];
  const chat = { id: CONV, conversationId: CONV, engine: { id: 'claude', exists: async () => true }, cwd: tmp, profile: 'work', permissionMode, busy: () => false, o: {}, emit() {}, stopAndWait: async () => {}, ...extra };
  const ctx = {
    HttpError, config: () => config, root: false, backend: { list: async () => [] }, poke() {},
    readJson: async (req) => req.body || {},
    deck: { start: async (o) => { started.push(o); return 'shop'; } },
  };
  const o = {
    chats: new Map([[CONV, chat]]), make() {}, save() {}, load() {}, chatOr404: () => chat, memory: { last: () => null }, models: () => [],
    openChatOf: () => null, freeId: (id) => id, terminalOf: async () => null, claim: async (id, fn) => ({ started: await fn() }),
    serial: (id, fn) => fn(), forget() {}, auto: { name: 'auto', on: () => false }, handedFile: path.join(tmp, 'state', 'handed.json'),
  };
  const routes = handoffRoutes(ctx, o);
  const r = routes.find(([m, re]) => m === 'POST' && re.test(`/api/chats/${CONV}/terminal`));
  await r[2]({ body: {} }, r[1].exec(`/api/chats/${CONV}/terminal`));
  return started[0];
}

async function handOff(permissionMode) {
  const f = (await start(permissionMode)).flags;
  const i = f.indexOf('--permission-mode');
  return i >= 0 ? f[i + 1] : null;
}

test('CHATS-16: a chat shown as Manual goes on in a terminal in Manual, saved or not', async () => {
  // "manual" is Claude Code's word for its "default" on the command line, and the one a chat reads back (from-session).
  assert.equal(await handOff(null), 'manual', 'no saved mode is Manual on the page: the terminal gets it too');
  assert.equal(await handOff('manual'), 'manual');
  assert.equal(await handOff('acceptEdits'), 'acceptEdits', 'another mode goes over as it is');
  assert.equal(await handOff('plan'), 'plan');
});

test('CHATS-14: the terminal says nothing of Hands-off unless a switch was on for the chat', { skip: process.platform === 'win32' }, async () => {
  const ON = { on: true, version: hoprigVersion(), at: 1 };
  assert.equal((await start(null, { config: { handsOff: {} } })).resetHandsOff === true, false, 'no switch on: nothing to stop, no banner');
  assert.equal((await start(null, { config: { handsOff: { projects: { [tmp]: ON } } } })).resetHandsOff === true, true, 'the project switch is on: the new run starts with its answers stopped');
  assert.equal((await start(null, { config: { handsOff: {} }, chat: { handsOff: ON } })).resetHandsOff === true, true, 'the chat switch was on');
  assert.equal((await start(null, { config: { handsOff: { projects: { [tmp]: ON } } }, chat: { handsOffStop: 'loop' } })).resetHandsOff === true, true, 'stopped in the chat after a loop: it stays stopped in the terminal');
  assert.equal((await start(null, { config: { handsOff: {} }, chat: { handsOffStop: 'reset' } })).resetHandsOff === true, false, 'back from a terminal once, no switch on: still nothing to say');
});

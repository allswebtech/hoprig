// The record of moves (src/movelog.mjs noteChat) gets the chat's carry-on after a dashboard restart (src/chat/restart.mjs
// carryAfterRestart) and its move by hand (POST /api/chats/<id>/provider, src/chat/feature.mjs): one record each.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('hlogchatnotes');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const { carryAfterRestart } = await import('../../src/chat/restart.mjs');
writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-a' } });
writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-b' } });
const file = path.join(box.state, 'moves.json');
const records = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
const POSIX = { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 60_000 };

test('HLOG-5 restart: a chat carried on after a restart leaves one carry record with the sentence restart', async () => {
  fs.rmSync(file, { force: true });
  const c = Object.assign(new EventEmitter(), { id: 'c0ffee21', profile: 'sub', engine: { id: 'claude' }, closed: false, moving: false, handStop: false, busy: () => false, push() {} });
  const sent = [];
  assert.equal(await carryAfterRestart(c, { turn: true, work: [] }, { auto: 'auto', label: (n) => n, send: async (x, text) => sent.push(text) }), true);
  assert.equal(sent.length, 1);
  assert.deepEqual(records().map((x) => [x.chat, x.from, x.to, x.kind, x.cause, x.carried, x.sentence]), [['c0ffee21', 'sub', 'sub', 'carry', 'restart', true, 'restart']]);
});

test('HLOG-5 hand: the person moving a chat to another provider leaves one record with the cause hand', POSIX, async (t) => {
  fs.rmSync(file, { force: true });
  const proj = path.join(box.root, 'proj', 'hand');
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page', onTick: () => () => {} };
  const f = chatFeature(ctx, { file: path.join(box.root, 'hand.json'), command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv: async () => ({ ...process.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' }) });
  f.start();
  t.after(() => f.close());
  const c = await f.open({ dir: proj, profile: 'sub' });
  const url = `/api/chats/${c.id}/provider`;
  const r = f.routes.find(([m, re]) => m === 'POST' && re.test(url));
  await r[2]({ headers: {}, body: { profile: 'sub2' } }, r[1].exec(url), new URLSearchParams(), null);
  assert.deepEqual(records().map((x) => [x.chat, x.from, x.to, x.kind, x.cause, x.carried]), [[c.id, 'sub', 'sub2', 'move', 'hand', false]]);
});

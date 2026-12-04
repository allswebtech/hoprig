// K2's twin of the real run (K1 (1)) with the fake Claude Code: a chat of the chat feature in a folder with a connector
// of Hoprig's list starts with --mcp-config <its run file> and nothing else added; the file is there while its process
// runs and goes when it ends; a chat in another folder starts with the arguments of today.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const box = sandbox('connectors-start');
test.after(() => box.cleanup());
const FAKE = path.join(import.meta.dirname, '..', 'chat', 'fixtures', 'fake-claude.mjs');
const KEY = 'standin-' + 'start-key-4a5b';

test('K2: a real chat start gets one --mcp-config with its run file, gone when the process ends; elsewhere today', { skip: SHELL_STANDINS.skip }, async (t) => {
  const { chatFeature } = await import('../../src/chat/feature.mjs');
  const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
  const { joinMore } = await import('../../src/connectors/more.mjs');
  const { keepReview } = await import('../../src/connectors/reviews.mjs');
  const { loadConfig } = await import('../../src/config.mjs');
  const proj = path.join(box.workspace, 'acme');
  const other = path.join(box.workspace, 'other');
  for (const d of [proj, other]) fs.mkdirSync(d, { recursive: true });
  const argsFile = path.join(box.root, 'args.jsonl');
  process.env.FAKE_CLAUDE_ARGS = argsFile;
  t.after(() => delete process.env.FAKE_CLAUDE_ARGS);
  const file = path.join(box.root, 'chats.json');
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  fs.writeFileSync(file, JSON.stringify([a, b].map((id, i) => ({ id, conversationId: id, engine: 'claude', cwd: i ? other : proj, profile: 'work', permissionMode: 'default' }))));
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const cfg = () => ({ ...loadConfig(), server: { ...loadConfig().server, roots: [box.workspace] } });
  const chat = chatFeature({ HttpError, backend: { list: async () => [] }, config: cfg, readJson: async () => ({}) }, { file, resolveEnv: async () => ({ ...process.env }), command: { command: process.execPath, args: [FAKE] } });
  t.after(() => chat.close());
  const conn = connectorsFeature({ config: cfg, readJson: async (req) => req.body }, { chat });
  chat.setStartMore((c) => joinMore([null, conn.startMore(c)]));
  const add = conn.routes.find(([m, re]) => m === 'POST' && re.test('/api/connectors/add'));
  const card = { def: { kind: 'address', url: 'https://mcp.example.com/mcp', transport: 'http' }, secrets: [{ name: 'TICKETS_KEY', header: 'Authorization', prefix: 'Bearer ' }], title: 'Tickets', for: 'x', source: { how: 'typed' }, name: 'tickets' };
  await add[2]({ headers: {}, body: { review: keepReview([card]), card: 0, name: 'tickets', scope: { project: proj }, secrets: { TICKETS_KEY: KEY } } }, null, new URLSearchParams());

  const runFile = path.join(box.state, 'connectors', 'run', `${a}.json`);
  const argvOf = () => (fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => Array.isArray(x)) : []); // its control lines go into the same file
  const wait = async (pred, ms = 10_000) => {
    for (const end = Date.now() + ms; Date.now() < end && !pred();) await new Promise((r) => setTimeout(r, 50));
    return pred();
  };
  await chat.send(a, 'hello');
  assert.ok(await wait(() => argvOf().length >= 1));
  const first = argvOf()[0];
  const i = first.indexOf('--mcp-config');
  assert.ok(i >= 0, 'the start names a run file');
  assert.equal(first[i + 1], runFile);
  assert.equal(first.filter((x) => x === '--mcp-config').length, 1);
  assert.ok(!first.join(' ').includes(KEY), 'the key is in no argument');
  assert.ok(fs.existsSync(runFile), 'the run file is there while the process runs');
  assert.equal(JSON.parse(fs.readFileSync(runFile, 'utf8')).mcpServers.tickets.headers.Authorization, `Bearer ${KEY}`);

  await chat.send(b, 'hello');
  assert.ok(await wait(() => argvOf().length >= 2));
  assert.ok(!argvOf()[1].includes('--mcp-config'), 'another folder: today\'s start');
  assert.ok(!argvOf()[1].includes('--append-system-prompt'));

  chat.held(a).stop();
  assert.ok(await wait(() => !fs.existsSync(runFile)), 'the process ended: its run file went');
});

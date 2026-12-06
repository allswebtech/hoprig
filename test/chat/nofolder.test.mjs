// A chat whose project folder is not on this computer (it moved here without its project, or the folder was removed) says
// so and starts nothing; a chat whose folder is here but whose coding tool is missing keeps the words of a missing tool.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('chatnofolder');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
writeProfile('work', { label: 'Work', env: { ANTHROPIC_API_KEY: 'sk-test-' + 'not-real' } });
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const until = async (fn, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw new Error('timed out');
};

async function chatIn(cwd, id, t) {
  const file = path.join(box.root, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify([{ id, cwd, profile: 'work', at: 1 }]));
  saveConfig({ server: { roots: [box.root] } });
  let spawned = 0;
  // the real spawn of a program that is not there: it reports ENOENT by its error event, as a missing Claude Code does
  const spawnImpl = (...a) => {
    spawned++;
    return spawn(...a);
  };
  const f = chatFeature({ HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page' }, { file, spawnImpl, command: { command: path.join(box.root, 'no-such-claude'), args: [] }, resolveEnv: async () => ({ ...process.env }) });
  t.after(() => f.close());
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  await route('POST', `/api/chats/${id}/send`, { body: { text: 'go on' } }).catch(() => null);
  const end = await until(async () => (await route('GET', `/api/chats/${id}`)).events.find((e) => e.kind === 'turn-end'));
  return { end, spawned: () => spawned };
}

test('a chat whose folder is missing gets the folder words and no spawn', async (t) => {
  const gone = path.join(box.root, 'projects', 'demo');
  const r = await chatIn(gone, '88888888-8888-4888-8888-888888888888', t);
  assert.equal(r.end.error, `The project folder ${gone} is not on this computer. Get the project in Workspace, then send again.`);
  assert.equal(r.end.code, 'no-folder', 'the card offers the way to Workspace');
  assert.equal(r.spawned(), 0, 'nothing was started');
});

test('a chat whose folder is here and whose tool is missing keeps the words of a missing tool', async (t) => {
  const here = path.join(box.root, 'projects', 'shop');
  fs.mkdirSync(here, { recursive: true });
  const r = await chatIn(here, '99999999-9999-4999-8999-999999999999', t);
  assert.match(String(r.end.error || ''), /Claude Code was not found on this computer|127/);
});

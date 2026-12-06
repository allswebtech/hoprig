// A chat that stopped with an error keeps the words and code of that stop in its stored record: read again after a
// restart (a new chat feature on the same chats.json), its events still end with that stop, so the page builds the same
// card (no-folder: the Workspace button). The next good turn clears it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');

const box = sandbox('chatstopkept');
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
const file = path.join(box.root, 'chats.json');
const id = 'abababab-abab-4bab-8bab-abababababab';
const gone = path.join(box.root, 'projects', 'demo');
const make = (t) => {
  const f = chatFeature({ HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page' }, { file, command: { command: process.execPath, args: [FAKE] }, idleMs: 400, resolveEnv: async () => ({ ...process.env }) });
  t.after(() => f.close());
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  return { f, route, lastEnd: async () => (await route('GET', `/api/chats/${id}`)).events.filter((e) => e.kind === 'turn-end').at(-1) };
};

test('the stop of a missing folder is there again after a restart, and goes with the next turn', { skip: process.platform === 'win32' && 'POSIX stand-in', timeout: 60_000 }, async (t) => {
  saveConfig({ server: { roots: [box.root] } });
  fs.writeFileSync(file, JSON.stringify([{ id, cwd: gone, profile: 'work', at: 1 }]));
  const first = make(t);
  await first.route('POST', `/api/chats/${id}/send`, { body: { text: 'go on' } }).catch(() => null);
  assert.equal((await first.lastEnd()).code, 'no-folder');
  await first.f.close();
  const again = make(t);
  const end = await again.lastEnd();
  assert.ok(end, 'the stop is in the events after the restart');
  assert.equal(end.code, 'no-folder');
  assert.equal(end.error, `The project folder ${gone} is not on this computer. Get the project in Workspace, then send again.`);
  // the folder is there now: the next good turn clears the kept stop
  fs.mkdirSync(gone, { recursive: true });
  await again.route('POST', `/api/chats/${id}/send`, { body: { text: 'go on' } });
  const until = Date.now() + 15_000;
  while (Date.now() < until && !((await again.lastEnd()) || {}).ok) await new Promise((r) => setTimeout(r, 30));
  assert.equal((await again.lastEnd()).ok, true, 'a good turn');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8')).find((r) => r.id === id);
  assert.equal(rec.lastStop, undefined, 'the kept stop is gone');
});

test('the page builds the Workspace button from the code of a turn end', () => {
  const src = fs.readFileSync(new URL('../../web/chat/timeline.js', import.meta.url), 'utf8');
  assert.match(src, /ev\.code \? wayLink\(\{ code: ev\.code \}\)/);
  const ways = fs.readFileSync(new URL('../../web/errorways.js', import.meta.url), 'utf8');
  assert.match(ways, /'no-folder': \{ label: 'Workspace', href: '#\/workspace' \}/);
});

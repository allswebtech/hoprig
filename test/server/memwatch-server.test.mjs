// oomkeep 2 and 3 on the server: /api/state carries what the memory watch knows (src/server/memwatch.mjs) for Home,
// each session's card its own notice, and the watch is given every session's own process. A stand-in watch and a
// stand-in terminal backend: nothing is read from this computer's memory or processes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('memwatch-server');
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
saveConfig({ server: { roots: [box.root], passwordHash: await hashPassword('right-password') } });

const GB = 1024 ** 3;
const terms = [{ session: 'build', id: 'pty-1', sid: 'pty-1', pid: 4242, cwd: box.root, command: 'bash', created: 1, attached: 0, activity: 1, active: true, dead: false }];
const backend = { kind: 'pty', capabilities: {}, list: async () => terms, capture: async () => '' };
let asked = null;
const ENDED = { name: 'java', size: 5.4 * GB, at: 1_800_000_000_000 };
const memory = {
  start() {},
  close() {},
  async tick() {},
  view: () => ({ short: true, available: 2 * GB, total: 64 * GB, largest: { name: 'java', size: 5 * GB, session: 'build' }, ended: [{ ...ENDED, session: 'build' }] }),
  notice: (name) => (name === 'build' ? ENDED : null),
};
const app = createServer({ backend, watch: false, memory: (sessions) => ((asked = sessions), memory) });
const { port } = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
test.after(async () => {
  await app.close();
  box.cleanup();
});
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];

test('oomkeep 2 and 3: the state says what the memory watch knows, and the card of the session its notice', async () => {
  const st = await (await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).json();
  assert.equal(st.memory.short, true);
  assert.deepEqual(st.memory.largest, { name: 'java', size: 5 * GB, session: 'build' });
  assert.equal(st.memory.ended[0].session, 'build');
  const card = st.sessions.find((s) => s.name === 'build');
  assert.deepEqual(card.oom, ENDED);
});

test('oomkeep 2: the watch is given the own process of every terminal session (and of every running chat)', async () => {
  assert.equal(typeof asked, 'function');
  assert.deepEqual(await asked(), [{ name: 'build', pid: 4242 }]);
});

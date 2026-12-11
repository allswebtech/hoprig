// Must-fix 6 of the last check: Move to Hoprig copies a connector Claude Code holds into Hoprig's list and then runs
// `claude mcp remove`. What Hoprig's list cannot hold as it is (a ninth key, an argument with a line break, the 65th
// argument, a key with an empty value) must not be dropped silently: the copy is compared with the original first, and
// on any difference the copy is taken back, nothing is removed, and the answer is 409 with one sentence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-move2');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { getDef } = await import('../../src/connectors/store.mjs');
const { readSecrets } = await import('../../src/connectors/secrets.mjs');
const KEY = 'standin-' + 'move-key-8a9b';
const claudeFile = path.join(box.home, 'claude.json');
const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`K${i}`, `${KEY}${i}`]));
fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: {
  good: { type: 'http', url: 'https://mcp.example.com/good', headers: { Authorization: `Bearer ${KEY}` } },
  ninekeys: { command: 'node', args: ['./server.mjs'], env: many },
  linebreak: { command: 'node', args: ['./server.mjs', 'a\nb'] },
  longargs: { command: 'node', args: Array.from({ length: 65 }, (_, i) => `a${i}`) },
  emptykey: { command: 'node', args: ['./server.mjs'], env: { TOKEN: '' } },
} }));
const places = { claudeFile, claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };
const calls = [];
const tool = { run: async (bin, args) => (calls.push([bin, ...args]), { code: 0, stderr: '' }) };
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => 'page' };
const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null }, places, tool });
test.after(() => f.close());
const call = (method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url));
  return r[2]({ headers: {}, body }, r[1].exec(url), new URLSearchParams());
};

test('move: one Hoprig can hold as it is moves, its key with it, then claude mcp remove', async () => {
  const r = await call('POST', '/api/connectors/good/move', {});
  assert.equal(r.ok, true);
  assert.deepEqual(readSecrets('good'), { Authorization: KEY });
  assert.deepEqual(calls.pop().slice(0, 4), ['claude', 'mcp', 'remove', 'good']);
});

test('move: what Hoprig cannot hold as it is is not moved: 409 with a sentence, the copy taken back, nothing removed', async () => {
  for (const name of ['ninekeys', 'linebreak', 'longargs', 'emptykey']) {
    calls.length = 0;
    await assert.rejects(call('POST', `/api/connectors/${name}/move`, {}), (e) => e.status === 409 && /^moving would change /.test(e.message) && /nothing was moved/.test(e.message), name);
    assert.equal(getDef(name), null, `${name}: the copy is taken back`);
    assert.deepEqual(readSecrets(name), {}, `${name}: no key file left`);
    assert.deepEqual(calls, [], `${name}: claude mcp remove did not run`);
  }
});

test('move: an argument with a line break is named by its position, never by its value', async () => {
  await assert.rejects(call('POST', '/api/connectors/linebreak/move', {}), (e) => e.message === 'moving would change argument 2, which holds a line break, so nothing was moved: it stays in Claude Code as it is');
});

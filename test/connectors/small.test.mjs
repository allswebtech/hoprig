// The small items of the last check: a paste of several servers adds each one (one review, several cards); a pasted
// variable that changes how a program runs (NODE_OPTIONS, LD_PRELOAD, PATH…) is no key: the card shows it with its
// value, it is kept with the definition and given to the program; the page tells /seen its project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-small');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { getDef } = await import('../../src/connectors/store.mjs');
const { readSecrets } = await import('../../src/connectors/secrets.mjs');
const places = { claudeFile: path.join(box.home, 'claude.json'), claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => 'page' };
const f = connectorsFeature(ctx, { chat: { cards: () => [], held: () => null }, places });
test.after(() => f.close());
const call = (method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url));
  return r[2]({ headers: {}, body }, r[1].exec(url), new URLSearchParams());
};

test('small: a paste of two servers gives two cards of one review, and each is added', async () => {
  const text = JSON.stringify({ mcpServers: { one: { command: 'node', args: ['./one.mjs'] }, two: { type: 'http', url: 'https://two.example.com/mcp' } } });
  const r = await call('POST', '/api/connectors/review', { from: 'paste', text });
  assert.equal(r.cards.length, 2);
  for (const c of r.cards) assert.equal((await call('POST', '/api/connectors/add', { review: r.review, card: c.id, name: c.name, scope: 'all' })).ok, true, c.name);
  assert.ok(getDef('one') && getDef('two'));
  await assert.rejects(call('POST', '/api/connectors/add', { review: r.review, card: 0, name: 'one-again', scope: 'all' }), { status: 404 }, 'a card is added once');
});

test('small: NODE_OPTIONS, LD_PRELOAD and PATH in a paste are shown with their values, kept and given, never a hidden key', async () => {
  const text = JSON.stringify({ mcpServers: { tool: { command: 'node', args: ['./tool.mjs'], env: { NODE_OPTIONS: '--require ./hook.js', LD_PRELOAD: '/opt/x.so', PATH: '/opt/bin', TOOL_KEY: 'standin-' + 'small-key' } } } }); // seal: a pasted config as text, nothing is started with it
  const r = await call('POST', '/api/connectors/review', { from: 'paste', text });
  const c = r.cards[0];
  assert.deepEqual(c.vars, [{ name: 'LD_PRELOAD', value: '/opt/x.so' }, { name: 'NODE_OPTIONS', value: '--require ./hook.js' }, { name: 'PATH', value: '/opt/bin' }], 'shown with their values');
  assert.deepEqual(c.secrets.map((s) => s.name), ['tool_key'], 'only the real key is a key field');
  await call('POST', '/api/connectors/add', { review: r.review, card: c.id, name: 'tool', scope: 'all' });
  assert.deepEqual(getDef('tool').vars, { LD_PRELOAD: '/opt/x.so', NODE_OPTIONS: '--require ./hook.js', PATH: '/opt/bin' }); // seal: the kept definition compared as data, nothing is started
  assert.deepEqual(Object.keys(readSecrets('tool')), ['tool_key']);
  const more = f.startMore({ id: 'c-vars', cwd: box.home, engine: { id: 'claude' }, on() {}, once() {} });
  const env = JSON.parse(fs.readFileSync(more.mcp[0], 'utf8')).mcpServers.tool.env;
  assert.deepEqual([env.NODE_OPTIONS, env.LD_PRELOAD, env.PATH, typeof env.TOOL_KEY], ['--require ./hook.js', '/opt/x.so', '/opt/bin', 'string']);
});

test('small: the page tells /seen the project it showed', () => {
  const src = fs.readFileSync(new URL('../../web/connectors.js', import.meta.url), 'utf8');
  assert.match(src, /api\('\/api\/connectors\/seen', place\.project \? \{ project: place\.project \} : \{\}\)/);
});

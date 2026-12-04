// PREVIEW-13: the chat that pressed Start is handed to the runner (POST /api/preview/start → src/preview/adapter.mjs →
// runner.start({ dir, chat })), so the runner records the preview's terminal for that chat and archiving the chat ends it
// (the runner's own end-to-end of that record: runner.test.mjs "the chat that asked is told the terminal it got").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-archive');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const { previewAdapter } = await import('../../src/preview/adapter.mjs');

const project = path.join(box.root, 'late');
fs.mkdirSync(project);

test('PREVIEW-13: the adapter gives the asking chat to the runner', async () => {
  const seen = [];
  const runner = { byDir: () => null, plan: () => ({ source: 'detected', kind: 'script', text: 'npm run dev' }), start: async (o) => (seen.push(o), { state: 'starting' }) };
  const ad = previewAdapter(runner);
  await ad.start(project, { chat: 'chat-7' });
  await ad.start(project);
  assert.deepEqual(seen, [{ dir: project, chat: 'chat-7' }, { dir: project, chat: null }]);
});

test('PREVIEW-13: POST /api/preview/start passes the chat on, with the typed words', async () => {
  const got = [];
  const previews = { state: () => ({ state: 'starting', port: null, tail: [] }), start: async (dir, o) => got.push([dir, o]), stop: async () => {}, portOf: () => null };
  const f = checkFeature({ caller: () => 'page', authed: () => true, readJson: async (req) => req.body }, { chat: { recordOf: (id) => (id === 'c1' ? { cwd: project } : null) }, previews, dir: () => path.join(box.state, 'checks') });
  const start = f.routes.find(([m, re]) => m === 'POST' && re.test('/api/preview/start'));
  const req = (body) => ({ url: '/api/preview/start', headers: { host: 'localhost:7433' }, body });
  await start[2](req({ chat: 'c1' }), []);
  await start[2](req({ chat: 'c1', command: ['node', 'site.mjs'] }), []);
  const dir = fs.realpathSync(project);
  assert.deepEqual(got, [[dir, { chat: 'c1' }], [dir, { chat: 'c1', command: ['node', 'site.mjs'] }]]);
});

test('PREVIEW-12: POST /api/preview/start refuses a key it does not know, as the other routes do', async () => {
  const got = [];
  const previews = { state: () => ({ state: 'starting', port: null, tail: [] }), start: async (dir, o) => got.push(o), stop: async () => {}, portOf: () => null };
  const f = checkFeature({ caller: () => 'page', authed: () => true, readJson: async (req) => req.body }, { chat: { recordOf: (id) => (id === 'c1' ? { cwd: project } : null) }, previews, dir: () => path.join(box.state, 'checks') });
  const start = f.routes.find(([m, re]) => m === 'POST' && re.test('/api/preview/start'));
  const req = (body) => ({ url: '/api/preview/start', headers: { host: 'localhost:7433' }, body });
  for (const k of ['x', 'comand']) {
    await assert.rejects(() => start[2](req({ chat: 'c1', [k]: 1 }), []), (e) => e.status === 400 && e.message === `"${k}" is not something this takes`);
  }
  assert.deepEqual(got, [], 'nothing started');
});

// The route files of an earlier run go at the dashboard's start (src/models/helpers.mjs sweepRoutes), and only then:
// a second `hoprig serve` on the same state folder builds its server, fails to listen and exits. Building it must
// remove nothing, or every running chat with helpers on another provider would get the router's 404.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('helpers-sweep');
test.after(() => box.cleanup());
const { chatFeature } = await import('../../src/chat/feature.mjs');
const { routesDir } = await import('../../src/models/helpers.mjs');

test('helpers-sweep: building the chat feature removes no route file; its start removes those of an earlier run', async () => {
  fs.mkdirSync(routesDir(), { recursive: true });
  const live = path.join(routesDir(), `${'ab'.repeat(16)}.json`);
  fs.writeFileSync(live, '{"v":1}\n');
  const f = chatFeature({ HttpError: Error, config: () => ({ server: { roots: ['/'] } }), readJson: async () => ({}) }, { file: path.join(box.state, 'chats.json') });
  assert.ok(fs.existsSync(live), 'built, not started: the live route stays');
  f.start();
  assert.ok(!fs.existsSync(live), 'started (after listen): an earlier run\'s route goes');
  await f.close();
});

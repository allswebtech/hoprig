// The dashboard stop (the runner's close) while a run that ended by itself still settles: close waits for that
// settle, so its final record and its notification belong to this dashboard, never to what runs after it (an update,
// the next start). Before, a run whose tool had just ended was off the live list during its settle, close returned at
// once, and its notification went out later, under the config of whatever ran next.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from './helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-alone.mjs');
const t = tempWork('work-aloneclose');
test.after(() => t.cleanup());
const { saveConfig } = await import('../../src/config.mjs');
const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
const { workStore } = await import('../../src/work/store.mjs');
const { aloneRunner } = await import('../../src/work/alone.mjs');
const { readRun } = await import('../../src/work/runs.mjs');
const { capture } = await import('../../src/setup/system.mjs');

const shop = path.join(t.projects, 'shop');
t.repo(shop, { 'README.md': '# shop\n', 'docs/plans/tasks.json': '{\n  "items": []\n}\n' });
const cfg = { work: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' } };
saveConfig(cfg);
const place = () => resolvePlace(cfg);

test('a stop while a run that ended by itself settles: the stop waits for its record and its notification', { timeout: 60_000, skip: process.platform === 'win32' && 'the stand-in is started as a POSIX program' }, async () => {
  const id = (await workStore(place(), { projects: projectNames() }).add({ title: 'Fix the footer', project: 'shop', note: 'DO:commit' })).item.id;
  const notes = [];
  let slow = false;
  let closedTool = null;
  const toolClosed = new Promise((r) => (closedTool = r));
  const runner = aloneRunner({
    config: () => cfg, places: () => ({}), log: () => {}, record: () => {},
    settings: () => ({ enabled: true, atOnce: 2 }),
    notify: (n) => notes.push(n),
    command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }),
    // git after the tool has ended is slow, as on a loaded computer: the settle takes a while
    run: async (...a) => {
      if (slow) await new Promise((r) => setTimeout(r, 400));
      return capture(...a);
    },
    spawn: (...a) => {
      const c = spawn(...a);
      c.once('close', () => {
        slow = true; // from the tool's end on, each git read of the settle takes 400 ms
        closedTool();
      });
      return c;
    },
  });
  const s = await runner.startAlone({ item: id, provider: 'sub', minutes: 1 });
  await toolClosed;
  await new Promise((r) => setTimeout(r, 50)); // the run is settling now, off the list of live runs
  await runner.close();
  assert.equal(notes.length, 1, 'its notification was made before the stop returned');
  assert.match(notes[0].title, /"Fix the footer" is done/);
  assert.equal(readRun(place(), s.run.id).state, 'done', 'its final record was written before the stop returned');
});

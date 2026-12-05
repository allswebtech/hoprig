// C4, the standing yes (the card's tick): a chat starts a preview of that project without a card, only for a candidate
// whose start words he ran once from the page or a card, and never past a set-up or data step not yet run here, nor a
// stray or small need. It ends by Ask again, and by itself when the words change. Made-up names only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-standing');
test.after(() => box.cleanup());
const T = await import('../../src/preview/chattool.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');
const { store } = await import('../../src/preview/store.mjs');

const write = (dir, files) => {
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return fs.realpathSync(dir);
};
const app = (name, more = {}) => write(path.join(box.workspace, name), { 'package.json': { name, scripts: { dev: 'x' }, dependencies: { vite: '^6' } }, 'node_modules/.keep': '', ...more });

function setup(dir) {
  const runs = new Map();
  const calls = [];
  let needs = [];
  const view = (d) => ({ id: idOf(d), at: idOf(d), name: path.basename(d), state: runs.get(d) || 'none', address: null, needs: [] });
  const units = {
    needing: (n) => { needs = n; },
    start: async (d, o) => {
      calls.push(o);
      const missing = needs.filter((n) => !(o.ok || []).includes(n.kind));
      if (missing.length) return { ...view(d), needs: missing };
      runs.set(d, 'starting');
      // As the engine does: the record keeps the words it ran, with the port.
      store.put({ id: idOf(d), dir: d, port: 7440, text: 'npm run dev -- --port 7440 --strictPort --host 127.0.0.1', state: 'starting' });
      return view(d);
    },
    stop: async (d) => { runs.set(d, 'stopped'); return view(d); },
    view,
    list: () => [],
  };
  const events = [];
  const t = T.previewTool({ units, chat: { recordOf: (id) => (id === 'c1' ? { cwd: dir } : null) }, push: (id, ev) => events.push(ev) });
  const cards = () => events.filter((e) => e.kind === 'preview-ask');
  return { t, units, calls, events, cards, runs };
}

test('C4 standing: the tick keeps his yes for the project; the next start of words he ran starts without a card', async () => {
  const dir = app('shop-web');
  const s = setup(dir);
  await s.t.call('c1', { action: 'start' });
  await s.t.answer(s.cards()[0].id, { start: true, standing: true });
  assert.ok(store.standing(dir), 'his standing yes for the project folder');
  await s.units.stop(dir);
  const r = await s.t.call('c1', { action: 'start' });
  assert.equal(r.text, T.SAY.GOING('shop-web'));
  assert.equal(s.cards().length, 1, 'no second card');
  assert.deepEqual(s.events.at(-1), { kind: 'preview-card', id: s.events.at(-1).id, at: idOf(dir), name: 'shop-web', label: 'Vite' });
  assert.deepEqual(s.calls.at(-1), { chat: 'c1', ok: [] });
  assert.equal(store.pickOf('c1'), idOf(dir));
});

test('C4 standing: words never run from the page or a card ask; changed words ask again', async () => {
  const dir = app('shop-admin');
  const s = setup(dir);
  store.setStanding(dir, true);
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.ASKED, 'never run here: a card');
  await s.t.answer(s.cards()[0].id, { start: true });
  await s.units.stop(dir);
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.GOING('shop-admin'));
  await s.units.stop(dir);
  store.setCommand(dir, { run: ['npm', 'run', 'dev', '--', '--open'], port: 'auto' });
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.ASKED, 'his words changed: a card again');
  store.setCommand(dir, null);
});

test('C4 standing: a set-up or data step not yet run here, and a stray or small need, always ask', async () => {
  const dir = app('shop-app', { 'package-lock.json': '{}', '.env': 'DATABASE_URL=file:./dev.db\n', 'package.json': { name: 'x', scripts: { dev: 'x', seed: 'x' }, dependencies: { vite: '^6' } } });
  fs.rmSync(path.join(dir, 'node_modules'), { recursive: true });
  const s = setup(dir);
  store.setStanding(dir, true);
  store.put({ id: idOf(dir), dir, port: 7440, text: 'npm run dev -- --port 7440 --strictPort --host 127.0.0.1', state: 'stopped' });
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.ASKED, 'the install is not run here yet');
  assert.deepEqual(s.cards().at(-1).needs.map((n) => n.kind), ['setup', 'data']);
  fs.mkdirSync(path.join(dir, 'node_modules'));
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.ASKED, 'the demo data is not made here yet');
  store.put({ id: idOf(dir), dir, port: 7440, text: 'npm run dev -- --port 7440 --strictPort --host 127.0.0.1', state: 'stopped', data: { kind: 'file', name: 'dev.db', madeAt: 5 } });
  s.units.needing([{ kind: 'small', cpus: 4, other: 'shop-web' }]);
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.ASKED, 'a small need asks');
  assert.deepEqual(s.cards().at(-1).needs.map((n) => n.kind), ['small']);
  s.units.needing([]);
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.GOING('shop-app'));
});

test('C4 standing: Ask again ends it (the route sets it off): the next start asks', async () => {
  const dir = app('shop-docs');
  const s = setup(dir);
  await s.t.call('c1', { action: 'start' });
  await s.t.answer(s.cards()[0].id, { start: true, standing: true });
  await s.units.stop(dir);
  store.setStanding(dir, false);
  assert.equal((await s.t.call('c1', { action: 'start' })).text, T.SAY.ASKED);
});

// P0 of the preview lane, the seams: what Hoprig keeps (store.mjs) reads an older previews.json without loss and keeps
// the new keys; every chat route takes `at`, a candidate of THAT chat only; the list of every preview and Stop all go
// through the units; the set-up server lists set_up alone (the same bytes) until HOPRIG_SETUP_TOOLS names preview.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-seams');
test.after(() => box.cleanup());
const { store, previewsFile } = await import('../../src/preview/store.mjs');
const { checkFeature } = await import('../../src/check/feature.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');
const { SETUP_CATALOG, setupCatalog } = await import('../../src/chat/setupmcp.mjs');
const V = await import('./fixtures/views.mjs');

const OLD = {
  commands: { '/made/up/shop': { run: ['npm', 'run', 'dev'], port: 'auto' } },
  records: { a1b2c3d4e5f6: { id: 'a1b2c3d4e5f6', dir: '/made/up/shop', shell: 'preview-a1b2c3', mark: '/made/up/m', port: 5100, kind: 'next', text: 'npm run dev', source: 'detected', state: 'running', why: null, startedAt: 1, chat: 'c1', readPort: false } },
  devices: { picks: { '/made/up/shop': { pick: 'web', at: 2 } }, measured: { web: { readyS: 9, at: 3, drawn: true } } },
  locals: { 'a1b2c3d4e5f6-l': 7441 },
};

test('an older previews.json reads without loss, and is written back with the new keys', () => {
  fs.mkdirSync(path.dirname(previewsFile()), { recursive: true });
  fs.writeFileSync(previewsFile(), JSON.stringify(OLD));
  assert.deepEqual(store.command('/made/up/shop'), OLD.commands['/made/up/shop']);
  assert.deepEqual(store.records(), Object.values(OLD.records));
  assert.equal(store.pick('/made/up/shop'), 'web');
  assert.equal(store.localPort('a1b2c3d4e5f6-l'), 7441);
  assert.equal(store.recipe('/made/up/shop'), null);
  assert.equal(store.pickOf('c1'), null);
  assert.equal(store.standing('/made/up'), null);
  store.setPickOf('c1', 'a1b2c3d4e5f6');
  const back = JSON.parse(fs.readFileSync(previewsFile(), 'utf8'));
  for (const k of Object.keys(OLD)) assert.deepEqual(back[k], OLD[k], k);
  assert.deepEqual(back.chats, { c1: 'a1b2c3d4e5f6' });
  assert.deepEqual(back.recipes, {});
  assert.deepEqual(back.standing, {});
});

test('recipes, picks and the standing yes are kept and forgotten; the chats keep the newest 500', () => {
  store.setRecipe('/made/up/shop', { run: ['npm', 'run', 'dev'], addressEnv: ['SITE_URL'] });
  assert.deepEqual(store.recipe('/made/up/shop').addressEnv, ['SITE_URL']);
  store.setRecipe('/made/up/shop', null);
  assert.equal(store.recipe('/made/up/shop'), null);
  store.setStanding('/made/up', true, 5);
  assert.deepEqual(store.standing('/made/up'), { at: 5 });
  store.setStanding('/made/up', false);
  assert.equal(store.standing('/made/up'), null);
  for (let i = 0; i < 510; i++) store.setPickOf(`c${i}`, 'a1b2c3d4e5f6');
  const chats = JSON.parse(fs.readFileSync(previewsFile(), 'utf8')).chats;
  assert.equal(Object.keys(chats).length, 500);
  assert.equal(store.pickOf('c0'), null);
  assert.equal(store.pickOf('c509'), 'a1b2c3d4e5f6');
});

// Two chats, each in a project of its own; the units stand in for the runner.
// Each folder can be previewed (a dev script): a folder with nothing to start is no candidate (candidates.test.mjs).
const made = (name) => {
  fs.mkdirSync(path.join(box.root, name), { recursive: true });
  fs.writeFileSync(path.join(box.root, name, 'package.json'), JSON.stringify({ scripts: { dev: 'x' } }));
  return fs.realpathSync(path.join(box.root, name));
};
const shop = made('shop');
const other = made('other');
const chat = { recordOf: (id) => ({ c1: { cwd: shop }, c2: { cwd: other } })[id] || null };
const fakeUnits = () => {
  const runs = new Map();
  const view = (dir) => ({ ...V.VIEWS.none, id: idOf(dir), project: path.basename(dir), state: runs.has(dir) ? 'running' : 'none' });
  return {
    runs,
    start: async (dir, o) => { runs.set(dir, o.chat); return view(dir); },
    stop: async (dir) => { runs.delete(dir); return view(dir); },
    restart: async (dir) => view(dir),
    view: (dir) => view(dir),
    phone: async () => V.PHONE,
    list: () => [...runs.keys()].map((dir) => ({ ...V.ALL.list[0], id: idOf(dir), at: idOf(dir), dir, name: path.basename(dir), chat: runs.get(dir) })),
    stopAll: async () => { const n = runs.size; runs.clear(); return { stopped: n }; },
    portOf: () => null,
  };
};
const ctx = { caller: () => 'page', authed: () => true, readJson: async (req) => req.body };
const call = async (f, method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `a route for ${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433' }, body }, r[1].exec(url.split('?')[0]));
};

test('every chat route takes at: a candidate of that chat only, never another chat\'s nor a path', async () => {
  const units = fakeUnits();
  const f = checkFeature(ctx, { chat, units, dir: () => path.join(box.state, 'checks') });
  const c = await call(f, 'GET', '/api/preview/candidates?chat=c1');
  assert.equal(c.show, true);
  assert.deepEqual(c.list.map((x) => x.id), [idOf(shop)]);
  for (const k of Object.keys(V.CANDIDATES)) assert.ok(Object.hasOwn(c, k), k);
  await call(f, 'POST', '/api/preview/start', { chat: 'c1', at: idOf(shop) });
  assert.equal(units.runs.get(shop), 'c1');
  await assert.rejects(() => call(f, 'POST', '/api/preview/start', { chat: 'c1', at: idOf(other) }), (e) => e.status === 404);
  await assert.rejects(() => call(f, 'POST', '/api/preview/stop', { chat: 'c1', at: other }), (e) => e.status === 400);
  await assert.rejects(() => call(f, 'GET', `/api/preview?chat=c2&at=${idOf(shop)}`), (e) => e.status === 404);
  const picked = await call(f, 'POST', '/api/preview/pick', { chat: 'c1', at: idOf(shop) });
  assert.equal(picked.picked, idOf(shop));
});

test('the list of every preview and Stop all reach every unit, whatever chat started it', async () => {
  const units = fakeUnits();
  const f = checkFeature(ctx, { chat, units, dir: () => path.join(box.state, 'checks') });
  await call(f, 'POST', '/api/preview/start', { chat: 'c1' });
  await call(f, 'POST', '/api/preview/start', { chat: 'c2' });
  const all = await call(f, 'GET', '/api/previews');
  assert.deepEqual(all.list.map((x) => x.chat).sort(), ['c1', 'c2']);
  for (const k of V.ROW_KEYS) assert.ok(Object.hasOwn(all.list[0], k), k);
  const one = await call(f, 'POST', '/api/previews/stop', { at: idOf(other) });
  assert.deepEqual(one.list.map((x) => x.chat), ['c1']);
  await assert.rejects(() => call(f, 'POST', '/api/previews/stop', { at: idOf(other) }), (e) => e.status === 404);
  const r = await call(f, 'POST', '/api/previews/stop-all', {});
  assert.equal(r.stopped, 1);
  assert.deepEqual(r.list, []);
});

test('the fixtures: no view before live has an address, an open link or a code; a live quick-tunnel view is public', () => {
  for (const [k, v] of Object.entries(V.VIEWS)) {
    for (const key of [...V.TODAY_KEYS, ...V.NEW_KEYS]) assert.ok(Object.hasOwn(v, key), `${k}: ${key}`);
    if (v.state !== 'running') assert.equal(v.address ?? v.open ?? null, null, k);
  }
  assert.equal(V.VIEWS.live.public, true);
  assert.equal(V.VIEWS.liveDomain.public, false);
  for (const p of V.PHASES) assert.equal(V.VIEWS[p].phase, p);
  for (const n of V.NEED_KINDS) assert.equal(V.NEED_VIEWS[n].needs[0].kind, n);
});

test('the set-up server lists set_up and config alone, the same bytes, until HOPRIG_SETUP_TOOLS names preview', () => {
  assert.equal(setupCatalog({}), SETUP_CATALOG);
  assert.equal(setupCatalog({ HOPRIG_SETUP_TOOLS: 'something-else' }), SETUP_CATALOG);
  const both = setupCatalog({ HOPRIG_SETUP_TOOLS: 'set_up,preview' });
  assert.deepEqual(JSON.parse(both.toolsJson).map((t) => t.name), ['set_up', 'config', 'preview']);
  assert.ok(both.has('preview') && both.has('set_up'));
  const alone = setupCatalog({ HOPRIG_SETUP_TOOLS: 'preview' });
  assert.deepEqual(JSON.parse(alone.toolsJson).map((t) => t.name), ['preview']);
  assert.equal(alone.has('set_up'), false);
});

// How a later lane plugs in: a channel's file, a feature's two files (src/desk/features/registry.mjs) and a feature's
// routes, page entry, inbox filter and account on the running server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-plugin-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const F = await import('../../src/desk/features/registry.mjs');
const C = await import('../../src/desk/channels/registry.mjs');
const { SYSTEM } = await import('../../src/desk/store.mjs');
const { kit } = await import('./server/kit.mjs');

test('the channels: one file each, their capabilities checked, nothing of a transport loaded with them', () => {
  assert.deepEqual(C.CHANNEL_KINDS.filter((k) => k === 'qr' || k === 'api'), ['api', 'qr']);
  for (const k of C.CHANNEL_KINDS) assert.ok(C.channelOf(k).module === null || fs.existsSync(new URL(C.channelOf(k).module)), k);
  assert.deepEqual([C.channelOf('qr').capabilities.campaigns, C.channelOf('api').capabilities.campaigns, C.channelOf('qr').capabilities.firstMessage], [false, true, 'press']);
  assert.equal(C.channelOf('nothing'), null);
});

test('a feature folder: a list file and a server file by name; a route or a record said twice is refused', async () => {
  const dir = path.join(tmp, 'features');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'demo.list.mjs'), "export const ROUTES = [{ name: 'demo', method: 'GET', path: '/api/demo', who: 'owner', body: null, answer: { ok: 'bool' } }];\n");
  fs.writeFileSync(path.join(dir, 'demo.mjs'), 'export default { HANDLERS: { demo: async () => ({ ok: true }) } };\n');
  const url = pathToFileURL(`${dir}/`);
  const lists = await F.loadLists(url);
  const features = await F.loadFeatures(url);
  assert.deepEqual([lists.map((l) => l.name), features.map((f) => f.name)], [['demo'], ['demo']]);
  const core = { ROUTES: [{ name: 'me', method: 'GET', path: '/api/me' }], RECORDS: { Me: {} } };
  assert.equal(F.combine(core, lists).ROUTES.length, 2);
  assert.throws(() => F.combine(core, [{ name: 'x', ROUTES: [{ name: 'other', method: 'GET', path: '/api/me' }] }]), /again/);
  assert.throws(() => F.combine(core, [{ name: 'x', RECORDS: { Me: {} } }]), /again/);
});

test('on the server: the feature\'s route and page, its inbox filter, a new account and its step after an event', async () => {
  const seen = [];
  let started = 0;
  let stopped = 0;
  const feature = {
    name: 'demo',
    ROUTES: [{ name: 'demo', method: 'GET', path: '/api/demo', who: 'owner', body: null, answer: { n: 'int' } }],
    PAGES: [{ id: 'demo', module: 'demo', title: 'Demo', who: 'owner' }],
    HANDLERS: { demo: async (ctx) => ({ n: ctx.desk.features.length }) },
    start: () => (started += 1),
    stop: () => (stopped += 1),
    onIngest: (r) => seen.push(r.type),
    inbox: ({ view }) => (view === 'none' ? { sql: 'chat.unread > ?', params: [1000] } : null),
    decorateInbox: (rows) => rows.forEach((r) => (r.extra = { starred: true })),
  };
  const k = await kit(tmp, { features: [feature] });
  try {
    const owner = await k.owner();
    assert.equal(started, 1);
    assert.deepEqual((await k.call('GET', '/api/demo', { cookie: owner })).json, { n: 1 });
    assert.deepEqual((await k.call('GET', '/api/me', { cookie: owner })).json.pages.map((p) => p.id), ['demo']);
    const id = await k.desk.addAccount({ kind: 'qr', label: 'Shop' });
    const t = k.desk.transports.get(id);
    assert.ok(t, 'its transport runs');
    await t.scan();
    await t.inbound({ text: 'hi' });
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(seen, ['link', 'linked', 'message']);
    const rows = (await k.call('GET', '/api/inbox', { cookie: owner })).json.rows;
    assert.deepEqual([rows[0].channel, rows[0].extra], ['qr', { starred: true }]);
    assert.deepEqual((await k.call('GET', '/api/inbox?view=none', { cookie: owner })).json.rows, []);
    assert.equal(k.desk.store.view(SYSTEM).get("SELECT count(*) AS c FROM event WHERE kind = 'number-add' AND number_id = ?  AND number_id IN (SELECT id FROM seen)", id).c, 1);
  } finally {
    await k.close();
  }
  assert.equal(stopped, 1);
});

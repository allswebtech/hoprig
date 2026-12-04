// Several put-togethers open at once (src/ship/feature.mjs view, src/ship/allow.mjs): each carries its own check and
// go-live commands, as its branch has them, with its own yes; a yes for one never takes back the yes of another.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { oneCall } from '../onecall.mjs';
import { tempShip, write } from './helpers.mjs';
import { DEPLOY, SERVER, manifest } from './fixtures/shop.mjs';

const t = tempShip('ship-many');
// tempShip gives this dashboard a workspace of its own (HOPRIG_WORKSPACE_DIR in its root): never the real one.
assert.ok(process.env.HOPRIG_WORKSPACE_DIR.startsWith(t.root));
const shop = path.join(t.projects, 'shop');
test.after(() => {
  try {
    process.kill(Number(fs.readFileSync(path.join(shop, 'run', 'server.pid'), 'utf8')), 'SIGKILL');
  } catch {
    /* none */
  }
  t.cleanup();
});
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const port = await new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
// Each task branch has a check of its own words.
const withCheck = (code) => JSON.stringify({ ...JSON.parse(manifest(port)), check: [{ run: ['node', '-e', code], minutes: 1 }] }, null, 2);
t.repo(shop, { 'server.mjs': SERVER, 'deploy.mjs': DEPLOY, 'port.txt': String(port), 'project.json': manifest(port), '.gitignore': 'run/\ndata/\n' });
write(shop, { 'data/db.json': '{"orders":1}\n' });
t.branch(shop, 'work/lots', { 'project.json': withCheck('process.exit(0) // lots') }, 'Check that prints a lot');
t.branch(shop, 'work/slow', { 'project.json': withCheck('process.exit(0) // slow') }, 'Check that is slow');
t.branch(shop, 'work/clash', { 'cart.txt': 'one\n' }, 'A cart');
t.branch(shop, 'work/clash2', { 'cart.txt': 'two\n' }, 'Another cart');

test('GOLIVE-3 GOLIVE-4 GOLIVE-8 GOLIVE-12: every open put-together has its own commands, its own yes and its own check', async () => {
  saveConfig({ server: { passwordHash: await hashPassword('pw'), roots: [t.home] } });
  const app = createServer({ backend: { kind: 'tmux', list: async () => [], capture: async () => '' }, watch: false, dashboardFile: false, ship: { busy: () => ({ over: false, why: null }) } });
  const { port: dash } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${dash}`;
  try {
    const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'pw' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const get = async (p) => (await oneCall(origin, 'GET', p, { headers: { Cookie: cookie } })).json;
    const post = async (p, body) => {
      const r = await oneCall(origin, 'POST', p, { headers: { Origin: origin, Cookie: cookie }, body });
      return { status: r.status, body: r.json };
    };
    const lots = (await post('/api/ship/p/shop/together', { name: 'lots1', branches: ['work/lots'] })).body.id;
    const slow = (await post('/api/ship/p/shop/together', { name: 'slow1', branches: ['work/slow'] })).body.id;
    let v = await get('/api/ship/p/shop');
    const of = (id) => v.togethers.find((x) => x.id === id);
    assert.deepEqual(v.togethers.map((x) => x.name).sort(), ['lots1', 'slow1'], 'both are listed');
    assert.match(of(lots).blocks.check.shown.commands[0], /lots/, 'lots1 shows its own check');
    assert.match(of(slow).blocks.check.shown.commands[0], /slow/, 'slow1 shows its own check');
    assert.equal(of(slow).blocks.check.confirmed, false);

    // Each one confirmed with the hash its own card showed.
    for (const id of [lots, slow]) assert.equal((await post('/api/ship/p/shop/allow', { kind: 'check', seen: of(id).blocks.check.shown.hash, id })).status, 200, id);
    v = await get('/api/ship/p/shop');
    assert.equal(of(lots).blocks.check.confirmed, true, 'the yes of slow1 did not take back the yes of lots1');
    assert.equal(of(slow).blocks.check.confirmed, true);
    for (const id of [lots, slow]) assert.equal((await post('/api/ship/p/shop/check', { id })).body.check.state, 'ready', id);

    // Its own go-live commands and its own tap: each finished, checked one can go live from its own card.
    assert.equal((await post('/api/ship/p/shop/allow', { kind: 'live', seen: of(lots).blocks.live.shown.hash, id: lots })).status, 200);
    v = await get('/api/ship/p/shop');
    for (const id of [lots, slow]) {
      assert.equal(of(id).blocks.live.confirmed, true, 'the same go-live words: one yes covers both');
      assert.equal(of(id).blocks.live.replaces, null, 'nothing else is confirmed for going live');
      assert.equal(of(id).tap.id, id);
    }

    // A put-together that stopped at a conflict says so on its own card; it has no tap.
    const clash = (await post('/api/ship/p/shop/together', { name: 'clash', branches: ['work/clash', 'work/clash2'] })).body;
    assert.ok(clash.conflict, 'it stops at the conflict');
    v = await get('/api/ship/p/shop');
    assert.equal(of(clash.id).tap, null);
    assert.equal(v.togethers.length, 3, 'the finished ones are still listed beside it');
  } finally {
    await app.close();
  }
});

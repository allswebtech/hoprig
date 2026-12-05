// A6 of the preview lane: every chat route of Preview takes `at`, a candidate id of THAT chat's own list. An `at` of
// another chat's project, a path, or a word of another shape is refused, on every route that takes one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-routes-at');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');
const V = await import('../preview/fixtures/views.mjs');

const made = (name) => {
  fs.mkdirSync(path.join(box.root, name), { recursive: true });
  fs.writeFileSync(path.join(box.root, name, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } })); // a candidate: it can start
  return fs.realpathSync(path.join(box.root, name));
};
const shop = made('shop');
const other = made('other');
const chat = { recordOf: (id) => ({ c1: { cwd: shop }, c2: { cwd: other } })[id] || null };
const touched = [];
const units = {
  start: async (dir) => (touched.push(dir), V.VIEWS.none), stop: async (dir) => (touched.push(dir), V.VIEWS.none), restart: async (dir) => (touched.push(dir), V.VIEWS.none),
  view: () => V.VIEWS.none, phone: async (dir) => (touched.push(dir), V.PHONE), list: () => [], stopAll: async () => ({ stopped: 0 }), portOf: () => null,
};
const f = checkFeature({ caller: () => 'page', authed: () => true, readJson: async (req) => req.body }, { chat, units, dir: () => path.join(box.state, 'checks') });
const call = (method, url, body) => {
  const r = f.routes.find(([m, re]) => m === method && re.test(url.split('?')[0]));
  assert.ok(r, `${method} ${url}`);
  return r[2]({ url, headers: { host: 'localhost:7433' }, body }, r[1].exec(url.split('?')[0]));
};

test('A6: an at of another chat\'s project is refused on every route, and nothing is touched', async () => {
  const theirs = idOf(other);
  const posts = ['/api/preview/start', '/api/preview/stop', '/api/preview/restart', '/api/preview/phone', '/api/preview/pick', '/api/preview/recipe', '/api/preview/check', '/api/preview/reload', '/api/preview/address'];
  for (const p of posts) {
    await assert.rejects(() => call('POST', p, { chat: 'c1', at: theirs, ...(p.endsWith('recipe') ? { recipe: null } : {}), ...(p.endsWith('address') ? { action: 'random' } : {}) }), (e) => e.status === 404, p);
    await assert.rejects(() => call('POST', p, { chat: 'c1', at: other, ...(p.endsWith('recipe') ? { recipe: null } : {}), ...(p.endsWith('address') ? { action: 'random' } : {}) }), (e) => e.status === 400, `${p} with a path`);
  }
  for (const p of ['/api/preview', '/api/preview/devices', '/api/preview/check', '/api/preview/apk']) await assert.rejects(() => call('GET', `${p}?chat=c1&at=${theirs}`), (e) => e.status === 404, p);
  assert.deepEqual(touched, []);
  await call('POST', '/api/preview/start', { chat: 'c1', at: idOf(shop) });
  assert.deepEqual(touched, [shop]);
});

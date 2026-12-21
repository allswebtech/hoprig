// The dashboard's routes of the backup: the owner's own page only; the recovery code in the set-up's answer once and in
// no other answer; Back up now in the background; no key of the bucket in any answer; and the page's words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitWorld } from '../workspace/gitfix.mjs';

const w = gitWorld('bk-feature');
const A = w.computer('alpha');
A.use();
test.after(() => w.cleanup());
const { backupFeature } = await import('../../src/backup/feature.mjs');
const f = backupFeature({ readJson: async (req) => req.body, caller: (req) => req.by || 'page' }, { home: A.home, deps: { gateway: null } });
const call = async (method, url, body, extra = {}) => {
  const route = f.routes.find(([m, re]) => m === method && re.test(url));
  const req = { body, headers: {}, ...extra };
  try {
    return { status: 200, json: await route[2](req, url.match(route[1]), new URLSearchParams()) };
  } catch (e) {
    return { status: e.status || 500, json: { error: e.message } };
  }
};

test('only the owner\'s own page presses: Tia\'s token is refused for Back up now and the set-up', async () => {
  for (const [m, u] of [['POST', '/api/backup/now'], ['POST', '/api/backup/setup']]) {
    const r = await call(m, u, {}, { headers: { authorization: 'Bearer tia_x' } });
    assert.equal(r.status, 403, `${m} ${u}`);
  }
});

test('set-up: the code once, a folder named from ~; GET never holds it; Back up now runs in the background', async () => {
  const off = await call('GET', '/api/backup');
  assert.equal(off.json.set, false);
  const s = await call('POST', '/api/backup/setup', { target: { kind: 'folder', path: '~/backups' }, daily: '03:30' });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.match(s.json.code, /^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
  assert.deepEqual(s.json.target, { kind: 'folder', path: '~/backups' });
  const again = await call('POST', '/api/backup/setup', { keep: 3 });
  assert.equal(again.json.code, undefined);
  const g = await call('GET', '/api/backup');
  assert.ok(!JSON.stringify(g.json).includes(s.json.code));
  assert.equal(g.json.keep, 3);
  const n = await call('POST', '/api/backup/now', {});
  assert.equal(n.json.started, true);
  for (let i = 0; i < 100 && (await call('GET', '/api/backup')).json.running; i++) await new Promise((r) => setTimeout(r, 50));
  const done = (await call('GET', '/api/backup')).json;
  assert.equal(done.last.ok, true, JSON.stringify(done));
  assert.equal(fs.readdirSync(path.join(A.home, 'backups')).length, 1);
  const bad = await call('POST', '/api/backup/setup', { target: { kind: 's3', endpoint: 'http://s3.example.test', bucket: 'abc' } });
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', '/api/backup/setup', { password: 'x' })).status, 400, 'only the set-up\'s own fields');
});

test('the page\'s words: the line of the row and the Settings line, the code\'s words the same as the terminal\'s', async () => {
  const W = await import('../../web/backupwords.js');
  const R = await import('../../src/backup/run.mjs');
  assert.equal(W.WHERE_TO_KEEP, R.WHERE_TO_KEEP);
  const now = Date.UTC(2026, 11, 20, 12);
  assert.equal(W.summaryLine({ set: false }), 'Off');
  assert.equal(W.summaryLine({ set: true, daily: '03:30', target: { kind: 'github', repo: 'a/b' }, last: { ok: true, at: now - 3 * 3600_000 } }, now), 'Daily at 03:30 to GitHub · last 3 hours ago');
  assert.equal(W.lastLine({ set: false }), 'No backup yet. Set it up once: after that it runs by itself every day.');
  assert.equal(W.lastLine({ set: true, target: { kind: 'github' }, last: { ok: true, at: now - 60_000 * 5, bytes: 2048, left: [] } }, now), 'Last backup 5 minutes ago to GitHub, 2.0 KB.');
  assert.equal(W.lastLine({ set: true, target: { kind: 'github' }, last: { ok: false, at: now - 60_000 * 5, error: 'GitHub did not take the backup' } }, now), 'The last backup failed 5 minutes ago: GitHub did not take the backup');
});

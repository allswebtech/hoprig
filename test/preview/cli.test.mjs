// The command `hoprig preview` (amendment 2 of the preview lane): it lists every preview of this computer and stops
// one or all, through the running dashboard (POST /api/previews/command with the preview command token); with no
// dashboard running it says so; a wrong token is refused; the words are the page's.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-cli');
test.after(() => box.cleanup());
const { main, listText, NO_DASHBOARD, COMMAND_PATH, COMMAND_HEADER, commandTokenFile, readCommandToken } = await import('../../src/preview/cli.mjs');
const { previewFeature, COMMAND_ROUTE } = await import('../../src/preview/feature.mjs');

test('the command and the feature name one route', () => assert.equal(COMMAND_ROUTE, COMMAND_PATH));

const rows = [
  { id: 'a1b2c3d4e5f6', name: 'shop-web', project: 'shop', dir: '/made/up/shop/code/shop-web', state: 'running', address: 'https://quiet-fox-example.trycloudflare.com/', public: true },
  { id: 'b2c3d4e5f6a1', name: 'shop-admin', project: 'shop', dir: '/made/up/shop/code/shop-admin', state: 'failed', address: null, public: false, reason: 'Nothing answered on port 7442 within 3 minutes.' },
  { id: 'c3d4e5f6a1b2', name: 'shop-web', project: 'other', dir: '/made/up/other/code/shop-web', state: 'running', address: null, public: false },
];
const stopped = [];
const units = { list: () => rows.filter((r) => !stopped.includes(r.dir)), stop: async (dir) => stopped.push(dir), stopAll: async () => ({ stopped: 2 }), restore: async () => {}, close: async () => {} };
const fake = { start: async () => ({}), stop: async () => ({}), list: () => [], get: () => null, byDir: () => null, plan: () => ({}), restore: async () => {}, onEnd: () => () => {}, close() {} };
const ctx = { readJson: async (req) => req.body, config: () => ({}) };
const f = previewFeature(ctx, { runner: fake, units, apk: { begin() {}, close() {} }, emu: { emulator: { close: async () => {} }, app: { close() {} } }, tunnels: {} });

/** A stand-in fetch that hands the request to the feature's handle. */
const through = async (url, init) => {
  const req = { method: init.method, url: new URL(url).pathname, headers: Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v])), body: JSON.parse(init.body) };
  let status = 0;
  let text = '';
  const res = { writeHead: (s) => { status = s; }, end: (t) => { text = t; } };
  assert.equal(await f.handle(req, res), true);
  return { ok: status < 400, status, json: async () => JSON.parse(text) };
};

test('hoprig preview: list, stop one, stop all, through the dashboard with its token', async () => {
  f.start();
  const token = readCommandToken();
  assert.match(token, /^hpv_[0-9a-f]{64}$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(commandTokenFile()).mode & 0o777, 0o600);
  const out = [];
  const o = { dashboard: { host: '127.0.0.1', port: 7433 }, token, fetchImpl: through, log: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`) };
  assert.equal(await main([], o), 0);
  assert.match(out[0], /shop\/shop-web\s+Live\s+https:\/\/quiet-fox-example\.trycloudflare\.com\//);
  assert.match(out[0], /shop\/shop-admin\s+Failed\s+-\s+Nothing answered on port 7442 within 3 minutes\./);
  assert.match(out[0], /Anyone who has a link can open it\. A preview stops by itself after 2 hours without a visit\./);
  out.length = 0;
  assert.equal(await main(['stop', 'shop-web'], o), 1, 'two have that name');
  assert.match(out[0], /say shop\/shop-web or other\/shop-web/);
  out.length = 0;
  assert.equal(await main(['stop', 'other/shop-web'], o), 0);
  assert.deepEqual(stopped, ['/made/up/other/code/shop-web']);
  assert.equal(out[0], 'Stopped shop-web.');
  out.length = 0;
  assert.equal(await main(['stop', '--all'], o), 0);
  assert.equal(out[0], 'Stopped 2 previews.');
  out.length = 0;
  assert.equal(await main(['stop', 'nothing-here'], o), 1);
  assert.match(out[0], /No preview is named nothing-here/);
  await f.close();
  assert.equal(fs.existsSync(commandTokenFile()), false, 'the token goes with the dashboard');
});

test('hoprig preview: no dashboard, a wrong token, a wrong word', async () => {
  const out = [];
  const o = { log: (s) => out.push(s), err: (s) => out.push(s) };
  assert.equal(await main([], { ...o, dashboard: null, token: null }), 1);
  assert.equal(out.pop(), NO_DASHBOARD);
  f.start();
  const res = { writeHead(s) { this.s = s; }, end() {} };
  await f.handle({ method: 'POST', url: COMMAND_PATH, headers: { [COMMAND_HEADER]: `hpv_${'0'.repeat(64)}` }, body: { action: 'stop-all' } }, res);
  assert.equal(res.s, 401);
  assert.equal(await main(['stop'], o), 2);
  assert.match(out.pop(), /usage:/);
  assert.equal(await main(['--help'], o), 0);
  assert.match(out.pop(), /hoprig preview stop --all/);
  await f.close();
});

test('the list says when nothing is there', () => {
  assert.equal(listText([]), 'No preview on this computer.');
  assert.ok(path.isAbsolute(commandTokenFile()));
});

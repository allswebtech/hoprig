// Preview through the dashboard's routes (src/preview/feature.mjs and adapter.mjs), on a real tmux terminal backend and a made-up site:
// signed in and the dashboard's own Origin only, the folder shown as ~, the question when it cannot tell, his yes for
// the project's own words (for exactly what was shown), start, running, stop with the port free.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { oneCall } from '../onecall.mjs';
import { sandbox } from '../server/helpers.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';

const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';
const box = sandbox('preview-feature');
const backend = new TmuxBackend({ socket: `hoprig-prevf-${process.pid}` });
test.after(async () => {
  await backend.killServer().catch(() => {});
  box.cleanup();
});
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { blockHash } = await import('../../src/ship/allow.mjs');

const SERVER = "const port = Number(process.argv[2]); require('node:http').createServer((q, r) => r.end('hello shop')).listen(port, '127.0.0.1');";
const shop = path.join(box.workspace, 'shop');
const words = [process.execPath, 'server.js', '{port}'];
fs.mkdirSync(shop, { recursive: true });
fs.writeFileSync(path.join(shop, 'server.js'), SERVER);
const bare = path.join(box.workspace, 'bare');
fs.mkdirSync(bare);
const answersNow = (port) => new Promise((res) => http.get({ host: '127.0.0.1', port }, (r) => (r.resume(), res(true))).on('error', () => res(false)));
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 150));
  }
};

test('the routes /command and /free are the owner\'s; the adapter asks, takes his yes for what was shown, starts, stops', { skip }, async () => {
  saveConfig({ server: { passwordHash: await hashPassword('pw'), roots: [box.workspace] } });
  const app = createServer({ backend, watch: false, dashboardFile: false, preview: { runnerOptions: { every: 150 } } });
  const { port: dash } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${dash}`;
  const ad = app.features.find((f) => f.name === 'preview').adapter;
  try {
    const login = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ password: 'pw' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const post = async (p, body, o = origin) => oneCall(origin, 'POST', p, { headers: { Origin: o, Cookie: cookie }, body });

    assert.equal((await oneCall(origin, 'POST', '/api/preview/command', { headers: { Origin: origin }, body: { dir: shop, run: words } })).status, 401, 'signed in only');
    assert.equal((await post('/api/preview/command', { dir: shop, run: words }, 'https://x-preview.example.com')).status, 403, 'a preview origin is refused on a write');
    // There is ONE set of start and stop routes, the Preview button's (src/check/feature.mjs); none here.
    assert.equal(app.features.find((f) => f.name === 'preview').routes.some(([m, re]) => re.test('/api/preview/start') || re.test('/api/preview/stop') || (m === 'GET' && re.test('/api/preview'))), false);

    // It cannot tell: it asks.
    assert.equal(ad.state(bare).needCommand, true);
    await assert.rejects(ad.start(bare), (e) => e.status === 409 && e.details.code === 'command');
    const outside = await post('/api/preview/command', { dir: '/etc', run: words });
    assert.equal(outside.status, 400, 'a folder outside the roots');
    // Item 8 of lane yfix: the page's words for the folders Hoprig may open, never "the allowed roots".
    assert.equal(outside.json.error, 'This folder is outside the folders Hoprig may open (Settings → Security and sign-in). Pick a project inside them, or add its folder there.');
    const missing = await post('/api/preview/command', { dir: '/nowhere/at/all', run: words });
    assert.equal(missing.json.error, 'There is no folder at /nowhere/at/all.');
    await assert.rejects(ad.start(shop, { command: 'node server.js' }), (e) => e.status === 400, 'a string is refused');

    // His own command for it, then start.
    let r = await post('/api/preview/command', { dir: shop, run: 'node server.js' });
    assert.equal(r.status, 400, 'a string is refused');
    r = await post('/api/preview/command', { dir: shop, run: words });
    assert.equal(r.json.plan.source, 'confirmed');
    const v = await ad.start(shop, { chat: 'chat-7' });
    assert.equal(v.state, 'starting');
    assert.equal(ad.state(shop).state, 'starting');
    await until(() => ad.state(shop).state === 'running');
    assert.equal(ad.portOf(shop), v.port);
    assert.equal(await answersNow(v.port), true);
    await ad.stop(shop);
    assert.equal(ad.state(shop).state, 'none');
    assert.equal(ad.portOf(shop), null);
    assert.equal(await answersNow(v.port), false);

    // The project's own words: a yes only for exactly what was shown.
    fs.writeFileSync(path.join(shop, 'project.json'), JSON.stringify({ preview: { run: words } }));
    await post('/api/preview/command', { dir: shop, run: null });
    const st = ad.state(shop);
    assert.equal(st.ask.kind, 'confirm');
    assert.equal(st.ask.dir, shop);
    assert.equal(st.ask.seen, blockHash({ run: words, port: '{port}' }));
    assert.equal((await post('/api/preview/command', { dir: shop, seen: 'a'.repeat(64) })).status, 409, 'other words than shown');
    assert.equal((await post('/api/preview/command', { dir: shop, seen: st.ask.seen })).status, 200);
    assert.equal(ad.state(shop).ask, undefined);
    const again = await ad.start(shop);
    assert.equal(again.source, 'project');
    await ad.stop(shop);
  } finally {
    await app.close();
  }
});

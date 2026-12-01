// The joining of the address rules to what exists (src/preview/addressfeature.mjs): a quick tunnel per random address
// (a stand-in process, never Cloudflare), the runner's end that ends an address, and his domain's state as the rules read it.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-addrfeature-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { previewAddressFeature, startQuickTunnel, fixedSide } = await import('../../src/preview/addressfeature.mjs');
const { writeAtomic, fixedDir, fixedStateFile } = await import('../../src/addons/cloudflared.mjs');

/** A stand-in for a spawned cloudflared: prints its lines when told, ends on a signal. */
function fakeSpawn(lines) {
  const calls = [];
  const fn = (cmd, args) => {
    const c = new EventEmitter();
    c.stdout = new PassThrough();
    c.stderr = new PassThrough();
    c.killed = [];
    c.kill = (sig) => { c.killed.push(sig); setImmediate(() => c.emit('exit', 0)); };
    calls.push({ cmd, args, c });
    setImmediate(() => { for (const l of lines) c.stderr.write(`${l}\n`); if (!lines.length) c.emit('exit', 1); });
    return c;
  };
  fn.calls = calls;
  return fn;
}

test('a quick tunnel leads to the proxy port and is known once it is connected', async () => {
  const spawnFn = fakeSpawn(['INF |  https://quiet-fox-one.trycloudflare.com  |', 'INF Registered tunnel connection connIndex=0']);
  const t = await startQuickTunnel(8822, { bin: '/x/cloudflared', waitMs: 3000, spawnFn });
  assert.equal(t.ok, true);
  assert.equal(t.url, 'https://quiet-fox-one.trycloudflare.com');
  assert.deepEqual(spawnFn.calls[0].args, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:8822']);
  await t.stop();
  assert.deepEqual(spawnFn.calls[0].c.killed, ['SIGTERM']);
});

test('a quick tunnel that never connects says why and leaves nothing running', async () => {
  const spawnFn = fakeSpawn([]);
  const t = await startQuickTunnel(8822, { bin: '/x/cloudflared', waitMs: 500, spawnFn });
  assert.equal(t.ok, false);
  assert.match(t.error, /gave no address/);
  assert.equal((await startQuickTunnel(8822, { bin: null })).ok, false);
});

test('a preview that ends ends its address; a closed dashboard ends the rest', async () => {
  const ended = [];
  let onEnd;
  const proxy = { port: () => 8822, ready: async () => 8822, async open() {}, proxy: { stop: (id) => ended.push(['stop', id]), remove: (id) => ended.push(['remove', id]) } };
  const stops = [];
  const tunnels = { available: () => true, install: async () => ({ ok: true }), start: async () => ({ ok: true, url: 'https://quiet-fox-two.trycloudflare.com', stop: async () => { stops.push(1); } }) };
  const f = previewAddressFeature({}, { tunnels, computer: 'desk' }, { proxy, runner: () => ({ onEnd: (fn) => { onEnd = fn; return () => { onEnd = null; }; } }) });
  f.start();
  const s = { id: 'aaaabbbbcccc', state: 'running', port: 5100 };
  await f.addresses.act({ dir: '/w/shop', project: 'shop', s, host: 'quiet-fox.trycloudflare.com', action: 'random' });
  assert.equal(f.addresses.view({ dir: '/w/shop', project: 'shop', s, host: 'quiet-fox.trycloudflare.com' }).address, 'https://quiet-fox-two.trycloudflare.com/');
  onEnd({ id: 'aaaabbbbcccc' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(stops.length, 1);
  assert.deepEqual(ended, [['remove', 'aaaabbbbcccc-r']]);
  await f.close();
  assert.equal(onEnd, null);
});

test('his domain as the rules read it: the Custom address, previews on or off, the one-time turn-on', async () => {
  assert.equal(fixedSide.hostname(), null);
  assert.equal(fixedSide.on(), false);
  fs.mkdirSync(fixedDir(), { recursive: true, mode: 0o700 });
  writeAtomic(fixedStateFile(), JSON.stringify({ mode: 'named', hostname: 'hop.example.com', tunnelId: 't1', extra: [] }));
  assert.equal(fixedSide.hostname(), 'hop.example.com');
  assert.equal(fixedSide.mode(), 'named');
  assert.equal(fixedSide.on(), false);
  const r = await fixedSide.setup();
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(fixedSide.on(), true);
  assert.equal((await fixedSide.setup()).changed, undefined); // already on: nothing changes, nothing restarts
});

test('with the real proxy: a domain preview that ends says it is not running, and keeps its name', async () => {
  const { previewProxyFeature } = await import('../../src/preview/proxyfeature.mjs');
  const http = await import('node:http');
  const feature = previewProxyFeature({ config: () => ({}), authed: () => true, caller: () => 'page' }, { port: 0 });
  const addrs = (await import('../../src/preview/address.mjs')).makeAddresses({
    proxy: feature,
    fixed: { hostname: () => 'hop.example.com', mode: () => 'named', on: () => true, hostFor: () => null, name: async ({ project, computer }) => ({ ok: true, hostname: `${project}-${computer}-preview.example.com` }), setup: async () => ({ ok: true }), check: async () => ({ ok: true }), restart() {} },
    tunnels: { available: () => false },
    computer: 'desk',
  });
  const s = { id: 'ddddeeeeffff', state: 'running', port: 5100 };
  await addrs.kick({ dir: '/w/shop', project: 'shop', s, host: 'hop.example.com' });
  await addrs.idle();
  const ask = () => new Promise((resolve) => http.get({ host: '127.0.0.1', port: feature.port(), path: '/', headers: { host: 'shop-desk-preview.example.com' } }, (r) => { r.resume(); r.on('end', () => resolve(r.statusCode)); }));
  assert.equal(await ask(), 401, 'running and private: a request without the cookie');
  await addrs.end('ddddeeeeffff');
  assert.equal(await ask(), 503, 'ended: says it is not running, never "not found"');
  await feature.close();
});

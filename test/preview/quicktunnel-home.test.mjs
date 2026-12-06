// A4 of the preview lane: a preview's quick tunnel runs with a home of its own (cf-home in Hoprig's state folder) and an
// empty folder as its PATH, so a ~/.cloudflared/config.yml of his that names a tunnel of his is never read; it is
// detached, its output goes to its log, and its pid and identity are kept; stopTunnel ends only that process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-quicktunnel-home');
test.after(() => box.cleanup());
const { startTunnel, stopTunnel, tunnelAlive, tunnelHome, lastLines } = await import('../../src/preview/addressfeature.mjs');
// The stand-in's first line: this Node by its full path (its PATH is an empty folder). Windows starts no such file
// itself: the test seal starts one whose line names node with this Node (tools/test-seal.cjs windowsStandIn), and it
// knows the program by the name "node", not by a full path to node.exe.
const NODE_LINE = process.platform === 'win32' ? '#!/usr/bin/env node' : `#!${process.execPath}`;

test('A4: the tunnel gets its own home and an empty PATH, detached, its output in its log', async () => {
  const bin = path.join(box.root, 'cloudflared');
  // A stand-in cloudflared: writes what it was given, prints an address, stays.
  fs.writeFileSync(bin, `${NODE_LINE}\nconst fs = require('node:fs');\nfs.writeFileSync(${JSON.stringify(path.join(box.root, 'seen.json'))}, JSON.stringify({ home: process.env.HOME, path: process.env.PATH, args: process.argv.slice(2) }));\nconsole.error('INF |  https://quiet-fox-example.trycloudflare.com  |');\nconsole.error('INF Registered tunnel connection connIndex=0');\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(box.home, '.cloudflared'), { recursive: true });
  fs.writeFileSync(path.join(box.home, '.cloudflared', 'config.yml'), 'tunnel: made-up-tunnel-that-does-not-exist\n');
  const log = path.join(box.state, 'previews', 'a1b2c3d4e5f6.tunnel.log');
  const t = await startTunnel(7441, { log, bin, waitMs: 10_000 });
  assert.equal(t.ok, true, t.error);
  assert.equal(t.url, 'https://quiet-fox-example.trycloudflare.com');
  const seen = JSON.parse(fs.readFileSync(path.join(box.root, 'seen.json'), 'utf8'));
  assert.equal(seen.home, tunnelHome());
  assert.notEqual(seen.home, box.home);
  assert.deepEqual(fs.readdirSync(seen.path), [], 'its PATH is an empty folder');
  assert.deepEqual(seen.args, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:7441']);
  assert.ok(lastLines(log).some((l) => l.includes('Registered')));
  assert.equal(tunnelAlive(t), true);
  assert.equal(tunnelAlive({ pid: t.pid, proc: 'L:made-up:1' }), false, 'another identity is not this tunnel');
  await stopTunnel({ pid: t.pid, proc: 'L:made-up:1' });
  assert.equal(tunnelAlive(t), true, 'never ended on another identity');
  await stopTunnel(t);
  assert.equal(tunnelAlive(t), false);
});

test('a refused quick tunnel (status 429) is said as busy, with its line', async () => {
  const bin = path.join(box.root, 'cloudflared-busy');
  fs.writeFileSync(bin, `${NODE_LINE}\nconsole.error('INF Requesting new quick Tunnel on trycloudflare.com...');\nconsole.error('failed to request quick Tunnel: quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed');\nprocess.exit(1);\n`, { mode: 0o755 });
  const t = await startTunnel(7441, { log: path.join(box.state, 'previews', 'busy.tunnel.log'), bin, waitMs: 5000 });
  assert.equal(t.ok, false);
  assert.equal(t.busy, true);
  assert.ok(t.lines.some((l) => l.includes('status 429')));
});

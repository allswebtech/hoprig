// The runner of a preview (src/preview/runner.mjs), against a REAL terminal backend (tmux, a socket of its own) and small
// made-up web programs written by the test: it starts, says when it answers, shows its output, is stopped (its port free
// within 5 s), is taken up again after a restart of the dashboard, and refuses what it must.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { allow, blockHash } from '../../src/ship/allow.mjs';
import { cleanPreview } from '../../src/preview/manifest.mjs';
import { makeRunner, idOf } from '../../src/preview/runner.mjs';
import { answers } from '../../src/preview/port.mjs';
import { ownPorts } from './ownports.mjs';

const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';
const box = sandbox('preview-runner');
const backend = new TmuxBackend({ socket: `hoprig-prev-${process.pid}` });
test.after(async () => {
  await backend.killServer().catch(() => {});
  box.cleanup();
});

// A made-up site: answers every request with who it thinks it is; prints its address like a dev server.
const SERVER = `
const http = require('node:http');
const port = Number(process.argv[2] || process.env.PORT);
http.createServer((q, r) => r.end(JSON.stringify({ port: process.env.PORT, browser: process.env.BROWSER, key: process.env.ANTHROPIC_API_KEY || '', token: process.env.HOPRIG_ASSISTANT_TOKEN || '' }))).listen(port, '127.0.0.1', () => console.log('Local: http://localhost:' + port + '/'));
`;
let n = 0;
function site(files) {
  const dir = path.join(box.workspace, `site${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'server.js'), SERVER);
  for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, k), typeof v === 'string' ? v : JSON.stringify(v));
  return fs.realpathSync(dir);
}
const NODE = process.execPath;
const runner = (o = {}) => makeRunner({ backend, ...ownPorts(), every: 150, readySeconds: 60, ...o });
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};
const getJson = (port) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(JSON.parse(b))); }).on('error', rej));

test('a project that says how: starts on a free port, becomes running, runs without the dashboard secrets, stops with the port free', { skip }, async () => {
  const dir = site({ 'project.json': { preview: { run: [NODE, 'server.js', '{port}'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'server.js', '{port}'] }).block);
  process.env.ANTHROPIC_API_KEY = 'made-up-not-a-key';
  process.env.HOPRIG_ASSISTANT_TOKEN = 'made-up-not-a-token';
  const r = runner();
  const ended = [];
  r.onEnd((v) => ended.push(v.id));
  const v = await r.start({ dir });
  assert.equal(v.state, 'starting');
  assert.equal(v.id, idOf(dir));
  assert.equal(v.source, 'project');
  assert.ok(v.port > 1023);
  const up = await until(() => r.get(v.id).state === 'running');
  assert.ok(up);
  const seen = await getJson(v.port);
  assert.equal(seen.port, String(v.port), 'PORT is the free port Hoprig picked');
  assert.equal(seen.browser, 'none');
  assert.equal(seen.key, '', 'no provider key reaches the program');
  assert.equal(seen.token, '', 'no Hoprig token reaches the program');
  assert.equal((await r.start({ dir })).id, v.id, 'a second press shows the one that runs');
  assert.equal(r.list().length, 1);
  const t0 = Date.now();
  const s = await r.stop(v.id);
  assert.equal(s.state, 'stopped');
  assert.equal(s.freed, true);
  assert.ok(Date.now() - t0 < 6000, 'the port is free within 5 s');
  assert.equal(await answers(v.port), false);
  assert.deepEqual(ended, [v.id]);
  assert.equal(r.get(v.id), null, 'the record of a stopped preview is gone');
  assert.equal((await backend.list()).some((t) => t.session === v.shell), false, 'its terminal is gone');
  r.close();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.HOPRIG_ASSISTANT_TOKEN;
});

test('a project found by the detector: a plain script is told its port and its port is read from its output', { skip }, async () => {
  const dir = site({ 'package.json': { name: 'shop', scripts: { dev: `${JSON.stringify(NODE)} server.js` } } });
  const r = runner();
  const v = await r.start({ dir });
  assert.equal(v.kind, 'script');
  assert.equal(v.source, 'detected');
  await until(() => r.get(v.id).state === 'running');
  assert.equal((await getJson(r.get(v.id).port)).port, String(r.get(v.id).port));
  await r.stop(v.id);
  r.close();
});

test('a program that stops by itself: stopped, with its exit code and its last lines', { skip }, async () => {
  const dir = site({ 'crash.js': 'console.log("compiling the shop"); console.error("boom: missing module"); process.exit(3);', 'project.json': { preview: { run: [NODE, 'crash.js'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'crash.js'] }).block);
  const r = runner();
  const v = await r.start({ dir });
  const gone = await until(() => (r.get(v.id).state === 'stopped' ? r.get(v.id) : null));
  assert.equal(gone.exit, 3);
  assert.equal(gone.why, 'It stopped: exit code 3.');
  assert.ok(gone.tail.some((l) => /boom: missing module/.test(l)), `the last lines say why: ${gone.tail.join('|')}`);
  assert.ok(gone.tail.every((l) => !/preview ended/.test(l)), 'our own end line is not shown');
  await r.stop(v.id);
  r.close();
});

test('PREVIEW-9: a program that stops by itself: its last lines are kept and its terminal is closed, so no dead preview row stays', { skip }, async () => {
  const dir = site({ 'crash.js': 'console.error("boom: missing module"); process.exit(4);', 'project.json': { preview: { run: [NODE, 'crash.js'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'crash.js'] }).block);
  const r = runner();
  const v = await r.start({ dir });
  const gone = await until(() => (r.get(v.id).state === 'stopped' ? r.get(v.id) : null));
  assert.equal(gone.why, 'It stopped: exit code 4.');
  assert.ok(gone.tail.some((l) => /boom: missing module/.test(l)), 'the lines were read before the terminal went');
  await until(async () => !(await backend.list()).some((t) => t.session === v.shell), 5000);
  assert.equal(r.get(v.id).tail.join('|'), gone.tail.join('|'), 'the kept lines stay after it closed');
  await r.stop(v.id);
  r.close();
});

test('nothing answering in time is said with the port, and the lines so far', { skip }, async () => {
  const words = [NODE, 'quiet.js'];
  const dir = site({ 'quiet.js': 'console.log("warming up"); setInterval(() => {}, 1000);', 'project.json': { preview: { run: words } } });
  allow(dir, 'preview', cleanPreview({ run: words }).block);
  const r = runner({ readySeconds: 1.5 });
  const v = await r.start({ dir });
  const f = await until(() => (r.get(v.id).state === 'failed' ? r.get(v.id) : null));
  assert.match(f.why, new RegExp(`^Nothing answered on port ${v.port} within `));
  assert.ok(f.tail.some((l) => /warming up/.test(l)));
  await r.stop(v.id);
  r.close();
});

test('a fixed port that is taken says by what, and a dashboard or Hoprig port is refused', { skip }, async () => {
  const holder = net.createServer().listen(0, '127.0.0.1');
  await new Promise((res) => holder.once('listening', res));
  const taken = holder.address().port;
  const words = [NODE, 'server.js', String(taken)];
  const dir = site({ 'project.json': { preview: { run: words, port: taken } } });
  allow(dir, 'preview', cleanPreview({ run: words, port: taken }).block);
  const r = runner({ dashboardPort: () => 7777, reserved: () => [7778] });
  await assert.rejects(r.start({ dir }), (e) => {
    assert.equal(e.status, 409);
    assert.deepEqual([e.details.code, e.details.port], ['port-taken', taken]);
    assert.match(e.message, /^Port \d+ is used/);
    return true;
  });
  if (process.platform === 'linux') {
    await assert.rejects(r.start({ dir }), (e) => {
      assert.match(e.message, /by node\S* \(pid \d+\)/, 'the program and its pid are named');
      assert.equal(e.details.owner.mine, true, 'it is the same user');
      return true;
    });
  }
  assert.equal(r.list().length, 0, 'nothing was started');
  await assert.rejects(r.start({ dir, port: 7777 }), (e) => e.status === 400 && /dashboard/.test(e.message));
  await assert.rejects(r.start({ dir, port: 7778 }), (e) => e.status === 400 && e.details.code === 'port-refused');
  holder.close();
  r.close();
});

test('when it cannot tell, it asks; a project.json block asks to be confirmed, once', { skip }, async () => {
  const empty = site({});
  const r = runner();
  const a = await r.start({ dir: empty });
  assert.equal(a.ask.kind, 'command');
  assert.equal(r.list().length, 0);
  const words = [NODE, 'server.js', '{port}'];
  const dir = site({ 'project.json': { preview: { run: words } } });
  const q = await r.start({ dir });
  assert.equal(q.ask.kind, 'confirm');
  assert.equal(q.ask.seen, blockHash(cleanPreview({ run: words }).block), 'the hash the page sends back is the block as shown');
  assert.match(q.ask.text, /server\.js \{port\}/);
  assert.equal(r.list().length, 0, 'nobody else\'s words ran');
  allow(dir, 'preview', cleanPreview({ run: words }).block);
  const v = await r.start({ dir });
  assert.equal(v.state, 'starting');
  await r.stop(v.id);
  r.close();
});

test('after a restart of the dashboard a running preview is taken up again; one whose terminal is gone says so', { skip }, async () => {
  const dir = site({ 'project.json': { preview: { run: [NODE, 'server.js', '{port}'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'server.js', '{port}'] }).block);
  const first = runner();
  const v = await first.start({ dir });
  await until(() => first.get(v.id).state === 'running');
  first.close(); // the dashboard stops: tmux keeps the terminal and the program
  const second = runner();
  await second.restore();
  const again = second.get(v.id);
  assert.equal(again.port, v.port);
  assert.ok(['starting', 'running'].includes(again.state));
  await until(() => second.get(v.id).state === 'running');
  // The terminal goes while no dashboard watches: the next one reports it.
  second.close();
  await backend.kill(v.shell);
  const third = runner();
  await third.restore();
  const gone = third.get(v.id);
  assert.equal(gone.state, 'stopped');
  assert.equal(gone.why, 'Stopped (Hoprig restarted).');
  fs.rmSync(path.join(box.state, 'previews'), { recursive: true, force: true });
  third.close();
});

test('a shell closed by hand moves the preview to stopped', { skip }, async () => {
  const dir = site({ 'project.json': { preview: { run: [NODE, 'server.js', '{port}'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'server.js', '{port}'] }).block);
  const r = runner();
  const v = await r.start({ dir });
  await until(() => r.get(v.id).state === 'running');
  await backend.kill(v.shell);
  const gone = await until(() => (r.get(v.id).state === 'stopped' ? r.get(v.id) : null));
  assert.equal(gone.why, 'Its terminal was closed.');
  await r.stop(v.id);
  r.close();
});

test('the chat that asked is told the terminal it got (archiving the chat ends it)', { skip }, async () => {
  const dir = site({ 'project.json': { preview: { run: [NODE, 'server.js', '{port}'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'server.js', '{port}'] }).block);
  const made = [];
  const r = runner({ madeShell: (chat, name) => made.push([chat, name]) });
  const v = await r.start({ dir, chat: 'chat-1' });
  assert.deepEqual(made, [['chat-1', v.shell]]);
  await r.stop(v.id);
  r.close();
});

test('the words of a project.json block are checked: a string, a bad port or a stray key is refused in plain words', () => {
  assert.match(cleanPreview({ run: 'npm run dev' }).error, /one string/);
  assert.match(cleanPreview({ run: ['npm'], port: 70000 }).error, /port number/);
  assert.match(cleanPreview({ run: ['npm'], shell: true }).error, /not something it takes/);
  assert.deepEqual(cleanPreview({ run: ['x', '--p={port}'] }).block, { run: ['x', '--p={port}'], port: '{port}' });
  assert.deepEqual(cleanPreview({ run: ['x'] }).block, { run: ['x'], port: 'auto' });
  assert.deepEqual(cleanPreview({ run: ['x'], port: 4000 }).block, { run: ['x'], port: 4000 });
});

test('while it starts the program is asked often, so a slow regular tick does not slow Open', { skip }, async () => {
  const dir = site({ 'project.json': { preview: { run: [NODE, 'server.js', '{port}'] } } });
  allow(dir, 'preview', cleanPreview({ run: [NODE, 'server.js', '{port}'] }).block);
  // Measured by the waits the runner asks for between its looks, not by a wall clock (a loaded computer starts the
  // program slowly, which says nothing of the pace): a quarter second while it starts, the regular pace once it runs.
  const EVERY = 4321; // no other wait of the runner or the backend is this long
  const waits = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = function (fn, ms, ...more) {
    if (ms === EVERY || ms === 250) waits.push(ms);
    return real.call(this, fn, ms, ...more);
  };
  try {
    const r = makeRunner({ backend, ...ownPorts(), every: EVERY, readySeconds: 60 });
    const v = await r.start({ dir });
    await until(() => waits.includes(EVERY));
    assert.equal(r.get(v.id).state, 'running', 'the regular pace comes only once it runs');
    const first = waits.indexOf(EVERY);
    assert.ok(first >= 1, 'it was looked at while it started');
    assert.deepEqual(waits.slice(0, first), Array(first).fill(250), 'every look while it starts is a quarter second after the last');
    await r.stop(v.id);
    r.close();
  } finally {
    globalThis.setTimeout = real;
  }
});

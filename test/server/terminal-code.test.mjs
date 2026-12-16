// `code` typed in a terminal of a real dashboard, on the built-in backend and on tmux: the login shell finds Hoprig's
// code first on its PATH, the command reaches the dashboard by its file's key, and the page that showed the terminal
// (and said hello) gets the editor's opens as a binary frame. A file outside the setting's folders opens too (the
// terminal is the owner's); a private folder is refused with a plain line in the terminal and exit code 1; with the
// page gone, the command says so.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { tmuxUsable } from '../../src/server/backends/index.mjs';
import { sandbox } from './helpers.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The screen as text: no control sequences (CSI, OSC such as systemd's 3008 marks, charset picks) and no empty lines.
const plain = (s) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<=>]*[ -\/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[=>]|\r/g, '').split('\n').filter((l) => l.trim()).join('\n');
let shown = () => '';
const until = async (what, fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await fn()) return;
  throw new Error(`timed out waiting for ${what}; the terminal shows:\n${plain(shown()).slice(-1500)}`);
};

async function dashboard(t, kind) {
  const box = sandbox(`termcode-${kind}`);
  const proj = path.join(box.root, 'projects', 'shop');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  fs.mkdirSync(path.join(proj, '.git'));
  fs.writeFileSync(path.join(proj, 'src', 'cart.js'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(box.root, 'outside.txt'), 'yes\n');
  fs.mkdirSync(path.join(box.root, 'no-ai'));
  fs.writeFileSync(path.join(box.root, 'no-ai', 'mine.md'), 'private\n');
  const conf = path.join(box.root, 'empty.conf');
  fs.writeFileSync(conf, '');
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  saveConfig({ server: { backend: kind, roots: [path.join(box.root, 'projects')], passwordHash: await hashPassword('test-password-1') } });
  const app = createServer({ tmuxSocket: `termcode-${process.pid}`, tmuxConfigFile: conf, automation: { tick: false } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const open = [];
  t.after(async () => {
    for (const w of open) w.terminate();
    await app.close();
    if (kind === 'tmux') {
      const sock = await app.backend.run(['display', '-p', '#{socket_path}']).catch(() => '');
      await app.backend.killServer();
      if (sock.trim()) fs.rmSync(sock.trim(), { force: true });
    }
    await app.backend.close();
    box.cleanup();
  });
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-password-1' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const made = await fetch(`${base}/api/shells`, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: proj }) });
  assert.equal(made.status, 200);
  const { name } = await made.json();
  const connect = async ({ hello = true } = {}) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/term?name=${name}&cols=120&rows=30`, { headers: { Origin: base, Cookie: cookie } });
    open.push(ws);
    const out = { ws, screen: '', frames: [] };
    ws.on('message', (d, binary) => (binary ? out.frames.push(JSON.parse(d.toString('utf8'))) : (out.screen += d.toString())));
    ws.on('error', () => {});
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('unexpected-response', (rq, res) => reject(new Error(`upgrade ${res.statusCode}`)));
    });
    if (hello) ws.send(JSON.stringify({ t: 'hello', open: true }));
    out.type = (line) => ws.send(JSON.stringify({ t: 'in', d: `${line}\r` }));
    // The shell takes typing: a marker line is typed until its output comes (tmux's client first waits a moment for
    // the answers to its questions to the terminal, which this stand-in page does not give, and drops what came).
    out.ready = async () => {
      for (let i = 0; i < 30; i++) {
        out.type(`echo mark""${i}""ok`);
        for (let j = 0; j < 10; j++) {
          await wait(50);
          if (new RegExp(`(^|[^"])mark${i}ok`, 'm').test(plain(out.screen))) return;
        }
      }
      throw new Error(`the shell never answered; it shows:\n${plain(out.screen).slice(-800)}`);
    };
    return out;
  };
  return { proj, box, connect };
}

async function codeInTerminal(t, kind) {
  const d = await dashboard(t, kind);
  const page = await d.connect();
  shown = () => page.screen;
  await page.ready();
  page.type('command -v code');
  page.type('cd src && code cart.js:2 && echo "opened=$?"');
  await until('the open', () => page.frames.length === 1);
  assert.deepEqual(page.frames[0], { t: 'open', opens: [{ dir: d.proj, file: 'src/cart.js', line: 2, col: 0 }] });
  await until('the exit code', () => /opened=0/.test(page.screen));
  page.type(`code ${path.join(d.box.root, 'outside.txt')}; echo "outside=$?"`);
  await until('the outside open', () => page.frames.length === 2);
  assert.deepEqual(page.frames[1], { t: 'open', opens: [{ dir: d.box.root, file: 'outside.txt', line: 0, col: 0 }] });
  await until('its exit code', () => /outside=0/.test(page.screen));
  page.type(`code ${path.join(d.box.root, 'no-ai', 'mine.md')}; echo "private=$?"`);
  await until('the refusal', () => /private=1/.test(page.screen));
  assert.match(plain(page.screen), /code: \S*mine\.md: that folder is private/);
  assert.equal(page.frames.length, 2, 'nothing sent for a refused path');
  // An older page (no hello) shows the terminal alone: nothing reaches it, and the command says no page shows it.
  page.ws.close();
  await wait(100);
  const old = await d.connect({ hello: false });
  shown = () => old.screen;
  await old.ready();
  old.type('code cart.js; echo "nopage=$?"');
  await until('no page', () => /nopage=1/.test(old.screen));
  assert.match(plain(old.screen), /code: no page shows this terminal now/);
  assert.equal(old.frames.length, 0);
}

test('the terminals get the folder of Hoprig\'s code first in their search path, the built-in one in its environment, tmux by its client', { skip: process.platform === 'win32' && 'tmux and Hoprig\'s code are not on Windows' }, async () => {
  const { termEnv } = await import('../../src/server/backends/pty.mjs');
  const { TmuxBackend } = await import('../../src/server/backends/tmux.mjs');
  assert.equal(termEnv('pty-1', 'linux', { PATH: '/usr/bin' }, null, '/s/term-bin').PATH, `/s/term-bin${path.delimiter}/usr/bin`); // seal: a value no program is started with
  assert.equal(termEnv('pty-1', 'linux', { PATH: '/usr/bin' }).PATH, '/usr/bin', 'without the folder, PATH as it was'); // seal: a value no program is started with
  assert.equal(termEnv('pty-1', 'win32', { PATH: 'C:\\bin' }, null, '/s/term-bin').PATH, 'C:\\bin', 'not on Windows'); // seal: a value no program is started with
  const b = new TmuxBackend({ socket: 'termcode-unit', codeBin: () => '/s/term-bin' });
  const calls = [];
  b.run = async (args, o = {}) => (calls.push([args[0], o.path || null]), args[0] === 'new-session' ? '%1\n' : '');
  await b.create({ name: 'p', dir: '/w' });
  const made = calls.find((c) => c[0] === 'new-session');
  assert.ok(made[1].startsWith(`/s/term-bin${path.delimiter}`), 'new-session runs with it first on PATH'); // seal: a value no program is started with
  calls.length = 0;
  await b.respawn('%1', '/w', ['n', 'p']).catch(() => {});
  const again = calls.find((c) => c[0] === 'respawn-pane');
  assert.ok(again && again[1].startsWith(`/s/term-bin${path.delimiter}`), 'and respawn-pane');
  const none = new TmuxBackend({ socket: 'termcode-unit', codeBin: () => null });
  none.run = async (args, o = {}) => (calls.push([args[0], o.path || null]), '%2\n');
  calls.length = 0;
  await none.create({ name: 'q', dir: '/w' });
  assert.equal(calls.find((c) => c[0] === 'new-session')[1], null, 'no folder: the client\'s PATH as it was'); // seal: a value no program is started with
});

test('code in a terminal of the built-in backend opens the editor on the page that shows it', { timeout: 60_000, skip: process.platform === 'win32' && 'Hoprig\'s code is not put on Windows terminals' }, (t) => codeInTerminal(t, 'pty'));

test('code in a tmux terminal opens the editor on the page that shows it', { timeout: 60_000, skip: !tmuxUsable() && 'tmux is not installed here' }, (t) => codeInTerminal(t, 'tmux'));

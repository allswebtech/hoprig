// K7 of Connectors: Test, with a small client of Hoprig's own. The made-up connector `tickets` (the stand-in) as a
// program and as an address with a key; each reason of the closed list; a program without Hoprig's secrets in its
// environment, in an empty folder, ended with its children; 20 seconds, 1 MB; the older kind of address said as such.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealedPath } from '../seal.mjs';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-client');
test.after(() => box.cleanup());
const C = await import('../../src/connectors/client.mjs');
const { startAddress } = await import('../standin/connector-server.mjs');
const STANDIN = fileURLToPath(new URL('../standin/connector-server.mjs', import.meta.url));
const node = process.execPath;
const prog = (args, env = {}) => ({ name: 'tickets', kind: 'program', command: node, args, env });
const script = (name, body) => {
  const f = path.join(box.home, name);
  fs.writeFileSync(f, body);
  return f;
};

test('K7: a program that is a connector: Works, its tools by name, about its tokens', async () => {
  const note = path.join(box.home, 'note.jsonl');
  const r = await C.testConnector(prog([STANDIN, '--stdio', '--note', note]));
  assert.equal(r.state, 'works', JSON.stringify(r));
  assert.deepEqual(r.names.map((t) => t.name), ['list_tickets', 'read_ticket']);
  assert.equal(r.tools, 2);
  assert.ok(r.tokens > 20 && r.tokens < 200, String(r.tokens));
  const methods = fs.readFileSync(note, 'utf8').trim().split('\n').map((l) => JSON.parse(l).method);
  assert.deepEqual(methods, ['start', 'initialize', 'notifications/initialized', 'tools/list'], 'asked for its tools, nothing called');
});

test('K7: a program gets no secret of Hoprig\'s, its own variables, an empty folder of its own; it is ended with its children', async () => {
  const seen = path.join(box.home, 'seen.json');
  const child = path.join(box.home, 'child.pid');
  const s = script('env-mcp.mjs', `
import fs from 'node:fs'; import { spawn } from 'node:child_process';
const k = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(child)}, String(k.pid));
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ names: Object.keys(process.env), own: process.env.TICKETS_KEY, cwd: process.cwd(), files: fs.readdirSync('.') }));
process.stdin.on('data', (d) => { for (const l of String(d).split('\\n').filter(Boolean)) { const m = JSON.parse(l); if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { tools: [] } : { protocolVersion: '2025-06-18', capabilities: {} } }) + '\\n'); } });
`);
  const env = { ...process.env, ANTHROPIC_API_KEY: 'x' + 'y', HOPRIG_PASSWORD_FILE: '/x/pw', HOPRIG_RUN_FILE: '/x/run', CLAUDE_CODE_MESSAGING_TOKEN: 'm' + 't' };
  const r = await C.testConnector(prog([s], { TICKETS_KEY: 'own-' + 'value' }), { env });
  assert.equal(r.state, 'works', JSON.stringify(r));
  const got = JSON.parse(fs.readFileSync(seen, 'utf8'));
  for (const k of ['ANTHROPIC_API_KEY', 'HOPRIG_PASSWORD_FILE', 'HOPRIG_RUN_FILE', 'CLAUDE_CODE_MESSAGING_TOKEN']) assert.ok(!got.names.includes(k), `no ${k}: no secret and no variable of Hoprig's or of a chat`);
  assert.equal(got.own, 'own-value', 'its own variable');
  assert.deepEqual(got.files, [], 'an empty folder');
  assert.ok(!fs.existsSync(got.cwd), 'the folder is gone after');
  const pid = Number(fs.readFileSync(child, 'utf8'));
  let alive = true;
  for (let i = 0; i < 40 && alive; i++) {
    try {
      process.kill(pid, 0);
      await new Promise((res) => setTimeout(res, 50));
    } catch {
      alive = false;
    }
  }
  assert.equal(alive, false, 'what it started is ended too');
});

// Windows' answers on any system: a folder that a process still has as its own is not removed there (EPERM), and its
// tree is ended only after the process table is read. A stand-in program that never answers: the time limit ends it.
// Its pid is odd, so it can never be a process of Windows (their pids are multiples of 4), where the end call reads
// the real table.
test('K7 on Windows: the program is ended before its folder goes, and the answer comes after both', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  let cwd = null;
  const kills = [];
  const spawnImpl = (file, args, opts) => {
    cwd = opts.cwd;
    const c = Object.assign(new EventEmitter(), { pid: 999_999, exitCode: null, signalCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    c.kill = (sig) => {
      kills.push(fs.existsSync(cwd));
      c.signalCode = sig;
      setImmediate(() => c.emit('exit', null, sig));
      return true;
    };
    return c;
  };
  const r = await C.testConnector(prog(['-e', '']), { platform: 'win32', env: { PATH: sealedPath('') }, spawnImpl, limitMs: 100 });
  assert.equal(r.error, 'no answer in 20 seconds');
  assert.deepEqual(kills, [true], 'ended before the answer, while its folder was still there');
  assert.equal(fs.existsSync(cwd), false, 'the folder is gone once it has ended');
});

// The same end with the system's answers played: the program got pid 100, which Windows gave before to a process that
// ended long ago; 103, started by that one, still names it as its parent, and 104 runs under 103.
test('K7 on Windows: the end takes what the program started, never an older process that names the same pid', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  const { endTree } = await import('../../src/cmdtree.mjs');
  const now = Date.now();
  const procs = new Map([
    [100, { ppid: 60, start: now + 300 }], // the program
    [101, { ppid: 100, start: now + 400 }], // what it started
    [102, { ppid: 101, start: now + 500 }],
    [103, { ppid: 100, start: now - 3_600_000 }], // older than the program: it names an earlier holder of pid 100
    [104, { ppid: 103, start: now - 3_000_000 }],
  ]);
  const ended = [];
  const spawnImpl = () => {
    const c = Object.assign(new EventEmitter(), { pid: 100, exitCode: null, signalCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    c.kill = (sig) => {
      ended.push(['its handle', sig]);
      c.signalCode = sig;
      setImmediate(() => c.emit('exit', null, sig));
      return true;
    };
    return c;
  };
  const end = (root, sig, o) => endTree(root, sig, { ...o, table: async () => procs, kill: (pid, s) => ended.push([pid, s]) });
  const r = await C.testConnector(prog(['-e', '']), { platform: 'win32', env: { PATH: sealedPath('') }, spawnImpl, limitMs: 100, end });
  assert.equal(r.error, 'no answer in 20 seconds');
  assert.deepEqual(ended, [['its handle', 'SIGKILL'], [101, 'SIGKILL'], [102, 'SIGKILL']], 'never 103 or 104');
});

test('K7 on Windows: a name Windows does not find is said as not found, as on the other systems', async () => {
  const none = await C.testConnector({ name: 'x', kind: 'program', command: 'no-such-program-' + 'x9', args: [] }, { platform: 'win32', env: { PATH: sealedPath('') } });
  assert.equal(none.error, 'the program was not found: no-such-program-x9', 'never "The file argument must be of type string"');
});

// Test starts a .cmd the way the chat's launcher does (src/connectors/cmdlaunch.mjs escapesTwice): a file that hands
// its arguments on with %* gets them escaped twice, one written by hand that reads "%~1" once, so it gets the word.
test('K7 on Windows: Test escapes a batch file as the chat does: twice for one that hands on %*, once for one that reads %~1', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  const lines = [];
  const spawnImpl = (file, args) => {
    lines.push(args[3]);
    const c = Object.assign(new EventEmitter(), { pid: 999_998, exitCode: null, signalCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    c.kill = (sig) => {
      c.signalCode = sig;
      setImmediate(() => c.emit('exit', null, sig));
      return true;
    };
    return c;
  };
  const shim = script('shim.cmd', '@"%~dp0\\node.exe" "%~dp0\\cli.js" %*\r\n');
  const own = script('start.cmd', '@if /i "%~1"=="--stdio" node "%~dp0server.js" "%~1"\r\n');
  for (const command of [shim, own]) await C.testConnector({ name: 'x', kind: 'program', command, args: ['--stdio'] }, { platform: 'win32', env: { PATH: sealedPath('') }, spawnImpl, limitMs: 100, end: () => ({ whole: Promise.resolve() }) });
  assert.match(lines[0], / \^\^\^"--stdio\^\^\^""$/, 'twice: its %* is read again');
  assert.match(lines[1], / \^"--stdio\^""$/, 'once: "%~1" is then --stdio');
});

test('K7: the closed list of reasons, for a program', async () => {
  assert.deepEqual(await C.testConnector({ name: 'x', kind: 'program', command: 'no-such-program-' + 'x9', args: [] }), { state: 'failed', error: 'the program was not found: no-such-program-x9', tools: null, tokens: null, names: [], note: null });
  const ends = await C.testConnector(prog(['-e', 'console.error("cannot read the config"); process.exit(3)']));
  assert.equal(ends.error, 'the program ended at once: cannot read the config');
  // Node ends a crash with its version line: the reason is the error, not "Node.js v26".
  const crash = await C.testConnector(prog(['-e', 'console.error("Error: Cannot find module \'/x/reports-server.mjs\'"); console.error(""); console.error("Node.js v26.14.0"); process.exit(1)']));
  assert.equal(crash.error, "the program ended at once: Error: Cannot find module '/x/reports-server.mjs'");
  const slow = await C.testConnector(prog(['-e', 'setInterval(() => {}, 1000)']), { limitMs: 300 });
  assert.equal(slow.error, 'no answer in 20 seconds');
  const other = await C.testConnector(prog(['-e', 'process.stdin.on("data", () => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 1, message: "no" } }) + "\\n"))']));
  assert.equal(other.error, 'it answered, but not as a connector');
  const big = await C.testConnector(prog(['-e', 'process.stdout.write("x".repeat(2 * 1024 * 1024)); setInterval(() => {}, 1000)']));
  assert.equal(big.error, 'it answered, but not as a connector', 'more than 1 MB is not a connector\'s answer');
});

test('K7: an address with its key: Works; a wrong key, no key, nothing there, not a connector', async () => {
  const key = 'standin-' + 'key-7';
  const a = await startAddress({ key });
  try {
    const def = (headers) => ({ name: 'tickets', kind: 'address', url: a.url, transport: 'http', headers });
    const ok = await C.testConnector(def({ Authorization: `Bearer ${key}` }));
    assert.equal(ok.state, 'works', JSON.stringify(ok));
    assert.deepEqual(ok.names.map((t) => t.name), ['list_tickets', 'read_ticket']);
    assert.equal((await C.testConnector(def({ Authorization: 'Bearer wrong' }))).error, 'the address refused the key');
    assert.equal((await C.testConnector(def({}))).state, 'key', 'no key and no sign-in named: it needs its key');
    assert.ok(!JSON.stringify(a.notes).includes(key));
  } finally {
    await a.close();
  }
  const gone = await C.testConnector({ name: 'x', kind: 'address', url: a.url, transport: 'http', headers: {} });
  assert.equal(gone.error, 'the address did not answer');
});

test('K7: an address that names a sign-in (401 with Bearer); one that answers in an event stream; one that is not a connector', async () => {
  const http = await import('node:http');
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.url === '/signin') return res.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="http://127.0.0.1/.well-known/oauth-protected-resource"' }).end();
      if (req.url === '/html') return res.writeHead(200, { 'content-type': 'text/html' }).end('<html>hello</html>');
      const m = JSON.parse(body);
      if (m.id === undefined) return res.writeHead(202).end();
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } } : { tools: [{ name: 'find', description: 'Find a thing.', inputSchema: { type: 'object' } }] };
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = (p) => ({ name: 'x', kind: 'address', url: `http://127.0.0.1:${server.address().port}${p}`, transport: 'http', headers: {} });
  try {
    assert.equal((await C.testConnector(at('/signin'))).state, 'signin');
    const sse = await C.testConnector(at('/mcp'));
    assert.deepEqual([sse.state, sse.names.map((t) => t.name)], ['works', ['find']]);
    assert.equal((await C.testConnector(at('/html'))).error, 'it answered, but not as a connector');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('K7: the older kind of address is not tested by Hoprig and says so', async () => {
  const r = await C.testConnector({ name: 'x', kind: 'address', url: 'https://old.example.com/sse', transport: 'sse', headers: {} });
  assert.deepEqual([r.state, r.note], ['untested', 'Hoprig cannot test this older kind of address itself; a chat\'s start shows its state.']);
});

test('K7: what a connector says is plain data: one line, capped, a key-looking word masked', () => {
  assert.equal(C.plain('a\nb\u0007c'), 'a b c');
  assert.equal(C.plain('x'.repeat(400)).length, 300);
  assert.equal(C.plain('bad key ' + 'sk-' + 'live0123456789abcdefXYZ'), 'bad key •••');
});

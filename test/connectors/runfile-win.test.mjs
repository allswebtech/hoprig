// The server object a program connector gets on Windows (src/connectors/runfile.mjs serverOf). A .cmd or .bat such as
// npx.cmd is handed to Claude Code as an .exe, the Node Hoprig runs on, with Hoprig's launcher and the command
// and its arguments as plain words (test/connectors/cmdlaunch.test.mjs: what the launcher does with them); an .exe as
// itself. The command is found as Claude Code finds it: in the chat's folder first. A project's .mcp.json entry he said
// yes to in Hoprig goes the same way when it is a .cmd or .bat.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-runfile-win-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
const { LAUNCHER, serverOf, serversFor } = await import('../../src/connectors/runfile.mjs');
const { addDef } = await import('../../src/connectors/store.mjs');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const env = { Path: 'C:\\tools', PATHEXT: '.COM;.EXE;.BAT;.CMD' }; // seal: a made-up Windows PATH handed to a pure function, nothing is started with it
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const LAUNCH = 'C:\\Users\\me two\\AppData\\Roaming\\npm\\node_modules\\hoprig\\src\\connectors\\cmdlaunch.mjs';
const CHAT = 'C:\\work\\acme';
const holds = (...files) => (p) => files.includes(p);
const win = (o = {}) => ({ platform: 'win32', env, cwd: CHAT, exists: holds('C:\\tools\\npx.cmd', 'C:\\tools\\uvx.exe'), node: NODE, launcher: LAUNCH, ...o });
const def = (args, o = {}) => ({ name: 'tool', kind: 'program', command: 'npx', args, vars: { A: '1' }, secrets: [], ...o });
const hard = ['-y', 'two words', '', '100%', '%PATH%', 'x&y', 'c^d', 'bang!', 'q"uote', 'a\\\\"b', 'C:\\dir\\\\', '{"p":"C:\\\\t\\\\"}', 'tail\\'];

test('on Windows: a .cmd is handed on as this Node with the launcher, the command and its arguments as plain words', () => {
  assert.deepEqual(serverOf(def(hard), win()), { type: 'stdio', command: NODE, args: [LAUNCH, 'npx', ...hard], env: { A: '1' } });
});

test('on Windows: an .exe is handed on by its full path with its arguments as they are, no launcher', () => {
  assert.deepEqual(serverOf(def(['say "hi"', 'a\\\\'], { command: 'uvx' }), win()), { type: 'stdio', command: 'C:\\tools\\uvx.exe', args: ['say "hi"', 'a\\\\'], env: { A: '1' } });
});

test('on Windows: the .cmd is found where Claude Code finds it: the chat folder first, a relative path from there', () => {
  const here = holds('C:\\work\\acme\\node_modules\\.bin\\mcp-server.cmd', 'C:\\work\\acme\\uvx.cmd', 'C:\\tools\\uvx.exe');
  const words = ['--root', 'C:\\data\\\\', '--ro'];
  assert.deepEqual(serverOf(def(words, { command: 'node_modules\\.bin\\mcp-server' }), win({ exists: here })).args, [LAUNCH, 'node_modules\\.bin\\mcp-server', ...words]);
  assert.deepEqual(serverOf(def(['x'], { command: 'uvx' }), win({ exists: here })).args, [LAUNCH, 'uvx', 'x'], 'a .cmd in the chat folder before an .exe on PATH');
  // The chat's folder reaches it from the run file of a chat (serversFor).
  addDef({ name: 'shim', kind: 'program', command: 'node_modules\\.bin\\mcp-server', args: words, secrets: [], scope: 'all' });
  assert.deepEqual(serversFor({ id: 'c-1', cwd: CHAT }, win({ cwd: undefined, exists: here })).shim.args, [LAUNCH, 'node_modules\\.bin\\mcp-server', ...words]);
});

test('on Windows: a PATH the connector sets itself is the one its command is found on', () => {
  const own = def(['x'], { vars: { PATH: 'D:\\own' } }); // seal: a made-up Windows PATH handed to a pure function, nothing is started with it
  assert.deepEqual(serverOf(own, win({ exists: holds('D:\\own\\npx.cmd') })), { type: 'stdio', command: NODE, args: [LAUNCH, 'npx', 'x'], env: { PATH: 'D:\\own' } }); // seal: a made-up Windows PATH handed to a pure function, nothing is started with it
});

test('on Windows: a .cmd with a line break in an argument is left out, never started with a broken line', () => {
  assert.equal(serverOf(def(['two\nlines']), win()), null);
  assert.equal(serverOf(def(['a\r']), win()), null);
});

test('on Windows: a project entry he said yes to that is a .cmd goes through the launcher too, found in the chat folder first', () => {
  const here = holds('C:\\work\\acme\\node_modules\\.bin\\mcp-server.cmd', 'C:\\tools\\npx.cmd', 'C:\\tools\\uvx.exe');
  const entries = {
    board: { type: 'stdio', command: 'npx', args: hard, env: { B: '2' } },
    local: { type: 'stdio', command: 'node_modules\\.bin\\mcp-server', args: ['--root', 'C:\\data\\\\'] },
    fast: { type: 'stdio', command: 'uvx', args: ['say "hi"'] },
    gone: { type: 'stdio', command: 'nothere', args: ['a'] },
    lines: { type: 'stdio', command: 'npx', args: ['two\nlines'] },
    site: { type: 'http', url: 'https://example.com/mcp' },
  };
  const got = serversFor({ id: 'c-2', cwd: CHAT }, win({ cwd: undefined, exists: here, allowed: () => entries }));
  assert.deepEqual(got.board, { type: 'stdio', command: NODE, args: [LAUNCH, 'npx', ...hard], env: { B: '2' } });
  assert.deepEqual(got.local, { type: 'stdio', command: NODE, args: [LAUNCH, 'node_modules\\.bin\\mcp-server', '--root', 'C:\\data\\\\'] }, 'a relative path from the chat folder');
  assert.deepEqual([got.fast, got.gone, got.site], [entries.fast, entries.gone, entries.site], 'an .exe, a name not found and an address: as the file has them');
  assert.equal('lines' in got, false, 'a .cmd with a line break in an argument is left out, as one of Hoprig\'s list');
  const elsewhere = serversFor({ id: 'c-2', cwd: '/work/acme' }, { ...win(), platform: 'linux', allowed: () => entries });
  for (const name of Object.keys(entries)) assert.equal(elsewhere[name], entries[name], `elsewhere ${name} is the same object`);
});

test('elsewhere, and for a name Windows cannot find: the command and its arguments as given', () => {
  assert.deepEqual(serverOf(def(hard), { ...win(), platform: 'linux' }), { type: 'stdio', command: 'npx', args: hard, env: { A: '1' } });
  assert.deepEqual(serverOf(def(['a'], { command: 'nothere' }), win()), { type: 'stdio', command: 'nothere', args: ['a'], env: { A: '1' } });
});

test('the Node and the launcher are this copy\'s own: the Node it runs on and the file beside the run file', () => {
  const s = serverOf(def(['x']), { platform: 'win32', env, cwd: CHAT, exists: holds('C:\\tools\\npx.cmd') });
  assert.equal(s.command, process.execPath);
  assert.equal(s.args[0], LAUNCHER);
  assert.equal(LAUNCHER, fileURLToPath(new URL('../../src/connectors/cmdlaunch.mjs', import.meta.url)));
  assert.ok(fs.existsSync(LAUNCHER), 'it is shipped with Hoprig (package.json files: src)');
});

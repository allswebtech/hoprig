// The MCP server of an App chat's set-up (hoprig mcp --setup) and of a Lead session's parts (hoprig mcp --parts) start
// with every new chat process, and Claude Code waits for them before its first request: what they load is time to the
// first answer of every chat start and memory beside every chat. Neither may load Tia's tool catalog
// (src/assistant/tools.mjs) or the preview's finding of a dev server (src/preview/candidates.mjs), and a chat starts
// them through bin/hoprig-mcp.mjs, which loads none of the rest of hoprig (launch, router, menu): measured on Node 24,
// the set-up server answered initialize after 295 ms before, most of it spent loading those.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BIN = path.join(ROOT, 'bin', 'hoprig.mjs');
const MCPBIN = path.join(ROOT, 'bin', 'hoprig-mcp.mjs');
// Writes every file: URL the process loads to stderr, one per line, behind a mark.
const RECORD = `data:text/javascript,${encodeURIComponent("import { registerHooks } from 'node:module'; registerHooks({ resolve(s, c, next) { const r = next(s, c); if (r.url.startsWith('file:')) process.stderr.write('LOADED ' + r.url + '\\n'); return r; } });")}`;
const HEAVY = ['/src/assistant/tools.mjs', '/src/preview/candidates.mjs'];
const REST = ['/bin/hoprig.mjs', '/src/launch.mjs', '/src/router.mjs', '/src/menu.mjs'];

function serve(args, env, bin = BIN) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', RECORD, bin, 'mcp', ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, answers: out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)), loaded: err.split('\n').filter((l) => l.startsWith('LOADED ')).map((l) => l.slice(7)) }));
    p.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  });
}

for (const [args, name, tools] of [[['--setup'], 'hoprig-setup', ['set_up', 'config']], [['--parts'], 'hoprig-parts', null]]) {
  test(`hoprig mcp ${args[0]} answers as before and loads neither Tia's catalog nor the preview's finder`, async () => {
    const box = sandbox('mcp-start');
    try {
      const env = { ...process.env, HOME: box.home, USERPROFILE: box.home, APPDATA: box.home, LOCALAPPDATA: box.home, HOPRIG_DASHBOARD_URL: 'http://127.0.0.1:9', HOPRIG_SETUP_TOKEN_FILE: path.join(box.root, 'none.token') };
      delete env.HOPRIG_SETUP_TOOLS;
      const r = await serve(args, env);
      assert.equal(r.code, 0);
      assert.equal(r.answers[0].result.serverInfo.name, name);
      assert.ok(r.answers[0].result.instructions.startsWith('Hoprig: '));
      if (tools) assert.deepEqual(r.answers[1].result.tools.map((t) => t.name), tools);
      else assert.ok(r.answers[1].result.tools.length >= 1);
      assert.ok(r.loaded.some((u) => u.endsWith('/bin/hoprig.mjs')), 'the hook saw the program');
      assert.deepEqual(r.loaded.filter((u) => HEAVY.some((h) => u.endsWith(h))), []);
    } finally {
      box.cleanup();
    }
  });
}

test('the set-up server with the preview tool lists it, still without the preview\'s finder', async () => {
  const box = sandbox('mcp-start');
  try {
    const env = { ...process.env, HOME: box.home, USERPROFILE: box.home, APPDATA: box.home, LOCALAPPDATA: box.home, HOPRIG_DASHBOARD_URL: 'http://127.0.0.1:9', HOPRIG_SETUP_TOKEN_FILE: path.join(box.root, 'none.token'), HOPRIG_SETUP_TOOLS: 'set_up,preview' };
    const r = await serve(['--setup'], env);
    const { PREVIEW_DESCRIPTION } = await import('../../src/preview/chattool.mjs');
    assert.deepEqual(r.answers[1].result.tools.map((t) => t.name), ['set_up', 'config', 'preview']);
    assert.equal(r.answers[1].result.tools[2].description, PREVIEW_DESCRIPTION);
    assert.deepEqual(r.loaded.filter((u) => HEAVY.some((h) => u.endsWith(h))), []);
  } finally {
    box.cleanup();
  }
});

for (const [args, name] of [[['--setup'], 'hoprig-setup'], [['--parts'], 'hoprig-parts']]) {
  test(`a chat starts its ${name} server through bin/hoprig-mcp.mjs: the same answers, none of the rest of hoprig loaded`, async () => {
    const box = sandbox('mcp-start');
    try {
      const env = { ...process.env, HOME: box.home, USERPROFILE: box.home, APPDATA: box.home, LOCALAPPDATA: box.home, HOPRIG_DASHBOARD_URL: 'http://127.0.0.1:9', HOPRIG_SETUP_TOKEN_FILE: path.join(box.root, 'none.token'), HOPRIG_SETUP_TOOLS: 'set_up,preview' };
      const [light, full] = [await serve(args, env, MCPBIN), await serve(args, env)];
      assert.equal(light.code, 0);
      assert.deepEqual(light.answers, full.answers, 'byte for byte what hoprig mcp answers');
      assert.ok(light.loaded.some((u) => u.endsWith('/src/assistant/mcpserve.mjs')), 'the hook saw the server');
      assert.deepEqual(light.loaded.filter((u) => [...HEAVY, ...REST].some((h) => u.endsWith(h))), []);
    } finally {
      box.cleanup();
    }
  });
}

test('the set-up and the parts config of a chat name bin/hoprig-mcp.mjs with the words of hoprig mcp', async () => {
  const box = sandbox('mcp-start');
  try {
    const { mcpFile } = await import('../../src/paths.mjs');
    assert.equal(mcpFile(), MCPBIN);
    const { EventEmitter } = await import('node:events');
    const { partDoor } = await import('../../src/models/partdoor.mjs');
    const door = partDoor({ chat: {}, config: () => ({}) });
    door.setAddress('http://127.0.0.1:9');
    const chat = Object.assign(new EventEmitter(), { id: '11111111-1111-4111-8111-111111111111', lead: true, others: ['alpha'], openedAt: Date.now() + 1000, pushed: [], push(ev) { this.pushed.push(ev); } });
    const file = door.configFor(chat);
    const server = JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers['hoprig-parts'];
    assert.deepEqual([server.command, ...server.args], [process.execPath, MCPBIN, 'mcp', '--parts']);
    chat.emit('closed');
  } finally {
    box.cleanup();
  }
});

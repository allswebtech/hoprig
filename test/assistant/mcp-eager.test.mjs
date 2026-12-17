// A session's MCP server (`hoprig mcp`, `--setup`, `--parts`, and Tia's own) lives as long as its session, across an
// update of Hoprig: the update renames the install folder aside and the new version in (src/keeper/keep.mjs
// switchStaged). A module the server loaded only later would then come from the new version, beside the old ones it
// runs. So every module it needs is loaded at its start: after its first answer, no file of the product is loaded
// again, whatever it is asked (tools/list, a tool call). Each server runs as a child with a load hook that writes every
// file it loads.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../../bin/hoprig.mjs', import.meta.url));
const HOOK = `data:text/javascript,${encodeURIComponent(
  "import { registerHooks } from 'node:module'; import fs from 'node:fs'; const f = process.env.HOPRIG_TEST_LOAD_LOG;"
  + " registerHooks({ load(url, context, next) { if (url.startsWith('file:')) fs.appendFileSync(f, url + '\\n'); return next(url, context); } });",
)}`;

/** A dashboard that answers every call with an empty success. */
async function dashboard() {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

/** Run one server: initialize, then tools/list and a call of its first tool. → { before, after } (files loaded). */
async function serve(args, env) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-eager-'));
  const log = path.join(tmp, 'loads.txt');
  fs.writeFileSync(log, '');
  const token = path.join(tmp, 'token');
  fs.writeFileSync(token, 'x'.repeat(40), { mode: 0o600 });
  const child = spawn(process.execPath, ['--import', HOOK, BIN, 'mcp', ...args], {
    env: {
      ...process.env, HOPRIG_CONFIG_DIR: path.join(tmp, 'c'), HOPRIG_STATE_DIR: path.join(tmp, 's'), HOPRIG_TEST_LOAD_LOG: log,
      HOPRIG_SETUP_TOKEN_FILE: token, HOPRIG_PART_TOKEN_FILE: token, HOPRIG_ASSISTANT_TOKEN: `tia_${'x'.repeat(40)}`, ...env,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  const answer = async (id) => {
    for (let i = 0; i < 1500; i++) {
      const line = out.split('\n').find((l) => l.includes(`"id":${id}`));
      if (line) return JSON.parse(line);
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`no answer to ${id}: ${err.slice(0, 400)}`);
  };
  const send = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  try {
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    await answer(1);
    const before = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    const list = await answer(2);
    const tool = list.result.tools[0].name;
    send({ id: 3, method: 'tools/call', params: { name: tool, arguments: {} } });
    await answer(3);
    send({ id: 4, method: 'ping' });
    await answer(4);
    child.stdin.end();
    await new Promise((r) => child.once('exit', r));
    const after = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).slice(before.length);
    return { before, after, tool };
  } finally {
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('every MCP server of Hoprig loads all its modules at its start: nothing is loaded after its first answer', { timeout: 120_000 }, async () => {
  const d = await dashboard();
  try {
    const modes = [
      ['hoprig mcp (Tia\'s tools)', [], { HOPRIG_DASHBOARD_URL: d.url }],
      ['hoprig mcp, the dashboard\'s own Tia', [], { HOPRIG_DASHBOARD_URL: d.url, HOPRIG_ASSISTANT_ACCEPTED: '1' }],
      ['hoprig mcp --setup (an App chat\'s set_up and preview)', ['--setup'], { HOPRIG_DASHBOARD_URL: d.url, HOPRIG_SETUP_TOOLS: 'set_up,preview' }],
      ['hoprig mcp --parts (a Lead session\'s tool)', ['--parts'], { HOPRIG_DASHBOARD_URL: d.url }],
    ];
    for (const [name, args, env] of modes) {
      const r = await serve(args, env);
      // The server itself is mcpserve.mjs (mcp.mjs adds Tia's catalog to it).
      assert.ok(r.before.some((u) => u.endsWith('/src/assistant/mcpserve.mjs')), `${name}: the hook saw the server's own files`);
      assert.deepEqual(r.after.map((u) => u.replace(/^.*\/(src|bin)\//, '$1/')), [], `${name}: loaded after its start (asked tools/list and ${r.tool})`);
    }
  } finally {
    await d.close();
  }
});

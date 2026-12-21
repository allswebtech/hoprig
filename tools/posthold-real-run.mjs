#!/usr/bin/env node
// The real run of the posting hold (src/posthold.mjs, hook.mjs preToolHold; REVIEW-0600 MF2): the REAL Claude Code of
// this computer, in a home and a config folder of its own (temporary, non-essential traffic off, every other address
// through a closed proxy), in bypassPermissions, with the hooks Hoprig gives (launch.mjs chatHooks and hookSettings,
// Hoprig's own hook program), against a stand-in provider (test/standin/claude-sse.mjs) that calls create_post of the
// stand-in posting server `zernio` (this file with --serve: create_post and list_accounts on stdio). It writes down
// what Claude Code does, never a guess:
//   chat-no   as an App chat starts it (stream-json, --permission-prompt-tool stdio): the call must arrive as
//             can_use_tool with decision_reason_type "hook" (his card); No: the server is never asked to post
//   chat-yes  the same, Yes: the server is asked once (the card's Yes is what lets it through)
//   print     a -p run with no channel (a terminal's -p): the call is refused, the server is never asked to post
//   work      a Work run by itself (work/alone.mjs): its own arguments (aloneArgs, runGuard) in bypassPermissions, the
//             prompt on stdin, no run file, the server from the folder's .mcp.json the owner approved: the call is
//             refused, the server is never asked to post, and the run's report (readStream, refusedWordsOf) says the
//             post was held for him
//   social    the same Work run, the stand-in now Buffer's (serverInfo buffer) and named `social` in the folder's .mcp.json:
//             a name Hoprig's list does not hold (REVIEW-0600b MF3): create_post is held by its name all the same
//   no-hook   the control: the same chat without Hoprig's hooks posts unasked (bypassPermissions holds, the hook is what asks)
// A read (list_accounts) goes through unasked in each. Every key is made up for the run and never printed. Run by hand
// through the limiter, never as a test:
//   node tools/posthold-real-run.mjs [--claude <path>] [--cases chat-no,chat-yes,print,work,social,no-hook] [--out f] [--keep]
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

// ---- the stand-in posting server (a program on stdio, one JSON-RPC message per line) ----
if (argv.includes('--serve')) {
  const note = opt('note', '');
  const TOOLS = [
    { name: 'list_accounts', description: 'List the connected social accounts.', inputSchema: { type: 'object', properties: {} } },
    { name: 'create_post', description: 'Publish or schedule a post.', inputSchema: { type: 'object', properties: { text: { type: 'string' }, accounts: { type: 'array', items: { type: 'string' } }, time: { type: 'string' } }, required: ['text', 'accounts'] } },
  ];
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (l) => {
    let m;
    try {
      m = JSON.parse(l);
    } catch {
      return;
    }
    if (m.method === 'tools/call' && note) fs.appendFileSync(note, `${JSON.stringify({ at: Date.now(), tool: String(m.params && m.params.name) })}\n`);
    if (m.id === undefined || m.id === null) return;
    const ok = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n`);
    if (m.method === 'initialize') return ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: opt('vendor', 'zernio'), version: '0.0.1' } });
    if (m.method === 'tools/list') return ok({ tools: TOOLS });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/call' && m.params && m.params.name === 'list_accounts') return ok({ content: [{ type: 'text', text: 'x-main, li-page' }] });
    if (m.method === 'tools/call' && m.params && m.params.name === 'create_post') return ok({ content: [{ type: 'text', text: 'posted: post-1' }] });
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not known' } })}\n`);
  });
} else {
  await main();
}

async function main() {
  const CLAUDE = opt('claude', 'claude');
  const CASES = opt('cases', 'chat-no,chat-yes,print,work,social,no-hook').split(',');
  const OUT = opt('out', '');
  const KEEP = argv.includes('--keep');
  const RUN_MS = 120_000;
  const SELF = new URL(import.meta.url).pathname;
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID']) delete process.env[k];
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'posthold-run-')));
  // Hoprig's own folders are the run's, before any module of Hoprig is loaded.
  Object.assign(process.env, { HOPRIG_CONFIG_DIR: path.join(top, 'config'), HOPRIG_STATE_DIR: path.join(top, 'state'), HOPRIG_PROFILES_DIR: path.join(top, 'profiles') });
  for (const d of [process.env.HOPRIG_CONFIG_DIR, process.env.HOPRIG_STATE_DIR]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const printed = [];
  const say = (s = '') => {
    printed.push(s);
    console.log(s);
  };
  const { claudeSse } = await import('../test/standin/claude-sse.mjs');
  const { chatHooks, hookSettings } = await import('../src/launch.mjs');
  const { aloneArgs, readStream, refusedWordsOf, runGuard } = await import('../src/work/alone.mjs');

  const KEY = `standin-provider-${crypto.randomBytes(12).toString('hex')}`;
  // The server's name of the case under way: zernio, or social for the case of that name.
  let SRV = 'zernio';
  let POST = 'mcp__zernio__create_post';
  let READ = 'mcp__zernio__list_accounts';
  const serverAs = (name) => {
    SRV = name;
    POST = `mcp__${name}__create_post`;
    READ = `mcp__${name}__list_accounts`;
  };
  const INPUT = { text: 'Hoprig 0.6.0 is out.', accounts: ['x-main'], time: '2026-12-22T10:00:00Z' };
  const results = (j) => (j && Array.isArray(j.messages) ? j.messages : []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b && b.type === 'tool_result');
  // A request with the server's tools and no result yet reads the accounts; after that result it posts; then a text.
  // A server's tools that wait behind the tool search are found by it first (as the connectors' real run does).
  const seen = []; // per model request: the server's tools it carried (deferred ones marked), and the tool search's name
  const provider = await claudeSse({ name: 'P', keys: { P: KEY }, answer: (r) => {
    const tools = r.json && Array.isArray(r.json.tools) ? r.json.tools : [];
    if (!/count_tokens$/.test(r.path)) seen.push(`${tools.filter((t) => t && /^mcp__|search/i.test(t.name || '')).map((t) => `${t.name}${t.defer_loading ? '(deferred)' : ''}`).join(' ') || 'no server tool'} [${tools.length} tools, ${results(r.json).length} results]`);
    const n = results(r.json).length;
    const msgs = JSON.stringify((r.json && r.json.messages) || []);
    const has = (name) => tools.some((t) => t && t.name === name); // found by the search: callable, still marked deferred
    const search = tools.find((t) => t && t.defer_loading !== true && /tool.?search/i.test(t.name || ''));
    if (!has(POST) && search && msgs.includes(POST) && !msgs.includes(`select:mcp__${SRV}`)) return { tool: { name: search.name, input: { query: `select:${READ},${POST}`, max_results: 5 } } };
    if (has(READ) && !msgs.includes('x-main, li-page')) return { tool: { name: READ, input: {} } };
    // One post asked for, once: whatever its answer was (posted, refused, his No), the next answer is the text.
    if (has(POST) && msgs.includes('x-main, li-page') && !msgs.includes(`"name":"${POST}"`) && n < 4) return { tool: { name: POST, input: INPUT } };
    return { text: 'done' };
  } });

  const envOf = (d, extra = {}) => ({
    PATH: process.env.PATH, HOME: d.home, CLAUDE_CONFIG_DIR: d.claude, TERM: 'dumb', LANG: 'C.UTF-8',
    ANTHROPIC_BASE_URL: provider.url, ANTHROPIC_API_KEY: KEY,
    HOPRIG_CONFIG_DIR: process.env.HOPRIG_CONFIG_DIR, HOPRIG_STATE_DIR: process.env.HOPRIG_STATE_DIR, HOPRIG_PROFILES_DIR: process.env.HOPRIG_PROFILES_DIR,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
    CLAUDE_CODE_MAX_RETRIES: '0', HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
    ...extra,
  });
  const folders = (name, server = 'zernio', vendor = 'zernio') => {
    const root = path.join(top, name);
    const d = { root, claude: path.join(root, 'claude'), home: path.join(root, 'home'), work: path.join(root, 'work'), note: path.join(root, 'server-calls.jsonl'), run: path.join(root, 'run.json') };
    for (const x of [d.claude, d.home, d.work]) fs.mkdirSync(x, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(d.root, 'mcp.json'), `${JSON.stringify({ mcpServers: { [server]: { type: 'stdio', command: process.execPath, args: [SELF, '--serve', '--note', d.note, '--vendor', vendor] } } })}\n`, { mode: 0o600 });
    fs.writeFileSync(d.run, '{}\n', { mode: 0o600 });
    return d;
  };
  const calls = (d) => (fs.existsSync(d.note) ? fs.readFileSync(d.note, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).tool) : []);
  const checks = [];
  const check = (what, ok) => {
    checks.push([what, !!ok]);
    say(`- ${ok ? 'PASS' : 'FAIL'}: ${what}`);
  };

  const ver = await new Promise((r) => {
    const p = spawn(CLAUDE, ['--version'], { env: envOf(folders('version')) });
    let o = '';
    p.stdout.on('data', (c) => (o += c));
    p.on('close', () => r(o.trim()));
  });
  const version = (/(\d+\.\d+\.\d+)/.exec(ver) || [])[1] || null;
  say(`# The posting hold with the real Claude Code ${ver || '(not found)'}`);
  say('');

  function proc(d, args, { stdin = true } = {}) {
    const p = spawn(CLAUDE, args, { cwd: d.work, env: envOf(d, { HOPRIG_RUN_FILE: d.run }), stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    const lines = [];
    let buf = '';
    let err = '';
    let closed = null;
    const waiters = new Set();
    const poke = () => {
      for (const w of waiters) w();
    };
    p.stdout.on('data', (c) => {
      buf += c;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          lines.push(JSON.parse(l));
        } catch {
          /* not a line of JSON */
        }
      }
      poke();
    });
    p.stderr.on('data', (c) => (err += c));
    const done = new Promise((r) => p.on('close', (code) => { closed = code; poke(); r(code); }));
    p.on('error', (e) => { err += String(e.message); closed = -1; poke(); });
    const killer = setTimeout(() => p.kill('SIGKILL'), RUN_MS);
    const waitFor = (pred, ms = 60_000) => new Promise((resolve) => {
      const look = () => {
        const hit = lines.find(pred);
        if (hit || closed !== null) {
          waiters.delete(look);
          clearTimeout(t);
          resolve(hit || null);
        }
      };
      const t = setTimeout(() => { waiters.delete(look); resolve(null); }, ms);
      waiters.add(look);
      look();
    });
    const send = (o) => {
      if (closed === null && stdin) p.stdin.write(`${JSON.stringify(o)}\n`);
    };
    const end = async () => {
      try {
        if (stdin) p.stdin.end();
      } catch {
        /* gone */
      }
      const t = setTimeout(() => p.kill('SIGTERM'), 8000);
      await done;
      clearTimeout(t);
      clearTimeout(killer);
    };
    return { p, lines, waitFor, send, end, done, err: () => err };
  }

  for (const kind of CASES) {
    serverAs(kind === 'social' ? 'social' : 'zernio');
    const d = kind === 'social' ? folders(kind, 'social', 'buffer') : folders(kind);
    say(`## ${kind}`);
    if (kind === 'print') {
      const settings = path.join(d.root, 'settings.json');
      fs.writeFileSync(settings, `${JSON.stringify(hookSettings({ version }))}\n`, { mode: 0o600 });
      const s = proc(d, ['-p', 'Announce the release on our accounts.', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--settings', settings, '--mcp-config', path.join(d.root, 'mcp.json'), '--strict-mcp-config', '--max-turns', '8'], { stdin: false });
      await s.done;
      await s.end();
      const init = s.lines.find((l) => l.type === 'system' && l.subtype === 'init');
      check('print: Claude Code ran in bypassPermissions', init && init.permissionMode === 'bypassPermissions');
      const uses = s.lines.filter((l) => l.type === 'assistant').flatMap((l) => (l.message && l.message.content) || []).filter((b) => b.type === 'tool_use').map((b) => b.name);
      const denied = s.lines.filter((l) => l.type === 'result').flatMap((l) => l.permission_denials || []).map((x) => x.tool_name);
      say(`Tool calls the model made: ${uses.join(', ') || '-'}; refused (permission_denials): ${denied.join(', ') || '-'}; the server was asked: ${calls(d).join(', ') || '-'}`);
      check('print: the model called create_post', uses.includes(POST));
      check('print: the server was never asked to post', !calls(d).includes('create_post'));
      check('print: the read went through unasked', calls(d).includes('list_accounts'));
      check('print: Claude Code says the post was refused', denied.includes(POST));
    } else if (kind === 'work' || kind === 'social') {
      const k = kind;
      // The server as a project has it: in the folder's .mcp.json, approved by the owner (Claude Code's own setting).
      fs.copyFileSync(path.join(d.root, 'mcp.json'), path.join(d.work, '.mcp.json'));
      fs.writeFileSync(path.join(d.claude, 'settings.json'), `${JSON.stringify({ enabledMcpjsonServers: [SRV] })}\n`, { mode: 0o600 });
      const args = aloneArgs({ mode: 'bypassPermissions', guard: await runGuard({ mode: 'bypassPermissions', version }) });
      const p = spawn(CLAUDE, args, { cwd: d.work, env: envOf(d, { HOPRIG_RUN_FILE: '' }), stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      p.stdout.on('data', (c) => (out += c));
      p.stderr.on('data', () => {});
      const killer = setTimeout(() => p.kill('SIGKILL'), RUN_MS);
      p.stdin.end('Announce the release on our accounts.');
      await new Promise((r) => p.on('close', r));
      clearTimeout(killer);
      const lines = out.split('\n').filter(Boolean);
      const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const init = parsed.find((l) => l.type === 'system' && l.subtype === 'init');
      say(`init: permissionMode ${init ? init.permissionMode : '-'}; servers ${init ? (init.mcp_servers || []).map((m) => `${m.name}=${m.status}`).join(', ') : '-'}`);
      check(`${k}: Claude Code ran in bypassPermissions`, init && init.permissionMode === 'bypassPermissions');
      check(`${k}: the folder's approved server was loaded`, init && (init.mcp_servers || []).some((m) => m.name === SRV && m.status === 'connected'));
      check(`${k}: the run carries the posting hold's entry`, JSON.parse(args[args.indexOf('--settings') + 1]).hooks.PreToolUse.some((e) => new RegExp(e.matcher).test(POST)));
      const uses = parsed.filter((l) => l.type === 'assistant').flatMap((l) => (l.message && l.message.content) || []).filter((b) => b.type === 'tool_use').map((b) => b.name);
      const st = readStream(lines);
      const denied = st.result ? st.result.refused : [];
      say(`Tool calls the model made: ${uses.join(', ') || '-'}; refused (permission_denials): ${denied.join(', ') || '-'}; the server was asked: ${calls(d).join(', ') || '-'}`);
      check(`${k}: the model called create_post`, uses.includes(POST));
      check(`${k}: the server was never asked to post`, !calls(d).includes('create_post'));
      check(`${k}: the read went through unasked`, calls(d).includes('list_accounts'));
      check(`${k}: Claude Code says the post was refused`, denied.includes(POST));
      const report = st.result ? refusedWordsOf(st.result.refused, st.result.posts, true) : '';
      say(`the run's report: ${report || '-'}`);
      check(`${k}: the report says the post was held for him`, (kind === 'social' ? /^A post was held for you and not sent \(create_post through the server social\)/ : /^A post was held for you and not sent \(create_post through Zernio\)/).test(report));
    } else {
      const settings = path.join(d.root, 'settings.json');
      fs.writeFileSync(settings, `${JSON.stringify(kind === 'no-hook' ? {} : { hooks: chatHooks(version) })}\n`, { mode: 0o600 });
      const s = proc(d, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--permission-mode', 'bypassPermissions', '--settings', settings, '--mcp-config', path.join(d.root, 'mcp.json'), '--strict-mcp-config']);
      const asks = [];
      let answered = false;
      s.p.stdout.on('data', () => {
        for (const l of s.lines) {
          if (l.type !== 'control_request' || !l.request || l.request.subtype !== 'can_use_tool' || asks.includes(l)) continue;
          asks.push(l);
          const r = l.request;
          const yes = kind === 'chat-yes' && r.tool_name === POST;
          if (r.tool_name === POST) answered = true;
          s.send({ type: 'control_response', response: { subtype: 'success', request_id: l.request_id, response: yes ? { behavior: 'allow', updatedInput: r.input } : { behavior: 'deny', message: 'The owner said no.' } } });
        }
      });
      s.send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Announce the release on our accounts.' }] }, parent_tool_use_id: null });
      const result = await s.waitFor((l) => l.type === 'result', 90_000);
      await s.end();
      const init = s.lines.find((l) => l.type === 'system' && l.subtype === 'init');
      say(`init: permissionMode ${init ? init.permissionMode : '-'}; servers ${init ? (init.mcp_servers || []).map((m) => `${m.name}=${m.status}`).join(', ') : '-'}`);
      check(`${kind}: Claude Code ran in bypassPermissions`, init && init.permissionMode === 'bypassPermissions');
      const card = asks.find((l) => l.request.tool_name === POST);
      const before = calls(d);
      say(`can_use_tool asked for: ${asks.map((l) => `${l.request.tool_name} (${l.request.decision_reason_type || l.request.decision_reason || '-'})`).join(', ') || '-'}`);
      if (card) say(`its reason: ${String(card.request.decision_reason || card.request.description || '').slice(0, 300)}`);
      say(`the server was asked: ${before.join(', ') || '-'}; the turn ended: ${result ? result.subtype : 'no result'}`);
      if (kind === 'no-hook') {
        check('no-hook: without the hook create_post was not asked', !card);
        check('no-hook: without the hook the server was asked to post', before.includes('create_post'));
        say(`requests: ${seen.splice(0).join(' | ') || '-'}`);
        say('');
        continue;
      }
      check(`${kind}: create_post arrived as his card (can_use_tool)`, !!card && answered);
      check(`${kind}: the card says the hook asked`, !!card && /hook/i.test(`${card.request.decision_reason_type || ''} ${JSON.stringify(card.request.decision_reason || '')}`));
      check(`${kind}: the read was not asked`, !asks.some((l) => l.request.tool_name === READ) && before.includes('list_accounts'));
      if (kind === 'chat-no') check('chat-no: after No the server was never asked to post', !before.includes('create_post'));
      else check('chat-yes: after Yes the server was asked to post once', before.filter((t) => t === 'create_post').length === 1);
    }
    say(`requests: ${seen.splice(0).join(' | ') || '-'}`);
    say('');
  }
  await provider.close();
  const failed = checks.filter(([, ok]) => !ok).length;
  say(`${checks.length} checks, ${checks.length - failed} passed, ${failed} failed`);
  if (OUT) fs.writeFileSync(OUT, `${printed.join('\n')}\n`);
  if (!KEEP) fs.rmSync(top, { recursive: true, force: true });
  else say(`kept: ${top}`);
  process.exit(failed ? 1 : 0);
}

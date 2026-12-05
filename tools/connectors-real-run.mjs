#!/usr/bin/env node
// The real run of Connectors (K1): the REAL Claude Code of this computer, in a home and a config folder of its own
// (temporary, non-essential traffic off, every other address through a closed proxy), against a stand-in provider
// (test/standin/claude-sse.mjs) and the stand-in connector `tickets` (test/standin/connector-server.mjs) as a program
// and as an address, here also behind a made-up sign-in on loopback. It writes down what Claude Code does, never a
// guess: (1) a run file (--mcp-config) with both, (2) what a request carries with and without the connector, (3) the
// same name in the tool's own list and in the run file, (4) a project's .mcp.json nobody approved, (5) the sign-in by
// link and paste in a process that sends no message, (6) mcp_status of a failed one, (7) the time to the first request.
// Every key is made up for the run and only checked for, never printed. Run by hand through the limiter, never as a test:
//   node tools/connectors-real-run.mjs [--claude <path>] [--parts 1,2,3,4,5,6,7] [--rounds 5] [--out f] [--keep]
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const CLAUDE = opt('claude', 'claude');
const PARTS = new Set(opt('parts', '1,2,3,4,5,6,7').split(','));
const ROUNDS = Number(opt('rounds', '5'));
const OUT = opt('out', '');
const KEEP = argv.includes('--keep');
const SERVER = path.join(import.meta.dirname, '..', 'test', 'standin', 'connector-server.mjs');
const RUN_MS = 90_000;

for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID']) delete process.env[k];
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'connectors-run-')));
const printed = [];
const say = (s = '') => {
  printed.push(s);
  console.log(s);
};
const { claudeSse } = await import('../test/standin/claude-sse.mjs');
const { startAddress } = await import('../test/standin/connector-server.mjs');

const PROVIDER_KEY = `standin-provider-${crypto.randomBytes(12).toString('hex')}`;
const ADDRESS_KEY = `standin-address-${crypto.randomBytes(12).toString('hex')}`;
const PROGRAM_KEY = `standin-program-${crypto.randomBytes(12).toString('hex')}`;
const SECRETS = [ADDRESS_KEY, PROGRAM_KEY];

// The provider: a request whose tools hold mcp__tickets__list_tickets and no tool result yet calls it; else a text.
const seen = []; // every model request: { at, tools: [names], mcpBytes, toolBytes, deferred, result }
const provider = await claudeSse({ name: 'P', keys: { P: PROVIDER_KEY }, answer: (r) => {
  const tools = (r.json && Array.isArray(r.json.tools)) ? r.json.tools : [];
  const result = (r.json && Array.isArray(r.json.messages) ? r.json.messages : []).some((m) => Array.isArray(m.content) && m.content.some((b) => b && b.type === 'tool_result'));
  const mcp = tools.filter((t) => t && /^mcp__/.test(t.name || ''));
  if (!/count_tokens$/.test(r.path)) {
    const body = JSON.stringify(r.json || {});
    const msgs = JSON.stringify((r.json && r.json.messages) || []);
    const named = [...new Set(body.match(/mcp__[a-z0-9_-]+__[a-z0-9_]+/g) || [])];
    const at = msgs.indexOf('mcp__tickets');
    seen.push({ at: Date.now(), tools: tools.map((t) => t.name), mcpBytes: JSON.stringify(mcp).length, toolBytes: JSON.stringify(tools).length, deferred: tools.filter((t) => t.defer_loading === true).map((t) => t.name), result, system: JSON.stringify(r.json && r.json.system || '').length, bytes: body.length, msgBytes: msgs.length, named, around: at >= 0 ? msgs.slice(Math.max(0, at - 300), at + 200) : '' });
  }
  const results = (r.json && Array.isArray(r.json.messages) ? r.json.messages : []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b && b.type === 'tool_result').length;
  if (tools.some((t) => t.name === 'mcp__tickets__list_tickets') && results < 2 && !JSON.stringify(r.json.messages).includes('T-1: ')) return { tool: { name: 'mcp__tickets__list_tickets', input: {} } };
  const search = tools.find((t) => t.defer_loading !== true && /tool.?search/i.test(t.name || ''));
  if (search && !result && JSON.stringify(r.json.messages || []).includes('mcp__tickets__list_tickets')) return { tool: { name: search.name, input: { query: 'select:mcp__tickets__list_tickets', max_results: 5 } } };
  return { text: 'done' };
} });

function folders(name) {
  const root = path.join(top, name);
  const d = { root, claude: path.join(root, 'claude'), home: path.join(root, 'home'), work: path.join(root, 'work'), notes: path.join(root, 'notes') };
  for (const x of Object.values(d)) fs.mkdirSync(x, { recursive: true, mode: 0o700 });
  return d;
}
const envOf = (d, extra = {}) => ({
  PATH: process.env.PATH, HOME: d.home, CLAUDE_CONFIG_DIR: d.claude, TERM: 'dumb', LANG: 'C.UTF-8',
  ANTHROPIC_BASE_URL: provider.url, ANTHROPIC_API_KEY: PROVIDER_KEY,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
  CLAUDE_CODE_MAX_RETRIES: '0', HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  ...extra,
});
const program = (note, env = null) => ({ type: 'stdio', command: process.execPath, args: [SERVER, '--stdio', '--note', note], ...(env ? { env } : {}) });
function runFile(d, name, servers) {
  const f = path.join(d.root, `${name}.json`);
  const sorted = Object.fromEntries(Object.keys(servers).sort().map((k) => [k, servers[k]]));
  fs.writeFileSync(f, `${JSON.stringify({ mcpServers: sorted })}\n`, { mode: 0o600 });
  return f;
}
const jl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const starts = (f) => jl(f).filter((n) => n.method === 'start');

/** One Claude Code process in stream-json, as Hoprig starts a chat. */
function session(d, args, extra = {}) {
  const t0 = Date.now();
  const p = spawn(CLAUDE, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...args], { cwd: d.work, env: envOf(d, extra), stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  let err = '';
  let closed = null;
  const waiters = new Set();
  const poke = () => { for (const w of waiters) w(); };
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
  const waitFor = (pred, ms = 40_000) => new Promise((resolve) => {
    const check = () => {
      const hit = lines.find(pred);
      if (hit || closed !== null) {
        waiters.delete(check);
        clearTimeout(t);
        resolve(hit || null);
      }
    };
    const t = setTimeout(() => { waiters.delete(check); resolve(null); }, ms);
    waiters.add(check);
    check();
  });
  let n = 0;
  const send = (o) => { if (closed === null) p.stdin.write(`${JSON.stringify(o)}\n`); };
  const control = async (request, ms) => {
    const id = `run-${++n}`;
    send({ type: 'control_request', request_id: id, request });
    const a = await waitFor((l) => l.type === 'control_response' && l.response && l.response.request_id === id, ms);
    return a ? a.response : { subtype: 'error', error: 'no answer' };
  };
  const chat = async (text) => {
    send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null });
    return waitFor((l) => l.type === 'result');
  };
  const end = async () => {
    try { p.stdin.end(); } catch { /* gone */ }
    const t = setTimeout(() => p.kill('SIGTERM'), 8000);
    await done;
    clearTimeout(t);
    clearTimeout(killer);
  };
  return { p, t0, lines, waitFor, control, chat, end, err: () => err, init: () => lines.find((l) => l.type === 'system' && l.subtype === 'init') };
}
const servers = (s) => ((s.init() || {}).mcp_servers || []).map((m) => `${m.name}=${m.status}`).join(', ') || '-';
/** mcp_status, asked again until no connector is pending (20 s at most): [{ name, status, error }]. */
async function settle(s, ms = 20_000) {
  const end = Date.now() + ms;
  let list = [];
  do {
    const st = await s.control({ subtype: 'mcp_status' });
    list = ((st.response || {}).mcpServers || []);
    if (list.length && !list.some((m) => m.status === 'pending')) break;
    await new Promise((r) => setTimeout(r, 500));
  } while (Date.now() < end);
  return list;
}
const states = (list) => list.map((m) => `${m.name}=${m.status}`);

/** Which processes of this computer hold a run key in their arguments or their environment (by name, never the key). */
function keyHolders() {
  const out = { argv: [], env: [] };
  for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    if (pid === String(process.pid)) continue;
    let comm = '';
    try {
      comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    } catch {
      continue;
    }
    for (const [file, list] of [['cmdline', out.argv], ['environ', out.env]]) {
      let t = '';
      try {
        t = fs.readFileSync(`/proc/${pid}/${file}`, 'latin1');
      } catch {
        continue;
      }
      for (const k of SECRETS) if (t.includes(k)) list.push(`${comm}(${k === ADDRESS_KEY ? 'address key' : 'program key'})`);
    }
  }
  return out;
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const checks = [];
const check = (what, ok) => { checks.push([what, !!ok]); say(`- ${ok ? 'PASS' : 'FAIL'}: ${what}`); };
const ver = await new Promise((r) => { const p = spawn(CLAUDE, ['--version'], { env: envOf(folders('version')) }); let o = ''; p.stdout.on('data', (c) => (o += c)); p.on('close', () => r(o.trim())); });

say(`# Connectors: the real run (K1), Claude Code ${ver}`);
say('');
const web = await startAddress({ key: ADDRESS_KEY, note: path.join(top, 'address-notes.jsonl') });
const sign = await startAddress({ oauth: true, note: path.join(top, 'signin-notes.jsonl') });
try {
  if (PARTS.has('1') || PARTS.has('2')) {
    say('## (1) A run file with the program and the address; (2) what a request carries');
    const d = folders('one');
    const note = path.join(d.notes, 'program.jsonl');
    const file = runFile(d, 'run', { tickets: program(note, { TICKETS_KEY: PROGRAM_KEY }), 'tickets-web': { type: 'http', url: web.url, headers: { Authorization: `Bearer ${ADDRESS_KEY}` } } });
    const dbg = path.join(d.root, 'debug.txt');
    const before = seen.length;
    const s = session(d, ['--mcp-config', file, '--allowedTools', 'mcp__tickets__list_tickets', '--debug', 'mcp', '--debug-file', dbg]);
    await s.control({ subtype: 'initialize', hooks: {} });
    const res = await s.chat('List the tickets.');
    const holders = keyHolders();
    await s.end();
    const reqs = seen.slice(before);
    say(`Start report: ${servers(s)} · result: ${res ? res.subtype : 'none'} · requests: ${reqs.length}`);
    say(`Tool calls the program got: ${jl(note).filter((n) => n.tool).map((n) => n.tool).join(', ') || '-'} · the program's variables that look like a key: ${(starts(note)[0] || {}).envKeys || '-'}`);
    say(`The address: ${web.notes.length} requests, the key right in ${web.notes.filter((n) => n.right).length}`);
    say(`Processes holding a key: in their arguments ${holders.argv.join(', ') || 'none'}; in their environment ${holders.env.join(', ') || 'none'}`);
    const dtext = fs.existsSync(dbg) ? fs.readFileSync(dbg, 'utf8') : '';
    say(`Debug file: ${dtext.length} characters, a key in it: ${SECRETS.filter((k) => dtext.includes(k)).length}`);
    check('both connected', /tickets=connected/.test(servers(s)) && /tickets-web=connected/.test(servers(s)));
    check('the address got its key', web.notes.some((n) => n.right) && !web.notes.some((n) => n.key && !n.right));
    check('the program got its key as a variable', String((starts(note)[0] || {}).envKeys || '').includes('TICKETS_KEY'));
    check('no process holds a key in its arguments', holders.argv.length === 0);
    check('Claude Code\'s own environment holds no key', !holders.env.some((x) => /^claude/.test(x)));
    check('--debug mcp prints no key', dtext.length > 0 && SECRETS.every((k) => !dtext.includes(k)));
    check('a chat called list_tickets through the run file', jl(note).some((n) => n.tool === 'list_tickets'));
    // (2) the same chat without the connector
    const d0 = folders('none');
    const b0 = seen.length;
    const s0 = session(d0, []);
    await s0.control({ subtype: 'initialize', hooks: {} });
    await s0.chat('List the tickets.');
    await s0.end();
    const without = seen.slice(b0)[0];
    const withIt = reqs[0];
    const { TOOLS } = await import('../test/standin/connector-server.mjs');
    const defChars = JSON.stringify(TOOLS).length; // the program's tools/list, as Test reads it
    say('');
    say('| request | tools | tool bytes | mcp tool bytes | deferred | system bytes |');
    say('|---|---|---|---|---|---|');
    say(`| without a connector | ${without ? without.tools.length : '-'} | ${without ? without.toolBytes : '-'} | ${without ? without.mcpBytes : '-'} | ${without ? without.deferred.length : '-'} | ${without ? without.system : '-'} |`);
    for (const [i, r] of reqs.entries()) say(`| with tickets + tickets-web, request ${i + 1} | ${r.tools.length} | ${r.toolBytes} | ${r.mcpBytes} | ${r.deferred.length} | ${r.system} |`);
    say(`Whole request bytes: without ${without ? without.bytes : '-'}, with ${withIt ? withIt.bytes : '-'} (messages ${without ? without.msgBytes : '-'} → ${withIt ? withIt.msgBytes : '-'})`);
    say(`Tools of the first request: ${withIt ? withIt.tools.join(', ') : '-'} · deferred: ${withIt ? withIt.deferred.join(', ') || '-' : '-'}`);
    for (const [i, r] of reqs.entries()) say(`Request ${i + 1}: MCP names anywhere in it: ${r.named.join(', ') || 'none'}; MCP tools whole in its tools: ${r.tools.filter((t) => /^mcp__/.test(t)).join(', ') || 'none'}`);
    if (withIt && withIt.around) say(`Where the first request names them (messages): …${withIt.around.replace(/\\n/g, ' ').slice(0, 500)}…`);
    if (withIt && without) {
      const added = withIt.toolBytes - without.toolBytes;
      const names = withIt.tools.filter((t) => /^mcp__/.test(t));
      say(`MCP tools in the first request: ${names.join(', ') || 'none'} (${names.length}); the tools part grew by ${added} bytes for two connectors of ${TOOLS.length} tools each; one connector's tools/list is ${defChars} characters, so the estimate for both is ${Math.round((2 * defChars) / 4)} tokens against ${Math.round(added / 4)} by the bytes sent: ${Math.round((100 * Math.abs(added - 2 * defChars)) / Math.max(1, added))} % apart`);
      const whole = names.length === 4 && withIt.deferred.length === 0;
      say(`So: ${whole ? 'the tools are whole in every request' : 'the first request only NAMES the connector tools (in the list of deferred tools); a tool\'s schema is loaded through ToolSearch when a task needs it, and stays in the requests after'}`);
      check('every connector tool is named in the first request (whole or deferred)', ['mcp__tickets__list_tickets', 'mcp__tickets__read_ticket', 'mcp__tickets-web__list_tickets', 'mcp__tickets-web__read_ticket'].every((n) => withIt.named.includes(n)));
    }
    say('');
  }

  if (PARTS.has('3')) {
    say('## (3) The same name in the tool\'s own list and in the run file');
    const d = folders('twice');
    const own = path.join(d.notes, 'own.jsonl');
    const run = path.join(d.notes, 'run.jsonl');
    const add = await new Promise((r) => { const p = spawn(CLAUDE, ['mcp', 'add', '--scope', 'user', 'tickets', '--', process.execPath, SERVER, '--stdio', '--note', own], { cwd: d.work, env: envOf(d) }); let o = ''; p.stdout.on('data', (c) => (o += c)); p.stderr.on('data', (c) => (o += c)); p.on('close', (code) => r({ code, o })); });
    say(`claude mcp add --scope user: exit ${add.code}`);
    const file = runFile(d, 'run', { tickets: program(run) });
    const s = session(d, ['--mcp-config', file]);
    await s.control({ subtype: 'initialize', hooks: {} });
    await s.chat('Say done.');
    await s.end();
    const names = ((s.init() || {}).mcp_servers || []).filter((m) => m.name === 'tickets');
    say(`Start report: ${servers(s)} · started: the tool's own ${starts(own).length}, the run file's ${starts(run).length}`);
    check('the name is listed once and one of the two definitions runs', names.length === 1 && starts(own).length + starts(run).length === 1);
    say(`Which runs: ${starts(run).length ? 'the run file\'s (--mcp-config wins)' : starts(own).length ? 'the tool\'s own list' : 'neither'}`);
    say('');
  }

  if (PARTS.has('4')) {
    say('## (4) A project\'s .mcp.json nobody approved');
    const d = folders('project');
    const note = path.join(d.notes, 'shared.jsonl');
    fs.writeFileSync(path.join(d.work, '.mcp.json'), `${JSON.stringify({ mcpServers: { shared: program(note) } })}\n`);
    const s = session(d, []);
    await s.control({ subtype: 'initialize', hooks: {} });
    await s.chat('Say done.');
    await s.end();
    say(`Without a run file: ${servers(s)} · started ${starts(note).length}`);
    say(`So: ${starts(note).length ? 'a -p chat STARTS an unapproved .mcp.json entry (no question is asked in print mode)' : 'a -p chat does not start it'}`);
    // What stops it in a -p chat: the project's entry named in disabledMcpjsonServers of a --settings file of Hoprig's.
    const noteD = path.join(d.notes, 'shared-denied.jsonl');
    fs.writeFileSync(path.join(d.work, '.mcp.json'), `${JSON.stringify({ mcpServers: { shared: program(noteD) } })}\n`);
    const deny = path.join(d.root, 'deny.json');
    fs.writeFileSync(deny, `${JSON.stringify({ disabledMcpjsonServers: ['shared'] })}\n`);
    const sd = session(d, ['--settings', deny]);
    await sd.control({ subtype: 'initialize', hooks: {} });
    await sd.chat('Say done.');
    await sd.end();
    say(`With --settings {disabledMcpjsonServers:["shared"]}: ${servers(sd)} · started ${starts(noteD).length}`);
    check('disabledMcpjsonServers in a --settings file keeps it from starting', starts(noteD).length === 0);
    fs.writeFileSync(path.join(d.work, '.mcp.json'), `${JSON.stringify({ mcpServers: { shared: program(note) } })}\n`);
    const note2 = path.join(d.notes, 'shared-run.jsonl');
    const file = runFile(d, 'run', { shared: program(note2) });
    const s2 = session(d, ['--mcp-config', file]);
    await s2.control({ subtype: 'initialize', hooks: {} });
    await s2.chat('Say done.');
    await s2.end();
    say(`The same name in the run file: ${servers(s2)} · the project's started ${starts(note).length}, the run file's ${starts(note2).length}`);
    say(`So: the same name in the project's file and the run file is listed once and started ${starts(note2).length + starts(note).length - 1} time(s) by the project's file (before this start) and ${starts(note2).length} by the run file`);
    check('the run file\'s entry is started', starts(note2).length === 1);
    say('');
  }

  if (PARTS.has('5')) {
    say('## (5) The sign-in: a link and a paste, in a process that sends no message');
    const d = folders('signin');
    const before = new Set(fs.readdirSync(d.claude));
    const def = { type: 'http', url: sign.url };
    const b0 = seen.length;
    const s = session(d, ['--mcp-config', runFile(d, 'run1', { tickets: def })]);
    await s.control({ subtype: 'initialize', hooks: {} });
    const st0 = await s.control({ subtype: 'mcp_status' });
    say(`Before: ${JSON.stringify(((st0.response || {}).mcpServers || []).map((m) => `${m.name}=${m.status}`))}`);
    const a = await s.control({ subtype: 'mcp_authenticate', serverName: 'tickets' });
    const link = a.response && a.response.authUrl;
    say(`mcp_authenticate: ${a.subtype}${a.error ? ` (${a.error})` : ''} · a link: ${link ? new URL(link).origin + new URL(link).pathname : 'none'} · ${JSON.stringify(Object.keys(a.response || {}))} · redirect ${a.response && a.response.redirectScheme}`);
    let pasted = null;
    if (link) {
      const page = await fetch(link, { redirect: 'manual' });
      const html = await page.text();
      const allow = /href="([^"]+)"/.exec(html);
      const go = allow ? await fetch(new URL(allow[1].replace(/&amp;/g, '&'), link), { redirect: 'manual' }) : null;
      pasted = go ? go.headers.get('location') : null;
      say(`The sign-in page ended on: ${pasted ? `${new URL(pasted).origin}${new URL(pasted).pathname}?code=…&state=…` : 'nothing'} (not called)`);
    }
    if (pasted) {
      const bad = await s.control({ subtype: 'mcp_oauth_callback_url', serverName: 'tickets', callbackUrl: 'http://localhost:1/callback' });
      say(`A pasted address without code=: ${bad.subtype}: ${String(bad.error || '').slice(0, 120)}`);
      const fin = await s.control({ subtype: 'mcp_oauth_callback_url', serverName: 'tickets', callbackUrl: pasted });
      say(`mcp_oauth_callback_url: ${fin.subtype}${fin.error ? ` (${fin.error})` : ''}`);
      const plain = states(await settle(s, 5000));
      say(`Right after, with no other request: ${JSON.stringify(plain)}`);
      const rc = await s.control({ subtype: 'mcp_reconnect', serverName: 'tickets' });
      say(`mcp_reconnect: ${rc.subtype}${rc.error ? ` (${rc.error})` : ''}`);
    }
    const after = states(await settle(s));
    say(`After: ${JSON.stringify(after)}`);
    say(`The stand-in's sign-in saw: ${[...new Set(sign.notes.map((n) => n.method))].join(', ')}`);
    await s.end();
    const kept = fs.readdirSync(d.claude).filter((n) => !before.has(n));
    const cred = path.join(d.claude, '.credentials.json');
    if (fs.existsSync(cred)) { let k = []; try { k = Object.keys(JSON.parse(fs.readFileSync(cred, 'utf8'))); } catch { /* not JSON */ } say(`.credentials.json: mode ${(fs.statSync(cred).mode & 0o777).toString(8)}, its keys ${k.join(', ')}`); }
    say(`Provider requests of the process: ${seen.length - b0} · files Claude Code added to its config folder: ${kept.join(', ') || 'none'}`);
    check('a process with no message makes zero provider requests', seen.length === b0);
    check('mcp_authenticate answers a link', !!link);
    check('mcp_oauth_callback_url → connected', after.includes('tickets=connected'));
    const s2 = session(d, ['--mcp-config', runFile(d, 'run2', { tickets: def })]);
    await s2.control({ subtype: 'initialize', hooks: {} });
    const again = states(await settle(s2));
    say(`A new process with a new run file of the same definition: ${JSON.stringify(again)}`);
    check('a new process is connected without a sign-in', again.includes('tickets=connected'));
    const clr = await s2.control({ subtype: 'mcp_clear_auth', serverName: 'tickets' });
    say(`mcp_clear_auth: ${clr.subtype}${clr.error ? ` (${clr.error})` : ''}`);
    await s2.end();
    const s3 = session(d, ['--mcp-config', runFile(d, 'run3', { tickets: def })]);
    await s3.control({ subtype: 'initialize', hooks: {} });
    const cleared = states(await settle(s3));
    await s3.end();
    say(`After mcp_clear_auth, a new process: ${JSON.stringify(cleared)}`);
    check('mcp_clear_auth ends it', !cleared.includes('tickets=connected'));
    say('');
  }

  if (PARTS.has('6')) {
    say('## (6) What mcp_status answers for a failed one');
    const d = folders('failed');
    const s = session(d, ['--mcp-config', runFile(d, 'run', { gone: { type: 'stdio', command: path.join(d.root, 'no-such-program'), args: [] }, ended: { type: 'stdio', command: process.execPath, args: ['-e', 'console.error("no tickets here"); process.exit(3)'] }, silent: { type: 'http', url: 'http://127.0.0.1:9/mcp' } })]);
    await s.control({ subtype: 'initialize', hooks: {} });
    const list = await settle(s);
    await s.end();
    for (const m of list) say(`- ${m.name}: ${JSON.stringify(Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'tools'))).slice(0, 400)}`);
    say('');
  }

  if (PARTS.has('7')) {
    say(`## (7) The time to the first request (median of ${ROUNDS})`);
    say('| program connectors | median ms | all |');
    say('|---|---|---|');
    for (const count of [0, 1, 3]) {
      const times = [];
      for (let i = 0; i < ROUNDS; i++) {
        const d = folders(`time-${count}-${i}`);
        const list = Object.fromEntries(Array.from({ length: count }, (_, k) => [`t${k + 1}`, program(path.join(d.notes, `t${k + 1}.jsonl`))]));
        const b = seen.length;
        const s = session(d, count ? ['--mcp-config', runFile(d, 'run', list)] : []);
        s.control({ subtype: 'initialize', hooks: {} });
        await s.chat('Say done.');
        const first = seen.slice(b)[0];
        times.push(first ? first.at - s.t0 : NaN);
        await s.end();
      }
      say(`| ${count} | ${median(times)} | ${times.join(', ')} |`);
    }
    say('');
  }
} finally {
  await Promise.all([provider.close(), web.close(), sign.close()]);
  if (!KEEP) fs.rmSync(top, { recursive: true, force: true });
  else say(`Kept: ${top}`);
}
const good = checks.every(([, ok]) => ok);
say(good ? 'Every check passed.' : `A check failed: ${checks.filter(([, ok]) => !ok).map(([w]) => w).join('; ')}`);
if (OUT) fs.writeFileSync(OUT, `${printed.join('\n')}\n`);
process.exit(good ? 0 : 1);

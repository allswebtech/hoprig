#!/usr/bin/env node
// Dev-only (not in the published package, not part of npm test): what Hoprig adds to the SAME small coding task,
// measured with the real Claude Code and one recording stand-in provider (test/standin/claude-sse.mjs), three ways:
//   plain   claude -p in the folder (stream-json both ways, as a program drives it), nothing of Hoprig
//   chat    an App chat of a throwaway dashboard of this tree (createServer, a home of its own) with what a new
//           person gets: the working rules and the Hoprig skill installed, the chat's own hooks and MCP server
//   lead    the same with Lead model on (Settings, New sessions)
// The task, two turns each: write add.js, run a node check of it, say done; then the same for sub. The stand-in plays
// the model (the same answers every way), so every difference in the requests is what each way sends. Printed per
// way: requests per turn and their kind, bytes and estimated tokens (bytes / 4) of the first and of a later request
// split into system prompt, tools and messages, the tools and system sections one way has and the other lacks, the
// time from the start to the first request, and the chat's own hooks. Names and sizes only: no text of a prompt.
// Every folder Hoprig and Claude Code read is the run's own (temporary). Run by hand, never as a test:
//   node tools/why-cost-run.mjs [--claude <path>] [--ports 8800] [--root <dir>] [--keep] [--json <file>]
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const CLAUDE = opt('claude', 'claude');
const PB = Number(opt('ports', '8800')); // dashboard PB, router PB+1, stand-in PB+3
const KEEP = argv.includes('--keep');
const JSON_OUT = opt('json', null);
const parent = opt('root', os.tmpdir());
fs.mkdirSync(parent, { recursive: true });
const top = fs.realpathSync(fs.mkdtempSync(path.join(parent, 'why-cost-')));
const D = Object.fromEntries(['config', 'state', 'profiles', 'claude', 'home', 'workspace', 'ws', 'plainclaude', 'plainhome'].map((k) => [k, path.join(top, k)]));
for (const d of Object.values(D)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID', 'TMUX', 'GH_TOKEN', 'GITHUB_TOKEN']) delete process.env[k];
// Telemetry and updates off both ways; everything else Claude Code sends (titles, summaries) stays, as for a person.
Object.assign(process.env, {
  HOPRIG_CONFIG_DIR: D.config, HOPRIG_STATE_DIR: D.state, HOPRIG_PROFILES_DIR: D.profiles, HOPRIG_WORKSPACE_DIR: D.workspace, CLAUDE_CONFIG_DIR: D.claude, HOME: D.home,
  DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_MAX_RETRIES: '0',
  HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  PATH: [path.dirname(process.execPath), ...(process.env.PATH || '').split(path.delimiter)].join(path.delimiter),
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { claudeSse } = await import('../test/standin/claude-sse.mjs');
const { closedGateways } = await import('../test/seal.mjs');
const { saveConfig } = await import('../src/config.mjs');
const { hashPassword } = await import('../src/server/auth.mjs');
const { writeProfile } = await import('../src/profiles.mjs');
const { createServer } = await import('../src/server/server.mjs');
const { addRules } = await import('../src/pcsetup/rules.mjs');

// ---------- what each request is made of ----------
const bytes = (x) => (x === undefined || x === null ? 0 : Buffer.byteLength(typeof x === 'string' ? x : JSON.stringify(x)));
const textOf = (x) => (typeof x === 'string' ? x : Array.isArray(x) ? x.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
/** Sections of a text by its markdown headings and system-reminder blocks: [{ label, bytes }]. Labels are headings. */
function sections(text) {
  const out = [];
  let cur = { label: '(start)', bytes: 0 };
  for (const line of String(text).split('\n')) {
    const h = /^(#{1,3} .{1,70}|<system-reminder>|# [A-Za-z].{0,60}|Contents of [^\s]+)/.exec(line);
    if (h && !/^<system-reminder>$/.test(line)) {
      if (cur.bytes) out.push(cur);
      cur = { label: h[1].replace(new RegExp(top.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '<run>'), bytes: 0 };
    }
    cur.bytes += Buffer.byteLength(line) + 1;
  }
  if (cur.bytes) out.push(cur);
  return out;
}
// Claude Code also reads the computer user's own files (by the account's home, not HOME): the same every way, so
// they are left out of the numbers and said once.
let foreign = 0;
function own(list) {
  const out = [];
  let skip = false;
  let n = 0;
  for (const s of list) {
    if (/^Contents of /.test(s.label)) skip = !s.label.includes('<run>');
    if (skip) n += s.bytes;
    else out.push(s);
  }
  foreign = Math.max(foreign, n);
  out.foreign = n;
  return out;
}
const foreignOf = (text) => own(sections(text)).foreign;
const plainUser = (m) => m.role === 'user' && (typeof m.content === 'string' ? !/<task-notification>/.test(m.content) : Array.isArray(m.content) && !m.content.some((b) => b && (b.type === 'tool_result' || (b.type === 'text' && /<task-notification>/.test(b.text || '')))));
/** Tool results since the person's last message: the step of the scripted task. */
function stepOf(json) {
  const ms = Array.isArray(json && json.messages) ? json.messages : [];
  let i = ms.length - 1;
  while (i >= 0 && !plainUser(ms[i])) i--;
  return ms.slice(i + 1).filter((m) => m.role === 'user').length;
}
const lastPlain = (json) => {
  const ms = Array.isArray(json && json.messages) ? json.messages : [];
  for (let i = ms.length - 1; i >= 0; i--) if (plainUser(ms[i])) return textOf(ms[i].content);
  return '';
};

let way = 'none';
let wayDir = '';
const rec = []; // { way, at, kind, model, agent, requestClass, total, system, tools, toolsN, toolNames, messages, msgN, sys, first }
const toolBytes = new Map(); // way → { name: bytes }
const standin = await claudeSse({ name: 'S', port: PB + 3, models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], answer: (r) => {
  const json = r.json || {};
  if (!/\/v1\/messages$/.test(r.path)) return { text: 'ok' };
  const tools = Array.isArray(json.tools) ? json.tools : [];
  const names = tools.map((t) => t && t.name).filter(Boolean);
  const main = !r.agent && names.includes('Write') && names.includes('Bash');
  // Every message of the request but the newest steps' tool results: the context Claude Code puts in front.
  const firstMsg = Array.isArray(json.messages) ? json.messages.filter((m) => m.role === 'user').slice(0, 2).map((m) => textOf(m.content)).join('\n') : '';
  rec.push({
    way, at: Date.now(), kind: main ? 'main' : r.agent ? 'helper' : names.length ? 'other-with-tools' : 'side', model: r.model, agent: !!r.agent,
    requestClass: r.requestClass, total: bytes(json) - foreignOf(firstMsg), system: bytes(json.system), tools: bytes(json.tools), toolsN: names.length, toolNames: names,
    messages: bytes(json.messages) - foreignOf(firstMsg), msgN: Array.isArray(json.messages) ? json.messages.length : 0,
    sys: sections(textOf(json.system)), first: own(sections(firstMsg)),
  });
  if (main && !toolBytes.has(way)) toolBytes.set(way, Object.fromEntries(tools.map((t) => [t.name, bytes(t)])));
  if (!main) return { text: names.length ? 'ok' : '{"title":"Add a function"}' };
  const fn = /\bsub\b/.test(lastPlain(json)) ? 'sub' : 'add';
  const step = stepOf(json);
  if (step === 0) return { tool: { name: 'Write', input: { file_path: path.join(wayDir, `${fn}.js`), content: `exports.${fn} = (a, b) => a ${fn === 'add' ? '+' : '-'} b;\n` } } };
  if (step === 1) return { tool: { name: 'Bash', input: { command: `node -e "console.log(require('./${fn}.js').${fn}(5, 3))"`, description: `Check ${fn}` } } };
  return { text: `Done: ${fn}.js is written and checked.` };
} });
const TASK = ['Add a file add.js that exports add(a, b), then check it with node.', 'Now the same for sub(a, b) in sub.js.'];

// ---------- way 1: plain Claude Code ----------
async function plain() {
  way = 'plain';
  wayDir = path.join(D.workspace, 'projects', 'plain');
  fs.mkdirSync(wayDir, { recursive: true });
  const env = { ...process.env, HOME: D.plainhome, CLAUDE_CONFIG_DIR: D.plainclaude, ANTHROPIC_BASE_URL: standin.url, ANTHROPIC_API_KEY: ['sk', 'standin', crypto.randomBytes(8).toString('hex')].join('-') };
  for (const k of Object.keys(env)) if (k.startsWith('HOPRIG_')) delete env[k];
  const t0 = Date.now();
  const p = spawn(CLAUDE, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'claude-sonnet-5-5', '--dangerously-skip-permissions', '--session-id', crypto.randomUUID()], { cwd: wayDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  p.stderr.resume();
  const results = [];
  let firstOut = null;
  readline.createInterface({ input: p.stdout }).on('line', (l) => {
    firstOut ??= Date.now();
    try {
      const m = JSON.parse(l);
      if (m.type === 'result') results.push(Date.now());
    } catch {
      /* not JSON */
    }
  });
  const marks = [];
  for (const [i, text] of TASK.entries()) {
    marks.push({ turn: i + 1, sent: Date.now(), from: rec.length });
    p.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null })}\n`);
    const end = Date.now() + 90_000;
    while (results.length <= i && Date.now() < end) await sleep(100);
    if (results.length <= i) throw new Error(`plain: turn ${i + 1} did not end`);
    marks[i].to = rec.length;
    marks[i].ended = results[i];
  }
  p.stdin.end();
  await new Promise((r) => p.on('close', r));
  return { t0, firstOut, marks, process: { args: 'claude -p (stream-json)' } };
}

// ---------- ways 2 and 3: an App chat ----------
const password = crypto.randomBytes(12).toString('hex');
writeProfile('s', { label: 'Stand-in', env: { ANTHROPIC_BASE_URL: standin.url, ANTHROPIC_API_KEY: ['sk', 'standin', crypto.randomBytes(8).toString('hex')].join('-') } });
saveConfig({ addons: closedGateways(), claudeBin: CLAUDE, router: { port: PB + 1 }, server: { backend: 'pty', roots: [D.workspace], passwordHash: await hashPassword(password) } });
// What a new person gets: the working rules (Set up this computer) and the Hoprig skill in the user's skills folder.
addRules();
fs.cpSync(path.join(HERE, '..', 'templates', 'skills', 'hoprig'), path.join(D.claude, 'skills', 'hoprig'), { recursive: true });
const app = createServer({ watch: false, automation: { tick: false }, dashboardFile: true, workspace: { dir: D.ws, projectsDir: () => path.join(D.workspace, 'projects') } });
await app.listen(PB, '127.0.0.1');
const base = `http://127.0.0.1:${PB}`;
let cookie = '';
async function api(method, p, body) {
  const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: base } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let json = null;
  try {
    json = JSON.parse(t);
  } catch {
    /* not JSON */
  }
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${t.slice(0, 300)}`);
  return { json, headers: r.headers };
}
cookie = (await api('POST', '/api/login', { password })).headers.get('set-cookie').split(';')[0];

/** The chat's Claude Code process (by its config folder): its arguments' sizes, and its settings file's hooks. */
function chatProcess() {
  for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      if (fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim() !== 'claude') continue;
      const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
      if (!env.includes(D.claude)) continue;
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
      const big = [];
      for (let i = 0; i < args.length; i++) if (args[i].startsWith('--') && args[i + 1] && !args[i + 1].startsWith('--') && args[i + 1].length > 60) big.push({ flag: args[i], bytes: Buffer.byteLength(args[i + 1]) });
      const s = args.indexOf('--settings');
      let hooks = null;
      if (s > 0 && fs.existsSync(args[s + 1])) {
        const j = JSON.parse(fs.readFileSync(args[s + 1], 'utf8'));
        hooks = Object.fromEntries(Object.entries(j.hooks || {}).map(([ev, list]) => [ev, list.map((e) => ({ matcher: e.matcher || '*', commands: (e.hooks || []).map((h) => (/^if \[/.test(h.command) ? 'gated' : 'node')) }))]));
      }
      return { flags: args.filter((a) => a.startsWith('--')), big, hooks, children: fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map((c) => {
        try {
          const rss = Number((/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${c}/status`, 'utf8')) || [])[1] || 0);
          return `${fs.readFileSync(`/proc/${c}/cmdline`, 'utf8').split('\0').filter(Boolean).slice(0, 4).map((a) => path.basename(a)).join(' ')} (${Math.round(rss / 1024)} MB)`;
        } catch {
          return '?';
        }
      }) };
    } catch {
      /* gone */
    }
  }
  return null;
}
async function chatWay(name) {
  way = name;
  wayDir = path.join(D.workspace, 'projects', name);
  fs.mkdirSync(wayDir, { recursive: true });
  const t0 = Date.now();
  const made = (await api('POST', '/api/chats', { dir: wayDir, profile: 's', model: 'claude-sonnet-5-5' })).json;
  const created = Date.now();
  const marks = [];
  let proc = null;
  for (const [i, text] of TASK.entries()) {
    const ends = (v) => v.events.filter((e) => e.kind === 'turn-end').length;
    const before = ends((await api('GET', `/api/chats/${made.id}`)).json);
    marks.push({ turn: i + 1, sent: Date.now(), from: rec.length });
    await api('POST', `/api/chats/${made.id}/send`, { text });
    const end = Date.now() + 90_000;
    for (;;) {
      const v = (await api('GET', `/api/chats/${made.id}`)).json;
      if (!proc || !proc.children.length) proc = chatProcess() || proc;
      for (const r of v.pending || []) await api('POST', `/api/chats/${made.id}/answer`, { request: r, allow: true }).catch(() => {});
      if (!v.working && ends(v) > before) break;
      if (Date.now() > end) throw new Error(`${name}: turn ${i + 1} did not end (status ${v.status}, error ${v.lastError || '-'})`);
      await sleep(150);
    }
    marks[i].to = rec.length;
    marks[i].ended = Date.now();
  }
  await sleep(1500); // what Claude Code asks after a turn (a title, a summary) arrives a moment later
  marks.at(-1).to = rec.length;
  await api('POST', `/api/chats/${made.id}/close`, {});
  await sleep(1000);
  return { t0, created, marks, process: proc };
}

// ---------- the report ----------
const tok = (b) => Math.round(b / 4);
const kb = (b) => `${(b / 1024).toFixed(1)} kB`;
const runs = {};
let code = 1;
try {
  runs.plain = await plain();
  runs.chat = await chatWay('chat');
  await api('POST', '/api/settings', { sessionDefaults: { lead: true } });
  runs.lead = await chatWay('lead');
  console.log(`# The same small task three ways (Claude Code at ${CLAUDE})\n`);
  console.log(`The computer user's own CLAUDE.md and rules (${foreign} bytes, the same every way) are left out below.\n`);
  console.log('| way | requests turn 1 (main/side) | turn 2 | 1st request | of it: system | tools (count) | messages | later request (turn 2, 1st) | start to 1st request |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  const firstMain = {};
  for (const [w, r] of Object.entries(runs)) {
    const t1 = rec.slice(r.marks[0].from, r.marks[0].to);
    const t2 = rec.slice(r.marks[1].from, r.marks[1].to);
    const m1 = t1.find((x) => x.kind === 'main');
    const m2 = t2.find((x) => x.kind === 'main');
    firstMain[w] = m1;
    const cnt = (xs) => `${xs.length} (${xs.filter((x) => x.kind === 'main').length}/${xs.filter((x) => x.kind !== 'main').length})`;
    const firstAt = t1[0] ? t1[0].at - r.t0 : null;
    console.log(`| ${w} | ${cnt(t1)} | ${cnt(t2)} | ${kb(m1.total)} ~${tok(m1.total)} tok | ${kb(m1.system)} | ${kb(m1.tools)} (${m1.toolsN}) | ${kb(m1.messages)} | ${m2 ? `${kb(m2.total)} ~${tok(m2.total)} tok` : '-'} | ${firstAt} ms |`);
  }
  console.log('');
  for (const w of ['chat', 'lead']) {
    const a = firstMain.plain;
    const b = firstMain[w];
    const ta = toolBytes.get('plain') || {};
    const tb = toolBytes.get(w) || {};
    const added = Object.keys(tb).filter((n) => !(n in ta)).map((n) => `${n} ${tb[n]}`);
    const gone = Object.keys(ta).filter((n) => !(n in tb)).map((n) => `${n} ${ta[n]}`);
    const grown = Object.keys(tb).filter((n) => n in ta && tb[n] !== ta[n]).map((n) => `${n} ${ta[n]}->${tb[n]}`);
    console.log(`## ${w} against plain: +${b.total - a.total} bytes (~${tok(b.total - a.total)} tokens) in the first request`);
    console.log(`- tools added: ${added.join(', ') || 'none'}; left out: ${gone.join(', ') || 'none'}; changed: ${grown.join(', ') || 'none'}`);
    const diff = (xa, xb) => {
      const m = new Map();
      for (const s of xa) m.set(s.label, (m.get(s.label) || 0) - s.bytes);
      for (const s of xb) m.set(s.label, (m.get(s.label) || 0) + s.bytes);
      return [...m].filter(([, d]) => d !== 0).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 14).map(([l, d]) => `${l.slice(0, 60)} ${d > 0 ? '+' : ''}${d}`);
    };
    console.log(`- system prompt sections: ${diff(a.sys, b.sys).join(' | ') || 'same'}`);
    console.log(`- first message sections: ${diff(a.first, b.first).join(' | ') || 'same'}`);
    const p = runs[w].process;
    if (p) {
      console.log(`- process: flags ${p.flags.join(' ')}`);
      console.log(`- long arguments: ${p.big.map((x) => `${x.flag} ${x.bytes}`).join(', ') || 'none'}; children: ${p.children.join(', ') || 'none'}`);
      console.log(`- hooks: ${p.hooks ? Object.entries(p.hooks).map(([ev, l]) => `${ev}[${l.map((e) => `${e.matcher}:${e.commands.join('+')}`).join(';')}]`).join(' ') : 'none'}`);
    }
    console.log(`- create to first request: ${rec.slice(runs[w].marks[0].from)[0].at - runs[w].created} ms after POST /api/chats answered (${runs[w].created - runs[w].t0} ms)`);
    console.log(`- turn 2, message sent to its first request: ${rec[runs[w].marks[1].from].at - runs[w].marks[1].sent} ms (plain ${rec[runs.plain.marks[1].from].at - runs.plain.marks[1].sent} ms)`);
    console.log('');
  }
  console.log('## every request (way, turn, kind, class, model, total bytes, tools)');
  for (const [w, r] of Object.entries(runs)) {
    for (const m of r.marks) for (const x of rec.slice(m.from, m.to)) console.log(`- ${w} t${m.turn} ${x.kind} ${x.requestClass || '-'} ${x.model} ${x.total} ${x.toolsN}`);
  }
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ runs, rec: rec.map(({ sys, first, toolNames, ...x }) => ({ ...x, sys, first })), toolBytes: Object.fromEntries(toolBytes) }, null, 1));
  code = 0;
} catch (e) {
  console.log(`STOPPED: ${e.stack || e.message}`);
  console.log(`requests seen: ${rec.map((x) => `${x.way}:${x.kind}`).join(', ')}`);
} finally {
  try {
    const key = JSON.parse(fs.readFileSync(path.join(D.state, 'router-key.json'), 'utf8')).key;
    await fetch(`http://127.0.0.1:${PB + 1}/${key}/__router/close`, { method: 'POST', signal: AbortSignal.timeout(2000) }).catch(() => {});
  } catch {
    /* no router was started */
  }
  await app.close().catch(() => {});
  await standin.close();
  await sleep(500);
  if (!KEEP) fs.rmSync(top, { recursive: true, force: true });
  else console.log(`Kept: ${top}`);
}
process.exit(code);

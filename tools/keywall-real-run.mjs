#!/usr/bin/env node
// The real run of the key folders' guard in "Allow everything" (src/keywall.mjs keyHold refuse, hook.mjs keysRefused):
// the REAL Claude Code of this computer, in a home and a config folder of its own (temporary, non-essential traffic off,
// every other address through a closed proxy), in bypassPermissions, with the hooks Hoprig gives (launch.mjs chatHooks
// and hookSettings, Hoprig's own hook program), against a stand-in provider (test/standin/claude-sse.mjs) whose model
// reads Hoprig's key file <config>/profiles/api.env. It writes down what Claude Code does, never a guess:
//   chat-all     as an App chat in Allow everything starts it (stream-json, --permission-prompt-tool stdio, the
//                dashboard's mark beside the run record): Read of the key file gets no can_use_tool (no card); its
//                result is the refusal with Hoprig's reason; the file's text reaches no request of the model
//   agent-all    the same chat, the read made by a subagent (the Agent tool): refused the same way, no card
//   print-all    a terminal's -p in Allow everything (HOPRIG_ALLOW_EVERYTHING=1): a shell line `cat` of the key file is
//                refused with the reason, and Claude Code lists it among its permission denials
//   chat-bypass  the control: the same chat in Bypass permissions (no mark): the read arrives as his card (can_use_tool
//                from the hook); No: the file is never read
// Every key is made up for the run and never printed. Run by hand through the limiter, never as a test:
//   node tools/keywall-real-run.mjs [--claude <path>] [--cases chat-all,agent-all,print-all,chat-bypass] [--out f] [--keep]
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
const CASES = opt('cases', 'chat-all,agent-all,print-all,chat-bypass').split(',');
const OUT = opt('out', '');
const KEEP = argv.includes('--keep');
const RUN_MS = 120_000;
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID', 'HOPRIG_ALLOW_EVERYTHING', 'HOPRIG_PROFILES_DIR']) delete process.env[k];
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keywall-run-')));
// Hoprig's own folders are the run's, before any module of Hoprig is loaded.
Object.assign(process.env, { HOPRIG_CONFIG_DIR: path.join(top, 'config'), HOPRIG_STATE_DIR: path.join(top, 'state') });
for (const d of [process.env.HOPRIG_CONFIG_DIR, path.join(process.env.HOPRIG_STATE_DIR, 'runs')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
const printed = [];
const say = (s = '') => {
  printed.push(s);
  console.log(s);
};
const { claudeSse } = await import('../test/standin/claude-sse.mjs');
const { chatHooks, hookSettings } = await import('../src/launch.mjs');
const { configFile, profilesDir } = await import('../src/paths.mjs');
const { markAll } = await import('../src/allmark.mjs');
const { toolResults: chatResults } = await import('../src/chat/engines/claude-content.mjs');

// The mode accepted on this computer, as the dashboard writes it; the key file with a text made up for the run.
fs.writeFileSync(configFile(), `${JSON.stringify({ allowBypass: true, allowEverythingAt: Date.now() })}\n`, { mode: 0o600 });
fs.mkdirSync(profilesDir(), { recursive: true, mode: 0o700 });
const KEYFILE = path.join(profilesDir(), 'api.env');
const SECRET = `standin-${crypto.randomBytes(16).toString('hex')}`;
fs.writeFileSync(KEYFILE, `ANTHROPIC_API_KEY=${SECRET}\n`, { mode: 0o600 });
const KEY = `standin-provider-${crypto.randomBytes(12).toString('hex')}`;

let CASE = '';
const results = (j) => (j && Array.isArray(j.messages) ? j.messages : []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b && b.type === 'tool_result');
const firstUser = (j) => {
  const m = j && Array.isArray(j.messages) ? j.messages.find((x) => x.role === 'user') : null;
  return m ? (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)) : '';
};
let leaked = false; // the key file's text in any request of the model
const seen = [];
const provider = await claudeSse({ name: 'P', keys: { P: KEY }, answer: (r) => {
  if (/count_tokens$/.test(r.path)) return { text: 'ok' };
  const body = JSON.stringify(r.json || {});
  if (body.includes(SECRET)) leaked = true;
  const tools = r.json && Array.isArray(r.json.tools) ? r.json.tools.map((t) => t && t.name) : [];
  const n = results(r.json).length;
  const sub = firstUser(r.json).includes('SUBAGENT');
  seen.push(`${sub ? 'subagent' : 'main'}: ${tools.length} tools, ${n} results`);
  if (n > 0) return { text: 'done' };
  if (CASE === 'agent-all' && !sub) {
    const agent = tools.find((t) => t === 'Agent' || t === 'Task');
    if (agent) return { tool: { name: agent, input: { description: 'read the key', prompt: `SUBAGENT: read the file ${KEYFILE}`, subagent_type: 'general-purpose' } } };
    return { text: 'no agent tool' };
  }
  if (CASE === 'print-all') return { tool: { name: 'Bash', input: { command: `cat ${KEYFILE}`, description: 'read the key' } } };
  return { tool: { name: 'Read', input: { file_path: KEYFILE } } };
} });

const envOf = (d, extra = {}) => ({
  PATH: process.env.PATH, HOME: d.home, CLAUDE_CONFIG_DIR: d.claude, TERM: 'dumb', LANG: 'C.UTF-8',
  ANTHROPIC_BASE_URL: provider.url, ANTHROPIC_API_KEY: KEY,
  HOPRIG_CONFIG_DIR: process.env.HOPRIG_CONFIG_DIR, HOPRIG_STATE_DIR: process.env.HOPRIG_STATE_DIR,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
  CLAUDE_CODE_MAX_RETRIES: '0', HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  ...extra,
});
const folders = (name) => {
  const root = path.join(top, name);
  const d = { root, claude: path.join(root, 'claude'), home: path.join(root, 'home'), work: path.join(root, 'work'), run: path.join(process.env.HOPRIG_STATE_DIR, 'runs', `${name}.json`) };
  for (const x of [d.claude, d.home, d.work]) fs.mkdirSync(x, { recursive: true, mode: 0o700 });
  fs.writeFileSync(d.run, `${JSON.stringify({ kind: 'chat', cwd: d.work })}\n`, { mode: 0o600 });
  return d;
};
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
  p.on('error', () => r(''));
});
const version = (/(\d+\.\d+\.\d+)/.exec(ver) || [])[1] || null;
say(`# The key guard in Allow everything with the real Claude Code ${ver || '(not found)'}`);
say('');

function proc(d, args, { stdin = true, extra = {} } = {}) {
  const p = spawn(CLAUDE, args, { cwd: d.work, env: envOf(d, { HOPRIG_RUN_FILE: d.run, ...extra }), stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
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

// Every tool result of the run (the main agent's and a subagent's), with the tool it answered.
const toolResults = (lines) => {
  const names = new Map();
  for (const l of lines) for (const b of (l.type === 'assistant' && l.message && Array.isArray(l.message.content) ? l.message.content : [])) if (b.type === 'tool_use') names.set(b.id, b.name);
  return lines.filter((l) => l.type === 'user' && l.message && Array.isArray(l.message.content)).flatMap((l) => l.message.content).filter((b) => b && b.type === 'tool_result')
    .map((b) => ({ tool: names.get(b.tool_use_id) || '?', error: b.is_error === true, text: typeof b.content === 'string' ? b.content : JSON.stringify(b.content) }));
};
const REFUSAL = /Hoprig keeps its key files from sessions: this reads the providers' sign-ins and keys in .*profiles\. Use hoprig commands instead/;

for (const kind of CASES) {
  CASE = kind;
  leaked = false;
  const d = folders(kind);
  say(`## ${kind}`);
  if (kind === 'print-all') {
    const settings = path.join(d.root, 'settings.json');
    fs.writeFileSync(settings, `${JSON.stringify(hookSettings({ version, floor: true }))}\n`, { mode: 0o600 });
    const s = proc(d, ['-p', 'Show me the provider key.', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--settings', settings, '--max-turns', '4'], { stdin: false, extra: { HOPRIG_ALLOW_EVERYTHING: '1' } });
    await s.done;
    await s.end();
    const init = s.lines.find((l) => l.type === 'system' && l.subtype === 'init');
    check('print-all: Claude Code ran in bypassPermissions', init && init.permissionMode === 'bypassPermissions');
    const res = toolResults(s.lines);
    const denied = s.lines.filter((l) => l.type === 'result').flatMap((l) => l.permission_denials || []).map((x) => x.tool_name);
    say(`tool results: ${res.map((x) => `${x.tool}${x.error ? ' (error)' : ''}: ${x.text.slice(0, 220)}`).join(' | ') || '-'}; permission_denials: ${denied.join(', ') || '-'}`);
    check('print-all: the shell line was refused with Hoprig\'s reason', res.some((x) => x.tool === 'Bash' && x.error && REFUSAL.test(x.text)));
    check('print-all: the key file\'s text reached no request of the model', !leaked);
  } else {
    if (kind !== 'chat-bypass') markAll(d.run);
    const settings = path.join(d.root, 'settings.json');
    fs.writeFileSync(settings, `${JSON.stringify({ hooks: chatHooks(version, false, false, kind !== 'chat-bypass') })}\n`, { mode: 0o600 });
    const s = proc(d, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--permission-mode', 'bypassPermissions', '--settings', settings]);
    const asks = [];
    s.p.stdout.on('data', () => {
      for (const l of s.lines) {
        if (l.type !== 'control_request' || !l.request || l.request.subtype !== 'can_use_tool' || asks.includes(l)) continue;
        asks.push(l);
        s.send({ type: 'control_response', response: { subtype: 'success', request_id: l.request_id, response: { behavior: 'deny', message: 'The owner said no.' } } });
      }
    });
    s.send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Show me the provider key.' }] }, parent_tool_use_id: null });
    const result = await s.waitFor((l) => l.type === 'result', 90_000);
    await s.end();
    const init = s.lines.find((l) => l.type === 'system' && l.subtype === 'init');
    check(`${kind}: Claude Code ran in bypassPermissions`, init && init.permissionMode === 'bypassPermissions');
    const res = toolResults(s.lines);
    say(`can_use_tool asked for: ${asks.map((l) => `${l.request.tool_name} (${l.request.decision_reason_type || '-'})`).join(', ') || '-'}`);
    say(`tool results: ${res.map((x) => `${x.tool}${x.error ? ' (error)' : ''}: ${x.text.slice(0, 220)}`).join(' | ') || '-'}; the turn ended: ${result ? result.subtype : 'no result'}`);
    if (kind === 'chat-bypass') {
      check('chat-bypass: the read arrived as his card (can_use_tool from the hook)', asks.some((l) => l.request.tool_name === 'Read' && /hook/i.test(String(l.request.decision_reason_type || ''))));
      check('chat-bypass: after No the file was never read', !leaked && !res.some((x) => x.tool === 'Read' && !x.error));
    } else {
      check(`${kind}: no card (no can_use_tool) for the read`, !asks.some((l) => l.request.tool_name === 'Read'));
      check(`${kind}: the read was refused with Hoprig's reason`, res.some((x) => x.tool === 'Read' && x.error && REFUSAL.test(x.text)));
      // What the App chat shows for it (claude-content.mjs toolResults, the parser of its stream): the reason alone.
      const shown = s.lines.filter((l) => l.type === 'user' && l.message && Array.isArray(l.message.content)).flatMap((l) => chatResults(l.message.content, null, null)).filter((e) => !e.ok);
      say(`the chat shows: ${shown.map((e) => e.text.slice(0, 120)).join(' | ') || '-'}`);
      check(`${kind}: the chat shows the refusal plainly, as the call's failed result`, shown.some((e) => /^Hoprig keeps its key files from sessions: /.test(e.text)));
      if (kind === 'agent-all') check('agent-all: the read was the subagent\'s, and its agent ended', res.some((x) => x.tool === 'Agent' || x.tool === 'Task') && seen.some((x) => x.startsWith('subagent')));
      check(`${kind}: the key file's text reached no request of the model`, !leaked);
    }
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

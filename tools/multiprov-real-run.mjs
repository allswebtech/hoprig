#!/usr/bin/env node
// The real run of "Helpers run on" (helpers of a chat on another provider than its lead): the REAL Claude Code of this
// computer, in a config folder and a home of its own (temporary, non-essential traffic off, every other address
// through a closed proxy), talks to a router of the run's own (createRouter, its own port and key) under the address
// /via/<route id>/as/a. Three stand-in providers that speak the Messages API (test/standin/claude-sse.mjs) are the key
// providers a, b and c of a temporary settings folder; the route file pins the lead on a and puts the helpers on b.
// A answers the lead's first request with an Agent call for hoprig-coder, the helper's provider answers the helper,
// A answers the lead's next request with a text. It prints one table per run (names and statuses only, never a key)
// and what was checked; it exits 1 when a check failed. Run by hand through the limiter, never as a test:
//   node tools/multiprov-real-run.mjs [--claude <path>] [--shapes a,b] [--cases ok,fall,none] [--address via|as] [--out f]
// --address as is today's address (no route): the helper's request then lands on the lead's provider.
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
const SHAPES = opt('shapes', 'claude-opus-5-5,kr/claude-sonnet-4.5,glm-4.6').split(',');
const CASES = opt('cases', 'ok,fall,none').split(',');
const ADDRESS = opt('address', 'via');
const OUT = opt('out', '');
const KEEP = argv.includes('--keep');
const LEAD = 'claude-sonnet-5-5'; // the lead's model: none of the helper's shapes
const RUN_MS = 150_000;

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'multiprov-run-')));
const printed = [];
const say = (s = '') => {
  printed.push(s);
  console.log(s);
};
// Nothing of the person running it: every folder Hoprig and Claude Code read is the run's own.
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_SUBAGENT_MODEL', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID']) delete process.env[k];
function folders(name) {
  const root = path.join(top, name);
  const d = { root, config: path.join(root, 'config'), state: path.join(root, 'state'), profiles: path.join(root, 'profiles'), claude: path.join(root, 'claude'), home: path.join(root, 'home'), work: path.join(root, 'work') };
  for (const x of Object.values(d)) fs.mkdirSync(x, { recursive: true, mode: 0o700 });
  Object.assign(process.env, { HOPRIG_CONFIG_DIR: d.config, HOPRIG_STATE_DIR: d.state, HOPRIG_PROFILES_DIR: d.profiles, HOPRIG_WORKSPACE_DIR: d.work, CLAUDE_CONFIG_DIR: d.claude, HOME: d.home });
  return d;
}
folders('first'); // before any module of Hoprig is loaded
const { claudeSse, limitAnswer } = await import('../test/standin/claude-sse.mjs');
const { writeProfile } = await import('../src/profiles.mjs');
const { createRouter } = await import('../src/router.mjs');

const hasResult = (json) => (json && Array.isArray(json.messages) ? json.messages : []).some((m) => Array.isArray(m.content) && m.content.some((b) => b && b.type === 'tool_result'));
const agentTool = (json) => (json && Array.isArray(json.tools) ? json.tools : []).map((t) => t && t.name).find((n) => n === 'Agent' || n === 'Task');
const isModel = (r) => r.method === 'POST' && r.path.endsWith('/v1/messages');

function claudeRun(d, base, key, shape) {
  const agents = { 'hoprig-coder': { description: 'Writing and reviewing code. Give this helper such a part.', prompt: 'You do one part of a larger task. Do only that part and end with a short report.', model: shape, effort: 'medium' } };
  const args = ['-p', 'Hand one part to the helper hoprig-coder: it says done.', '--output-format', 'stream-json', '--verbose', '--model', LEAD, '--agents', JSON.stringify(agents), '--allowedTools', 'Agent,Task', '--max-turns', '6'];
  const env = {
    PATH: process.env.PATH, HOME: d.home, CLAUDE_CONFIG_DIR: d.claude, TERM: 'dumb', LANG: 'C.UTF-8',
    ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: key,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
    CLAUDE_CODE_MAX_RETRIES: '0', HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  };
  return new Promise((resolve) => {
    const p = spawn(CLAUDE, args, { cwd: d.work, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (err += c));
    const t = setTimeout(() => p.kill('SIGKILL'), RUN_MS);
    p.on('error', (e) => {
      clearTimeout(t);
      resolve({ code: -1, out, err: String(e.message) });
    });
    p.on('close', (code) => {
      clearTimeout(t);
      resolve({ code, out, err });
    });
  });
}

/** The helpers' record files Claude Code wrote (subagents/agent-<id>.jsonl), by the id in their name. */
function recordIds(dir) {
  const out = [];
  const walk = (x) => {
    for (const e of fs.readdirSync(x, { withFileTypes: true })) {
      const f = path.join(x, e.name);
      if (e.isDirectory()) walk(f);
      else if (path.basename(x) === 'subagents' && /^agent-.+\.jsonl$/.test(e.name)) out.push(e.name.slice(6, -6));
    }
  };
  try {
    walk(path.join(dir, 'projects'));
  } catch {
    /* none */
  }
  return out;
}

async function runOne(shape, kind) {
  const d = folders(`${kind}-${shape.replace(/[^a-z0-9.-]/gi, '_')}`);
  const keys = Object.fromEntries(['A', 'B', 'C'].map((n) => [n, `standin-${n.toLowerCase()}-${crypto.randomBytes(12).toString('hex')}`]));
  const resetS = Math.floor(Date.now() / 1000) + 3600;
  const A = await claudeSse({ name: 'A', keys, answer: (r) => {
    if (r.agent) return { text: 'helper done on A' };
    const tool = agentTool(r.json);
    if (!hasResult(r.json) && tool) return { tool: { name: tool, input: { description: 'One part', prompt: 'Say: done.', subagent_type: 'hoprig-coder' } } };
    return { text: 'lead done' };
  } });
  const B = await claudeSse({ name: 'B', keys, answer: (r) => (kind !== 'ok' && isModel(r) ? limitAnswer(resetS) : { text: 'helper done on B' }) });
  const C = await claudeSse({ name: 'C', keys, answer: () => ({ text: 'helper done on C' }) });
  writeProfile('a', { label: 'Stand-in A', env: { ANTHROPIC_BASE_URL: A.url, ANTHROPIC_API_KEY: keys.A } });
  writeProfile('b', { label: 'Stand-in B', env: { ANTHROPIC_BASE_URL: B.url, ANTHROPIC_API_KEY: keys.B } });
  writeProfile('c', { label: 'Stand-in C', env: { ANTHROPIC_BASE_URL: C.url, ANTHROPIC_API_KEY: keys.C } });
  const id = crypto.randomBytes(16).toString('hex');
  const C_MODEL = 'c-coder-1';
  const route = { v: 1, chat: 'real-run', lead: 'a', pinned: true, helpers: { provider: 'b', models: { [shape]: 'coder' } }, fall: kind === 'fall' ? [{ provider: 'c', models: { [shape]: C_MODEL } }] : [] };
  fs.mkdirSync(path.join(d.state, 'routes'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(d.state, 'routes', `${id}.json`), JSON.stringify(route) + '\n', { mode: 0o600 });
  const routerKey = crypto.randomBytes(24).toString('hex');
  const lines = [];
  const router = createRouter({ key: routerKey, log: (l) => lines.push(l) });
  await new Promise((r) => router.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${router.address().port}/${routerKey}`;
  const base = ADDRESS === 'as' ? `${at}/as/a` : `${at}/via/${id}/as/a`;
  const t0 = Date.now();
  const run = await claudeRun(d, base, keys.A, shape);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  await new Promise((r) => setTimeout(r, 300));
  router.close();
  router.closeAllConnections?.();
  await Promise.all([A.close(), B.close(), C.close()]);

  const all = [...A.log, ...B.log, ...C.log].sort((x, y) => x.at - y.at);
  say(`## ${kind} · helper model ${shape} · address /${ADDRESS === 'as' ? 'as/a' : 'via/<id>/as/a'} · Claude Code exit ${run.code} in ${secs} s`);
  say('| stand-in | request | model | agent id | agent type | request class | key | status |');
  say('|---|---|---|---|---|---|---|---|');
  for (const r of all) say(`| ${r.standin} | ${r.method} ${r.path} | ${r.model || '-'} | ${r.agent ? 'yes' : 'no'} | ${r.agentType || '-'} | ${r.requestClass || '-'} | ${r.key} | ${r.status} |`);
  if (!all.length) say('| (no stand-in was asked) | | | | | | | |');
  const result = run.out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.type === 'result').pop();
  say(`Claude Code's result: ${result ? `${result.subtype}${result.is_error ? ' (error)' : ''}: ${String(result.result || '').replace(/\s+/g, ' ').slice(0, 160)}` : `none${run.err ? ` (${run.err.replace(/\s+/g, ' ').slice(0, 200)})` : ''}`}`);
  say(`Router log: ${lines.map((l) => l.replace(/^\S+ \S+ /, '')).join(' | ') || '-'}`);

  const helper = (s) => s.log.filter((r) => isModel(r) && r.agent);
  const main = A.log.filter((r) => isModel(r) && !r.agent);
  const checks = [];
  const check = (what, ok) => checks.push([what, !!ok]);
  check('the lead\'s main thread reached A (2 model requests or more), each with A\'s key', main.length >= 2 && main.every((r) => r.key === 'A'));
  check(`A saw no request for ${shape}`, !A.log.some((r) => r.model === shape));
  check('B never saw A\'s key', !B.log.some((r) => r.key.includes('A')));
  check('C never saw A\'s key', !C.log.some((r) => r.key.includes('A')));
  if (kind === 'ok') {
    check(`B saw the helper's requests, each with an agent id, the model ${shape} and B's key`, helper(B).length >= 1 && helper(B).every((r) => r.model === shape && r.key === 'B'));
    check('C saw nothing', C.log.length === 0);
  } else {
    check('B answered the helper with its limit (429)', helper(B).length >= 1 && helper(B).every((r) => r.status === 429));
    if (kind === 'fall') check(`C answered the helper with its own model ${C_MODEL} and C's key`, helper(C).length >= 1 && helper(C).every((r) => r.model === C_MODEL && r.key === 'C' && r.status === 200));
    else check('C saw nothing: Claude Code got B\'s own answer', C.log.length === 0);
  }
  for (const [what, ok] of checks) say(`- ${ok ? 'PASS' : 'FAIL'}: ${what}`);
  // For M5: the helper's id in the header against the name of its record file.
  const seen = [...new Set(all.filter((r) => r.agent).map((r) => r.agent))];
  const files = recordIds(d.claude);
  say(`Helper ids in the header: ${seen.join(', ') || '-'} · record files subagents/agent-<id>.jsonl: ${files.join(', ') || '-'} · ${seen.length && seen.every((x) => files.includes(x)) ? 'the same ids' : 'not the same'}`);
  say(`Header values seen: agent type ${[...new Set(all.map((r) => r.agentType).filter(Boolean))].join(', ') || 'none'} · request class ${[...new Set(all.map((r) => r.requestClass).filter(Boolean))].join(', ') || 'none'}`);
  say('');
  return checks.every(([, ok]) => ok);
}

let good = true;
const plan = [];
for (const kind of CASES) for (const shape of kind === 'ok' ? SHAPES : SHAPES.slice(0, 1)) plan.push([shape, kind]);
say(`# Helpers on another provider: the real run (${plan.length} runs, Claude Code ${CLAUDE})`);
say('');
try {
  for (const [shape, kind] of plan) good = (await runOne(shape, kind)) && good;
} finally {
  if (!KEEP) fs.rmSync(top, { recursive: true, force: true });
  else say(`Kept: ${top}`);
}
say(good ? 'Every check passed.' : 'A check failed.');
if (OUT) fs.writeFileSync(OUT, printed.join('\n') + '\n');
process.exit(good ? 0 : 1);

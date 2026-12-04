#!/usr/bin/env node
// The real run of "Helpers run on" in an App chat: a throwaway dashboard of this tree (createServer, a home of its own),
// its router, the REAL Claude Code, and three stand-in providers that speak the Messages API (test/standin/claude-sse.mjs)
// as the key providers a, b and c. Settings → New sessions says Lead on, helpers on b; a chat on a is started the way
// the New Session popup starts one (POST /api/chats), and one message makes the lead hand a part to hoprig-coder.
// Seen: the route file the start writes is the one the process's address names; the helper's request reaches B with
// B's key and B's model, the lead's reach A; Who did what (GET /api/chats/<id>/parts, as the page reads it) names B.
// Then with B at its limit and c in the fall list: the helper goes to C, and the chat says the move once over two turns.
// The route file is gone when the chat closes. Names and statuses only are printed, never a key. Run by hand through
// the limiter, never as a test:  node tools/multiprov-chat-run.mjs [--claude <path>] [--ports 9250] [--root <dir>] [--keep]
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
const PB = Number(opt('ports', '9250')); // dashboard PB, router PB+1, stand-ins PB+3..PB+5
const KEEP = argv.includes('--keep');
const parent = opt('root', os.tmpdir());
fs.mkdirSync(parent, { recursive: true });
const top = fs.realpathSync(fs.mkdtempSync(path.join(parent, 'multiprov-chat-')));
const D = Object.fromEntries(['config', 'state', 'profiles', 'claude', 'home', 'workspace', 'ws'].map((k) => [k, path.join(top, k)]));
for (const d of Object.values(D)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_SUBAGENT_MODEL', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID', 'TMUX', 'GH_TOKEN', 'GITHUB_TOKEN']) delete process.env[k];
Object.assign(process.env, {
  HOPRIG_CONFIG_DIR: D.config, HOPRIG_STATE_DIR: D.state, HOPRIG_PROFILES_DIR: D.profiles, HOPRIG_WORKSPACE_DIR: D.workspace, CLAUDE_CONFIG_DIR: D.claude, HOME: D.home,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_MAX_RETRIES: '0',
  HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
});
const shop = path.join(D.workspace, 'projects', 'shop');
fs.mkdirSync(shop, { recursive: true });

const printed = [];
const say = (s = '') => {
  printed.push(s);
  console.log(s);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { claudeSse, limitAnswer } = await import('../test/standin/claude-sse.mjs');
const { closedGateways } = await import('../test/seal.mjs');
const { saveConfig } = await import('../src/config.mjs');
const { hashPassword } = await import('../src/server/auth.mjs');
const { writeProfile } = await import('../src/profiles.mjs');
const { createServer } = await import('../src/server/server.mjs');

const keys = Object.fromEntries(['A', 'B', 'C'].map((n) => [n, `standin-${n.toLowerCase()}-${crypto.randomBytes(12).toString('hex')}`]));
const resetS = Math.floor(Date.now() / 1000) + 3600;
const mode = { B: 'ok' };
// A part is handed once per user message: an Agent call after the last plain message of the person, none after that
// (in a chat Claude Code runs a helper in the background and tells the lead by a message of its own when it is done).
const handedSince = (json) => {
  const ms = json && Array.isArray(json.messages) ? json.messages : [];
  const plain = (m) => m.role === 'user' && (typeof m.content === 'string' ? !/<task-notification>/.test(m.content) : Array.isArray(m.content) && !m.content.some((b) => b && (b.type === 'tool_result' || (b.type === 'text' && /<task-notification>/.test(b.text || '')))));
  let i = ms.length - 1;
  while (i >= 0 && !plain(ms[i])) i--;
  return ms.slice(i + 1).some((m) => m.role === 'assistant' && Array.isArray(m.content) && m.content.some((b) => b && b.type === 'tool_use'));
};
const hasResult = handedSince;
const agentTool = (json) => (json && Array.isArray(json.tools) ? json.tools : []).map((t) => t && t.name).find((n) => n === 'Agent' || n === 'Task');
const isModel = (r) => r.method === 'POST' && r.path.endsWith('/v1/messages');
const A = await claudeSse({ name: 'A', keys, port: PB + 3, models: ['claude-sonnet-5-5'], answer: (r) => {
  if (r.agent) return { text: 'helper done on A' };
  const tool = agentTool(r.json);
  if (tool && !hasResult(r.json)) return { tool: { name: tool, input: { description: 'One part', prompt: 'Say: done.', subagent_type: 'hoprig-coder' } } };
  return { text: 'lead done' };
} });
const B = await claudeSse({ name: 'B', keys, port: PB + 4, models: ['kr/claude-sonnet-4.5', 'claude-opus-5-5'], answer: (r) => (mode.B === 'limit' && isModel(r) ? limitAnswer(resetS) : { text: 'helper done on B' }) });
const C = await claudeSse({ name: 'C', keys, port: PB + 5, models: ['claude-sonnet-4-5', 'claude-opus-4-6'], answer: () => ({ text: 'helper done on C' }) });
writeProfile('a', { label: 'Stand-in A', env: { ANTHROPIC_BASE_URL: A.url, ANTHROPIC_API_KEY: keys.A } });
writeProfile('b', { label: 'Stand-in B', env: { ANTHROPIC_BASE_URL: B.url, ANTHROPIC_API_KEY: keys.B } });
writeProfile('c', { label: 'Stand-in C', env: { ANTHROPIC_BASE_URL: C.url, ANTHROPIC_API_KEY: keys.C } });
const password = crypto.randomBytes(12).toString('hex');
saveConfig({ addons: closedGateways(), claudeBin: CLAUDE, router: { port: PB + 1 }, server: { backend: 'pty', roots: [D.workspace], passwordHash: await hashPassword(password) } });
const app = createServer({ watch: false, automation: { tick: false }, dashboardFile: false, workspace: { dir: D.ws, projectsDir: () => path.join(D.workspace, 'projects') } });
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

const checks = [];
const check = (what, ok) => {
  checks.push([what, !!ok]);
  say(`- ${ok ? 'PASS' : 'FAIL'}: ${what}`);
};
const routeFiles = () => {
  try {
    return fs.readdirSync(path.join(D.state, 'routes')).filter((n) => /^[0-9a-f]{32}\.json$/.test(n));
  } catch {
    return [];
  }
};
/** The /via/ id in the address of the Claude Code process of this run (read from its environment), or null. */
function processRoute() {
  for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    let env = '';
    try {
      if (fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim() !== 'claude') continue;
      env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
    } catch {
      continue;
    }
    if (!env.includes(D.claude)) continue;
    const url = env.split('\0').find((l) => l.startsWith('ANTHROPIC_BASE_URL=')) || '';
    const m = /\/via\/([0-9a-f]{32})\/as\/([a-z0-9_-]+)$/.exec(url);
    return m ? { id: m[1], as: m[2] } : { id: null, as: null };
  }
  return null;
}
/** One turn of chat `id`: send, answer an OK the tool asks for, wait for the turn's end. Sees the route while it runs. */
async function turn(id, text) {
  let seen = { files: [], proc: null };
  const ends = (v) => v.events.filter((e) => e.kind === 'turn-end').length;
  const before = ends((await api('GET', `/api/chats/${id}`)).json);
  await api('POST', `/api/chats/${id}/send`, { text });
  const end = Date.now() + 90_000;
  for (;;) {
    const v = (await api('GET', `/api/chats/${id}`)).json;
    if (!seen.proc) seen = { files: routeFiles(), proc: processRoute() };
    for (const r of v.pending || []) await api('POST', `/api/chats/${id}/answer`, { request: r, allow: true }).catch(() => {});
    if (!v.working && ends(v) > before) return { v, seen };
    if (Date.now() > end) throw new Error(`the turn did not end (status ${v.status}, error ${v.lastError || '-'})`);
    await sleep(400);
  }
}
const table = (logs) => {
  say('| stand-in | request | model | helper | key | status |');
  say('|---|---|---|---|---|---|');
  for (const r of logs.flat().filter(isModel).sort((x, y) => x.at - y.at)) say(`| ${r.standin} | ${r.method} ${r.path} | ${r.model || '-'} | ${r.agent ? 'yes' : 'no'} | ${r.key} | ${r.status} |`);
};
const notices = async (id) => (await api('GET', `/api/chats/${id}`)).json.events.filter((e) => e.kind === 'notice').map((e) => e.text);
const clear = () => [A, B, C].forEach((s) => (s.log.length = 0));
const HELPER_ON_B = 'claude-opus-5-5'; // hoprig-coder's model on B (its strongest), as the route keys it
const HELPER_ON_C = 'claude-opus-4-6';

let code = 1;
try {
  say(`# Helpers on another provider in an App chat: the real run (Claude Code ${CLAUDE}, dashboard port ${PB})`);
  say('');
  // Settings → New sessions: Lead on, helpers on b (what the page saves there).
  await api('POST', '/api/settings', { sessionDefaults: { lead: true, helpers: { provider: 'b' } } });

  say('## 1 · helpers on B, Carry on with the next provider off');
  const one = (await api('POST', '/api/chats', { dir: shop, profile: 'a', model: 'claude-sonnet-5-5' })).json;
  const t1 = await turn(one.id, 'Hand one part to the helper hoprig-coder: it says done.');
  table([A.log, B.log, C.log]);
  const file = t1.seen.files[0];
  const route = file ? JSON.parse(fs.readFileSync(path.join(D.state, 'routes', file), 'utf8')) : null;
  say(`Route file: ${file || 'none'} · ${route ? JSON.stringify({ lead: route.lead, pinned: route.pinned, helpers: route.helpers, fall: route.fall }) : '-'}`);
  say(`The process's address: ${t1.seen.proc ? `/via/${t1.seen.proc.id}/as/${t1.seen.proc.as}` : 'no process seen'}`);
  check('one route file, and it is the one the process\'s address names', t1.seen.files.length === 1 && t1.seen.proc && `${t1.seen.proc.id}.json` === file && t1.seen.proc.as === 'a');
  check(`the route keys hoprig-coder's name ${HELPER_ON_B} (the higher kind where two share it) for the helpers on b, the lead a pinned, no fall`, route && route.helpers.provider === 'b' && ['coder', 'thinker'].includes(route.helpers.models[HELPER_ON_B]) && route.lead === 'a' && route.pinned === true && route.fall.length === 0);
  const hB = B.log.filter((r) => isModel(r) && r.agent);
  check(`the helper reached B with B's key and B's model ${HELPER_ON_B}`, hB.length >= 1 && hB.every((r) => r.key === 'B' && r.model === HELPER_ON_B && r.status === 200));
  const mainA = A.log.filter((r) => isModel(r) && !r.agent);
  check('the lead\'s requests reached A with A\'s key, and no helper request of the helper\'s model reached A', mainA.length >= 2 && mainA.every((r) => r.key === 'A') && !A.log.some((r) => r.agent && r.model === HELPER_ON_B));
  check('B and C never saw A\'s key; C saw nothing', !B.log.some((r) => r.key.includes('A')) && C.log.filter(isModel).length === 0);
  const parts = (await api('GET', `/api/chats/${one.id}/parts`)).json;
  say(`Who did what: ${JSON.stringify((parts.parts || []).map((p) => ({ kind: p.kind, model: p.model, on: p.on || null })))} · lead ${parts.lead ? `${parts.lead.model} on ${parts.lead.on || '-'}` : '-'}`);
  check('Who did what names Stand-in B for the part, and Stand-in A for the lead', (parts.parts || []).length >= 1 && parts.parts.every((p) => p.on === 'Stand-in B') && parts.lead && parts.lead.on === 'Stand-in A');
  await api('POST', `/api/chats/${one.id}/close`, {});
  await sleep(1500);
  check('the route file is gone when the chat closes', !routeFiles().includes(file));
  say('');

  say('## 2 · B at its limit, Carry on with the next provider on, c in the order');
  clear();
  mode.B = 'limit';
  await api('POST', '/api/settings', { autoSwitch: { enabled: true, order: ['c'] } });
  const two = (await api('POST', '/api/chats', { dir: shop, profile: 'a', model: 'claude-sonnet-5-5' })).json;
  const t2 = await turn(two.id, 'Hand one part to the helper hoprig-coder: it says done.');
  await turn(two.id, 'Hand one more part to the helper hoprig-coder: it says done.');
  table([A.log, B.log, C.log]);
  const file2 = t2.seen.files[0];
  const route2 = file2 ? JSON.parse(fs.readFileSync(path.join(D.state, 'routes', file2), 'utf8')) : null;
  say(`Route file: ${file2 || 'none'} · fall ${route2 ? JSON.stringify(route2.fall) : '-'}`);
  check(`the route's fall is c with ${HELPER_ON_C} for that name`, route2 && route2.fall.length === 1 && route2.fall[0].provider === 'c' && route2.fall[0].models[HELPER_ON_B] === HELPER_ON_C);
  const hC = C.log.filter((r) => isModel(r) && r.agent);
  check(`B answered the first helper 429; both helpers reached C with C's key and ${HELPER_ON_C}`, B.log.filter(isModel).length >= 1 && B.log.filter(isModel).every((r) => r.status === 429) && hC.length >= 2 && hC.every((r) => r.key === 'C' && r.model === HELPER_ON_C && r.status === 200));
  const said = (await notices(two.id)).filter((t) => /^Helpers (go on|stopped)/.test(t));
  say(`The chat's lines about the helpers: ${said.map((t) => JSON.stringify(t)).join(' · ') || 'none'}`);
  check('the chat says the move once over two turns, naming C and B\'s limit', said.length === 1 && said[0] === 'Helpers go on under Stand-in C: Stand-in B reached its limit.');
  const parts2 = (await api('GET', `/api/chats/${two.id}/parts`)).json;
  check('Who did what names Stand-in C for the parts', (parts2.parts || []).length >= 1 && parts2.parts.every((p) => p.on === 'Stand-in C'));
  await api('POST', `/api/chats/${two.id}/close`, {});
  await sleep(1500);
  check('the route file is gone when the chat closes', !routeFiles().includes(file2));
  code = checks.every(([, ok]) => ok) ? 0 : 1;
} catch (e) {
  say(`STOPPED: ${e.message}`);
  // What was seen up to the stop: the stand-ins' requests, the chat's last events, the router's log (names only).
  table([A.log, B.log, C.log]);
  for (const s of [A, B, C]) say(`${s.log.length} request(s) at ${s.log[0] ? s.log[0].standin : '-'}: ${s.log.map((r) => `${r.method} ${r.path} ${r.status}`).join(', ')}`);
  try {
    const list = (await api('GET', '/api/chats')).json;
    for (const c of (list.chats || []).map((x) => ({ id: String(x.id || x.name || '').replace(/^chat:/, '') })).filter((x) => x.id)) {
      const v = (await api('GET', `/api/chats/${c.id}`)).json;
      say(`chat ${c.id.slice(0, 8)} status ${v.status} pending ${JSON.stringify(v.pending)} live ${JSON.stringify(v.live).slice(0, 300)}`);
      for (const ev of v.events.slice(-12)) say(`  ${ev.kind}: ${String(ev.text || ev.name || ev.tool || JSON.stringify(ev)).replace(/\s+/g, ' ').slice(0, 240)}`);
    }
  } catch (x) {
    say(`chats not read: ${x.message}`);
  }
  try {
    say(`router.log: ${fs.readFileSync(path.join(D.state, 'router.log'), 'utf8').trim().split('\n').slice(-12).join(' | ').slice(0, 1500)}`);
  } catch {
    say('router.log: none');
  }
  say(`route files: ${routeFiles().join(', ') || 'none'} · process: ${JSON.stringify(processRoute())}`);
} finally {
  // The run's own router (its port and key, in this run's state folder), then the dashboard and the stand-ins.
  try {
    const key = JSON.parse(fs.readFileSync(path.join(D.state, 'router-key.json'), 'utf8')).key;
    await fetch(`http://127.0.0.1:${PB + 1}/${key}/__router/close`, { method: 'POST', signal: AbortSignal.timeout(2000) }).catch(() => {});
  } catch {
    /* no router was started */
  }
  await app.close().catch(() => {});
  await Promise.all([A.close(), B.close(), C.close()]);
  await sleep(500);
  const left = processRoute();
  say('');
  say(`Left after the run: Claude Code processes of this run ${left ? 1 : 0}`);
  if (!KEEP) fs.rmSync(top, { recursive: true, force: true });
  else say(`Kept: ${top}`);
  say(code === 0 ? 'Every check passed.' : 'A check failed.');
}
process.exit(code);

// Stand-in upstreams for the router's pair tests, one per kind of provider. Each refuses what the real one is known to
// refuse (the texts are the ones the providers' own answers are known by), records what it was sent, and never makes
// a real request. `kind`: 'anthropic' (a subscription or a key), 'kimi' (an address that speaks Claude's API and wants
// no foreign signatures), 'short' (a provider with a short window), 'gateway' (takes everything as it comes).
import crypto from 'node:crypto';
import http from 'node:http';
import { sandbox } from '../server/helpers.mjs';

const HAVE = { 'claude-code-20250219': 1, 'interleaved-thinking-2025-05-14': 1 }; // the betas a Claude-compatible address knows
const list = (v) => (Array.isArray(v) ? v : []);
const blocks = (m) => (Array.isArray(m?.content) ? m.content : []);
const refuse = (message) => ({ status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message } } });

// ---- tokens, the cache and the limit windows (E3) ----
// Tokens are counted the same way everywhere so a test can count by hand: a string is ceil(length / 4) tokens (`text(n)`
// is exactly n tokens), a block or message is the sum of its strings; the keys type, role, id, name, ttl, signature,
// tool_use_id and cache_control count nothing. A request is a list of segments in the order tools, system, messages.

const NOT_COUNTED = new Set(['type', 'role', 'id', 'name', 'ttl', 'signature', 'tool_use_id', 'cache_control', 'data']);
/** A made-up text of exactly `n` tokens. */
export const text = (n) => 'x'.repeat(4 * n);
/** The tokens of a string, block, message or list of them. */
export function tokensOf(v) {
  if (typeof v === 'string') return Math.ceil(v.length / 4);
  if (Array.isArray(v)) return v.reduce((a, x) => a + tokensOf(x), 0);
  if (v && typeof v === 'object') return Object.entries(v).reduce((a, [k, x]) => (NOT_COUNTED.has(k) ? a : a + tokensOf(x)), 0);
  return 0;
}
/** The request as an ordered list of segments: each tool, each system block, each message. */
export function segmentsOf(json) {
  const sys = Array.isArray(json.system) ? json.system : json.system ? [json.system] : [];
  return [...list(json.tools), ...sys, ...list(json.messages)];
}

/** A clock a test moves by hand: `now()` in ms, `advance(ms)`, `set(ms)`. */
export function clock(start = Date.UTC(2026, 10, 29, 9, 0, 0)) {
  const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; return c.t; }, set: (ms) => { c.t = ms; return c.t; } };
  return c;
}

const LIFE = { short: 5 * 60 * 1000, long: 60 * 60 * 1000 };
const WINDOW_LENGTH = { fiveHour: 5 * 3600 * 1000, week: 7 * 24 * 3600 * 1000 };
// What one request takes from a window, in units (a plan's figure is a mystery to the outside; these are stand-in rules):
// a token written to the cache 1.25, a token not cached 1, a token read from the cache 0.1, a token answered 5.
const COST = { written: 1.25, uncached: 1, read: 0.1, output: 5 };

/**
 * `windows`: { fiveHour?: { capacity, used?, resetsAt? }, week?: { ... } } in units (see COST); `resetsAt` is epoch ms,
 * default one window length after the clock's start. When the clock passes `resetsAt` the window is empty again and
 * its next reset is one length later. `speedMs`: the time to the first byte; `msPerNewToken`: more time per token that
 * was not read from the cache. `report`: how the answer reports tokens: 'anthropic' (input, cache creation, cache
 * read), 'compatible' (input and cache read only, as an address that speaks Claude's API reports), 'none' (nothing, as
 * a gateway). Default by kind: gateway none, kimi compatible, else anthropic. `headers`: the limit headers of
 * the kind: 'anthropic' (the unified ones that `usageFromHeaders` reads), 'ratelimit' (the x-ratelimit-*-tokens
 * pair), 'none'; default by kind: anthropic and short anthropic, kimi ratelimit, gateway none (a gateway sends
 * only retry-after on a refusal).
 */
export function standIn(kind, { maxChars = 4000, home = 'anthropic', refuseTtl = false, clock: clk = null, windows = null, speedMs = 0, msPerNewToken = 0.05, outTokens = 20, report = null, headers: headerKind = null } = {}) {
  const seen = [];
  const now = () => (clk ? clk.now() : Date.now());
  const state = { mode: 'ok', violations: [], ownLatest: null, speedMs, msPerNewToken, outTokens, cacheLifeMs: null, windows: {} };
  const reportAs = report || (kind === 'gateway' ? 'none' : kind === 'kimi' ? 'compatible' : 'anthropic');
  const headersAs = headerKind || (kind === 'gateway' ? 'none' : kind === 'kimi' ? 'ratelimit' : 'anthropic');
  for (const [name, w] of Object.entries(windows || {})) state.windows[name] = { capacity: w.capacity, used: w.used || 0, resetsAt: w.resetsAt || now() + WINDOW_LENGTH[name] };
  const nodes = new Map();
  const totals = { requests: 0, served: 0, limited: 0, read: 0, written: 0, uncached: 0, newTokens: 0, output: 0, units: 0 };
  const log = [];
  const roll = () => {
    for (const [name, w] of Object.entries(state.windows)) if (now() >= w.resetsAt) { w.used = 0; while (w.resetsAt <= now()) w.resetsAt += WINDOW_LENGTH[name]; }
  };
  /** Percent left of the tightest window (100 with no windows), after a roll. */
  const room = (name) => {
    roll();
    const ws = name ? [state.windows[name]] : Object.values(state.windows);
    return ws.length ? Math.max(0, Math.min(...ws.map((w) => (100 * (w.capacity - w.used)) / w.capacity))) : 100;
  };
  const limitHeaders = (full) => {
    const ws = state.windows;
    if (headersAs === 'anthropic') {
      const out = {};
      for (const [name, p] of [['fiveHour', '5h'], ['week', '7d']]) {
        if (!ws[name]) continue;
        out[`anthropic-ratelimit-unified-${p}-utilization`] = String(Math.min(1, ws[name].used / ws[name].capacity));
        out[`anthropic-ratelimit-unified-${p}-reset`] = String(Math.floor(ws[name].resetsAt / 1000));
      }
      if (Object.keys(out).length) out['anthropic-ratelimit-unified-status'] = full ? 'rejected' : room() < 10 ? 'allowed_warning' : 'allowed';
      return out;
    }
    if (headersAs === 'ratelimit') {
      const w = ws.fiveHour || ws.week;
      if (!w) return {};
      return { 'x-ratelimit-limit-tokens': String(w.capacity), 'x-ratelimit-remaining-tokens': String(Math.max(0, Math.floor(w.capacity - w.used))), 'x-ratelimit-reset-tokens': String(Math.max(0, Math.ceil((w.resetsAt - now()) / 1000))) };
    }
    return {};
  };
  /** The cache: per account (this stand-in) and per model; a prefix of segments is read while each of its nodes is within its life. */
  const count = (json) => {
    const segs = segmentsOf(json);
    const tokens = segs.map(tokensOf);
    const raw = segs.map((s) => JSON.stringify(s));
    // The place of a mark is not part of what is cached: a segment is known by its content without its cache_control.
    const keys = segs.map((s) => JSON.stringify(s, (k, v) => (k === 'cache_control' ? undefined : v)));
    let last = -1;
    raw.forEach((r, i) => { if (r.includes('"cache_control"')) last = i; });
    const life = state.cacheLifeMs || (raw.some((r) => r.includes('"ttl":"1h"')) ? LIFE.long : LIFE.short);
    const t = now();
    let read = 0;
    let reading = true;
    let h = String(json.model);
    for (let i = 0; i <= last; i++) {
      h = crypto.createHash('sha1').update(h + '|' + keys[i]).digest('hex');
      const node = nodes.get(h);
      if (reading && node && t - node.at <= node.life) read += tokens[i]; else reading = false;
      nodes.set(h, { at: t, life });
    }
    const total = tokens.reduce((a, x) => a + x, 0);
    const cacheable = tokens.slice(0, last + 1).reduce((a, x) => a + x, 0);
    return { total, read, written: cacheable - read, uncached: total - cacheable };
  };
  const serve = (json, headers = {}) => {
    totals.requests++;
    const at = now();
    roll();
    const full = Object.entries(state.windows).find(([, w]) => w.used >= w.capacity);
    if (full) {
      totals.limited++;
      const secs = Math.max(1, Math.ceil((full[1].resetsAt - at) / 1000));
      const h = { ...limitHeaders(true), 'retry-after': String(secs) };
      log.push({ at, status: 429 });
      return { status: 429, headers: h, body: { type: 'error', error: { type: 'rate_limit_error', message: 'limit' } }, meta: { ms: 0 } };
    }
    const a = decide(json, headers);
    if (a.status !== 200) { log.push({ at, status: a.status }); return { ...a, meta: { ms: 0 } }; }
    const c = count(json);
    const newTokens = c.written + c.uncached;
    const units = c.written * COST.written + c.uncached * COST.uncached + c.read * COST.read + state.outTokens * COST.output;
    for (const w of Object.values(state.windows)) w.used += units;
    totals.served++; totals.read += c.read; totals.written += c.written; totals.uncached += c.uncached; totals.newTokens += newTokens; totals.output += state.outTokens; totals.units += units;
    const ms = state.speedMs + newTokens * state.msPerNewToken;
    const meta = { ...c, newTokens, units, ms, at };
    log.push({ at, status: 200, ...c, newTokens });
    const body = { ...a.body };
    if (reportAs === 'anthropic') body.usage = { input_tokens: c.uncached, cache_creation_input_tokens: c.written, cache_read_input_tokens: c.read, output_tokens: state.outTokens };
    else if (reportAs === 'compatible') body.usage = { input_tokens: newTokens, cache_read_input_tokens: c.read, output_tokens: state.outTokens };
    return { status: 200, headers: { ...(a.headers || {}), ...limitHeaders(false) }, body, meta };
  };
  const decide = (json, headers) => {
    if (state.mode === 'limit' || state.mode === 'limit-once') {
      if (state.mode === 'limit-once') state.mode = 'ok';
      const at = String(Math.floor(Date.now() / 1000) + 7200);
      return { status: 429, headers: { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-reset': at, 'retry-after': '7200' }, body: { type: 'error', error: { type: 'rate_limit_error', message: 'limit' } } };
    }
    const msgs = list(json.messages);
    const betas = String(headers['anthropic-beta'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (kind === 'anthropic') {
      for (const [i, m] of msgs.entries()) {
        for (const b of blocks(m)) {
          if (b.type === 'thinking' && !String(b.signature || '').startsWith('anth-')) return refuse(`messages.${i}.content.0: Invalid \`signature\` in \`thinking\` block`);
          if (b.type === 'redacted_thinking' && !String(b.data || '').startsWith('anth-')) return refuse(`messages.${i}.content.0: Invalid data in \`redacted_thinking\` block`);
        }
      }
      // `state.ownLatest = { index, thinking }`: the message at that place was made here; changing it is refused.
      const own = state.ownLatest;
      if (own && !blocks(msgs[own.index]).some((b) => b.type === 'thinking' && b.thinking === own.thinking)) {
        state.violations.push('the latest assistant message made here was changed');
        return refuse('messages.' + own.index + '.content: `thinking` or `redacted_thinking` blocks in the latest assistant message cannot be modified');
      }
    }
    if (kind === 'kimi') {
      for (const m of msgs) for (const b of blocks(m)) if (b.type === 'thinking' && 'signature' in b) return refuse('messages.1.content.0: Invalid `signature` in `thinking` block');
      if (json.thinking?.type === 'enabled') {
        const i = msgs.findIndex((m) => m.role === 'assistant' && blocks(m).some((b) => b.type === 'tool_use') && !blocks(m).some((b) => b.type === 'thinking'));
        if (i >= 0) return refuse(`thinking is enabled but reasoning_content is missing in assistant tool call message at index ${i}`);
      }
      const odd = betas.find((b) => !HAVE[b]);
      if (odd) return refuse(`Unsupported value for the anthropic-beta header: ${odd}`);
      if (refuseTtl && JSON.stringify(json).includes('"ttl"')) return refuse('system.0.cache_control.ttl: Extra inputs are not permitted');
    }
    if (kind === 'short' && JSON.stringify(json).length > maxChars) return refuse(`This model's maximum context length is ${Math.floor(maxChars / 3)} tokens. However, you requested ${Math.ceil(JSON.stringify(json).length / 3)} tokens`);
    return { status: 200, body: { id: `msg_${kind}_${seen.length}`, type: 'message', role: 'assistant', content: [{ type: 'text', text: `made by ${kind}` }], model: json.model, home } };
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = {};
      try { json = JSON.parse(raw); } catch { /* not JSON */ }
      const entry = { method: req.method, url: req.url, headers: req.headers, json, raw, at: Date.now() };
      seen.push(entry);
      const a = serve(json, req.headers);
      entry.status = a.status;
      if (state.speedMs > 0 && a.status === 200) await new Promise((r) => setTimeout(r, state.speedMs));
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers || {}) });
      res.end(JSON.stringify(a.body));
    });
  });
  return {
    kind, seen, state, server, totals, log, serve, room,
    /** Put a window at `pctLeft` percent room (its reset time stays). */
    setRoom: (name, pctLeft) => { const w = state.windows[name]; w.used = w.capacity * (1 - pctLeft / 100); },
    /** Empty a window until `resetsAt` (epoch ms): every request is refused until the clock passes it. */
    exhaust: (name, resetsAt) => { const w = state.windows[name]; w.used = w.capacity; if (resetsAt) w.resetsAt = resetsAt; },
    listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))),
    close: () => { server.close(); server.closeAllConnections(); },
    /** How many requests got a refusal (400), and how many were answered. */
    refused: () => seen.filter((e) => e.status === 400).length,
  };
}

/** A conversation as Claude Code sends it after a turn made under Anthropic: thinking blocks with signatures, a tool call, cache marks with a time, betas. */
export function conversation({ model = 'claude-opus-5-5', tail = 'go on' } = {}) {
  return {
    model,
    max_tokens: 64,
    stream: false,
    thinking: { type: 'enabled', budget_tokens: 2000 },
    system: [{ type: 'text', text: 'You are a coding helper.', cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [
      { role: 'user', content: 'fix the bug' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'plan', signature: 'anth-1' }, { type: 'redacted_thinking', data: 'anth-2' }, { type: 'tool_use', id: 't1', name: 'read', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'file' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'next', signature: 'anth-3' }, { type: 'tool_use', id: 't2', name: 'edit', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }, { type: 'text', text: tail }] },
    ],
  };
}

export const SID = '22222222-2222-4222-8222-222222222222';

/**
 * A router with its own folders, the stand-ins and the profiles of a test. `servers`: { name: standIn }; `profiles`:
 * { name: { kind: 'login' | 'token' | 'key' | server name, ... } }. A profile whose `to` is a server name is an address
 * with a key; `key` is an Anthropic key with no address (it goes to the Anthropic stand-in); `login` is the stored sign-in
 * and `token` another subscription. Returns { ask, close, ... }.
 */
export async function rig({ servers, profiles, order, label = 'mend' }) {
  const box = sandbox(label);
  const ports = {};
  for (const [n, s] of Object.entries(servers)) ports[n] = await s.listen();
  if (servers.anthropic) process.env.HOPRIG_ANTHROPIC_URL = `http://127.0.0.1:${ports.anthropic}`;
  const P = await import('../../src/profiles.mjs');
  const A = await import('../../src/autoswitch.mjs');
  const R = await import('../../src/router.mjs');
  for (const [name, spec] of Object.entries(profiles)) {
    if (spec === 'login') P.writeProfile(name, { label: 'Stored login' });
    else if (spec === 'token') P.writeProfile(name, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token' } });
    else if (spec === 'key') P.writeProfile(name, { env: { ANTHROPIC_API_KEY: 'made-up-api-key' } });
    else P.writeProfile(name, { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${ports[spec]}/`, ANTHROPIC_AUTH_TOKEN: 'made-up-token' } });
  }
  A.setAutoSwitch({ enabled: true, order, payPerUse: true });
  const lines = [];
  const key = 'k'.repeat(48);
  const router = R.createRouter({ key, log: (l) => lines.push(l), version: 'test' });
  const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
  const base = `http://127.0.0.1:${rPort}/${key}`;
  return {
    A, lines, ports,
    /** One request of Claude Code that runs as `as`; resolves { status, headers, json }. */
    async ask(body, { as = order[0], betas = 'claude-code-20250219', headers = {} } = {}) {
      const r = await fetch(`${base}/as/${as}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer made-up-login', 'anthropic-version': '2023-06-01', 'anthropic-beta': betas, 'x-claude-code-session-id': SID, ...headers },
        body: JSON.stringify(body),
      });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, headers: Object.fromEntries(r.headers), json, text };
    },
    close() {
      router.close(); router.closeAllConnections();
      for (const s of Object.values(servers)) s.close();
      box.cleanup();
    },
  };
}

// Test: a small client of Hoprig's own that connects to a connector once and asks for its tools, as a coding tool
// would at a chat's start (initialize, notifications/initialized, tools/list with its pages), then ends it.
//   a program   started directly (no shell), in the picked project or an empty temporary folder, with the
//               dashboard's environment WITHOUT Hoprig's own secrets (secretenv.mjs) plus the connector's own
//               variables; ended with everything it started (its process group)
//   an address  one POST per message (an answer as JSON or as an event stream), its own headers (its key) only
// 20 seconds and 1 MB at most. The answer: { state: works | signin | key | failed | untested, error, tools, tokens,
// names: [{ name, what }], note }. An error is one of a closed list of sentences; what the connector said is data:
// plain text, capped, a key-looking word masked.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { endTree } from '../cmdtree.mjs';
import { withoutSecrets } from '../secretenv.mjs';
import { resolveWindowsBin, windowsSpawnPlan } from '../winspawn.mjs';
import { escapesTwice } from './cmdlaunch.mjs';
import { estimateTokens } from './cost.mjs';
import { looksLikeKey } from './outside.mjs';

export const LIMIT_MS = 20_000;
export const MAX_BYTES = 1024 * 1024;
const PAGES = 20;
const PROTOCOL = '2025-06-18';
const INIT = { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'hoprig-test', version: '1' } };

/** The closed list of reasons a Test failed, in the page's words. */
export const REASON = Object.freeze({
  notFound: (cmd) => `the program was not found: ${cmd}`,
  ended: (line) => `the program ended at once${line ? `: ${line}` : ''}`,
  slow: 'no answer in 20 seconds',
  noAnswer: 'the address did not answer',
  refused: 'the address refused the key',
  notConnector: 'it answered, but not as a connector',
});
export const OLD_KIND = 'Hoprig cannot test this older kind of address itself; a chat\'s start shows its state.';

/** Text a connector sent, as data: one line, no control characters, every key-looking word masked, capped. */
export const plain = (v, n = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').split(' ').map((w) => (looksLikeKey(w) ? '•••' : w)).join(' ').trim().slice(0, n);

/** The dashboard's environment without any secret, and without Hoprig's and Claude Code's own variables: a Test
 * starts the program as Hoprig, not inside a chat (a chat's Claude Code hands a connector its whole environment). */
export function ownless(base = process.env) {
  const env = withoutSecrets(base);
  for (const k of Object.keys(env)) if (/^(HOPRIG_|CLAUDE_CODE_)/i.test(k)) delete env[k];
  return env;
}

const failed = (error) => ({ state: 'failed', error, tools: null, tokens: null, names: [], note: null });
/** The tools a connector listed → the answer of a Test that worked. */
function works(tools) {
  const list = tools.filter((t) => t && typeof t.name === 'string');
  return { state: 'works', error: null, tools: list.length, tokens: estimateTokens(list), names: list.slice(0, 200).map((t) => ({ name: plain(t.name, 80), what: plain(t.description || '', 300) })), note: null };
}

/** The conversation itself, over `send(msg) → Promise<answer>` and `tell(msg)` (a notification). */
async function talk(send, tell) {
  const init = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: INIT });
  if (!init || !init.result || typeof init.result !== 'object') return failed(REASON.notConnector);
  await tell({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const tools = [];
  let cursor;
  for (let page = 0; page < PAGES; page++) {
    const a = await send({ jsonrpc: '2.0', id: 2 + page, method: 'tools/list', params: cursor ? { cursor } : {} });
    if (!a || !a.result || !Array.isArray(a.result.tools)) return failed(REASON.notConnector);
    tools.push(...a.result.tools);
    cursor = typeof a.result.nextCursor === 'string' && a.result.nextCursor ? a.result.nextCursor : null;
    if (!cursor) break;
  }
  return works(tools);
}

/**
 * A program connector: started once, asked, ended with its children. `o`: { cwd, env, limitMs, spawnImpl, platform,
 * end }; `spawnImpl` and `end` (src/cmdtree.mjs endTree) are what a test hands in for the system's answers.
 */
export function testProgram(def, o = {}) {
  const limitMs = o.limitMs || LIMIT_MS;
  const platform = o.platform || process.platform;
  const base = o.env || process.env;
  const env = { ...ownless(base), ...(def.env || {}) };
  let tmp = null;
  let cwd = o.cwd;
  if (!cwd) cwd = tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-conn-'));
  let file = def.command;
  let args = def.args || [];
  let extra = {};
  if (platform === 'win32') {
    const found = resolveWindowsBin(file, env) || file;
    const plan = windowsSpawnPlan(found, args, env, escapesTwice(found)); // escaped as the chat's launcher does (cmdlaunch.mjs)
    [file, args, extra] = [plan.command, plan.args, plan.options];
  }
  return new Promise((resolve) => {
    let child;
    let over = false;
    let bytes = 0;
    let out = '';
    let lastLine = '';
    let errorLine = ''; // a line that names an error wins over what came after it
    let exitedAt = null; // when the program ended: what started after that is not of its tree (Windows)
    const waiting = new Map();
    const finish = (r) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      for (const w of waiting.values()) w(null);
      const running = child && child.pid && child.exitCode === null && child.signalCode === null;
      if (platform === 'win32') {
        // Windows removes no folder that a process still has as its own (EPERM), and it ends the tree only after the
        // process table is read: the folder goes, and the answer comes, once the tree has ended. A folder it still
        // refuses then stays in the temporary folder; the answer is not lost over it.
        // Its tree by parent and start (src/cmdtree.mjs): a process older than the program that names its pid (one
        // Windows handed on) is not of it.
        const ended = running ? (o.end || endTree)({ pid: child.pid, start: t0, alive: () => child.exitCode === null && child.signalCode === null, killRoot: (s) => child.kill(s), endedAt: () => exitedAt }, 'SIGKILL', { platform }).whole : Promise.resolve();
        ended.then(() => tmp && fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })).catch(() => {}).then(() => resolve(r));
        return;
      }
      if (running) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      resolve(r);
    };
    const timer = setTimeout(() => finish(failed(REASON.slow)), limitMs);
    const t0 = Date.now(); // what the program starts is younger than this
    try {
      child = (o.spawnImpl || spawn)(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: platform !== 'win32', windowsHide: true, ...extra });
    } catch (e) {
      finish(failed(e && e.code === 'ENOENT' ? REASON.notFound(def.command) : REASON.ended(plain(e && e.message))));
      return;
    }
    const count = (d) => {
      bytes += d.length;
      if (bytes > MAX_BYTES) finish(failed(REASON.notConnector));
    };
    child.on('error', (e) => finish(failed(e && e.code === 'ENOENT' ? REASON.notFound(def.command) : REASON.ended(plain(e && e.message)))));
    child.once('exit', () => (exitedAt = Date.now()));
    child.on('exit', () => setTimeout(() => finish(failed(REASON.ended(plain(errorLine || lastLine)))), 50));
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => {
      count(d);
      // The reason is its error line: Node ends a crash with its stack and its version ("Node.js v26.14.0").
      const lines = String(d).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^Node\.js v\d/.test(l) && !/^at\s/.test(l));
      const err = lines.filter((l) => /^([A-Z][A-Za-z]*)?Error\b/.test(l)).pop();
      if (err) errorLine = err;
      if (lines.length) lastLine = lines[lines.length - 1];
    });
    child.stdout.on('data', (d) => {
      count(d);
      out += String(d);
      for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
        const line = out.slice(0, i).trim();
        out = out.slice(i + 1);
        let msg = null;
        try {
          msg = JSON.parse(line);
        } catch {
          if (line) lastLine = line;
          continue;
        }
        if (msg && msg.jsonrpc === '2.0' && waiting.has(msg.id)) {
          const w = waiting.get(msg.id);
          waiting.delete(msg.id);
          w(msg);
        } else if (msg && msg.jsonrpc === '2.0' && msg.method === 'ping' && msg.id !== undefined) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} })}\n`);
      }
    });
    const write = (m) => {
      if (!over) child.stdin.write(`${JSON.stringify(m)}\n`);
    };
    const send = (m) => new Promise((r) => {
      waiting.set(m.id, r);
      write(m);
    });
    talk(send, async (m) => write(m)).then((r) => finish(r), () => finish(failed(REASON.notConnector)));
  });
}

/** An answer of an address: JSON, or the message of `id` in an event stream. */
function messageOf(text, type, id) {
  if (/text\/event-stream/i.test(type)) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      try {
        const m = JSON.parse(data);
        if (m && m.id === id) return m;
      } catch {
        /* not this block */
      }
    }
    return null;
  }
  try {
    const m = JSON.parse(text);
    return Array.isArray(m) ? m.find((x) => x && x.id === id) || null : m;
  } catch {
    return null;
  }
}

/** The body of an answer, at most MAX_BYTES (more: null). */
async function bodyOf(res) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_BYTES) {
      reader.cancel().catch(() => {});
      return null;
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts).toString('utf8');
}

/** Why an address said 401 or 403: its key refused, a sign-in it names, or a key it wants. */
function refusal(res, def) {
  const hasKey = Object.keys(def.headers || {}).length > 0;
  if (hasKey) return failed(REASON.refused);
  const how = String(res.headers.get('www-authenticate') || '');
  if (res.status === 401 && /bearer|resource_metadata/i.test(how)) return { state: 'signin', error: null, tools: null, tokens: null, names: [], note: null };
  return { state: 'key', error: null, tools: null, tokens: null, names: [], note: null };
}

class Stop extends Error {
  constructor(answer) {
    super('stop');
    this.answer = answer;
  }
}

/**
 * One conversation with an address connector: one POST per message, its own headers (its key) only, no redirect
 * followed, `limitMs` for all of it. `run(post)` gets `post(message) → answer | null` (a notification: null) and
 * returns the result; a refusal, a timeout or a broken answer ends it with `failed(…)`'s shape. `o`: { fetchImpl, limitMs }.
 */
async function withAddress(def, o, run) {
  const limitMs = o.limitMs || LIMIT_MS;
  const doFetch = o.fetchImpl || fetch;
  const ac = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    ac.abort();
  }, limitMs);
  let session = null;
  let version = null;
  const post = async (m) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(def.headers || {}) };
    if (session) headers['mcp-session-id'] = session;
    if (version) headers['mcp-protocol-version'] = version;
    let res;
    try {
      res = await doFetch(def.url, { method: 'POST', headers, body: JSON.stringify(m), signal: ac.signal, redirect: 'manual' });
    } catch {
      throw new Stop(failed(late ? REASON.slow : REASON.noAnswer));
    }
    if (res.status === 401 || res.status === 403) throw new Stop(refusal(res, def));
    if (m.id === undefined) return null;
    if (res.status < 200 || res.status >= 300) throw new Stop(failed(REASON.notConnector));
    const sid = res.headers.get('mcp-session-id');
    if (sid && !session) session = sid;
    let text;
    try {
      text = await bodyOf(res);
    } catch {
      throw new Stop(failed(late ? REASON.slow : REASON.noAnswer));
    }
    if (text === null) throw new Stop(failed(REASON.notConnector));
    const a = messageOf(text, String(res.headers.get('content-type') || ''), m.id);
    if (a && m.method === 'initialize' && a.result && typeof a.result.protocolVersion === 'string') version = a.result.protocolVersion;
    return a;
  };
  try {
    return await run(post);
  } catch (e) {
    return e instanceof Stop ? e.answer : failed(REASON.notConnector);
  } finally {
    clearTimeout(timer);
  }
}

/** An address connector: one POST per message. `o`: { fetchImpl, limitMs }. */
export async function testAddress(def, o = {}) {
  if (def.transport === 'sse') return { state: 'untested', error: null, tools: null, tokens: null, names: [], note: OLD_KIND };
  return withAddress(def, o, (post) => talk(post, post));
}

/**
 * Call one tool of an address connector, as Hoprig itself (the Hosting block reads a panel's list_projects): initialize,
 * then tools/call. → { state: 'works', result } (the tool's own result: data) or Test's answer of why not.
 */
export async function callTool(def, name, args = {}, o = {}) {
  if (!def || def.kind !== 'address' || def.transport === 'sse') return failed(REASON.notConnector);
  return withAddress(def, o, async (post) => {
    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: INIT });
    if (!init || !init.result || typeof init.result !== 'object') return failed(REASON.notConnector);
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const a = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
    if (!a || !a.result || typeof a.result !== 'object' || a.result.isError) return failed(REASON.notConnector);
    return { state: 'works', error: null, result: a.result };
  });
}

/** Test one definition (outside.mjs's or Hoprig's own list's): `o.cwd` the picked project. */
export function testConnector(def, o = {}) {
  if (!def || (def.kind !== 'program' && def.kind !== 'address')) return Promise.resolve(failed(REASON.notConnector));
  return def.kind === 'address' ? testAddress(def, o) : testProgram(def, o);
}

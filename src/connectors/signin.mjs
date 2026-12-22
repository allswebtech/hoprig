// Sign-in through a browser (D5): Hoprig starts Claude Code once with only that connector and no message (no provider
// request, no tokens), asks mcp_authenticate and shows the link; the person signs in on any device; the browser ends
// on an address that starts with http://localhost; he pastes it; Hoprig sends it with mcp_oauth_callback_url, then
// mcp_reconnect, and reads mcp_status. Claude Code keeps the sign-in in its own store (.credentials.json of its config
// folder), so every later process with the same definition is connected (K1 (5)). mcp_clear_auth signs out.
// One sign-in at a time per connector, five minutes at most. The pasted address is a secret: never logged, never kept.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { claudeDir, stateDir } from '../paths.mjs';
import { lastProviderIn } from '../defaultprovider.mjs';
import { readProfile } from '../profiles.mjs';
import { replaceFile } from '../replacefile.mjs';
import { resolveWindowsBin, windowsSpawnPlan } from '../winspawn.mjs';
import { runDir, serverOf } from './runfile.mjs';
import { updateDef } from './store.mjs';

export const SIGNIN_MS = 5 * 60_000;
/** Said with the Test of a connector signed in through Claude Code. */
export const SIGNED_NOTE = 'Signed in through Claude Code: Hoprig asked Claude Code, so its tools are known by name and their size is not.';
const ANSWER_MS = 20_000;
export const WORDS = Object.freeze({
  notEnd: 'that is not the address the sign-in ends on: it starts with http://localhost and holds code=.',
  late: 'the sign-in ran out of time. Start again.',
  none: 'there is no sign-in under way for this connector: press Sign in again.',
  noLink: 'the connector did not give a sign-in page',
  failed: 'the sign-in did not finish',
});
const AUTH_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const signinsFile = () => path.join(stateDir(), 'connectors', 'signins.json');

/**
 * The Claude Code folder a sign-in for `project` lives in: the folder of the provider the project's chats use when
 * it has one of its own (a profile with CLAUDE_CONFIG_DIR), else the dashboard's own. Claude Code keeps a sign-in in
 * the .credentials.json of that folder, so it is true only for chats that run with the same folder.
 */
export function folderOf(project) {
  try {
    const name = project ? lastProviderIn(project) : null;
    const p = name ? readProfile(name) : null;
    const own = p && p.env && typeof p.env.CLAUDE_CONFIG_DIR === 'string' && p.env.CLAUDE_CONFIG_DIR ? p.env.CLAUDE_CONFIG_DIR : null;
    return own || claudeDir();
  } catch {
    return claudeDir();
  }
}
const keyOf = (name, dir) => `${dir}\u0000${name}`;

/** The sign-ins made through Hoprig: { "<folder>\0<name>": { at } } (a key of an earlier version, a bare name, is the dashboard's folder). */
export function signins() {
  try {
    const v = JSON.parse(fs.readFileSync(signinsFile(), 'utf8'));
    if (!v || typeof v !== 'object') return {};
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.includes('\u0000') ? k : keyOf(k, claudeDir()), x]));
  } catch {
    return {};
  }
}
/** Whether connector `name` is signed in in Claude Code folder `dir` (null: the dashboard's own). */
export const isSignedIn = (name, dir = null) => !!signins()[keyOf(name, dir || claudeDir())];
/** The folders connector `name` is signed in in. */
const foldersOf = (name) => Object.keys(signins()).filter((k) => k.endsWith(`\u0000${name}`)).map((k) => k.slice(0, k.lastIndexOf('\u0000')));
function markSignedIn(name, on, now = Date.now(), dir = null) {
  const s = signins();
  const k = keyOf(name, dir || claudeDir());
  if (on) s[k] = { at: now };
  else delete s[k];
  fs.mkdirSync(path.dirname(signinsFile()), { recursive: true, mode: 0o700 });
  const tmp = `${signinsFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(s)}\n`, { mode: 0o600 });
  replaceFile(tmp, signinsFile());
}

/** Whether `text` is the address a sign-in ends on: http://localhost (or 127.0.0.1) with code= or error=. */
export function isEndAddress(text) {
  try {
    const u = new URL(String(text).trim());
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.searchParams.has('code') || u.searchParams.has('error'));
  } catch {
    return false;
  }
}

/** How to start the coding tool, as the chats do: on Windows a .cmd or .bat (npm's claude.cmd) through cmd.exe. */
export function toolPlan(bin, args, { platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32') {
    const found = resolveWindowsBin(bin, env) || bin;
    return windowsSpawnPlan(found, args, env);
  }
  return { command: bin, args, options: {} };
}

/** One Claude Code process with only connector `d`, no message: control requests in, their answers out. */
function toolProcess(d, o, dir = null) {
  // A file of this process's own: one that is still ending must not take the next one's file with it.
  const file = path.join(runDir(), `s-${d.name}-${crypto.randomBytes(4).toString('hex')}.json`);
  const cwd = o.cwd || stateDir();
  const server = serverOf(d, { cwd }); // found in the folder this Claude Code starts in, as it finds it
  if (!server) throw fail(409, 'type its key first');
  fs.mkdirSync(runDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify({ mcpServers: { [d.name]: server } })}\n`, { mode: 0o600 });
  const env = { ...(o.env || process.env), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
  for (const k of AUTH_VARS) delete env[k]; // no provider: nothing is ever asked of one
  if (dir) env.CLAUDE_CONFIG_DIR = dir; // the folder the sign-in is kept in (folderOf)
  const own = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--mcp-config', file];
  const plan = o.command ? { command: o.command.command, args: [...(o.command.args || []), ...own], options: {} } : toolPlan(o.claudeBin || 'claude', own, { env });
  const p = spawn(plan.command, plan.args, { ...plan.options, cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const waiting = new Map();
  let buf = '';
  let n = 0;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    fs.rmSync(file, { force: true });
    for (const [, w] of waiting) w({ subtype: 'error', error: 'the coding tool ended' });
    waiting.clear();
  };
  p.on('error', end);
  p.stdin.on('error', () => {}); // a tool that is missing or ends at once: its end says why (claude.mjs guards the same write)
  p.on('close', end);
  p.stdout.on('data', (c) => {
    buf += c;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      const id = m && m.type === 'control_response' && m.response ? m.response.request_id : null;
      if (id && waiting.has(id)) {
        waiting.get(id)(m.response);
        waiting.delete(id);
      }
    }
  });
  const control = (request, ms = ANSWER_MS) => new Promise((resolve) => {
    if (ended) return resolve({ subtype: 'error', error: 'the coding tool ended' });
    const id = `cn-${++n}`;
    const t = setTimeout(() => {
      waiting.delete(id);
      resolve({ subtype: 'error', error: 'no answer' });
    }, ms);
    waiting.set(id, (r) => {
      clearTimeout(t);
      resolve(r);
    });
    p.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`);
  });
  const stop = () => {
    try {
      p.stdin.end();
    } catch {
      /* gone */
    }
    const k = setTimeout(() => p.kill('SIGKILL'), 5000);
    k.unref?.();
    p.once('close', () => clearTimeout(k));
    if (!ended) p.kill('SIGTERM');
  };
  return { control, stop, ended: () => ended };
}

/** mcp_status, asked again until the connector is no longer pending (K1 (6)): its status, or null. */
async function statusOf(t, name, ms = 15_000) {
  const until = Date.now() + ms;
  for (;;) {
    const a = await t.control({ subtype: 'mcp_status' });
    const s = ((a.response || {}).mcpServers || []).find((x) => x.name === name);
    if ((s && s.status !== 'pending') || Date.now() > until) return s ? s.status : null;
    await new Promise((r) => setTimeout(r, 400));
  }
}

/**
 * The sign-ins under way, one per connector. `o`: { claudeBin, command (tests), env, cwd, now }.
 * start(d) → { link, host } · finish(d, address) → { state } · out(d) → { ok }.
 */
export function signinDoor(o = {}) {
  const now = o.now || (() => Date.now());
  const running = new Map(); // name → { tool, at, timer }
  const drop = (name) => {
    const r = running.get(name);
    if (!r) return;
    running.delete(name);
    clearTimeout(r.timer);
    r.tool.stop();
  };
  return {
    async start(d, project = null) {
      drop(d.name); // a sign-in started again replaces the one before
      const dir = (o.folderOf || folderOf)(project);
      const tool = toolProcess(d, o, dir);
      const r = { tool, dir, at: now(), timer: setTimeout(() => drop(d.name), o.signinMs || SIGNIN_MS) };
      r.timer.unref?.();
      running.set(d.name, r);
      await tool.control({ subtype: 'initialize', hooks: {} });
      const a = await tool.control({ subtype: 'mcp_authenticate', serverName: d.name });
      const link = a.subtype === 'success' && a.response && typeof a.response.authUrl === 'string' ? a.response.authUrl : null;
      if (!link || !/^https?:\/\//.test(link)) {
        drop(d.name);
        throw fail(502, a.subtype === 'success' ? WORDS.noLink : `${WORDS.failed}: ${String(a.error || '').slice(0, 200)}`);
      }
      return { link, host: new URL(link).host };
    },
    async finish(d, address) {
      const r = running.get(d.name);
      if (!r) throw fail(409, WORDS.none);
      if (now() - r.at > (o.signinMs || SIGNIN_MS) || r.tool.ended()) {
        drop(d.name);
        throw fail(410, WORDS.late);
      }
      if (!isEndAddress(address)) throw fail(400, WORDS.notEnd);
      const a = await r.tool.control({ subtype: 'mcp_oauth_callback_url', serverName: d.name, callbackUrl: String(address).trim() });
      if (a.subtype !== 'success') {
        drop(d.name);
        throw fail(502, WORDS.failed);
      }
      await r.tool.control({ subtype: 'mcp_reconnect', serverName: d.name });
      const state = await statusOf(r.tool, d.name);
      drop(d.name);
      if (state !== 'connected') throw fail(502, WORDS.failed);
      markSignedIn(d.name, true, now(), r.dir);
      // It asked for a sign-in, so it is one: its sheet says so and offers Sign out from now on.
      if (!d.signin) updateDef(d.name, { signin: true });
      return { state: 'works' };
    },
    async out(d, project = null, given = null) {
      drop(d.name);
      const dir = given || (o.folderOf || folderOf)(project);
      const tool = toolProcess(d, o, dir);
      try {
        await tool.control({ subtype: 'initialize', hooks: {} });
        const a = await tool.control({ subtype: 'mcp_clear_auth', serverName: d.name });
        if (a.subtype !== 'success') throw fail(502, `the sign-out did not finish: ${String(a.error || '').slice(0, 200)}`);
      } finally {
        tool.stop();
      }
      markSignedIn(d.name, false, Date.now(), dir);
      return { ok: true };
    },
    /**
     * Test of one signed in through Claude Code: its sign-in is in Claude Code's own store, which Hoprig's own client
     * cannot use, so a Claude Code process with only that connector and no message is asked (mcp_status). Its tools
     * come by name only, so their size is not known. → the Test's answer.
     */
    async check(d, project = null) {
      if (running.has(d.name)) return { state: 'untested', error: null, tools: null, tokens: null, names: [], note: 'A sign-in is under way: finish it first.' };
      const dir = (o.folderOf || folderOf)(project);
      const tool = toolProcess(d, o, dir);
      let s = null;
      try {
        await tool.control({ subtype: 'initialize', hooks: {} });
        const until = Date.now() + 15_000;
        for (;;) {
          const a = await tool.control({ subtype: 'mcp_status' });
          s = ((a.response || {}).mcpServers || []).find((x) => x.name === d.name) || null;
          if ((s && s.status !== 'pending') || Date.now() > until || tool.ended()) break;
          await new Promise((r) => setTimeout(r, 400));
        }
      } finally {
        tool.stop();
      }
      if (s && s.status === 'connected') {
        const names = (Array.isArray(s.tools) ? s.tools : []).filter((t) => t && typeof t.name === 'string').slice(0, 200).map((t) => ({ name: t.name.slice(0, 80), what: null }));
        return { state: 'works', error: null, tools: names.length, tokens: null, names, note: SIGNED_NOTE };
      }
      if (s && s.status === 'needs-auth') {
        markSignedIn(d.name, false, Date.now(), dir);
        return { state: 'signin', error: null, tools: null, tokens: null, names: [], note: null };
      }
      return { state: 'failed', error: s && s.error ? String(s.error).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 300) : 'no answer in 20 seconds', tools: null, tokens: null, names: [], note: SIGNED_NOTE };
    },
    /** Remove of a connector: Hoprig forgets its sign-in (a sign-out when it was signed in). */
    forget(d) {
      drop(d.name);
      // Signed out in every folder it was signed in in.
      return Promise.all(foldersOf(d.name).map((dir) => this.out(d, null, dir).catch(() => markSignedIn(d.name, false, Date.now(), dir))));
    },
    under: (name) => running.has(name),
    close() {
      for (const name of [...running.keys()]) drop(name);
    },
  };
}

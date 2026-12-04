// TIA-3, TIA-20, TIA-7: her provider refuses or cannot be reached, and her reply can be stopped.
// - A refused sign-in (401 or 403) is not retried for minutes: her turn ends at the second refusal, in plain words.
// - An unreachable provider is retried by Claude Code; each try is told to the page as a line ("trying again, 1 of 10").
// - The coding tool's own error text comes once, under Details, never as her answer too.
// - His Stop ends the reply she is writing (the chat route, { conversation, stop: true }).
// The coding tool is a stand-in here (a small script or a made-up child): nothing reaches a provider.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { Engine, parseEvents } from '../../src/assistant/engine.mjs';
import * as feature from '../../src/assistant/feature.mjs';
import { sandbox } from '../server/helpers.mjs';

const retry = (attempt, status, error) => JSON.stringify({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 500, error_status: status, error, session_id: 's1' });
const RAW = 'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)';

// A made-up child: `lines` are written after his message comes; it never ends by itself unless a result is among them.
function fakeSpawn(record, lines) {
  return () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {
      child.killed = true;
      setImmediate(() => child.emit('exit', null));
    };
    record.push(child);
    child.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }) + '\n');
    child.stdin.on('data', () => {
      for (const l of lines) child.stdout.write(l + '\n');
    });
    return child;
  };
}
const engine = (dir, record, lines) => new Engine({ profile: 'keyk', systemPrompt: 'P', url: 'http://127.0.0.1:1', tokenFile: '/s/token', conversation: 'c1', dir, spawnImpl: fakeSpawn(record, lines), resolveEnv: async () => ({}), command: { command: 'fake-claude', args: [] } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hop-trouble-'));

test('TIA-20: a refused sign-in ends her turn at the second refusal, not after minutes of retries', async () => {
  const dir = tmp();
  try {
    const record = [];
    const e = engine(dir, record, [retry(1, 401, 'authentication_failed'), retry(2, 401, 'authentication_failed')]);
    const t0 = Date.now();
    const { done } = await e.send('hello', { timeoutMs: 5000 });
    assert.ok(Date.now() - t0 < 3000, 'it waited for the timeout');
    assert.equal(done.ok, false);
    assert.equal(done.subtype, 'refused');
    assert.equal(done.status, 401);
    assert.equal(record[0].killed, true, 'the coding tool still runs');
    e.cleanup();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TIA-3: a try to reach the provider is an event of its own, and the tool error text is marked as not hers', () => {
  assert.deepEqual(parseEvents(retry(3, null, 'unknown')), [{ kind: 'retry', attempt: 3, max: 10, status: null, error: 'unknown' }]);
  const synthetic = JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: RAW }] } });
  assert.deepEqual(parseEvents(synthetic), [{ kind: 'text', text: RAW, synthetic: true }]);
  const hers = JSON.stringify({ type: 'assistant', message: { model: 'claude-x', role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] } });
  assert.deepEqual(parseEvents(hers), [{ kind: 'text', text: 'Hello.' }]);
});

test('TIA-3, TIA-20: the words for a provider that refuses or cannot be reached, with the raw text kept apart', () => {
  assert.equal(typeof feature.troubleOf, 'function', 'no plain words for a provider in trouble');
  assert.equal(typeof feature.retryLine, 'function', 'no line while the provider is tried again');
  assert.equal(feature.retryLine('Plan A', 1, 10), 'Cannot reach Plan A, trying again (1 of 10)');
  const refused = feature.troubleOf({ subtype: 'refused', status: 401, text: 'Failed to authenticate. API Error: 401 nope' }, [], 'Key K');
  assert.deepEqual(refused, { code: 'refused', error: 'Key K refused Tia\'s request: its key or sign-in is not accepted', detail: 'Failed to authenticate. API Error: 401 nope' });
  const far = feature.troubleOf({ subtype: 'success', text: RAW }, [{ status: null }, { status: null }], 'Plan A');
  assert.deepEqual(far, { code: 'unreachable', error: 'Plan A could not be reached (tried 2 times)', detail: RAW });
  // An error of another kind keeps its own text: nothing to say better.
  assert.equal(feature.troubleOf({ subtype: 'error_max_turns', text: 'too many turns' }, [], 'Plan A'), null);
});

function request(base, method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...headers } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(t); } catch { return null; } })() }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// A stand-in coding tool: its first line of stdin decides what it does (a refusal, a far provider, or no answer at all).
const STANDIN = `import readline from 'node:readline';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
out({ type: 'system', subtype: 'init', session_id: 's1' });
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const t = JSON.parse(l).message.content[0].text;
  const r = (a, s, e) => out({ type: 'system', subtype: 'api_retry', attempt: a, max_retries: 10, retry_delay_ms: 500, error_status: s, error: e, session_id: 's1' });
  if (/refuse/.test(t)) { r(1, 401, 'authentication_failed'); r(2, 401, 'authentication_failed'); }
  else if (/far/.test(t)) {
    r(1, null, 'unknown'); r(2, null, 'unknown');
    out({ type: 'assistant', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: ${JSON.stringify(RAW)} }] } });
    out({ type: 'result', subtype: 'success', is_error: true, result: ${JSON.stringify(RAW)}, session_id: 's1', total_cost_usd: 0 });
  }
});
setInterval(() => {}, 1 << 30);
`;

test('TIA-3, TIA-20, TIA-7: her chat says a refusal at once, each try to reach the provider, and his Stop ends her reply', { timeout: 60_000, skip: process.platform === 'win32' && 'the stand-in is POSIX' }, async (t) => {
  const box = sandbox('tia-trouble');
  const engineFile = path.join(box.root, 'engine.mjs');
  fs.writeFileSync(engineFile, STANDIN);
  const { saveConfig, loadConfig } = await import('../../src/config.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  saveConfig({ ...loadConfig(), usage: false, server: { backend: 'pty', roots: [box.home], passwordHash: await hashPassword('pw-for-tests') }, assistant: { enabled: true, accounts: ['one'], runsOn: 'one' } });
  writeProfile('one', { label: 'Plan one', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up' } });
  const { createServer } = await import('../../src/server/server.mjs');
  const app = createServer({ watch: false, dashboardFile: false, assistant: { engine: { command: { command: process.execPath, args: [engineFile] }, resolveEnv: async () => ({ ...process.env }) } } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  app.features.find((f) => f.name === 'assistant').setAddress(base);
  t.after(async () => {
    await app.close();
    box.cleanup();
  });
  const Cookie = (await new Promise((resolve, reject) => {
    const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => { res.resume(); resolve(res.headers['set-cookie'][0].split(';')[0]); });
    req.on('error', reject);
    req.end(JSON.stringify({ password: 'pw-for-tests' }));
  }));
  const say = async (text, conversation) => (await request(base, 'POST', '/api/assistant/chat', { body: { text, ...(conversation ? { conversation } : {}) }, headers: { Cookie } })).json.conversation;
  const events = async (id) => (await request(base, 'GET', `/api/assistant/chat/${id}?from=0`, { headers: { Cookie } })).json;
  const until = async (what, fn, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      const v = await fn();
      if (v) return v;
    }
    throw new Error(`no ${what}`);
  };

  // A refusal: one plain line within seconds, the raw text apart.
  const a = await say('please refuse');
  const done = await until('end of the refused turn', async () => (await events(a)).events.find((e) => e.kind === 'done'));
  assert.deepEqual([done.ok, done.code, done.error], [false, 'refused', 'Plan one refused Tia\'s request: its key or sign-in is not accepted']);
  assert.match(done.detail, /401|authenticat/i);

  // A far provider: each try is a line; the tool's error text is not her answer, and the end names the provider.
  const b = await say('the far one', a);
  const ended = await until('end of the far turn', async () => (await events(a)).events.filter((e) => e.kind === 'done')[1]);
  const all = (await events(a)).events;
  assert.deepEqual(all.filter((e) => e.kind === 'retry').map((e) => e.text), ['Cannot reach Plan one, trying again (1 of 10)', 'Cannot reach Plan one, trying again (2 of 10)']);
  assert.equal(all.some((e) => e.kind === 'text' && /ECONNREFUSED/.test(e.text)), false, 'the tool error came as her answer too');
  assert.deepEqual([ended.code, ended.error], ['unreachable', 'Plan one could not be reached (tried 2 times)']);
  assert.doesNotMatch(ended.error, /ECONNREFUSED/);
  assert.equal(b, a);

  // His Stop: the reply she writes ends at once; a Stop while she writes nothing is told so.
  await say('no answer at all', a);
  await until('her busy turn', async () => (await events(a)).busy);
  const stop = await request(base, 'POST', '/api/assistant/chat', { body: { conversation: a, stop: true }, headers: { Cookie } });
  assert.equal(stop.status, 200, JSON.stringify(stop.json));
  const stopped = await until('end of the stopped turn', async () => (await events(a)).events.filter((e) => e.kind === 'done')[2], 3000);
  assert.deepEqual([stopped.ok, stopped.code], [false, 'stopped']);
  assert.equal((await events(a)).busy, false);
  const again = await request(base, 'POST', '/api/assistant/chat', { body: { conversation: a, stop: true }, headers: { Cookie } });
  assert.equal(again.status, 409);
  assert.match(again.json.error, /not writing an answer now/);
});

test('TIA-20, TIA-7: the end of a process a refusal or a Stop ended does not end the next turn', async () => {
  const dir = tmp();
  try {
    let n = 0;
    const spawnImpl = () => {
      const child = new EventEmitter();
      const first = ++n === 1;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      // The old process ends late, while the next turn already runs.
      child.kill = () => setTimeout(() => child.emit('exit', null), 60);
      child.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }) + '\n');
      child.stdin.on('data', () => {
        if (first) for (const a of [1, 2]) child.stdout.write(retry(a, 401, 'authentication_failed') + '\n');
        else setTimeout(() => child.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'second', session_id: 's1', total_cost_usd: 0 }) + '\n'), 150);
      });
      return child;
    };
    const e = new Engine({ profile: 'keyk', systemPrompt: 'P', url: 'http://127.0.0.1:1', tokenFile: '/s/token', conversation: 'c1', dir, spawnImpl, resolveEnv: async () => ({}), command: { command: 'fake-claude', args: [] } });
    assert.equal((await e.send('one', { timeoutMs: 5000 })).done.subtype, 'refused');
    const { done } = await e.send('two', { timeoutMs: 5000 });
    assert.deepEqual([done.ok, done.text], [true, 'second'], JSON.stringify(done));
    e.cleanup();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LBL-9: Stop pressed while her provider is tried again ends as stopped by you, not as could not be reached', () => {
  const d = { ok: false, subtype: 'stopped', text: 'stopped by the owner' };
  assert.equal(feature.troubleOf(d, [{ status: null }, { status: null }], 'Key K'), null, 'his Stop is the end, not the retries');
  assert.deepEqual(feature.troubleOf({ ok: false, subtype: 'success', text: RAW }, [{ status: null }], 'Key K').code, 'unreachable', 'retries with no Stop: still unreachable');
});

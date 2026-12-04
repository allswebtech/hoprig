#!/usr/bin/env node
// What the router adds to a request of a chat's lead pinned on a named provider (/via/<route id>/as/a, router/via.mjs):
// a stand-in provider on a port of the run's own that reads the whole body and answers a short stream, asked once
// straight and once through a router of the run's own (createRouter, its own port and key), with a body of each size.
// It prints, per size, the median time of `--runs` requests each way, the time the router adds, and the most memory
// the process held above its start during a request each way (the router's copies are the difference). Every folder
// Hoprig reads is the run's own (temporary). Run by hand through the limiter, never as a test:
//   node --expose-gc tools/router-cost-run.mjs [--sizes 50k,500k,2m,5m] [--runs 20] [--agent]
// --agent sends the requests with a helper's agent id (a helper's request, which needs its model name read).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const unit = { k: 1000, m: 1000 * 1000 };
const SIZES = opt('sizes', '50k,500k,2m,5m').split(',').map((s) => Math.round(parseFloat(s) * (unit[s.slice(-1).toLowerCase()] || 1)));
const RUNS = Number(opt('runs', '20'));
const AGENT = argv.includes('--agent');

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'router-cost-')));
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'HOPRIG_RUN_FILE', 'HOPRIG_TERM_ID']) delete process.env[k];
const dirs = Object.fromEntries(['config', 'state', 'profiles', 'claude', 'home', 'work'].map((n) => [n, path.join(top, n)]));
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
Object.assign(process.env, {
  HOPRIG_CONFIG_DIR: dirs.config, HOPRIG_STATE_DIR: dirs.state, HOPRIG_PROFILES_DIR: dirs.profiles, HOPRIG_WORKSPACE_DIR: dirs.work,
  CLAUDE_CONFIG_DIR: dirs.claude, HOME: dirs.home, HOPRIG_ANTHROPIC_URL: 'http://127.0.0.1:9',
});
const { writeProfile } = await import('../src/profiles.mjs');
const { createRouter } = await import('../src/router.mjs');

// The stand-in: reads the whole body (as a provider does), then a short stream.
const ANSWER = 'event: message_start\ndata: {"type":"message_start"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n';
let got = 0;
const standin = http.createServer((req, res) => {
  let n = 0;
  req.on('data', (c) => { n += c.length; });
  req.on('end', () => {
    got = n;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(ANSWER);
  });
});
await new Promise((r) => standin.listen(0, '127.0.0.1', r));
const sUrl = `http://127.0.0.1:${standin.address().port}`;
const fake = (n) => ['cost', 'run', n, 'key', '0123456789'].join('-');
writeProfile('a', { label: 'Lead', env: { ANTHROPIC_BASE_URL: sUrl, ANTHROPIC_API_KEY: fake('a') } });
writeProfile('b', { label: 'Helpers', env: { ANTHROPIC_BASE_URL: sUrl, ANTHROPIC_API_KEY: fake('b') } });
const id = crypto.randomBytes(16).toString('hex');
fs.mkdirSync(path.join(dirs.state, 'routes'), { recursive: true });
fs.writeFileSync(path.join(dirs.state, 'routes', `${id}.json`), JSON.stringify({ v: 1, chat: 'c1', lead: 'a', pinned: true, helpers: { provider: 'b', models: { 'helper-model': 'coder' } }, fall: [] }));

const rKey = crypto.randomBytes(24).toString('hex');
const router = createRouter({ key: rKey, version: 'cost' });
await new Promise((r) => router.listen(0, '127.0.0.1', r));
const viaUrl = `http://127.0.0.1:${router.address().port}/${rKey}/via/${id}/as/a`;

/** A conversation's body of about `size` bytes: many turns of text, as a long chat sends. */
function bodyOf(size) {
  const messages = [];
  let len = 200;
  for (let i = 0; len < size; i++) {
    const text = `${'word '.repeat(400)}${i}`;
    messages.push({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text }] });
    len += text.length + 60;
  }
  return Buffer.from(JSON.stringify({ model: 'claude-sonnet-5-5', stream: true, max_tokens: 100, messages }));
}

const held = () => { const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
/** One request; resolves { ms, peak } (peak: the most memory above `base` seen while it ran, sampled every ms). */
function one(base, body, sid) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + '/v1/messages');
    const headers = { 'content-type': 'application/json', 'content-length': String(body.length), 'x-api-key': fake('a'), 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': sid, ...(AGENT ? { 'x-claude-code-agent-id': 'a1b2c3d4e5f6a7b8c' } : {}) };
    globalThis.gc?.();
    const start0 = held();
    let peak = 0;
    const tick = setInterval(() => { peak = Math.max(peak, held() - start0); }, 1);
    const t0 = process.hrtime.bigint();
    const q = http.request(u, { method: 'POST', headers, agent: false }, (res) => {
      res.resume();
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        peak = Math.max(peak, held() - start0);
        clearInterval(tick);
        if (res.statusCode !== 200) return reject(new Error(`answered ${res.statusCode}`));
        if (got !== body.length) return reject(new Error(`the stand-in got ${got} of ${body.length} bytes`));
        resolve({ ms, peak });
      });
    });
    q.on('error', (e) => { clearInterval(tick); reject(e); });
    q.end(body);
  });
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const mb = (n) => (n / 1e6).toFixed(1);

console.log(`router cost of a pinned lead request${AGENT ? ' (with a helper\'s agent id)' : ''}: median of ${RUNS}, Node ${process.versions.node}${globalThis.gc ? '' : ' (no --expose-gc: memory is rough)'}`);
console.log('size     | straight ms | via router ms | added ms | memory straight MB | via MB | added MB');
const sid = crypto.randomUUID();
try {
  for (const size of SIZES) {
    const body = bodyOf(size);
    for (let i = 0; i < 3; i++) { await one(sUrl, body, sid); await one(viaUrl, body, sid); } // warm both ways
    const s = [];
    const v = [];
    for (let i = 0; i < RUNS; i++) { s.push(await one(sUrl, body, sid)); v.push(await one(viaUrl, body, sid)); }
    const sm = median(s.map((x) => x.ms));
    const vm = median(v.map((x) => x.ms));
    const sp = median(s.map((x) => x.peak));
    const vp = median(v.map((x) => x.peak));
    console.log(`${(mb(body.length) + ' MB').padEnd(8)} | ${sm.toFixed(2).padStart(11)} | ${vm.toFixed(2).padStart(13)} | ${(vm - sm).toFixed(2).padStart(8)} | ${mb(sp).padStart(18)} | ${mb(vp).padStart(6)} | ${mb(vp - sp).padStart(8)}`);
  }
} finally {
  router.close();
  router.closeAllConnections?.();
  standin.close();
  standin.closeAllConnections?.();
  fs.rmSync(top, { recursive: true, force: true });
}

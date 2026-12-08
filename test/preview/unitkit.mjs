// What the unit tests share (unit-*.test.mjs): a real tmux backend of the test's own, the runner on it, a project with
// the stand-in dev server (test/standin/devserver.mjs) under code/, and a stand-in for cloudflared's quick tunnel: a
// relay on a port of the test's own that passes every connection on to the unit's listener, as the real tunnel does
// (the Host is the tunnel's own name). `late` (ms): the relay answers only after that, as a name just made does.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { PROBE_HEADER } from '../../src/preview/proxy.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TmuxBackend } from '../../src/server/backends/tmux.mjs';
import { tmuxUsable } from '../../src/server/backends/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEVSERVER = path.join(HERE, '..', 'standin', 'devserver.mjs');
export const SEED = path.join(HERE, '..', 'standin', 'seed.mjs');
export const NODE = process.execPath;
export const skip = (!tmuxUsable() || process.platform === 'win32') && 'no tmux 3.2 or newer here (or Windows)';

// The backends the tests made (backendOf): a wait that times out says what their terminals show.
const backends = [];
const tryText = async (fn) => { try { return await fn(); } catch (e) { return `(cannot say: ${String(e && e.message).split('\n')[0]})`; } };
const label = (d) => String(d).split(path.sep).slice(-3).join('/'); // shop/code/shop-web: two units of one name differ
const run = (bin, args) => String(execFileSync(bin, args, { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));

/** What a wait saw when it timed out: `look` { units, dirs } adds each unit's view (src/preview/unit.mjs). */
export async function seen(look = {}) {
  const out = [];
  const { units, dirs = [] } = look;
  for (const d of dirs) {
    const v = await tryText(() => units.view(d));
    out.push(`unit ${label(d)}: ${typeof v === 'string' ? v : JSON.stringify({ state: v.state, phase: v.phase, reason: v.reason ?? null, address: v.address ?? null, needs: v.needs, busy: v.busy })}`);
    if (typeof v !== 'string') out.push(...(v.tail || []).slice(-30).map((l) => `  | ${l}`));
  }
  const { store } = await import('../../src/preview/store.mjs');
  const { listeners, processFacts } = await import('../../src/preview/port.mjs');
  const recs = await tryText(() => store.records());
  if (typeof recs === 'string') out.push(`records: ${recs}`);
  else for (const r of recs) out.push(`record ${label(r.dir)}: ${JSON.stringify({ state: r.state, port: r.port, pgid: r.pgid, proc: r.proc, phase: r.phase, why: r.why, readPort: r.readPort })}`);
  const held = await tryText(() => listeners());
  if (typeof held === 'string') out.push(`listeners: ${held}`);
  else {
    const ports = new Set(typeof recs === 'string' ? [] : recs.map((r) => r.port));
    const groups = new Set(typeof recs === 'string' ? [] : recs.map((r) => r.pgid).filter(Boolean));
    out.push(`listeners (port.mjs): ${held.length} programs`);
    for (const l of held) {
      const f = await processFacts(l.pid).catch(() => null);
      if (ports.has(l.port) || (f && groups.has(f.pgid))) out.push(`  port ${l.port} pid ${l.pid} pgid ${f ? f.pgid : '?'}`);
    }
  }
  out.push('ss -ltnp:', ...(await tryText(() => run('ss', ['-H', '-ltnp']))).split('\n').filter(Boolean).map((l) => `  ${l}`));
  for (const b of backends) {
    const list = await tryText(() => b.list());
    if (typeof list === 'string') { out.push(`tmux: ${list}`); continue; }
    for (const t of list) {
      out.push(`pane ${t.session} (${t.command}, pid ${t.pid}${t.dead ? ', dead' : ''}):`);
      out.push(...String(await tryText(() => b.capture(t.id, 40))).split('\n').filter((l) => l.trim()).slice(-40).map((l) => `  | ${l}`));
    }
  }
  out.push(`tmux -V: ${(await tryText(() => run('tmux', ['-V']))).trim()}; CPUs: ${os.cpus().length}; node ${process.version}`);
  out.push(`env names: ${Object.keys(process.env).filter((k) => /^(CI|GITHUB|RUNNER|npm_|NODE)/.test(k)).sort().join(' ')}`);
  return out.join('\n');
}

export const until = async (fn, ms = 60_000, step = 100, look = undefined) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms; it saw:\n${await seen(look).catch((e) => `(the look failed: ${e.message})`)}`);
    await new Promise((r) => setTimeout(r, step));
  }
};

/** A project `shop` with code/shop-web: the stand-in app, its .env naming a loopback address and a real database. */
export function shopWeb(box, name = 'shop') {
  const dir = path.join(box.workspace, name, 'code', 'shop-web');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.env'), 'SITE_URL=http://localhost:3000\nDATABASE_URL=file:./real.json\n');
  fs.writeFileSync(path.join(dir, 'real.json'), `${JSON.stringify([{ name: 'REAL' }])}\n`);
  fs.writeFileSync(path.join(dir, 'page.txt'), 'first text\n');
  return fs.realpathSync(dir);
}
/** His recipe for the stand-in: its start, and the settings that get its address. */
export const recipe = (keys = ['SITE_URL']) => ({ run: [NODE, DEVSERVER, '.', '--port', '{port}'], addressEnv: keys });

/** A data plan of none: the unit tests that are not about demo data (the stand-in's .env names a database). */
export const noData = () => ({ kind: 'none', env: {}, steps: [], say: 'DATA_NONE' });

/** A backend of the test's own, and its end. */
export const backendOf = (tag) => {
  const b = new TmuxBackend({ socket: `hoprig-${tag}-${process.pid}` });
  backends.push(b);
  return b;
};

/**
 * Stand-in tunnels for makeUnits: start(port, { log }) → { ok, url: http://localhost:<relay>, pid, proc, log }.
 * kill(url): the tunnel ends by itself. `made`: every tunnel made, newest last.
 */
export const REFUSED = 'quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed';
// flaky: the first `flaky` requests that are not the unit's probe get 530 (an edge that does not know the name yet).
export function fakeTunnels({ late = 0, refuse = 0, deaf = 0, flaky = 0 } = {}) {
  let bad = 0;
  const made = [];
  let refused = 0;
  let pid = 900000;
  const byPid = new Map();
  const t = {
    made,
    available: () => true,
    tries: 0,
    async start(port, { log }) {
      t.tries += 1;
      if (refused < refuse) { // the address service refuses, as Cloudflare does with a 429
        refused += 1;
        return { ok: false, error: 'cloudflared gave no address', lines: ['INF Requesting new quick Tunnel on trycloudflare.com...', REFUSED] };
      }
      // The relay holds its port from here on: until `late` has passed (and always for a deaf one) it drops every
      // connection at once, as an address just made does. It used to let the port go and listen on it `late` ms later:
      // under a loaded suite another program got that port from the system in between, and the relay's listen threw
      // EADDRINUSE (unit-ready A3, 8 Dec 2026).
      const one = { relay: null, port: null, up: true, pid: ++pid, url: null, log, deaf: made.length < deaf, at: Date.now() + late };
      const open = () => one.up && !one.deaf && Date.now() >= one.at;
      const relay = flaky ? http.createServer((q, r) => {
        if (!open()) return q.socket.destroy();
        if (!q.headers[PROBE_HEADER] && bad < flaky) {
          bad += 1;
          return r.writeHead(530).end('error code: 1033');
        }
        const up = http.request({ host: '127.0.0.1', port, path: q.url, method: q.method, headers: q.headers }, (pr) => { r.writeHead(pr.statusCode, pr.headers); pr.pipe(r); });
        up.on('error', () => r.destroy());
        q.pipe(up);
      }) : net.createServer((c) => {
        if (!open()) return c.destroy();
        const up = net.connect({ host: '127.0.0.1', port }, () => { c.pipe(up); up.pipe(c); });
        up.on('error', () => c.destroy());
        c.on('error', () => up.destroy());
      });
      await new Promise((resolve, reject) => {
        relay.once('error', reject);
        relay.listen(0, '127.0.0.1', () => { relay.off('error', reject); resolve(); });
      });
      Object.assign(one, { relay, port: relay.address().port });
      one.url = `http://localhost:${one.port}`;
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.writeFileSync(log, `INF |  ${one.url}  |\nINF Registered tunnel connection connIndex=0\n`);
      made.push(one);
      byPid.set(one.pid, one);
      return { ok: true, url: one.url, pid: one.pid, proc: `L:made-up:${one.pid}`, log };
    },
    alive: (x) => !!(x && byPid.get(x.pid) && byPid.get(x.pid).up),
    async stop(x) {
      const one = x && byPid.get(x.pid);
      if (one && one.up) {
        one.up = false;
        await new Promise((r) => one.relay.close(() => r()));
      }
      return true;
    },
    lines: (log) => { try { return fs.readFileSync(log, 'utf8').trim().split('\n'); } catch { return []; } },
    async kill(url) {
      const one = made.find((x) => x.url === url);
      if (one) await t.stop(one);
    },
    async closeAll() {
      for (const one of made) if (one.up) await t.stop(one);
    },
  };
  return t;
}

/** GET `p` on `origin` (with Host as the address names it): { status, headers, text }. */
export const get = (origin, p, headers = {}) => new Promise((resolve, reject) => {
  const u = new URL(origin);
  const req = http.request({ host: '127.0.0.1', port: Number(u.port), path: p, method: 'GET', headers: { host: u.host, ...headers } }, (res) => {
    let b = '';
    res.on('data', (c) => (b += c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: b }));
  });
  req.on('error', reject);
  req.end();
});
/** POST with no body. */
export const post = (origin, p, headers = {}) => new Promise((resolve, reject) => {
  const u = new URL(origin);
  const req = http.request({ host: '127.0.0.1', port: Number(u.port), path: p, method: 'POST', headers: { host: u.host, ...headers } }, (res) => {
    let b = '';
    res.on('data', (c) => (b += c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: b }));
  });
  req.on('error', reject);
  req.end();
});
/** A websocket upgrade of `p` on `origin`: the status line's code. */
export const upgrade = (origin, p) => new Promise((resolve, reject) => {
  const u = new URL(origin);
  const req = http.request({ host: '127.0.0.1', port: Number(u.port), path: p, headers: { host: u.host, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
  req.on('upgrade', (res, sock) => { sock.destroy(); resolve({ status: res.statusCode, text: res.statusMessage }); });
  req.on('response', (res) => { res.resume(); resolve({ status: res.statusCode, text: res.statusMessage }); });
  req.on('error', reject);
  req.end();
});

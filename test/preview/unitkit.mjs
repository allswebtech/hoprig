// What the unit tests share (unit-*.test.mjs): a real tmux backend of the test's own, the runner on it, a project with
// the stand-in dev server (test/standin/devserver.mjs) under code/, and a stand-in for cloudflared's quick tunnel: a
// relay on a port of the test's own that passes every connection on to the unit's listener, as the real tunnel does
// (the Host is the tunnel's own name). `late` (ms): the relay answers only after that, as a name just made does.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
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

export const until = async (fn, ms = 60_000, step = 100) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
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
export const backendOf = (tag) => new TmuxBackend({ socket: `hoprig-${tag}-${process.pid}` });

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
      const relay = flaky ? http.createServer((q, r) => {
        if (!q.headers[PROBE_HEADER] && bad < flaky) {
          bad += 1;
          return r.writeHead(530).end('error code: 1033');
        }
        const up = http.request({ host: '127.0.0.1', port, path: q.url, method: q.method, headers: q.headers }, (pr) => { r.writeHead(pr.statusCode, pr.headers); pr.pipe(r); });
        up.on('error', () => r.destroy());
        q.pipe(up);
      }) : net.createServer((c) => {
        const up = net.connect({ host: '127.0.0.1', port }, () => { c.pipe(up); up.pipe(c); });
        up.on('error', () => c.destroy());
        c.on('error', () => up.destroy());
      });
      const free = await new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
      });
      // deaf: the first `deaf` tunnels are made but never answer (a quick tunnel that never comes through)
      const one = { relay, port: free, up: true, pid: ++pid, url: `http://localhost:${free}`, log, deaf: made.length < deaf };
      setTimeout(() => one.up && !one.deaf && relay.listen(free, '127.0.0.1'), late).unref();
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

// Two made-up computers of one made-up person for the move tests: alpha (the old hub, with four providers, a gateway,
// two schedules, three chats, conversations, credentials and a login file) and gamma (a fresh one), each in its own home,
// and a stand-in link between them that runs the other computer's routes in this process. Every secret is a marker.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dropWorld } from '../workspace/dropfix.mjs';

export const MARK = 'MARKVALUE-hubmove-3f9a';
export const GWSECRET = 'MARKGATEWAY-hubmove-77c1';
export const LOGIN = 'MARKLOGIN-hubmove-52de';
export const TOKENS = 'MARKTOKEN-hubmove-0b4e';

/** A stand-in gateway of one computer: a folder, and its three numbers written in `storage.sqlite`. */
export function standInGateway(c, { accounts = 2, combos = 1, keys = 3 } = {}) {
  const folder = path.join(c.home, '.trouteai');
  const calls = [];
  const gw = {
    calls,
    folder: () => folder,
    seed() {
      fs.mkdirSync(path.join(folder, 'db_backups'), { recursive: true });
      fs.mkdirSync(path.join(folder, 'logs'), { recursive: true });
      fs.writeFileSync(path.join(folder, 'storage.sqlite'), `SQLITE accounts=${accounts} combos=${combos} keys=${keys}\n`);
      fs.writeFileSync(path.join(folder, 'storage.sqlite-wal'), 'wal\n');
      fs.writeFileSync(path.join(folder, 'storage.sqlite-shm'), 'shm\n');
      fs.writeFileSync(path.join(folder, 'server.env'), `API_KEY_SECRET=${GWSECRET}\nHOST=0.0.0.0\nNEXT_PUBLIC_BASE_URL=https://old.example.test\n`);
      fs.writeFileSync(path.join(folder, 'initial-admin-password.txt'), 'first-password\n');
      fs.writeFileSync(path.join(folder, 'cli-token'), 'c'.repeat(64), { mode: 0o600 });
      fs.writeFileSync(path.join(folder, 'db_backups', 'b1'), 'backup\n');
      fs.writeFileSync(path.join(folder, 'logs', 'l1'), 'log\n');
    },
    async look() {
      return this.read(folder);
    },
    read(f) {
      try {
        const t = fs.readFileSync(path.join(f, 'storage.sqlite'), 'utf8');
        const g = (k) => Number(new RegExp(`${k}=(\\d+)`).exec(t)[1]);
        return { accounts: g('accounts'), combos: g('combos'), keys: g('keys') };
      } catch {
        return null;
      }
    },
    async stop() {
      calls.push('stop');
    },
    async start() {
      calls.push('start');
    },
    async autostartOff() {
      calls.push('autostart-off');
    },
    async autostartOn() {
      calls.push('autostart-on');
    },
    async check(f) {
      calls.push('check');
      const r = this.read(f);
      return r ? { ok: true, ...r } : { ok: false, reason: 'the copy has no storage' };
    },
  };
  return gw;
}

/** The made-up world. */
export async function moveWorld(name) {
  const w = await dropWorld(name, { labels: ['alpha', 'gamma'] });
  const [A, N] = w.computers;
  const label = (c) => c.home.split(path.sep).pop();
  const { moveFeaturesFor } = await import('./features.mjs');
  const world = { w, A, N, label, cleanup: w.cleanup, MARK };
  world.gwA = standInGateway(A);
  world.gwN = standInGateway(N, { accounts: 0, combos: 0, keys: 0 });
  world.publicStopped = [];
  world.clock = { t: Date.UTC(2026, 10, 27, 9, 0, 0) };

  // ---- what alpha holds ----
  A.use();
  const prof = path.join(A.home, '.profiles');
  fs.mkdirSync(prof, { recursive: true });
  const env = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  fs.writeFileSync(path.join(prof, 'shop-api.env'), env({ LABEL: 'Shop API', ANTHROPIC_API_KEY: `${MARK}-api`, ANTHROPIC_BASE_URL: 'https://api.example.test' }), { mode: 0o600 });
  fs.writeFileSync(path.join(prof, 'shop-sub.env'), env({ LABEL: 'Shop subscription', CLAUDE_CODE_OAUTH_TOKEN: `${MARK}-sub` }), { mode: 0o600 });
  fs.writeFileSync(path.join(prof, 'shop-gw.env'), env({ LABEL: 'Shop gateway', ANTHROPIC_BASE_URL: 'http://127.0.0.1:20999', ANTHROPIC_AUTH_TOKEN: `${MARK}-gw` }), { mode: 0o600 });
  fs.writeFileSync(path.join(prof, 'shop-oai.env'), env({ LABEL: 'Shop OpenAI', OPENAI_API_KEY: `${MARK}-oai` }), { mode: 0o600 });
  const { loadConfig, saveConfig } = await import('../../src/config.mjs');
  const { writerId } = await import('../../src/work/runs.mjs');
  const aWriter = writerId();
  saveConfig({
    claudeArgs: ['--verbose'],
    sessionDefaults: { effort: 'high' },
    automation: { schedules: { enabled: true, lateHours: 6, list: [
      { id: 's1', enabled: true, label: 'Morning', when: { kind: 'daily', time: '09:00' }, since: 0, action: { type: 'start', dir: path.join(A.home, 'Workspace', 'projects', 'shop'), profile: 'shop-api' } },
      { id: 's2', enabled: true, label: 'Night', when: { kind: 'daily', time: '23:00' }, since: 0, computer: aWriter, action: { type: 'alone', project: 'shop', prompt: 'x', provider: 'shop-api' } },
    ] } },
    server: { tokens: [{ id: 'aaaaaaaaaaaa', hash: 'a'.repeat(64), name: TOKENS }], machineLabel: 'alpha-machine' },
    publicLink: { host: 'old.example.test' },
    hubOnly: true,
  });
  A.use();
  fs.mkdirSync(path.join(A.home, '.state'), { recursive: true });
  const st = (n, t) => fs.writeFileSync(path.join(A.home, '.state', n), t, { mode: 0o600 });
  st('chats.json', JSON.stringify([{ id: 'c1', folder: path.join(A.home, 'Workspace') }, { id: 'c2' }, { id: 'c3' }]));
  fs.mkdirSync(path.join(A.home, '.state', 'automation'), { recursive: true });
  fs.writeFileSync(path.join(A.home, '.state', 'automation', 'schedules.json'), JSON.stringify({ s1: { last: world.clock.t }, s2: {} }));
  for (const n of ['web-sessions.json', 'assistant-token', 'work-command-token', 'project-command-token', 'token-use.json', 'dashboard.json', 'server.json', 'credmove.log', 'join-reservations.json']) st(n, `${TOKENS}\n`);
  fs.mkdirSync(path.join(A.home, '.state', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(A.home, '.state', 'runs', 'r.json'), TOKENS);
  fs.mkdirSync(path.join(A.home, '.state', 'work-history'), { recursive: true });
  fs.writeFileSync(path.join(A.home, '.state', 'work-history', 'h1.json'), '{"run":1}\n');
  const cfgDir = path.join(A.home, '.config', 'hoprig');
  fs.writeFileSync(path.join(cfgDir, 'joined.json'), `{"hubs":[],"note":"${TOKENS}"}\n`);
  fs.writeFileSync(path.join(cfgDir, 'dashboard-password.txt'), `${TOKENS}\n`);
  const { putMachine } = await import('../../src/machines/store.mjs');
  putMachine({ name: 'gamma', label: 'gamma', via: 'url', url: 'https://gamma.example.test', token: `hop_${TOKENS}`, tokenId: 'bbbbbbbbbbbb', own: true });
  putMachine({ name: 'delta', label: 'delta', via: 'url', url: 'https://delta.example.test', token: `hop_${TOKENS}-d`, own: false });
  const slug = A.home.replace(/[^A-Za-z0-9]/g, '-');
  fs.mkdirSync(path.join(A.claude, 'projects', `${slug}-Workspace-projects-shop`), { recursive: true });
  fs.writeFileSync(path.join(A.claude, 'projects', `${slug}-Workspace-projects-shop`, 'a.jsonl'), '{"m":1}\n');
  fs.writeFileSync(path.join(A.claude, 'projects', `${slug}-Workspace-projects-shop`, 'b.jsonl'), '{"m":2}\n');
  fs.writeFileSync(path.join(A.claude, '.credentials.json'), `{"token":"${LOGIN}"}\n`, { mode: 0o600 });
  world.gwA.seed();
  const cdir = path.join(A.ws, 'credentials', 'shop');
  fs.mkdirSync(cdir, { recursive: true });
  fs.writeFileSync(path.join(cdir, 'shop.env'), `API_KEY=${MARK}-cred\n`);
  fs.chmodSync(path.join(A.ws, 'credentials'), 0o700);
  void loadConfig;

  // ---- the keys, in each computer's own file of the brain, and the brains in step ----
  const T = await import('../../src/workspace/transferkeys.mjs');
  const C = await import('../../src/workspace/computer.mjs');
  for (const c of [A, N]) {
    c.use();
    T.ensureKeys();
    await C.writeOwnFile({ dir: c.ws, projects: c.projects });
  }
  world.syncBrains = () => {
    for (const from of [A, N]) for (const to of [A, N]) if (from !== to) fs.copyFileSync(path.join(from.brain, 'computers', `${label(from)}.json`), path.join(to.brain, 'computers', `${label(from)}.json`));
  };
  world.syncBrains();

  // ---- the routes of both, and the link between them ----
  Object.assign(world, await moveFeaturesFor(world));
  return world;
}

export const expectStatus = (r, status, msg) => assert.equal(r.status, status, `${msg || ''} ${JSON.stringify(r)}`);

/** The whole move from alpha to gamma by the three presses on alpha and the one on gamma. → { look, start, confirm } */
export async function fullMove(W, options = {}) {
  const { A, N } = W;
  const look = await W.page(A, 'POST', '/api/move/look', { options });
  expectStatus(look, 200, 'look');
  const start = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen, options });
  expectStatus(start, 200, 'start');
  const confirm = await W.page(N, 'POST', '/api/move/confirm', {});
  expectStatus(confirm, 200, 'confirm');
  return { look, start, confirm };
}

/**
 * A pair after the forward move, as his topology has it: gamma is the hub, alpha moved, and alpha's token on gamma is the
 * back right (a real stored token, so the routes check it as the gate does). `opts`: feature options (a follow stand-in).
 */
export async function backWorld(name, opts = null) {
  const W = await moveWorld(name);
  if (opts) {
    W.featureOpts = opts;
    W.rebuild();
  }
  await fullMove(W);
  const { thisComputer } = await import('../../src/workspace/computer.mjs');
  W.A.use();
  W.A.id = thisComputer().id;
  W.N.use();
  const { loadConfig, saveConfig } = await import('../../src/config.mjs');
  const T = await import('../../src/machines/tokens.mjs');
  const id = 'b'.repeat(12);
  const s = loadConfig().server || {};
  saveConfig({ server: { ...s, tokens: [...(s.tokens || []), { id, hash: 'f'.repeat(64), name: 'alpha', hub: true }] } });
  T.backRight({ id, label: 'alpha', aid: W.A.id, now: W.clock.t });
  W.callTokenId = id;
  W.backId = id;
  /** The routes of the back right, run on gamma as alpha's token. */
  W.back = (method, url, body) => W.run(W.N, method, url, body, { by: 'computer', tokenId: id });
  return W;
}

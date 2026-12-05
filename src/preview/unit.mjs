// One preview as ONE unit (docs/PREVIEW.md): its database, its address, the program with that address in its
// environment, and the wait until the address answers; one record, one Stop. Every start, stop and state of the
// Preview routes (src/check/feature.mjs), the chat's tool (chattool.mjs) and `hoprig preview` goes through here.
//
//   const u = makeUnits({ runner, addresses, tunnels, … })
//   await u.start(dir, { chat, ok, command, host })  → the view (ok: the kinds of `needs` he said yes to on this press;
//                                                host: the dashboard page's Host, which decides the address)
//   await u.stop(dir)                          → the view
//   await u.restart(dir)                       → the view (the same address)
//   u.view(dir, host)                          → the view of the folder's unit, for a page at `host`
//   await u.phone(dir, host)                   → { url, until }: what the phone's QR code opens
//   u.list()                                   → every unit of this computer, whatever chat or project started it
//   await u.stopAll()                          → { stopped: n }
//   await u.restore(), await u.close()         at the dashboard's start and end
//   u.portOf(dir), await u.reload(dir)         the program's port while it runs; a Flutter app's hot restart
//
// The address (decision 3): previews on his domain are on → that name (the private proxy, his sign-in, as before);
// else a quick tunnel, made in the SAME press, whenever the page is not on this computer or the recipe names an address
// setting; on the computer itself with no address setting, the local address, as before. A unit on a quick tunnel is
// PUBLIC (view.public): anyone who has the link opens the app, and the address reaches nothing but that app (its own
// listener: proxy.mjs openPublic).
//
// Phases of `starting`: setup (the steps before the start), address (the tunnel is made), app (the program, then its
// health path on its own port: one request may take 120 s, the first compile is paid here), answer (from this
// computer, the address with the unit's probe word until Hoprig's listener answers, each second for 90 s, then the
// health path through the address). Only then `running`, and only then a view carries `address` or `open`.
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { previewAdapter } from './adapter.mjs';
import { dataPlan } from './data.mjs';
import { cleanPreview } from './manifest.mjs';
import { PROBE_HEADER, openPublic } from './proxy.mjs';
import { recipeOf } from './recipe.mjs';
import { idOf } from './runner.mjs';
import { store, markDir } from './store.mjs';
import { showWords } from '../ship/project.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
const LIVE = new Set(['starting', 'running']);
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const hostOf = (h) => String(h || '').toLowerCase().replace(/^(\[[^\]]*\]|[^:]*)(:\d+)?$/, '$1');
export const IDLE_MINUTES = 120;
export const ANSWER_MS = 90_000;
export const APP_MS = 120_000;
export const AGAIN_WITHIN_MS = 10 * 60_000;
export const SMALL = Object.freeze({ cpus: 4, memory: 8 * 1024 ** 3 });
// A busy address service (a quick tunnel refused with status 429): the waits before each of three more tries.
export const BUSY_WAITS_MS = Object.freeze([15_000, 30_000, 60_000]);
const isBusy = (e) => !!e && (e.busy === true || (e.lines || []).some((l) => /status 429|too many requests/i.test(String(l))));
export const WORDS = Object.freeze({
  noAnswer: 'The address did not answer within 90 s.',
  wasOff: 'Stopped while Hoprig was off. Start makes it again.',
  endedTwice: 'The temporary address ended twice within 10 minutes.',
  noTunnel: 'The temporary address could not be made.',
  busy: 'The address service stayed busy, so the preview got no address. Try again in a few minutes.',
});
/** "Stopped after 2 hours without a visit." for 120 minutes; minutes below an hour as minutes. */
export const idleWords = (min) => `Stopped after ${min % 60 === 0 ? `${min / 60} hour${min === 60 ? '' : 's'}` : `${min} minutes`} without a visit.`;

// A name just made on Cloudflare: the system's resolver may keep an early "no such name" for a while, so the unit asks
// Cloudflare's own resolver first, and the system's when that cannot be reached.
const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });
resolver.setServers(['1.1.1.1', '1.0.0.1']);
const freshLookup = (host, opts, cb) => {
  resolver.resolve4(host).then((a) => {
    if (!a.length) throw new Error('No address for that name');
    if (opts && opts.all) cb(null, a.map((address) => ({ address, family: 4 })));
    else cb(null, a[0], 4);
  }).catch(() => dns.lookup(host, opts, cb));
};
/** One request to the address `origin` (https on a fresh name, or http in a test): { status, headers } or null. */
export function askAddress(origin, p, headers = {}, ms = 10_000) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(p, origin);
    } catch {
      return resolve(null);
    }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method: 'GET', headers, timeout: ms, ...(u.protocol === 'https:' ? { lookup: freshLookup } : {}), agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}
/** One request to the program itself on its own port, as a browser on this computer would: { status } or null. */
export function askApp(port, p, ms = APP_MS) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers: { host: `localhost:${port}`, accept: 'text/html,*/*' }, timeout: ms, agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode }));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

/** The value of one address setting: KEY → the origin; KEY={address}/path → the origin and that path. */
export function addressEnvOf(list, origin) {
  const out = {};
  for (const e of list || []) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:=\{address\}(.*))?$/.exec(String(e));
    if (m) out[m[1]] = `${origin}${m[2] || ''}`;
  }
  return out;
}
const hashOf = (steps) => crypto.createHash('sha256').update(JSON.stringify(steps)).digest('hex').slice(0, 16);
const delay = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());

/**
 * o: { runner (or a function that gives it), addresses (address.mjs, or a function), tunnels ({ start(port, { log }),
 * alive(t), stop(t), lines(log) }), adapter (a stand-in for the runner's adapter, in the Check's own tests), now,
 * every (ms between looks), answerMs, appMs, idleMinutes(), small() (whether this computer is small), dataPlan (data.mjs's,
 * for a test), outlives() (its
 * terminals outlive the dashboard), ask (askAddress), app (askApp), cpus() }
 */
export function makeUnits(o = {}) {
  const now = o.now || Date.now;
  const every = o.every || 1000;
  const answerMs = o.answerMs || ANSWER_MS;
  const appMs = o.appMs || APP_MS;
  const busyWaits = o.busyWaitsMs || BUSY_WAITS_MS;
  const ask = o.ask || askAddress;
  const app = o.app || askApp;
  const idleMinutes = () => {
    const v = o.idleMinutes ? o.idleMinutes() : IDLE_MINUTES;
    return Number.isFinite(v) && v >= 0 ? v : IDLE_MINUTES;
  };
  const small = o.small || (() => os.cpus().length <= SMALL.cpus || os.totalmem() < SMALL.memory);
  const runnerNow = () => (typeof o.runner === 'function' ? o.runner() : o.runner) || null;
  const addressesNow = () => (typeof o.addresses === 'function' ? o.addresses() : o.addresses) || null;
  const tunnelsNow = () => (typeof o.tunnels === 'function' ? o.tunnels() : o.tunnels) || null;
  let made = null;
  const ad = () => {
    if (o.adapter) return typeof o.adapter === 'function' ? o.adapter() : o.adapter;
    const r = runnerNow();
    if (!r) throw fail(501, 'Preview is not available here');
    if (!made || made.of !== r) made = { of: r, ad: previewAdapter(r) };
    return made.ad;
  };
  const units = new Map(); // id → the unit's own state (the record's runner part is the runner's)
  let hooked = null;
  const hook = () => {
    const r = runnerNow();
    if (!r || !r.onEnd || hooked === r) return;
    hooked = r;
    // The program ended (Stop, or by itself): its address ends too, unless the unit starts it again itself.
    r.onEnd((v) => {
      const u = units.get(v.id);
      if (u && !u.restarting) void endAddress(u);
    });
  };

  // ---- the address ----
  async function endAddress(u) {
    u.gen += 1;
    const pub = u.pub;
    u.pub = null;
    u.ready = false;
    if (!pub) return;
    if (pub.box) await pub.box.close().catch(() => {});
    if (pub.tunnel && tunnelsNow()) await tunnelsNow().stop(pub.tunnel).catch(() => {});
  }
  async function makeTunnel(u) {
    const t = tunnelsNow();
    if (!t) throw fail(501, 'A temporary address needs cloudflared, which is not installed yet.', 'install-tunnel');
    const runner = runnerNow();
    if (!u.pub) {
      const box = await openPublic({ id: u.id, status: () => statusOf(u), portOf: () => (runner && runner.get(u.id) ? runner.get(u.id).port : null), now });
      u.pub = { box, origin: null, tunnel: null };
    }
    const log = path.join(markDir(), `${u.id}.tunnel.log`);
    const r = await t.start(u.pub.box.listen, { log });
    if (!r.ok) {
      const why = r.error || WORDS.noTunnel;
      throw Object.assign(fail(502, why, 'tunnel'), { lines: r.lines || [], busy: r.busy === true });
    }
    if (!u.pub) { // stopped while the tunnel was being made: it goes at once
      await t.stop({ pid: r.pid, proc: r.proc }).catch(() => {});
      throw fail(409, 'The preview has stopped.', 'stopped');
    }
    u.pub.origin = r.url;
    u.pub.box.origin = r.url;
    u.pub.tunnel = { pid: r.pid, proc: r.proc, log };
    return r.url;
  }
  const statusOf = (u) => {
    const v = runnerNow() && runnerNow().get(u.id);
    if (!v) return { state: 'stopped' };
    return { state: v.state === 'running' ? 'ready' : v.state === 'starting' ? 'starting' : 'stopped', name: v.name, kind: v.kind, seconds: Math.max(0, Math.round((now() - v.startedAt) / 1000)) };
  };

  // ---- the view ----
  // idleMinutes: the idle stop, which exists only for a public unit (watchRunning); 0 for every other view.
  const blank = (dir) => ({ address: null, open: null, at: idOf(dir), name: path.basename(dir), label: null, rel: null, phase: null, needs: [], public: false, branch: null, commit: null, moved: null, envKeys: [], data: null, signin: null, standing: false, hint: null, idleMinutes: 0, lastVisit: null });
  function view(dir, host) { // eslint-disable-line no-unused-vars
    const s = ad().state(dir);
    const b = { ...blank(dir), ...s, at: idOf(dir), phase: s.state === 'starting' ? s.phase || 'app' : null };
    const u = units.get(idOf(dir));
    if (!u) return b;
    const out = { ...b, signin: u.recipe ? u.recipe.signin : null, data: u.data ? { kind: u.data.kind, name: u.data.name || null, say: u.data.say } : null, ...(b.phase === 'setup' && u.firstSteps && u.firstSteps.length ? { steps: u.firstSteps } : {}) };
    if (u.needs) return { ...out, needs: u.needs };
    if (u.failed) return { ...out, state: 'failed', phase: null, reason: u.failed.reason, tail: u.failed.lines || [], address: null, open: null, retry: !!u.failed.retry };
    if (u.stoppedWhy && !LIVE.has(s.state)) return { ...out, state: 'stopped', phase: null, reason: u.stoppedWhy, address: null, open: null };
    if (u.making) return { ...out, state: 'starting', phase: 'address', public: true, address: null, open: null, seconds: Math.max(0, Math.round((now() - u.startedAt) / 1000)), busy: u.busy ? { attempt: u.busy.attempt, of: u.busy.of, inS: Math.max(0, Math.ceil((u.busy.until - now()) / 1000)) } : null };
    if (!LIVE.has(s.state)) return out;
    const pub = u.pub && u.pub.origin;
    if (s.state === 'running' && !u.ready) return { ...out, state: 'starting', phase: u.phase === 'answer' && pub ? 'answer' : 'app', public: !!pub, address: null, open: null, seconds: Math.max(0, Math.round((now() - u.startedAt) / 1000)) };
    if (s.state !== 'running') return { ...out, public: !!pub, address: null, open: null };
    if (!pub) return { ...out, renewed: u.renewed || false };
    const v = u.pub.box.visit();
    return { ...out, address: `${pub}/`, open: `${pub}/`, public: true, idleMinutes: idleMinutes(), lastVisit: v.at, hint: u.pub.box.hint, renewed: u.renewed || false };
  }

  // ---- start, and what it waits for ----
  const others = (id) => (runnerNow() ? runnerNow().list().filter((v) => v.id !== id && LIVE.has(v.state)) : []);
  async function needsOf(dir, u, steps, ok) {
    const out = [];
    if (u.data && u.data.kind === 'remote') out.push({ kind: 'data', say: 'DATA_REMOTE', name: u.data.name || null, key: u.data.key || null, file: u.data.file || null, steps: [] });
    else if (u.data && u.data.kind !== 'none' && store.ran(dir) !== hashOf(steps) && !ok.includes('data')) out.push({ kind: 'data', say: u.data.say, name: u.data.name || null, steps: u.data.steps.map(showWords) });
    const setup = u.recipe.setup || [];
    if (setup.length && store.ran(dir) !== hashOf(steps) && !ok.includes('setup')) out.push({ kind: 'setup', rel: null, steps: setup.map(showWords) });
    const r = runnerNow();
    if (r && r.strays && !ok.includes('stray')) for (const x of await r.strays(dir)) out.push(x);
    const busy = others(u.id);
    if (busy.length && small() && !ok.includes('small')) out.push({ kind: 'small', cpus: os.cpus().length, other: busy[0].name });
    return out;
  }

  // P1: one start per folder at a time; a second press meanwhile waits for the first and gets its view.
  const pending = new Map();
  async function start(dir, opts = {}) {
    const id = idOf(dir);
    if (pending.has(id)) {
      await pending.get(id).catch(() => {});
      return view(dir, opts.host || null);
    }
    const p = startOne(dir, opts);
    pending.set(id, p);
    try {
      return await p;
    } finally {
      if (pending.get(id) === p) pending.delete(id);
    }
  }
  async function startOne(dir, { chat = null, ok = [], command, host = null } = {}) {
    hook();
    const id = idOf(dir);
    const runner = runnerNow();
    if (!runner || !tunnelsNow()) { // a build or test without the unit's parts: the start of before (the adapter decides)
      units.delete(id);
      await ad().start(dir, { chat, ...(command === undefined ? {} : { command }), ...(ok.length ? { ok } : {}) });
      return view(dir, host);
    }
    const s0 = ad().state(dir);
    const had = units.get(id);
    if (LIVE.has(s0.state) || (had && had.making)) return view(dir, host); // one unit per folder: the running one's view
    if (had) await endAddress(had);
    if (command !== undefined) { // the words he typed: kept for this folder, as POST /api/preview/command keeps them
      const c = cleanPreview({ run: command });
      if (c.error) throw fail(400, c.error);
      store.setCommand(dir, c.block);
    }
    // The project's own start words wait for his yes (or he must type a command): nothing is made before it.
    const plan = runner.plan ? runner.plan(dir) : null;
    if (plan && plan.ask) {
      units.delete(id);
      await ad().start(dir, { chat, ...(ok.length ? { ok } : {}) });
      return view(dir, host);
    }
    const recipe = recipeOf(dir);
    const data = (o.dataPlan || dataPlan)(dir, recipe);
    const steps = [...(recipe.setup || []), ...(data.steps || [])];
    const u = { id, dir, chat, recipe, data, gen: 0, pub: null, ready: false, phase: null, failed: null, needs: null, stoppedWhy: null, making: false, startedAt: now(), renewals: [], renewed: false, restarting: false, host };
    units.set(id, u);
    const needs = await needsOf(dir, u, steps, ok);
    if (needs.length) {
      u.needs = needs;
      return view(dir, host);
    }
    const first = store.ran(dir) !== hashOf(steps) ? steps : [];
    // Decision 3: which address.
    const keys = recipe.addressEnv || [];
    const here = LOOPBACK.has(hostOf(host));
    const ads = addressesNow();
    const onDomain = !!ads && !!ads.kindOf && ads.kindOf(host) === 'domain';
    const domain = onDomain && ads.domainOrigin ? ads.domainOrigin(path.basename(dir)) : null;
    let origin = null;
    if (domain) {
      origin = domain; // previews on his domain: that name, through the private proxy, as before
      u.domain = domain;
    }
    else if ((keys.length || !here) && tunnelsNow().available()) {
      u.making = true;
      try {
        origin = await makeTunnel(u);
      } catch (e) {
        if (isBusy(e)) { // the address service is busy: it stays starting and tries again by itself
          const g = u.gen;
          tunnelAfterWaits(u, g).then((o2) => (alive(u, g) ? begin(u, { chat, ok, keys, data, first, recipe, origin: o2 }) : null))
            .catch((e2) => { if (alive(u, g)) void giveUp(u, e2); });
          return view(dir, host);
        }
        u.making = false;
        await endAddress(u);
        u.failed = { reason: e.message, lines: e.lines || [] };
        return view(dir, host);
      }
      u.making = false;
    }
    try {
      await begin(u, { chat, ok, keys, data, first, recipe, origin });
    } catch (e) {
      units.delete(id);
      throw e;
    }
    return view(dir, host);
  }
  const alive = (u, g) => units.get(u.id) === u && u.gen === g;
  /** The tries after a busy refusal: a growing wait before each, said in the view (u.busy). → the origin, or throws. */
  async function tunnelAfterWaits(u, g) {
    for (let i = 0; i < busyWaits.length; i++) {
      u.busy = { attempt: i + 1, of: busyWaits.length, until: now() + busyWaits[i] };
      await delay(busyWaits[i]);
      if (!alive(u, g)) throw fail(409, 'The preview has stopped.', 'stopped');
      try {
        const origin = await makeTunnel(u);
        u.busy = null;
        u.making = false;
        return origin;
      } catch (e) {
        if (!isBusy(e) || i === busyWaits.length - 1) throw Object.assign(e, { busyEnd: isBusy(e) });
      }
    }
    throw fail(502, WORDS.busy, 'busy');
  }
  async function giveUp(u, e) {
    u.busy = null;
    u.making = false;
    failNow(u, e.busyEnd ? WORDS.busy : String((e && e.message) || e), e.busyEnd ? [] : e.lines || []);
    if (e.busyEnd) u.failed.retry = true;
  }
  /** After the address: the preview's own database, the program with its settings, then the wait for Ready. */
  async function begin(u, { chat, ok, keys, data, first, recipe, origin }) {
    const dir = u.dir;
    u.firstSteps = first.map(showWords); // the sheet's line "Setting up: <words>" while they run
    // The preview's own database: its folder (a file kind), and an empty file where the app needs one (SQLite).
    if (data.folder) fs.mkdirSync(data.folder, { recursive: true, mode: 0o700 });
    if (data.touch && !fs.existsSync(data.touch)) fs.writeFileSync(data.touch, '', { mode: 0o600 });
    const env = { ...(origin ? addressEnvOf(keys, origin) : {}), ...(data.env || {}) }; // its entries: the real values (its JSON masks them)
    try {
      await ad().start(dir, { chat, env, setup: first, locks: recipe.locks || [], ok });
    } catch (e) {
      await endAddress(u);
      throw e;
    }
    u.steps = hashOf([...(recipe.setup || []), ...(data.steps || [])]);
    u.env = env;
    note(u);
    follow(u, u.gen).catch((e) => failNow(u, String((e && e.message) || e), []));
  }
  const note = (u) => {
    const r = runnerNow();
    if (!r || !r.note) return;
    const data = u.data && u.data.kind !== 'none' ? { kind: u.data.kind, name: u.data.name || null, madeAt: u.madeAt || null } : null;
    r.note(u.id, { ...(u.pub && u.pub.origin ? { public: { listen: u.pub.box.listen, origin: u.pub.origin }, tunnel: u.pub.tunnel } : { public: null, tunnel: null }), data });
  };

  /** From the program's start to Ready, then the looks while it runs. Ends when `gen` changes (stop, a new address). */
  async function follow(u, gen) {
    const r = runnerNow();
    const alive = () => units.get(u.id) === u && u.gen === gen;
    // app: the program answers on its port (the runner's rule), then its health path.
    for (;;) {
      if (!alive()) return;
      const v = r.get(u.id);
      if (v && v.state === 'failed') return void failNow(u, v.why || WORDS.noAnswer, v.tail || []); // its own reason and lines
      if (!v || !LIVE.has(v.state)) return;
      if (v.state === 'running') break;
      await delay(Math.min(every, 250));
    }
    u.phase = 'app';
    const health = u.recipe.health || '/';
    const strict = health !== '/' && u.recipe.source === 'kept';
    const okStatus = (st) => (strict ? st >= 200 && st < 300 : st < 500);
    const appEnd = now() + appMs;
    for (;;) {
      if (!alive()) return;
      const v = r.get(u.id);
      if (v && v.state === 'failed') return void failNow(u, v.why || WORDS.noAnswer, v.tail || []);
      if (!v || v.state !== 'running') return;
      const a = await app(v.port, health, Math.max(1000, appEnd - now()));
      if (a && okStatus(a.status)) break;
      if (now() > appEnd) return void failNow(u, `The site did not answer ${health} within ${Math.round(appMs / 1000)} s.`, []);
      await delay(every);
    }
    if (u.pub && u.pub.origin) {
      u.phase = 'answer';
      const end = now() + answerMs;
      let reached = false;
      while (!reached) {
        if (!alive()) return;
        const a = await ask(u.pub.origin, '/', { [PROBE_HEADER]: u.pub.box.probe }, 5000);
        reached = !!a && a.status === 204 && a.headers['x-hoprig-preview'] === '1';
        if (reached) break;
        if (now() > end) {
          // A quick tunnel that never comes through: one new address before it fails (seen in a real run).
          if (!u.remade) return void remakeAddress(u).catch((e) => failNow(u, String((e && e.message) || e), e.lines || []));
          return void failNow(u, WORDS.noAnswer, tunnelsNow().lines(u.pub.tunnel.log));
        }
        await delay(every);
      }
      // The probe got through; a page through a name just made can still get 530 from the edge for some seconds
      // (seen in a real run): asked again each second, within the same bound.
      for (;;) {
        const h = await ask(u.pub.origin, health, { accept: 'text/html,*/*' }, appMs);
        if (!alive()) return;
        if (h && okStatus(h.status)) break;
        if (now() > end) return void failNow(u, WORDS.noAnswer, tunnelsNow().lines(u.pub.tunnel.log));
        await delay(every);
      }
    }
    if (!alive()) return;
    u.phase = null;
    u.ready = true;
    if (store.ran(u.dir) !== u.steps && u.data && u.data.kind !== 'none') u.madeAt = now(); // its steps ran on this start
    store.setRan(u.dir, u.steps);
    note(u);
    watchRunning(u, gen).catch((e) => failNow(u, String((e && e.message) || e), []));
  }
  /** The address did not answer: its tunnel ends, a new one is made on the same listener (the app is told it, when it
   *  has address settings), then the wait for Ready again. Once per start. */
  async function remakeAddress(u) {
    u.remade = true;
    const old = u.pub && u.pub.tunnel;
    u.gen += 1;
    u.ready = false;
    u.phase = null;
    u.making = true;
    if (old) await tunnelsNow().stop(old).catch(() => {});
    let origin;
    try {
      origin = await makeTunnel(u);
    } finally {
      u.making = false;
    }
    const keys = u.recipe.addressEnv || [];
    if (keys.length) {
      u.restarting = true;
      try {
        await ad().stop(u.dir);
        u.env = { ...(u.env || {}), ...addressEnvOf(keys, origin) };
        await ad().start(u.dir, { chat: u.chat, env: u.env, setup: [], locks: u.recipe.locks || [], ok: [] });
      } finally {
        u.restarting = false;
      }
    }
    note(u);
    follow(u, u.gen).catch((e) => failNow(u, String((e && e.message) || e), []));
  }
  /** It failed: the reason stays to be shown (the unit stays in the map), and nothing of it runs on: its address
   *  (tunnel and listener) ends and its program stops. Remove (Stop) or Stop all clears it. */
  function failNow(u, reason, lines) {
    u.failed = { reason, lines: lines || [] };
    u.ready = false;
    u.making = false;
    u.busy = null;
    u.restarting = true; // the program's end below is this unit's own doing
    void endAddress(u).then(() => ad().stop(u.dir)).catch(() => {}).finally(() => { u.restarting = false; });
  }

  /** While it runs: the idle stop, a tunnel that ended by itself. */
  async function watchRunning(u, gen) {
    const r = runnerNow();
    const alive = () => units.get(u.id) === u && u.gen === gen;
    while (alive()) {
      await delay(o.lookMs || 5000);
      if (!alive()) return;
      const v = r.get(u.id);
      if (!v || v.state !== 'running') return;
      if (!u.pub) continue;
      const idle = idleMinutes();
      const visit = u.pub.box.visit();
      if (idle > 0 && visit.open === 0 && now() - visit.at > idle * 60_000) {
        await stop(u.dir);
        const w = units.get(u.id) || u;
        w.stoppedWhy = idleWords(idle);
        units.set(u.id, w);
        return;
      }
      if (u.pub.tunnel && !tunnelsNow().alive(u.pub.tunnel)) return void (await renew(u));
    }
  }
  /** The tunnel ended by itself: a new one on the same listener; with address settings the program starts again once. */
  async function renew(u) {
    const at = now();
    u.renewals = u.renewals.filter((t) => at - t < AGAIN_WITHIN_MS);
    if (u.renewals.length >= 1) return void failNow(u, WORDS.endedTwice, tunnelsNow().lines(u.pub.tunnel.log));
    u.renewals.push(at);
    u.gen += 1;
    u.ready = false;
    u.making = true;
    let origin;
    try {
      origin = await makeTunnel(u);
    } catch (e) {
      u.making = false;
      return void failNow(u, e.message, e.lines || []);
    }
    u.making = false;
    const keys = u.recipe.addressEnv || [];
    if (keys.length) {
      u.restarting = true;
      try {
        await ad().stop(u.dir);
        u.env = { ...u.env, ...addressEnvOf(keys, origin) };
        await ad().start(u.dir, { chat: u.chat, env: u.env, setup: [], locks: u.recipe.locks || [], ok: [] }); // a program of his found now asks again
      } finally {
        u.restarting = false;
      }
      u.renewed = true;
    }
    note(u);
    follow(u, u.gen).catch((e) => failNow(u, String((e && e.message) || e), []));
  }

  async function stop(dir) {
    const u = units.get(idOf(dir));
    if (u) {
      units.delete(u.id);
      await endAddress(u);
    }
    await ad().stop(dir);
    return view(dir);
  }

  async function restart(dir, { chat = null } = {}) {
    const u = units.get(idOf(dir));
    const r = runnerNow();
    const was = r && r.byDir ? r.byDir(dir) : null;
    if (!u || !r) {
      await ad().stop(dir);
      return start(dir, { chat: chat || (was && was.chat) || null, ok: [] }); // a program of his found now asks again
    }
    // The address stays (the tunnel leads to the unit's own listener): only the program starts again.
    u.restarting = true;
    u.gen += 1;
    u.ready = false;
    u.failed = null;
    u.stoppedWhy = null;
    u.startedAt = now();
    try {
      await ad().stop(dir);
      await ad().start(dir, { chat: chat || u.chat, env: u.env || {}, setup: [], locks: u.recipe.locks || [], ok: [] }); // a program of his found now asks again
    } finally {
      u.restarting = false;
    }
    note(u);
    follow(u, u.gen).catch((e) => failNow(u, String((e && e.message) || e), []));
    return view(dir);
  }

  /** What his phone opens: the public link itself; a unit on this computer gets its temporary address first. */
  async function phone(dir, host) {
    const u = units.get(idOf(dir));
    const s = ad().state(dir);
    if (s.state !== 'running') throw fail(409, 'The preview is not running.', 'not-running');
    if (u && u.pub && u.pub.origin && u.ready) return { url: `${u.pub.origin}/`, until: null };
    // On his domain the preview keeps its sign-in: the phone opens that address, no public tunnel is made for it.
    if (u && u.domain) return { url: `${u.domain}/`, until: null };
    if (!u || !runnerNow() || !tunnelsNow()) throw fail(501, 'On my phone is not available here yet.', 'not-yet');
    u.recipe = recipeOf(dir); // his recipe as it is now: the settings the app is told its new address as
    u.making = true;
    let origin;
    try {
      origin = await makeTunnel(u);
    } finally {
      u.making = false;
    }
    const keys = u.recipe.addressEnv || [];
    u.gen += 1;
    u.ready = false;
    u.startedAt = now();
    if (keys.length) {
      u.restarting = true;
      try {
        await ad().stop(dir);
        u.env = { ...(u.env || {}), ...addressEnvOf(keys, origin) };
        await ad().start(dir, { chat: u.chat, env: u.env, setup: [], locks: u.recipe.locks || [], ok: [] }); // a program of his found now asks again
      } finally {
        u.restarting = false;
      }
    }
    note(u);
    follow(u, u.gen).catch((e) => failNow(u, String((e && e.message) || e), []));
    for (const end = now() + answerMs + appMs; now() < end;) {
      if (u.ready && u.pub) return { url: `${u.pub.origin}/`, until: null };
      if (u.failed || units.get(u.id) !== u) break;
      await delay(250);
    }
    throw fail(502, (u.failed && u.failed.reason) || WORDS.noAnswer, 'no-answer');
  }

  /** A row of the list of every unit (docs/PREVIEW.md "All previews"). */
  const row = (v) => {
    const w = view(v.dir);
    const proj = path.basename(path.dirname(path.dirname(v.dir)));
    return { id: v.id, at: v.id, name: v.name, dir: v.dir, project: path.basename(path.dirname(v.dir)) === 'code' && proj ? proj : v.name, rel: null, label: null, state: w.state, port: v.port ?? null, address: w.address || null, public: !!w.public, startedAt: v.startedAt ?? null, lastVisit: w.lastVisit ?? null, idleMinutes: w.idleMinutes || 0, chat: v.chat || null, chatTitle: null, reason: w.reason || null, tail: w.state === 'failed' ? w.tail || [] : [] };
  };
  const list = () => {
    const r = runnerNow();
    const rows = r && r.list ? r.list().map(row) : [];
    // A unit that failed has no program any more (failNow): it is still listed, with its reason, until Remove.
    for (const u of units.values()) {
      if (!u.failed || rows.some((x) => x.id === u.id)) continue;
      rows.push(row({ id: u.id, dir: u.dir, name: path.basename(u.dir), port: null, startedAt: u.startedAt, chat: u.chat || null }));
    }
    return rows;
  };

  /** At the dashboard's start, after the runner's restore: a public unit whose program lives is taken up again with
   *  its demo-data settings and a NEW address (its tunnel ended with the dashboard: close), the program told the new
   *  one; a tunnel left by a crash ends first. A unit whose program is gone: stopped, said. */
  async function restore() {
    hook();
    const r = runnerNow();
    const t = tunnelsNow();
    if (!r || !t) return;
    for (const v of r.list()) {
      const n = r.noted ? r.noted(v.id) : null;
      if (!n || !n.public) continue;
      if (n.tunnel) await t.stop(n.tunnel).catch(() => {}); // a crash left it: it may lead to a free port
      const recipe = recipeOf(v.dir);
      const data = (o.dataPlan || dataPlan)(v.dir, recipe);
      const u = { id: v.id, dir: v.dir, chat: v.chat, recipe, data, gen: 0, pub: null, ready: false, phase: null, failed: null, needs: null, stoppedWhy: null, making: false, startedAt: now(), renewals: [], renewed: false, restarting: false, env: { ...(data.env || {}) } };
      u.steps = store.ran(v.dir);
      units.set(v.id, u);
      if (!LIVE.has(v.state)) {
        u.stoppedWhy = WORDS.wasOff;
        continue;
      }
      try {
        await newAddress(u, { renewed: 'restart' });
      } catch (e) {
        await ad().stop(v.dir).catch(() => {});
        failNow(u, String((e && e.message) || e), e.lines || []);
      }
    }
  }
  /** A new quick tunnel on the unit's listener; the program starts again with its settings (the address, the demo
   *  data) when it has address settings; then the wait for Ready. */
  async function newAddress(u, { renewed = false } = {}) {
    u.gen += 1;
    u.ready = false;
    u.making = true;
    let origin;
    try {
      origin = await makeTunnel(u);
    } finally {
      u.making = false;
    }
    const keys = u.recipe.addressEnv || [];
    u.env = { ...(u.env || {}), ...addressEnvOf(keys, origin), ...((u.data && u.data.env) || {}) };
    if (keys.length) {
      u.restarting = true;
      try {
        await ad().stop(u.dir);
        await ad().start(u.dir, { chat: u.chat, env: u.env, setup: [], locks: u.recipe.locks || [], ok: [] });
      } finally {
        u.restarting = false;
      }
    }
    if (renewed) u.renewed = renewed;
    note(u);
    follow(u, u.gen).catch((e) => failNow(u, String((e && e.message) || e), []));
  }
  /** The dashboard ends: its listener goes with this process, so the tunnel to it ends too (nothing else may be reached
   *  through it on a free port). Where terminals outlive the dashboard the program stays; the next start gives it a
   *  new address (restore). */
  async function close() {
    for (const u of units.values()) {
      u.gen += 1;
      if (!u.pub) continue;
      if (u.pub.box) await u.pub.box.close().catch(() => {});
      if (u.pub.tunnel && tunnelsNow()) await tunnelsNow().stop(u.pub.tunnel).catch(() => {});
    }
    units.clear();
  }

  const api = {
    start,
    stop,
    restart,
    view,
    phone,
    list,
    async stopAll() {
      let stopped = 0;
      for (const u of list()) {
        if (!LIVE.has(u.state) && u.state !== 'failed') continue;
        await stop(u.dir);
        stopped++;
      }
      return { stopped };
    },
    restore,
    close,
    portOf: (dir) => ad().portOf(dir),
    reload: (dir) => (ad().reload ? ad().reload(dir) : Promise.reject(fail(501, 'Preview is not available here'))),
    /** The probe word and listener of a unit's address (tests and the real run): { origin, listen, probe } or null. */
    addressOf: (dir) => {
      const u = units.get(idOf(dir));
      return u && u.pub ? { origin: u.pub.origin, listen: u.pub.box.listen, probe: u.pub.box.probe } : null;
    },
  };
  return api;
}

/** The real tunnel parts (addressfeature.mjs): for the preview feature. */
export async function realTunnels() {
  const m = await import('./addressfeature.mjs');
  const { findBin } = await import('../addons/cloudflared.mjs');
  return {
    available: () => !!findBin(),
    start: (port, { log }) => m.startTunnel(port, { log }),
    alive: (t) => m.tunnelAlive(t),
    stop: (t) => m.stopTunnel(t),
    lines: (log) => m.lastLines(log),
  };
}
export const tunnelLogExists = (id) => fs.existsSync(path.join(markDir(), `${id}.tunnel.log`));

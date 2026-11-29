// The runner of a preview (docs/PREVIEW.md): starts a project's website or app in a terminal of its own, says when it
// answers, stops it, and keeps the record. One preview per folder; its id is a hash of the folder's real path.
//
//   const r = makeRunner({ backend, madeShell, reserved, listening })
//   await r.start({ dir, chat?, port? })   -> the view, or { ask } when it cannot tell how, or throws { status, details }
//   await r.stop(id)                       -> the view
//   r.get(id) / r.list() / r.byDir(dir)    the views: { id, name, dir, state, port, kind, text, source, why, tail, exit }
//   await r.restore()                      at the dashboard's start: take up the previews whose shell is still alive
//   r.onEnd(fn)                            fn(view) when a preview stops, whatever the reason (the proxy ends its cookies)
//
// States: "starting" (the program is up, nothing answers yet), "running" (something answers on its port), "stopped" (the
// program ended, was stopped, or its shell is gone; `why` and the last lines `tail` say), "failed" (nothing answered in
// time, or the port was refused; the program may still run: Stop ends it).
//
// The program runs in a terminal tab (the backend's own shell), so the owner can open it to see the output and type. It
// is started as an ARRAY of words typed through the backend's one shell line, with every secret of the dashboard's
// environment taken out by `env -u` (secretenv.mjs: the one list) and PORT / BROWSER set. A small `sh -c` wrapper prints
// "[preview ended: exit N]" so the end and its code can be read from the screen.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkPort } from '../addons/localservice.mjs';
import { isSecretVar } from '../secretenv.mjs';
import { blockHash, isAllowed } from '../ship/allow.mjs';
import { showWords } from '../ship/project.mjs';
import { detect } from './detect.mjs';
import { readPreview, PORT_WORD } from './manifest.mjs';
import { answers, freePort, listening, ownerOfPort, portFromOutput } from './port.mjs';
import { markDir, store } from './store.mjs';

export const READY_SECONDS = 180;
export const TAIL_LINES = 40;
const ENDED = /\[preview ended: exit (\d+)\]/;
// A fixed script of ours (the backend's one shell line cannot carry $ or quotes): it runs the program it is given and
// prints its exit code when it ends. Written at each start into the state folder.
const WRAPPER = '#!/bin/sh\n"$@"\nc=$?\necho "[preview ended: exit $c]"\n';

const fail = (status, message, details = {}) => Object.assign(new Error(message), { status, details });
export const idOf = (dir) => crypto.createHash('sha256').update(dir).digest('hex').slice(0, 12);

/** The words of the program, with `{port}` put where it stands. */
const withPort = (run, port) => run.map((w) => w.split(PORT_WORD).join(String(port)));

export function makeRunner({ backend, madeShell = () => {}, reserved = () => [], dashboardPort = () => null, env = () => process.env, every = 1000, readySeconds = READY_SECONDS, platform = process.platform, find = detect, probe = answers, owner = ownerOfPort, taken = listening, free = freePort, project = readPreview } = {}) {
  const live = new Map(); // id → record (the one the views are made from)
  const timers = new Map(); // id → timer
  const ends = new Set();

  const view = (r) => ({ id: r.id, name: path.basename(r.dir), dir: r.dir, state: r.state, port: r.port, kind: r.kind, text: r.text, source: r.source, why: r.why || null, tail: r.tail || [], exit: r.exit ?? null, shell: r.shell, startedAt: r.startedAt, chat: r.chat || null });
  const save = (r) => store.put({ id: r.id, dir: r.dir, shell: r.shell, mark: r.mark, port: r.port, kind: r.kind, text: r.text, source: r.source, state: r.state, why: r.why || null, startedAt: r.startedAt, chat: r.chat || null, readPort: !!r.readPort });

  async function capture(r) {
    try {
      const text = await backend.capture(r.termId || r.shell, TAIL_LINES * 2);
      const lines = String(text).split('\n').map((l) => l.replace(/\s+$/, ''));
      while (lines.length && !lines[lines.length - 1]) lines.pop();
      return lines.slice(-TAIL_LINES);
    } catch {
      return r.tail || [];
    }
  }

  function settle(r, state, why = null) {
    if (r.state === 'stopped' && state !== 'stopped') return;
    const was = r.state;
    r.state = state;
    r.why = why;
    save(r);
    if (state === 'stopped' && was !== 'stopped') for (const fn of ends) {
      try {
        fn(view(r));
      } catch {
        /* a listener's fault is its own */
      }
    }
  }

  async function ended(r, why) {
    r.tail = await capture(r);
    const m = [...r.tail].reverse().map((l) => ENDED.exec(l)).find(Boolean);
    r.exit = m ? Number(m[1]) : null;
    r.tail = r.tail.filter((l) => !ENDED.test(l));
    // Our own end line is printed only when the program ends by itself; with none, something ended it from outside.
    settle(r, 'stopped', why || (r.exit !== null ? `It stopped: exit code ${r.exit}.` : 'Its terminal was closed.'));
  }

  /** One look at a preview that is starting or running. */
  async function tick(r, n) {
    if (r.state === 'stopped' || r.busy) return;
    r.busy = true;
    try {
      const alive = fs.existsSync(r.mark);
      if (!alive || n % 3 === 0) {
        const there = (await backend.list()).some((t) => t.session === r.shell);
        if (!there) return void (await ended(r, 'Its terminal was closed.'));
      }
      if (!alive) return void (await ended(r, null));
      if (r.readPort && r.state === 'starting' && n % 2 === 0) {
        const lines = await capture(r);
        const p = portFromOutput(lines.join('\n'));
        if (p && p !== r.port) {
          const c = checkPort(p, dashboardPort());
          if (c.error || reserved().includes(p)) {
            r.tail = lines;
            return void settle(r, 'failed', c.error || 'That port is not for a preview.');
          }
          r.port = p;
          save(r);
        }
      }
      if (r.state === 'starting') {
        if (await probe(r.port)) settle(r, 'running');
        else if (Date.now() - r.startedAt > readySeconds * 1000) {
          r.tail = await capture(r);
          settle(r, 'failed', `Nothing answered on port ${r.port} within ${Math.round(readySeconds / 60)} minutes.`);
        }
      } else if (r.state === 'running' && n % 5 === 0) {
        r.tail = []; // the tail is read when something is wrong, not while it runs
      }
    } finally {
      r.busy = false;
    }
  }

  function watch(r) {
    let n = 0;
    clearInterval(timers.get(r.id));
    // While it starts the program is asked every quarter second at most (Open appears at once); then at the regular pace.
    const next = () => {
      const t = setTimeout(() => {
        n += 1;
        tick(r, n).catch(() => {}).finally(() => { if (timers.get(r.id) === t) next(); });
      }, r.state === 'starting' ? Math.min(every, 250) : every);
      t.unref?.();
      timers.set(r.id, t);
    };
    next();
    tick(r, 0).catch(() => {});
  }
  const unwatch = (id) => {
    clearInterval(timers.get(id));
    timers.delete(id);
  };

  /** How to start `dir`: { run | argv, env, port, kind, text, source, readPort } or { ask } (what to ask). */
  function plan(dir, p, typed = false) {
    const mine = store.command(dir);
    const from = (run, port, source, kind) => {
      const number = !typed && Number.isInteger(port) ? port : null; // a port he typed now beats the project's own
      const useP = number ?? p;
      const argv = withPort(run, useP);
      return { argv, env: { PORT: String(useP), BROWSER: 'none' }, port: useP, number, kind, text: showWords(argv), source, readPort: number === null && !run.some((w) => w.includes(PORT_WORD)) };
    };
    if (mine) return from(mine.run, mine.port === 'auto' || mine.port === PORT_WORD ? null : mine.port, 'confirmed', 'custom');
    const pj = project(dir);
    if (pj.block) {
      if (isAllowed(dir, 'preview', pj.block)) return from(pj.block.run, Number.isInteger(pj.block.port) ? pj.block.port : null, 'project', 'custom');
      return { ask: { kind: 'confirm', words: pj.block.run, text: showWords(pj.block.run), seen: blockHash(pj.block), port: pj.block.port } };
    }
    const d = find(dir, p);
    if (d) {
      return { argv: d.argv, env: d.env, port: p, number: null, kind: d.kind, text: d.text, source: 'detected', readPort: d.readPort };
    }
    return { ask: { kind: 'command', guess: '', port: 'auto', error: pj.error || null } };
  }

  async function refuse(port) {
    const c = checkPort(port, dashboardPort());
    if (c.error) throw fail(400, c.error, { code: 'port-refused', port });
    if (reserved().includes(port)) throw fail(400, 'That port is Hoprig\'s own.', { code: 'port-refused', port });
    if (await taken(port)) {
      const o = await owner(port);
      const who = o && o.name ? ` by ${o.name}${o.pid ? ` (pid ${o.pid})` : ''}` : '';
      throw fail(409, `Port ${port} is used${who}.`, { code: 'port-taken', port, owner: o });
    }
  }

  async function start({ dir, chat = null, port = null }) {
    if (platform === 'win32') throw fail(501, 'Preview needs Linux or macOS for now.', { code: 'platform' });
    const id = idOf(dir);
    const was = live.get(id);
    if (was && (was.state === 'starting' || was.state === 'running')) return view(was);
    if (was) await stop(id).catch(() => {}); // failed or stopped: its terminal goes before a new one is made
    let wanted = null;
    if (port !== null && port !== undefined && port !== 'auto') {
      wanted = Number(port);
      if (!Number.isInteger(wanted)) throw fail(400, 'The port is a number from 1 to 65535.');
    }
    const pick = wanted ?? (await free([...reserved(), ...(dashboardPort() ? [dashboardPort()] : [])]));
    const pl = plan(dir, pick, wanted !== null);
    if (pl.ask) return { ask: pl.ask };
    if (wanted !== null || pl.number !== null) await refuse(pl.port);
    const p = pl.port;
    const argv = pl.argv;
    const gone = Object.keys(env()).filter((k) => isSecretVar(k)).flatMap((k) => ['-u', k]);
    const mark = path.join(markDir(), `${id}.mark`);
    fs.mkdirSync(markDir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(mark, `${Date.now()}\n`, { mode: 0o600 });
    const wrap = path.join(markDir(), 'run.sh');
    fs.writeFileSync(wrap, WRAPPER, { mode: 0o700 });
    const line = ['sh', wrap, 'env', ...gone, ...Object.entries({ ...pl.env, PORT: String(p) }).map(([k, v]) => `${k}=${v}`), ...argv];
    const taken2 = new Set((await backend.list()).map((t) => t.session));
    let name = `preview-${id.slice(0, 6)}`;
    for (let i = 2; taken2.has(name); i += 1) name = `preview-${id.slice(0, 6)}-${i}`;
    let made;
    try {
      made = await backend.create({ name, dir, argv: line, mark });
    } catch (e) {
      fs.rmSync(mark, { force: true });
      throw fail(500, `The terminal could not be made: ${String(e.message).slice(0, 200)}`);
    }
    if (chat) madeShell(chat, made.name || name);
    const r = { id, dir, shell: made.name || name, termId: made.id, mark, port: p, kind: pl.kind, text: pl.text, source: pl.source, state: 'starting', why: null, startedAt: Date.now(), chat, tail: [], readPort: pl.readPort };
    live.set(id, r);
    save(r);
    watch(r);
    return view(r);
  }

  async function stop(id) {
    const r = live.get(id);
    if (!r) throw fail(404, 'There is no such preview.');
    unwatch(id);
    const wasOver = r.state === 'stopped';
    r.tail = wasOver ? r.tail : await capture(r);
    try {
      await backend.kill(r.shell);
    } catch {
      /* the terminal is gone already */
    }
    fs.rmSync(r.mark, { force: true });
    if (!wasOver) settle(r, 'stopped', 'Stopped.');
    // The port must be free within 5 s: the whole tree was ended with the terminal. Said, not assumed.
    const gone = wasOver ? true : await freedIn(r.port, 5000);
    live.delete(id);
    store.drop(id);
    return { ...view(r), freed: gone };
  }

  async function freedIn(port, ms) {
    const until = Date.now() + ms;
    for (;;) {
      if (!(await probe(port))) return true;
      if (Date.now() >= until) return false;
      await new Promise((res) => setTimeout(res, 100));
    }
  }

  async function restore() {
    const now = new Set((await backend.list().catch(() => [])).map((t) => t.session));
    for (const rec of store.records()) {
      if (typeof rec.id !== 'string' || typeof rec.dir !== 'string' || live.has(rec.id)) continue;
      const r = { ...rec, tail: [], termId: null };
      const up = ['starting', 'running'].includes(rec.state) && now.has(rec.shell) && typeof rec.mark === 'string' && fs.existsSync(rec.mark);
      if (!up) {
        if (['starting', 'running'].includes(rec.state)) {
          r.state = 'stopped';
          r.why = 'Stopped (Hoprig restarted).';
          store.put({ ...rec, state: 'stopped', why: r.why });
        }
        live.set(r.id, r);
        continue;
      }
      r.termId = (await backend.list().catch(() => [])).find((t) => t.session === rec.shell)?.id || null;
      r.state = (await probe(r.port)) ? 'running' : 'starting';
      r.startedAt = Date.now();
      live.set(r.id, r);
      watch(r);
    }
  }

  return {
    start,
    stop,
    restore,
    get: (id) => (live.has(id) ? view(live.get(id)) : null),
    byDir: (dir) => (live.has(idOf(dir)) ? view(live.get(idOf(dir))) : null),
    list: () => [...live.values()].map(view),
    plan: (dir) => {
      const p = plan(dir, PORT_WORD); // the words as they would run, with {port} where Hoprig puts the port
      return p.ask ? { ask: p.ask } : { source: p.source, kind: p.kind, text: p.text };
    },
    onEnd: (fn) => (ends.add(fn), () => ends.delete(fn)),
    close() {
      for (const id of [...timers.keys()]) unwatch(id);
    },
  };
}

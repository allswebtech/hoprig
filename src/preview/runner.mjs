// The runner of a preview (docs/PREVIEW.md): starts a project's website or app in a terminal of its own, says when it
// answers, stops it, and keeps the record. One preview per folder; its id is a hash of the folder's real path.
//
//   const r = makeRunner({ backend, madeShell, reserved, listening })
//   await r.start({ dir, chat?, port? })   -> the view, or { ask } when it cannot tell how, or throws { status, details }
//   await r.stop(id)                       -> the view
//   await r.reload(id)                     a Flutter app's hot restart (R typed into its terminal) once a page of the app has
//                                          connected, and the tool's answer: the view with reloaded 'restart' (the tool
//                                          said it restarted) | 'waiting' (no page connected yet: nothing is typed, the
//                                          press is REMEMBERED and sent the moment a page connects; view.restart says how
//                                          it goes) | 'failed' (no answer in time: the change is not in) | 'again' (the
//                                          tool ended on it: the runner starts it again once, by itself)
//   r.get(id) / r.list() / r.byDir(dir)    the views: { id, name, dir, state, port, kind, text, source, why, tail, exit }
//   await r.restore()                      at the dashboard's start: take up the previews whose shell is still alive
//   r.onEnd(fn)                            fn(view) when a preview stops, whatever the reason (the proxy ends its cookies)
//
// States: "starting" (the program is up, not ready yet), "running" (ready by its kind's rule, adapter.mjs readyRule: most
// kinds when something answers on the port, a Flutter app when its build is served), "stopped" (the
// program ended, was stopped, or its shell is gone; `why` and the last lines `tail` say), "failed" (nothing answered in
// time, or the port was refused; the program may still run: Stop ends it).
//
// The program runs in a terminal tab (the backend's own shell), so the owner can open it to see the output and type. It
// is started as an ARRAY of words typed through the backend's one shell line, with every secret of the dashboard's
// environment taken out by `env -u` (secretenv.mjs: the one list) and PORT / BROWSER set. A small `sh -c` wrapper prints
// "[preview ended: exit N]" so the end and its code can be read from the screen.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkPort } from '../addons/localservice.mjs';
import { isSecretVar } from '../secretenv.mjs';
import { blockHash, isAllowed } from '../ship/allow.mjs';
import { showWords } from '../ship/project.mjs';
import { detect } from './detect.mjs';
import { readPreview, PORT_WORD } from './manifest.mjs';
import { readyRule, reloadRule } from './adapter.mjs';
import { answers, flutterBuilt, flutterServed, freePort, listening, ownerOfPort, portFromOutput } from './port.mjs';
import { markDir, store, tempDir, tempRoot } from './store.mjs';

export const READY_SECONDS = 180;
export const TAIL_LINES = 40;
const ENDED = /\[preview ended: exit (\d+)\]/;
// `flutter run -d web-server` prints "Debug service listening on ws://…" when the first page of the app connects to it
// (seen on a real run: never before, and not for a page loaded while it still built). Before that line nothing can be
// restarted: R then says "No client connected", and with a page that loaded while it built R ENDS the tool ("Hot restart
// requested before application started", exit 1).
const FLUTTER_CONNECTED = /Debug service listening on ws:|Restarted application in/;
const RESTART_DONE = /Restarted application in/;
const RESTART_NONE = /No client connected/;
const RESTART_FAILED = /Hot restart failed/;
export const RESTART_WAIT_MS = 15_000;
// A Reload pressed while no page of the app is connected waits this long for one (the app opened at Ready connects in
// about 4 s on a small computer; a page loaded again to connect, a few more): after it, the sheet says it is not in.
export const PENDING_MS = 30_000;
// A Flutter app that ends this soon after a Reload ended on it (not by itself): it is started again, once.
export const AGAIN_MS = 60_000;
// eslint-disable-next-line no-control-regex
const plain = (lines) => lines.map((l) => String(l).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()).filter(Boolean);
// A fixed script of ours (the backend's one shell line cannot carry $ or quotes): it runs the program it is given and
// prints its exit code when it ends. Written at each start into the state folder.
// With `--pgid FILE` first it writes its process group there (a build's leftovers are ended by it: endGroup).
const WRAPPER = '#!/bin/sh\nif [ "$1" = --pgid ]; then ps -o pgid= -p $$ > "$2"; shift 2; fi\n"$@"\nc=$?\necho "[preview ended: exit $c]"\n';

const fail = (status, message, details = {}) => Object.assign(new Error(message), { status, details });

/**
 * The terminal line that runs `argv` with `add` put into its environment and every secret of the dashboard's taken out
 * (`env -u`), and the mark file that is there while it runs (the backend removes it when the program ends). The wrapper
 * prints "[preview ended: exit N]" at the end. A preview's start and the APK build (apk.mjs) both start this way.
 */
export function launchLine(id, argv, add, env = process.env, { group = false } = {}) {
  const gone = Object.keys(env).filter((k) => isSecretVar(k)).flatMap((k) => ['-u', k]);
  const mark = path.join(markDir(), `${id}.mark`);
  fs.mkdirSync(markDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(mark, `${Date.now()}\n`, { mode: 0o600 });
  const wrap = path.join(markDir(), 'run.sh');
  fs.writeFileSync(wrap, WRAPPER, { mode: 0o700 });
  const pg = group ? path.join(markDir(), `${id}.pgid`) : null;
  if (pg) fs.rmSync(pg, { force: true });
  return { mark, group: pg, line: ['sh', wrap, ...(pg ? ['--pgid', pg] : []), 'env', ...gone, ...Object.entries(add).map(([k, v]) => `${k}=${v}`), ...argv] };
}

/** A fresh temp folder of its own for the program of `id` (what an earlier run left is removed): the words for its
 *  environment. Only ever under Hoprig's own folder (store.mjs tempRoot). */
export function ownTemp(id) {
  const d = tempDir(id);
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return { TMPDIR: d, TMP: d, TEMP: d };
}
/** Its temp folder goes (Stop, the end of a build, a failed start). */
export function dropTemp(id) {
  try {
    fs.rmSync(tempDir(id), { recursive: true, force: true, maxRetries: 2 });
  } catch { /* a file still held: the start-up sweep takes it */ }
}
/** At the dashboard's start: the temp folders whose program is not running (a crash's leftovers) go. */
export function sweepTemp(keep = () => false, match = () => true) {
  let names = [];
  try {
    names = fs.readdirSync(tempRoot());
  } catch { /* none yet */ }
  for (const n of names) if (match(n) && !keep(n)) dropTemp(n);
}

let ownGroup;
const groupOfMine = () => {
  if (ownGroup === undefined) {
    try {
      ownGroup = Number(String(execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { timeout: 5000 })).trim()) || null;
    } catch {
      ownGroup = null;
    }
  }
  return ownGroup;
};
const groupAlive = (pgid, kill) => {
  try {
    kill(-pgid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * End every process still in the group the wrapper wrote to `file` (launchLine { group: true }): what a build left
 * behind when it ended, or all of it at Stop. TERM, up to `ms` to go, then KILL. Never the dashboard's own group, never
 * 0 or 1. → true when nothing of the group is left (also when there was nothing). Not on Windows (no such groups).
 */
export async function endGroup(file, { ms = 3000, kill = process.kill.bind(process), own = groupOfMine, platform = process.platform } = {}) {
  if (!file || platform === 'win32') return true;
  let pgid = null;
  try {
    pgid = Number(fs.readFileSync(file, 'utf8').trim());
  } catch {
    return true; // the build never started its wrapper
  }
  fs.rmSync(file, { force: true });
  return endPgid(pgid, { ms, kill, own, platform });
}

/** End the process group `pgid` (TERM, up to `ms`, then KILL): endGroup's second half, for a group id known already. */
export async function endPgid(pgid, { ms = 3000, kill = process.kill.bind(process), own = groupOfMine, platform = process.platform } = {}) {
  if (platform === 'win32') return true;
  if (!Number.isInteger(pgid) || pgid <= 1 || pgid === own() || pgid === process.pid) return true;
  if (!groupAlive(pgid, kill)) return true;
  try {
    kill(-pgid, 'SIGTERM');
  } catch { /* gone meanwhile */ }
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!groupAlive(pgid, kill)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  try {
    kill(-pgid, 'SIGKILL');
  } catch { /* gone meanwhile */ }
  return !groupAlive(pgid, kill);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The home folders a line may name: this process's (HOME) and the user's own as the system names it (a dashboard
 *  started with a HOME of its own still runs tools from there). */
export const homes = () => {
  let own = null;
  try {
    own = os.userInfo().homedir;
  } catch { /* no entry for this user */ }
  return [...new Set([os.homedir(), own].filter(Boolean))];
};
/** `l` with each home folder of `home` (one path or a list) written as ~ (only where it is the whole folder name). */
export function homeAsTilde(l, home = homes()) {
  // The longest first, so that a home inside another is cut whole; / alone is never cut.
  for (const one of [home].flat().filter((x) => x && x !== '/').map((x) => x.replace(/\/+$/, '')).sort((a, b) => b.length - a.length)) {
    // The folder ends there: a /, a space, a quote or a sign after it, or the end of the line (/home/ab is not /home/abc).
    l = l.replace(new RegExp(`${escapeRe(one)}(?=$|[/\\s'"\`:;,)}>\\]])`, 'g'), '~');
  }
  return l;
}

// A shell prompt line (user@host:folder$): the terminal's own, after the program ended, never a line of the program.
export const PROMPT = /^[\w.-]+@[\w.-]+:.*[$#%>]$/;

/** The last lines a preview keeps to show: without the terminal's prompt, the home folder written as ~. */
export const keptTail = (lines, home = homes()) => lines.filter((l) => !PROMPT.test(String(l).trimEnd())).map((l) => homeAsTilde(l, home));

/** The exit code our wrapper printed in `lines` (the last one), or null; and the lines without it. */
export function endOf(lines) {
  const m = [...lines].reverse().map((l) => ENDED.exec(l)).find(Boolean);
  return { exit: m ? Number(m[1]) : null, lines: lines.filter((l) => !ENDED.test(l)) };
}

/** A terminal name of `base` that no terminal has yet: base, base-2, … */
export async function freeName(backend, base) {
  const taken = new Set((await backend.list()).map((t) => t.session));
  let name = base;
  for (let i = 2; taken.has(name); i += 1) name = `${base}-${i}`;
  return name;
}
export const idOf = (dir) => crypto.createHash('sha256').update(dir).digest('hex').slice(0, 12);

/** The words of the program, with `{port}` put where it stands. */
const withPort = (run, port) => run.map((w) => w.split(PORT_WORD).join(String(port)));

export function makeRunner({ backend, madeShell = () => {}, reserved = () => [], dashboardPort = () => null, env = () => process.env, every = 1000, readySeconds = READY_SECONDS, restartWaitMs = RESTART_WAIT_MS, pendingMs = PENDING_MS, platform = process.platform, find = detect, probe = answers, built = flutterBuilt, owner = ownerOfPort, taken = listening, free = freePort, project = readPreview } = {}) {
  const live = new Map(); // id → record (the one the views are made from)
  const timers = new Map(); // id → timer
  const ends = new Set();

  const view = (r) => ({ id: r.id, name: path.basename(r.dir), dir: r.dir, state: r.state, port: r.port, kind: r.kind, text: r.text, source: r.source, why: r.why || null, tail: r.tail || [], exit: r.exit ?? null, shell: r.shell, startedAt: r.startedAt, chat: r.chat || null, connected: !!r.connected, again: !!r.again, restart: r.restart ? { state: r.restart.state, at: r.restart.at, why: r.restart.why || null } : null });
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
    // A Flutter app's web version is the Web look of a mobile app: its start time is the one the device sheet shows.
    if (was === 'starting' && state === 'running' && r.kind === 'flutter' && r.timed) store.measure('web', Math.round((Date.now() - r.startedAt) / 1000));
    if (state === 'stopped' && was !== 'stopped') for (const fn of ends) {
      try {
        fn(view(r));
      } catch {
        /* a listener's fault is its own */
      }
    }
  }

  async function ended(r, why) {
    const e = endOf(await capture(r));
    r.exit = e.exit;
    r.tail = keptTail(e.lines);
    // Its lines are read: the terminal (left at its shell prompt) goes, so no dead preview-… row stays in the session
    // list. The sheet shows the kept lines.
    try {
      await backend.kill(r.shell);
    } catch { /* gone already */ }
    dropTemp(r.id); // the program ended: nothing of it uses its temp folder any more
    // Our own end line is printed only when the program ends by itself; with none, something ended it from outside.
    settle(r, 'stopped', why || (r.exit !== null ? `It stopped: exit code ${r.exit}.` : 'Its terminal was closed.'));
  }

  /**
   * Is it ready (adapter.mjs readyRule)? Most kinds: something answers on the port. A Flutter app: its tool printed
   * that the build is served (seen once is kept: the line may scroll away) AND the built script answers.
   */
  async function isReady(r) {
    if (readyRule(r.kind).how !== 'flutter') return probe(r.port);
    if (!r.served) r.served = flutterServed((await capture(r)).join('\n'));
    return r.served && (await built(r.port));
  }

  /** A Flutter app that ended within AGAIN_MS of a Reload, not started again for it yet: it is started again now. */
  const endedOnReload = (r) => r.kind === 'flutter' && !!r.launch && !!r.reloadAt && Date.now() - r.reloadAt < AGAIN_MS && !r.relaunched;

  /** Start the program of `r` in a new terminal (the old one goes). Its record stays: the same id, port and address. */
  async function launch(r) {
    const { mark, line } = launchLine(r.id, r.launch.argv, { ...r.launch.env, ...ownTemp(r.id) }, env());
    const name = await freeName(backend, `preview-${r.id.slice(0, 6)}`);
    let made;
    try {
      made = await backend.create({ name, dir: r.dir, argv: line, mark });
    } catch (e) {
      fs.rmSync(mark, { force: true });
      dropTemp(r.id);
      throw e;
    }
    if (r.chat) madeShell(r.chat, made.name || name);
    Object.assign(r, { shell: made.name || name, termId: made.id, mark });
  }

  /**
   * It ended on a Reload (the tool refused the hot restart): started again once, in the same record, so its address
   * and the owner's sign-in stay; it is "starting" (the proxy's waiting page) until Ready, then says so in one line.
   */
  async function startAgain(r) {
    r.relaunched = true;
    const old = r.shell;
    try {
      await backend.kill(old);
    } catch { /* gone already */ }
    if (!(await freedIn(r.port, 5000))) return void (await ended(r, null));
    try {
      await launch(r);
    } catch {
      return void (await ended(r, null));
    }
    Object.assign(r, { state: 'starting', why: null, startedAt: Date.now(), timed: false, served: false, connected: false, again: true, tail: [], exit: null, restart: null }); // built anew from the files: the change is in
    save(r);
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
      if (!alive && endedOnReload(r)) return void (await startAgain(r));
      if (!alive) return void (await ended(r, null));
      if (r.readPort && r.state === 'starting' && n % 2 === 0) {
        const lines = await capture(r);
        const p = portFromOutput(lines.join('\n'));
        if (p && p !== r.port) {
          const c = checkPort(p, dashboardPort());
          if (c.error || reserved().includes(p)) {
            r.tail = keptTail(lines);
            return void settle(r, 'failed', c.error || 'That port is not for a preview.');
          }
          r.port = p;
          save(r);
        }
      }
      if (r.state === 'starting') {
        const rule = readyRule(r.kind);
        const bound = rule.seconds ?? readySeconds;
        if (await isReady(r)) {
          r.relaunched = false; // a later Reload that ends it again is started again again
          settle(r, 'running');
        }
        else if (Date.now() - r.startedAt > bound * 1000) {
          r.tail = keptTail(await capture(r));
          const min = Math.round(bound / 60);
          settle(r, 'failed', rule.how === 'flutter' ? `The app did not finish building within ${min} minutes.` : `Nothing answered on port ${r.port} within ${min} minutes.`);
        }
      } else if (r.state === 'running' && r.kind === 'flutter' && (!r.connected || pendingRestart(r))) {
        const lines = await capture(r);
        if (!r.connected) r.connected = FLUTTER_CONNECTED.test(lines.join('\n')); // seen once is kept: the line may scroll away
        await followRestart(r, lines);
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
    const r = { id, dir, port: p, kind: pl.kind, text: pl.text, source: pl.source, state: 'starting', why: null, chat, tail: [], readPort: pl.readPort, timed: true, launch: { argv: pl.argv, env: { ...pl.env, PORT: String(p) } } }; // timed: started here, not taken up after a restart
    try {
      await launch(r);
    } catch (e) {
      throw fail(500, `The terminal could not be made: ${String(e.message).slice(0, 200)}`);
    }
    r.startedAt = Date.now();
    live.set(id, r);
    save(r);
    watch(r);
    return view(r);
  }

  async function stop(id) {
    const r = live.get(id);
    if (!r) throw fail(404, 'There is no such preview.');
    unwatch(id);
    r.stopping = true; // a Reload under way says "stopped", never "started again", when the mark file goes below
    const wasOver = r.state === 'stopped';
    r.tail = wasOver ? r.tail : keptTail(await capture(r));
    try {
      await backend.kill(r.shell);
    } catch {
      /* the terminal is gone already */
    }
    fs.rmSync(r.mark, { force: true });
    dropTemp(r.id);
    if (!wasOver) settle(r, 'stopped', 'Stopped.');
    // The port must be free within 5 s: the whole tree was ended with the terminal. Said, not assumed.
    const gone = wasOver ? true : await freedIn(r.port, 5000);
    live.delete(id);
    store.drop(id);
    return { ...view(r), freed: gone };
  }

  // A Reload's way (r.restart): { state: 'waiting' (no page of the app connected: remembered) | 'restarting' (R typed) |
  // 'done' (the tool printed that it restarted) | 'failed' (why: 'no-app' none connected within pendingMs, 'no-answer'
  // the tool said nothing within restartWaitMs), at (the press), sent (R typed), base (the screen when R was typed) }.
  const pendingRestart = (r) => !!r.restart && (r.restart.state === 'waiting' || r.restart.state === 'restarting');

  /** R typed into the tool's terminal, for the press made at `at`. */
  async function sendRestart(r, lines) {
    r.again = false;
    r.reloadAt = Date.now();
    r.restart = { state: 'restarting', at: r.restart ? r.restart.at : Date.now(), sent: Date.now(), base: lines.join('\n') };
    await backend.sendText(r.termId || r.shell, 'R');
  }

  /** One look at a Reload under way, from the screen `lines`: sent when a page connected, read, or ended by its bound. */
  async function followRestart(r, lines) {
    const x = r.restart;
    if (!pendingRestart(r)) return;
    if (x.state === 'waiting') {
      if (r.connected) return sendRestart(r, lines);
      if (Date.now() - x.at > pendingMs) r.restart = { ...x, state: 'failed', why: 'no-app' };
      return;
    }
    if (lines.join('\n') !== x.base) {
      const last = plain(lines).at(-1) || '';
      if (RESTART_DONE.test(last)) return void (r.restart = { ...x, state: 'done', why: null });
      if (RESTART_NONE.test(last)) { // the page that had connected is gone (a closed tab, the Check's browser): wait for one again
        r.connected = false;
        r.restart = { ...x, state: 'waiting', base: lines.join('\n') };
        return;
      }
    }
    if (Date.now() - x.sent > restartWaitMs) r.restart = { ...x, state: 'failed', why: 'no-answer' };
  }

  /**
   * Reload of a Flutter app's web look (design B, section 8): the hot restart, the R key typed into its terminal, only
   * once a page of the app has connected (FLUTTER_CONNECTED). Before that nothing is typed (R would do nothing, or end
   * the tool): the press is remembered and tick types R the moment a page connects ('waiting'). With a page connected
   * it waits for the tool's answer (a restart takes a second or two): 'restart' only when the tool says it restarted,
   * 'waiting' when the tool says no page is connected, 'failed' when it says nothing in time (the change is not in),
   * 'again' when the tool ended on it (tick starts it again once, from the files: the change is in then).
   */
  const stoppedOnReload = () => fail(409, 'The preview was stopped.', { code: 'not-running' });

  async function reload(id) {
    const r = live.get(id);
    if (!r || r.state !== 'running') throw fail(409, 'The preview is not running.', { code: 'not-running' });
    if (reloadRule(r.kind).how !== 'restart') throw fail(409, 'Reload is the hot restart of a Flutter app; a website reloads in the browser.', { code: 'not-flutter' });
    const before = await capture(r);
    if (!r.connected) r.connected = FLUTTER_CONNECTED.test(before.join('\n'));
    if (!r.connected) {
      r.restart = { state: 'waiting', at: Date.now() }; // a second press while it waits is the same change: a new bound
      return { ...view(r), reloaded: 'waiting' };
    }
    r.restart = { state: 'restarting', at: Date.now() };
    await sendRestart(r, before);
    for (;;) {
      await new Promise((res) => setTimeout(res, 150));
      if (r.stopping) throw stoppedOnReload();
      if (r.state !== 'running' || !fs.existsSync(r.mark)) return { ...view(r), reloaded: 'again' };
      if (r.restart && r.restart.state === 'restarting') await followRestart(r, await capture(r));
      const st = r.restart ? r.restart.state : 'done';
      if (st === 'done') return { ...view(r), reloaded: 'restart' };
      if (st === 'waiting') return { ...view(r), reloaded: 'waiting' };
      if (st === 'failed') {
        // It ends right after "Hot restart failed": a moment more, so that the new start is what is said.
        await new Promise((res) => setTimeout(res, 1000));
        if (r.stopping) throw stoppedOnReload();
        return { ...view(r), reloaded: r.state !== 'running' || !fs.existsSync(r.mark) ? 'again' : 'failed' };
      }
    }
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
      // Taken up after a restart, a Flutter app's served line may have scrolled away: its built script is the proof.
      if (readyRule(r.kind).how === 'flutter' && (await built(r.port))) r.served = true;
      r.state = (await isReady(r)) ? 'running' : 'starting';
      r.startedAt = Date.now();
      live.set(r.id, r);
      watch(r);
    }
    const up = (n) => live.has(n) && ['starting', 'running'].includes(live.get(n).state);
    sweepTemp(up, (n) => /^[0-9a-f]{12}$/.test(n)); // a preview's own; an APK build's (apk-…) is apk.mjs's
  }

  return {
    start,
    stop,
    reload,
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

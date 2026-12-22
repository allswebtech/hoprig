// The Android emulator of a mobile preview (design B, ADDENDUM 2, parts 1 to 3 and 6; build list row 17): ONE per
// computer, started headless on the owner's press, said ready only when the device has really booted, stopped after 30
// minutes unused and at Hoprig's stop. The seam the screen viewer builds against (fixed between the two lanes):
//
//   status(id)          -> { state: 'off' | 'starting' | 'ready' | 'failed' | 'stopping', serial, width, height, since,
//                          error, note }
//                          width and height: the device's own pixels (known once it is ready); note: why it went off;
//                          stopping: the last run's emulator still saves its state and ends (a start waits for it)
//   start(id, { avd })  -> the status (a start that runs is joined; another phone running: refused, 409; while the last
//                          run's emulator still ends, it waits until that one is gone, then starts)
//   stop(id)            -> the status at once ('stopping'): the emulator ends behind it (below)
//   install(id, apk)    -> true, after `adb install -r -t` said Success
//   screen(id)          -> a Node readable stream of H.264 Annex-B video of the screen, with width and height (the
//                          video's pixels, at most SCREEN_MAX tall) and deviceWidth and deviceHeight set before the first
//                          byte; from the device's own screen recorder (`adb exec-out screenrecord`), started again when
//                          it ends at its time limit
//   input(id, event)    -> true; { type: 'tap', x, y } | { type: 'swipe', x1, y1, x2, y2, ms } |
//                          { type: 'key', key: 'back' | 'home' | 'recents' | 'enter' | 'delete' } | { type: 'text', text },
//                          in the DEVICE's pixels: a tap through the emulator's own console (its touch screen's down
//                          and up: a few ms, also while the phone is busy), the rest through adb's own `input` command
//                          (one at a time per emulator, in the order they came; INPUT_WAITING may wait)
//   shot(id)            -> a PNG buffer (`adb exec-out screencap -p`)
//
// `id` is whoever started it (the project's preview id). One emulator runs per computer: a start for another id while
// the same phone runs takes it over (the device is one; the other project's app stays installed on it).
//
// The phone keeps its state, as a real phone does and as Android Studio runs it: the emulator's own quick boot (a start
// loads its snapshot when it has a usable one; the normal end saves one). Stop answers at once: the screen, the presses
// and the app go, and the emulator is asked to end the normal way (its console's `kill`, which saves its state) and is
// given END_MS for it, its status 'stopping' meanwhile; past that its group is ended (that session's state is lost, the
// next start may be a full one: a line in the log). Such a dialog is never saved into a snapshot (devicefront.mjs): a
// not-responding dialog gets its own Wait pressed first (measured on a small computer: System UI's comes 7 to 10 s after
// every snapshot start and stays until a button is pressed; Back does not close it, Wait does), the dialog is looked
// for again for WAIT_GONE_MS at most (one that comes next gets its Wait too, WAITS in all), and the normal end follows only when nothing is in front any more; no Wait button
// found, a dialog still there, a stopped-app dialog, or a phone not booted yet: ended at once without saving (the next
// start comes from its earlier state). Each way is one line in the log; lastEnd() says whether it was saved. Hoprig's stop asks the same normal end but
// waits CLOSE_MS at most (its whole stop has 10 s).
//
// Ready means: the system's own `sys.boot_completed` property is 1 AND the first screen picture is not blank
// (src/check/blank.mjs). A start that does not get there within BOOT_SECONDS, or whose program ends, says why in one
// plain line and leaves no process: the emulator runs in a process group of its own (spawned detached; its group id and
// its phone are written down, so a leftover of a dashboard that crashed is ended at the next start, and only when that
// group's leader is still the SDK's emulator started with `-avd <that phone>`: a number reused by another program is
// never ended, its record is only dropped).
// Every program is started from the SDK's own folder by its full path, with an array of words and the dashboard's
// secrets taken out of the environment.
import { execFile, execFileSync, spawn as realSpawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { isBlank } from '../check/blank.mjs';
import { parseFront } from './devicefront.mjs';
import { withoutSecrets } from '../secretenv.mjs';
import { ensureAdbServer } from './adbserver.mjs';
import { endPgid } from './runner.mjs';
import { markDir, store } from './store.mjs';

export const OWN_AVD = 'hoprig-phone'; // the phone Hoprig makes on Set up (emusetup.mjs)
export const BOOT_SECONDS = 240; // a cold first boot on a small computer; a snapshot start takes seconds
export const IDLE_MINUTES = 30;
export const END_MS = 60_000; // the normal end (it saves the phone's state) at most: 10 to 19 s measured on a small computer
export const CLOSE_MS = 4000; // Hoprig's stop: the normal end at most this long (its whole stop has 10 s, its terminals need the rest)
export const KILL_MS = 2000; // the console's answer to the kill at most
export const FRONT_MS = 2000; // the look at what is in front, before the normal end, at most
export const UI_MS = 8000; // the screen's layout (to find a dialog's Wait button) at most: about 2.5 s measured
export const WAIT_ID = 'android:id/aerr_wait'; // the Wait button of the system's not-responding dialog
export const WAITS = 3; // not-responding dialogs whose Wait is pressed at one Stop, at most
export const WAIT_GONE_MS = 3000; // after Wait is pressed, the dialog is looked for again until it is gone, this long at most
export const SNAPSHOT = 'default_boot'; // the emulator's own quick-boot snapshot
// Headless and fast (part 3): no window, no audio, no boot animation, hardware acceleration on, the software GPU (a
// server has no screen); its own quick boot: the snapshot is loaded when usable and saved at the normal end.
export const SWITCHES = ['-no-window', '-no-audio', '-no-boot-anim', '-accel', 'on', '-gpu', 'swiftshader_indirect'];
export const SCREEN_MAX = 1280; // the video's height at most (part 3)
export const BIT_RATE = 2_000_000;
export const KEYS = { back: 'KEYCODE_BACK', home: 'KEYCODE_HOME', recents: 'KEYCODE_APP_SWITCH', enter: 'KEYCODE_ENTER', delete: 'KEYCODE_DEL' };
export const TEXT_MAX = 500;
export const INPUT_WAITING = 32; // presses waiting behind the one at the device, per emulator
const PORTS = [5554, 5584]; // the emulator's console ports (even; adb takes the odd one after)
const GONE_MS = 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const groupLives = (pgid) => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const consoleOk = (r) => r.ok && /^OK\s*$/m.test(String(r.out)) && !/^KO/m.test(String(r.out));
const TAIL = 40;
const AVD_RE = /^[A-Za-z0-9._-]{1,64}$/;

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });

/** Where the emulator keeps its phones (ANDROID_AVD_HOME, else ~/.android/avd). */
export const avdHome = (env = process.env, home = os.homedir()) => env.ANDROID_AVD_HOME || path.join(env.ANDROID_USER_HOME || path.join(home, '.android'), 'avd');

/**
 * The processors the emulator is given (its `-cores`): on a computer with 4 or fewer, half of them and at least 2, so
 * a build beside it keeps the rest; with more, null (the phone's own number, 2 for the phones Hoprig and Android
 * Studio make).
 */
export const emulatorCores = (cpus) => (cpus <= 4 ? Math.max(2, Math.floor(cpus / 2)) : null);

/**
 * The folder of the phone `name` (its <name>.ini in the phones' folder `avds`: its `path=` line, else its `path.rel=`
 * from the folder above, else <name>.avd), or null when there is no such phone. The name is the .ini's; the folder may
 * be called otherwise (Android Studio names the folder `Big_Phone.avd` for the phone `Big_Phone_API_36`).
 */
export function phoneDir(avds, name) {
  let ini;
  try {
    ini = fs.readFileSync(path.join(avds, `${name}.ini`), 'utf8');
  } catch {
    return null;
  }
  const line = (k) => (new RegExp(`^${k}=(.+)$`, 'm').exec(ini) || [])[1]?.trim() || null;
  const abs = line('path');
  if (abs && path.isAbsolute(abs) && fs.existsSync(abs)) return abs;
  const rel = line('path\\.rel');
  if (rel && !path.isAbsolute(rel)) return path.join(path.dirname(avds), rel);
  return abs || path.join(avds, `${name}.avd`);
}

/** The one plain line for a start that failed, from the emulator's last lines (the design's lines first). */
export function whyNot(lines, { seconds = null } = {}) {
  const text = lines.join('\n');
  if (/\/dev\/kvm|KVM is (not installed|required)|requires hardware acceleration|HAXM|hypervisor (is )?not|acceleration.*(not|disabled)/i.test(text)) return 'This computer cannot run it (no hardware virtualisation).';
  if (/not enough memory|cannot allocate memory|out of memory|failed to allocate/i.test(text)) return 'There is not enough free memory for the emulator. Stop something, or open the Web look.';
  const unknown = /unknown avd name \[([A-Za-z0-9._-]{1,64})\]/i.exec(text);
  if (unknown) return `This computer has no emulator phone named ${unknown[1]}.`;
  if (/unknown avd|no such avd|cannot find avd/i.test(text)) return 'This computer has no emulator phone of that name.';
  if (/broken avd|system image|missing.*image|image.*missing/i.test(text)) return 'The emulator phone\'s system image is missing on this computer.';
  const last = lines.map((l) => String(l).trim()).filter(Boolean).at(-1) || '';
  const tail = last ? `: ${last.slice(0, 160).replace(/\.$/, '')}` : '';
  return seconds ? `The emulator did not start within ${seconds} s${tail}.` : `The emulator did not start${tail}.`;
}

/** Text for adb's `input text`, quoted for the device's own shell (adb joins its words into one line there). */
export function inputText(text) {
  const t = String(text);
  if (!t.length || t.length > TEXT_MAX) throw fail(400, `Type 1 to ${TEXT_MAX} letters at a time.`);
  // eslint-disable-next-line no-control-regex
  if (/[^\x20-\x7e]/.test(t)) throw fail(400, 'The emulator takes plain letters, digits and signs only for now.', 'not-plain');
  return `'${t.replace(/ /g, '%s').replace(/'/g, "'\\''")}'`;
}

/** The video's size for a device of w x h: at most SCREEN_MAX tall, the same shape, both even (the encoder wants it). */
export function videoSize(w, h) {
  const k = Math.min(1, SCREEN_MAX / Math.max(w, h));
  const even = (n) => Math.max(2, Math.floor((n * k) / 2) * 2);
  return { width: even(w), height: even(h) };
}

/** `Physical size: 1080x2400` (an `Override size:` line wins: it is what the screen shows). */
export function parseSize(text) {
  const t = String(text || '');
  const m = /Override size:\s*(\d+)x(\d+)/.exec(t) || /Physical size:\s*(\d+)x(\d+)/.exec(t);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

const isPng = (b) => Buffer.isBuffer(b) && b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

/** The words of the command line of process `pid` (Linux: /proc; macOS: ps), or null when it is not there. */
export function leaderWords(pid, platform = process.platform) {
  try {
    if (platform === 'linux') return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    if (platform === 'darwin') return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, windowsHide: true }).trim().split(/\s+/).filter(Boolean);
  } catch { /* gone */ }
  return null;
}

/** A command line of the SDK's emulator (or the qemu it becomes; its first word may be the program's interpreter) with `-avd <avd>`. */
export function isEmulatorOf(words, avd) {
  if (!Array.isArray(words) || typeof avd !== 'string' || !AVD_RE.test(avd)) return false;
  const prog = words.slice(0, 2).some((w) => /^(emulator|qemu-system-[A-Za-z0-9_.-]+)(\.exe)?$/.test(path.basename(String(w))));
  const i = words.indexOf('-avd');
  return prog && i >= 0 && words[i + 1] === avd;
}

/** A port of 127.0.0.1 nobody listens on now. */
const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});

/**
 * o: { sdk() (the Android SDK folder, or null; may be a promise), spawn, env(), now(), every (ms between looks while it
 * boots), bootSeconds, idleMinutes, endMs, closeMs, free(port) (nobody listens there), measure({ ok, readyS, warm }),
 * group() (the file of its process group), avds() (the phones' folder), cpus (this computer's processors), log(line) }
 */
export function makeEmulator(o = {}) {
  const spawn = o.spawn || realSpawn;
  const env = o.env || (() => process.env);
  const now = o.now || Date.now;
  const every = o.every ?? 1000;
  const bootSeconds = o.bootSeconds ?? BOOT_SECONDS;
  const idleMs = (o.idleMinutes ?? IDLE_MINUTES) * 60_000;
  const endMs = o.endMs ?? END_MS;
  const closeMs = o.closeMs ?? CLOSE_MS;
  const log = o.log || ((l) => console.log(`emulator: ${l}`));
  const cpus = o.cpus ?? (os.availableParallelism ? os.availableParallelism() : os.cpus().length);
  const free = o.free || (async (p) => (await portFree(p)) && portFree(p + 1));
  const measure = o.measure || ((m) => store.emulatorStart(m));
  const groupFile = o.group || (() => path.join(markDir(), 'emulator.pgid'));
  const words = o.leaderWords || leaderWords;
  /** The record of the emulator's group ({ pgid, avd }) is dropped; its group ends only when its leader is that emulator. */
  async function endLeftover() {
    let rec = null;
    try {
      rec = JSON.parse(fs.readFileSync(groupFile(), 'utf8'));
    } catch { /* none, or not ours */ }
    fs.rmSync(groupFile(), { force: true });
    if (!rec || !Number.isInteger(rec.pgid) || !isEmulatorOf(words(rec.pgid), rec.avd)) return;
    await endPgid(rec.pgid, { ms: 2000 });
  }
  const avds = o.avds || (() => avdHome(env()));
  const sdkOf = o.sdk || (async () => {
    const { detectAndroidSdk } = await import('../pcsetup/devplaces.mjs');
    const { sysFacts } = await import('../pcsetup/detect.mjs');
    const a = await detectAndroidSdk(await sysFacts());
    return a.state === 'ok' ? a.sdk : null;
  });

  let cur = null; // { id, avd, serial, sdk, child, state, since, startedAt, error, width, height, warm, tail, lastUse, streams, timer }
  let note = null; // why the last one went off (the 30 minutes, Hoprig's stop)
  let starting = null; // a start under way (before cur exists): joined, never doubled
  let ending = null; // the emulator of the last run while it saves and ends: { c, done }; a start waits for it
  const waiting = new Set(); // ids whose start waits for that end
  let closed = false; // Hoprig stops: no start any more
  let lastEnd = null; // the last end: { saved, why } (why: its log line when nothing was saved)

  const adbOf = (c) => path.join(c.sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  const childEnv = (sdk) => ({ ...withoutSecrets(env()), ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk });
  /** adb against the running device: { ok, out (a Buffer), err } */
  // adb's server in a scope of its own under the dashboard's service (adbserver.mjs), before the first command.
  const server = (sdk, again = false) => ensureAdbServer(path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'), { env: env(), childEnv: childEnv(sdk), again });
  const adb = (c, words, { timeout = 15_000 } = {}) => server(c.sdk).then(() => new Promise((resolve) => {
    execFile(adbOf(c), ['-s', c.serial, ...words], { encoding: 'buffer', timeout, maxBuffer: 64 * 1024 * 1024, env: childEnv(c.sdk), windowsHide: true }, (e, out, err) => {
      resolve({ ok: !e, out: out || Buffer.alloc(0), err: String(err || ''), code: e ? e.code : 0 });
    });
  }));
  const mine = (id) => !!cur && cur.id === id;
  const notRunning = () => fail(409, 'The Android emulator is not running.', 'not-running');
  const touch = () => { if (cur) cur.lastUse = now(); };
  const view = (id) => {
    if (!mine(id)) {
      const still = !!ending && (ending.c.id === id || waiting.has(id));
      return { state: still ? 'stopping' : 'off', serial: null, width: null, height: null, since: null, error: null, note: cur || still ? null : note };
    }
    return { state: cur.state, serial: cur.serial, width: cur.width, height: cur.height, since: cur.since, error: cur.error, note: null };
  };
  const ready = (id) => {
    if (!mine(id) || cur.state !== 'ready') throw notRunning();
    touch();
    return cur;
  };

  function settle(c, state, error = null) {
    c.state = state;
    c.since = now();
    c.error = error;
  }

  /** What uses it goes: its timers, the presses that wait, the screens shown. */
  function detach(c) {
    clearTimeout(c.timer);
    clearInterval(c.idle);
    for (const p of c.presses.splice(0)) p.reject(notRunning()); // waiting presses go with it
    for (const s of c.streams) s.destroy();
    c.streams.clear();
  }
  const dropRecord = (c) => {
    try {
      if (JSON.parse(fs.readFileSync(groupFile(), 'utf8')).pgid === c.child.pid) fs.rmSync(groupFile(), { force: true });
    } catch { /* none */ }
  };
  /** Its process group is ended at once (KILL: a TERM would make the emulator save its state first). */
  async function killGroup(c) {
    if (c.child.pid) {
      try {
        process.kill(-c.child.pid, 'SIGKILL');
      } catch { /* gone */ }
      // An emulator with gigabytes of memory takes a moment to be gone, longer while it writes its snapshot (a killed
      // process ends only when its disk write returns; measured: still there 2 s after the kill).
      const until = Date.now() + GONE_MS;
      while (Date.now() < until && groupLives(c.child.pid)) await sleep(100);
    }
    dropRecord(c);
  }
  /** Its process group ends (TERM, then KILL): nothing of it is left (a start that failed, an emulator that died). */
  async function endAll(c) {
    detach(c);
    dropRecord(c);
    if (c.child.pid && !(await endPgid(c.child.pid, { ms: 2000 }))) {
      const until = Date.now() + GONE_MS;
      while (Date.now() < until && groupLives(c.child.pid)) await sleep(100);
    }
  }

  async function bootLook(c) {
    if (cur !== c || c.state !== 'starting') return;
    const s = Math.round((now() - c.startedAt) / 1000);
    if (s > bootSeconds) {
      settle(c, 'failed', whyNot(c.tail, { seconds: bootSeconds }));
      measure({ ok: false });
      await endAll(c);
      return;
    }
    const prop = await adb(c, ['shell', 'getprop', 'sys.boot_completed'], { timeout: 5000 });
    if (prop.ok && String(prop.out).trim() === '1') {
      const pic = await adb(c, ['exec-out', 'screencap', '-p'], { timeout: 10_000 });
      if (cur === c && c.state === 'starting' && pic.ok && isPng(pic.out) && !isBlank(pic.out)) {
        const size = parseSize(String((await adb(c, ['shell', 'wm', 'size'], { timeout: 5000 })).out));
        if (cur !== c || c.state !== 'starting') return;
        if (size) {
          c.width = size.width;
          c.height = size.height;
          const readyS = Math.max(1, Math.round((now() - c.startedAt) / 1000));
          settle(c, 'ready');
          c.lastUse = now();
          // From its snapshot or not: the emulator's own line, else whether the phone's folder has one.
          const warm = c.snap ? c.snap === 'loaded' : c.warm;
          measure({ ok: true, readyS, warm });
          idleLook(c);
          return;
        }
      }
    }
    if (cur === c && c.state === 'starting') c.timer = setTimeout(() => bootLook(c).catch(() => {}), every);
  }

  /** Every minute while it is ready: 30 minutes with no screen shown and no press, and it stops. */
  function idleLook(c) {
    c.idle = setInterval(() => {
      if (cur !== c || c.state !== 'ready') return clearInterval(c.idle);
      if (c.streams.size === 0 && now() - c.lastUse >= idleMs) {
        clearInterval(c.idle);
        stopNow(c, `Stopped after ${Math.round(idleMs / 60_000)} minutes unused.`).catch(() => {});
      }
      return undefined;
    }, Math.min(60_000, Math.max(1000, idleMs / 4)));
    c.idle.unref?.();
  }

  async function consolePort(sdk) {
    // A port another emulator holds (it answers adb) is also left alone. Each start begins adb's server again where it
    // runs in a scope of its own (adbserver.mjs): one that ended since is not started inside the dashboard's unit.
    await server(sdk, true);
    const seen = await new Promise((resolve) => {
      execFile(path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'), ['devices'], { timeout: 10_000, env: childEnv(sdk), windowsHide: true }, (e, out) => resolve(String(out || '')));
    });
    for (let p = PORTS[0]; p <= PORTS[1]; p += 2) if (!seen.includes(`emulator-${p}`) && (await free(p))) return p;
    return null;
  }

  async function launch(id, avd) {
    const sdk = await sdkOf();
    const bin = sdk ? path.join(sdk, 'emulator', process.platform === 'win32' ? 'emulator.exe' : 'emulator') : null;
    if (!bin || !fs.existsSync(bin)) throw fail(409, 'The Android emulator is not set up on this computer. Press Set up first.', 'not-set-up');
    if (!fs.existsSync(path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'))) throw fail(409, 'The Android platform tools are not set up on this computer. Press Set up first.', 'not-set-up');
    const dir = phoneDir(avds(), avd);
    if (!dir) throw fail(409, `This computer has no emulator phone named ${avd}.`, 'no-phone');
    if (!fs.existsSync(dir)) throw fail(409, `The emulator phone ${avd} is broken: its files are missing. Remove it in Android Studio's Device Manager, or make it again there.`, 'no-phone');
    const warm = fs.existsSync(path.join(dir, 'snapshots', SNAPSHOT));
    await endLeftover(); // a leftover of a dashboard that ended without stopping it
    const port = await consolePort(sdk);
    if (!port) throw fail(409, 'No free port for the emulator (5554 to 5584 are all taken).', 'no-port');
    const cores = emulatorCores(cpus);
    const child = spawn(bin, ['-avd', avd, '-port', String(port), ...SWITCHES, ...(cores ? ['-cores', String(cores)] : [])], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv(sdk), windowsHide: true });
    const c = { id, avd, sdk, serial: `emulator-${port}`, child, state: 'starting', since: now(), startedAt: now(), error: null, width: null, height: null, warm, tail: [], lastUse: now(), streams: new Set(), timer: null, idle: null, presses: [], pressing: false };
    if (child.pid) {
      fs.mkdirSync(path.dirname(groupFile()), { recursive: true, mode: 0o700 });
      fs.writeFileSync(groupFile(), `${JSON.stringify({ pgid: child.pid, avd })}\n`, { mode: 0o600 }); // detached: its group id is its own id
    }
    const take = (d) => {
      for (const l of String(d).split(/\r?\n/)) {
        if (!l.trim()) continue;
        c.tail.push(l.trim().slice(0, 300));
        if (/Successfully loaded snapshot/i.test(l)) c.snap = 'loaded';
        else if (/Loading snapshot/i.test(l) && !c.snap) c.snap = 'tried';
      }
      if (c.tail.length > TAIL) c.tail.splice(0, c.tail.length - TAIL);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', (e) => {
      take(e.message);
      if (c.state === 'starting') {
        settle(c, 'failed', whyNot(c.tail));
        measure({ ok: false });
      }
    });
    child.on('exit', () => {
      c.exited = true;
      if (c.stopping) return;
      if (c.state === 'starting') {
        settle(c, 'failed', whyNot(c.tail));
        measure({ ok: false });
      } else if (c.state === 'ready') settle(c, 'failed', `The emulator stopped: ${(c.tail.at(-1) || 'it ended').replace(/\.$/, '')}.`);
      endAll(c).catch(() => {});
    });
    child.unref?.();
    cur = c;
    note = null;
    c.timer = setTimeout(() => bootLook(c).catch(() => {}), every);
    return c;
  }

  const taken = (id, avd) => {
    if (!cur || (cur.state !== 'starting' && cur.state !== 'ready')) return false;
    if (cur.avd !== avd) throw fail(409, 'The Android emulator runs another phone now. Stop it first.', 'busy');
    cur.id = id; // one emulator per computer: this project takes it over
    touch();
    return true;
  };

  async function start(id, { avd = OWN_AVD } = {}) {
    if (typeof id !== 'string' || !id) throw fail(400, 'that is not a preview');
    if (typeof avd !== 'string' || !AVD_RE.test(avd)) throw fail(400, 'that is not a phone of the emulator');
    if (process.platform === 'win32') throw fail(501, 'The Android emulator needs Linux or macOS for now.', 'platform');
    while (starting) await starting.catch(() => {});
    if (taken(id, avd)) return view(id);
    starting = (async () => {
      // The last run's emulator still saves its state: this one starts once that one is gone (never two, and never a
      // start refused because the old one still holds the phone).
      if (ending) waiting.add(id);
      try {
        while (ending) await ending.done;
      } finally {
        waiting.delete(id);
      }
      if (closed) throw fail(409, 'Hoprig is stopping.', 'closed');
      if (taken(id, avd)) return null;
      return launch(id, avd);
    })();
    try {
      await starting;
    } finally {
      starting = null;
    }
    return view(id);
  }

  const left = (c, ms) => Math.max(500, Math.min(ms, c.deadline - Date.now()));
  /** What is in front: { anr, stopped } (devicefront.mjs), or null when the device gives no answer. */
  const frontOf = async (c) => {
    const w = await adb(c, ['shell', 'dumpsys', 'window'], { timeout: left(c, FRONT_MS) });
    return w.ok ? parseFront({ window: String(w.out) }) : null;
  };
  /** A not-responding dialog's own Wait is pressed (found in the screen's layout by its id), then a short look until
   *  the dialog is gone. → { pressed: false, read (the layout was read) } | { pressed: true, front (what is in front then) } */
  async function pressWait(c) {
    const ui = await adb(c, ['exec-out', 'uiautomator', 'dump', '/dev/tty'], { timeout: left(c, UI_MS) });
    const m = new RegExp(`resource-id="${WAIT_ID}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`).exec(String(ui.out));
    if (!ui.ok || !m) return { pressed: false, read: ui.ok && /<hierarchy/.test(String(ui.out)) };
    const [x1, y1, x2, y2] = m.slice(1).map(Number);
    await adb(c, ['shell', 'input', 'tap', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))], { timeout: left(c, FRONT_MS) });
    let front = null;
    const until = Date.now() + WAIT_GONE_MS;
    do {
      await sleep(500);
      front = await frontOf(c);
    } while (front && front.anr && Date.now() < until && Date.now() < c.deadline);
    return { pressed: true, front };
  }

  /** In the background: a dialog that stays in front, or not booted: ended at once; else the normal end (it saves), bounded.
   *  Each way is one line in the log, and lastEnd says whether the phone's state was saved. */
  async function end(c, save) {
    const unsaved = (line) => {
      log(line);
      lastEnd = { saved: false, why: line };
    };
    lastEnd = { saved: false, why: save ? null : 'ended without saving' };
    if (save && !c.exited && c.state === 'ready') {
      const f = await frontOf(c);
      let dialog = null; // the line when a dialog keeps the phone from being saved
      if (f && f.stopped) dialog = 'a stopped-app dialog was in front: ended without saving the phone\'s state.';
      else if (f && f.anr) {
        // Seen on a real phone: System UI's dialog went at its Wait and the launcher's came next. Each gets its Wait,
        // WAITS at most.
        let w = await pressWait(c);
        for (let i = 1; i < WAITS && w.pressed && w.front && w.front.anr && Date.now() < c.deadline; i += 1) w = await pressWait(c);
        if (!w.pressed) dialog = `a not-responding dialog was in front and no Wait button was found on it (${w.read ? 'the screen\'s layout has none' : 'the screen\'s layout could not be read'}): ended without saving the phone's state.`;
        else if (!w.front || w.front.anr || w.front.stopped) dialog = `a not-responding dialog was in front: its Wait was pressed but the ${w.front ? 'dialog stayed' : 'device did not say what is in front then'}: ended without saving the phone's state.`;
        else log('a not-responding dialog was in front: its Wait was pressed and the dialog went: the phone\'s state is saved.');
      }
      if (dialog) unsaved(dialog);
      else if (!c.exited) {
        await adb(c, ['emu', 'kill'], { timeout: left(c, KILL_MS) });
        while (!c.exited && Date.now() < c.deadline) await sleep(100); // real time: the clock handed in may be a test's
        if (!c.exited) unsaved(`it did not end within ${Math.round((c.deadline - c.endAt) / 1000)} s of its normal end: its process group is ended (the state of this run is not kept; the next start may be a full one).`);
        else lastEnd = { saved: true, why: null };
      }
    }
    await killGroup(c); // what of it is left (a helper of qemu); at once when nothing was to be saved
  }

  /** It stops: what uses it goes at once; the emulator ends behind it (save: its normal end, else at once). */
  function stopNow(c, why = null, { save = true, ms = endMs } = {}) {
    if (!c.stopping) {
      c.stopping = true;
      detach(c);
      c.endAt = Date.now();
      c.deadline = c.endAt + ms;
      const it = { c, done: null };
      it.done = end(c, save).catch(() => {}).finally(() => {
        if (ending === it) ending = null;
      });
      c.ending = it.done;
      ending = it;
      if (cur === c) {
        cur = null;
        note = why;
      }
    }
    return c.ending;
  }

  async function stop(id) {
    while (starting) await starting.catch(() => {});
    if (mine(id)) stopNow(cur);
    return view(id);
  }

  async function install(id, apk) {
    const c = ready(id);
    if (typeof apk !== 'string' || !path.isAbsolute(apk) || !/\.apk$/i.test(apk)) throw fail(400, 'that is not an APK');
    let st = null;
    try {
      st = fs.statSync(apk);
    } catch { /* not there */ }
    if (!st || !st.isFile()) throw fail(404, 'The APK is not there any more. Build it again.', 'no-apk');
    const r = await adb(c, ['install', '-r', '-t', apk], { timeout: 5 * 60_000 });
    const said = `${r.out}\n${r.err}`;
    if (!r.ok || !/^Success\s*$/m.test(said)) {
      const last = said.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) || 'no answer';
      throw fail(500, `The app did not install on the emulator: ${last.slice(0, 160).replace(/\.$/, '')}.`, 'install-failed');
    }
    return true;
  }

  function screen(id) {
    const c = ready(id);
    const v = videoSize(c.width, c.height);
    const out = new PassThrough();
    Object.assign(out, { width: v.width, height: v.height, deviceWidth: c.width, deviceHeight: c.height });
    let child = null;
    let quick = 0; // recorders in a row that ended within a second: the device is gone, not at its time limit
    let lastErr = '';
    const begin = () => {
      if (out.destroyed || cur !== c || c.state !== 'ready') return void out.end();
      const at = now();
      child = spawn(adbOf(c), ['-s', c.serial, 'exec-out', 'screenrecord', '--output-format=h264', `--bit-rate=${BIT_RATE}`, `--size=${v.width}x${v.height}`, '-'], { stdio: ['ignore', 'pipe', 'pipe'], env: childEnv(c.sdk), windowsHide: true });
      child.stdout.pipe(out, { end: false });
      child.stderr.on('data', (d) => { lastErr = String(d).trim().split(/\r?\n/).at(-1) || lastErr; });
      child.on('error', (e) => { lastErr = e.message; });
      child.on('close', () => {
        child = null;
        if (out.destroyed) return;
        quick = now() - at < 1000 ? quick + 1 : 0;
        if (quick >= 3) return void out.destroy(Object.assign(new Error(`The screen stopped: ${(lastErr || 'the screen recorder ended').replace(/\.$/, '')}.`), { code: 'screen-stopped' }));
        begin(); // its time limit: the next recorder starts with a fresh key frame, so the picture goes on
      });
    };
    out.on('close', () => {
      c.streams.delete(out);
      c.lastUse = now();
      if (child) child.kill('SIGTERM');
    });
    c.streams.add(out);
    begin();
    return out;
  }

  /**
   * One input command at a time per emulator, in the order the presses came: each is its own adb process (a tap two,
   * at the console), and two started together reach the device in either order. The next starts when the one before has ended, failed or hit
   * its time limit. After Stop or the emulator's end the waiting ones are dropped, never sent to a later device.
   */
  function pressInOrder(c, words, tap = null) {
    // Beyond the bound the newest is refused: what was pressed first keeps its order and nothing in a typed run is lost.
    if (c.presses.length >= INPUT_WAITING) throw fail(503, 'The emulator did not take the press: too many presses wait.', 'input-busy');
    const p = new Promise((resolve, reject) => c.presses.push({ words, tap, resolve, reject }));
    pressNext(c);
    return p;
  }
  async function pressNext(c) {
    if (c.pressing) return;
    c.pressing = true;
    while (c.presses.length) {
      const p = c.presses.shift();
      if (cur !== c || c.state !== 'ready' || c.stopping) {
        p.reject(notRunning());
        continue;
      }
      let ok;
      if (p.tap) {
        // The console's touch screen: down, then up (each its own adb, a few ms); refused there: adb's input.
        const [x, y] = p.tap;
        const down = await adb(c, ['emu', 'event', 'mouse', x, y, '0', '1'], { timeout: 10_000 });
        if (consoleOk(down)) {
          if (cur !== c || c.stopping) {
            p.reject(notRunning());
            continue;
          }
          ok = consoleOk(await adb(c, ['emu', 'event', 'mouse', x, y, '0', '0'], { timeout: 10_000 }));
        } else ok = (await adb(c, ['shell', 'input', ...p.words], { timeout: 10_000 })).ok;
      } else ok = (await adb(c, ['shell', 'input', ...p.words], { timeout: 10_000 })).ok;
      if (ok) p.resolve(true);
      else p.reject(fail(500, 'The emulator did not take the press.', 'input-failed'));
    }
    c.pressing = false;
  }

  const int = (v, max) => Number.isInteger(v) && v >= 0 && v < max;
  async function input(id, ev) {
    const c = ready(id);
    if (!ev || typeof ev !== 'object') throw fail(400, 'that is not a press');
    const W = c.width;
    const H = c.height;
    let words;
    let tap = null;
    if (ev.type === 'tap') {
      if (!int(ev.x, W) || !int(ev.y, H)) throw fail(400, 'that press is outside the screen');
      words = ['tap', String(ev.x), String(ev.y)];
      tap = [String(ev.x), String(ev.y)];
    } else if (ev.type === 'swipe') {
      if (![ev.x1, ev.x2].every((x) => int(x, W)) || ![ev.y1, ev.y2].every((y) => int(y, H))) throw fail(400, 'that swipe is outside the screen');
      if (!Number.isInteger(ev.ms) || ev.ms < 1 || ev.ms > 5000) throw fail(400, 'a swipe takes 1 to 5000 ms');
      words = ['swipe', String(ev.x1), String(ev.y1), String(ev.x2), String(ev.y2), String(ev.ms)];
    } else if (ev.type === 'key') {
      if (!Object.hasOwn(KEYS, ev.key)) throw fail(400, 'that is not a key of the emulator');
      words = ['keyevent', KEYS[ev.key]];
    } else if (ev.type === 'text') {
      words = ['text', inputText(ev.text)];
    } else throw fail(400, 'that is not a press');
    return pressInOrder(c, words, tap);
  }

  async function shot(id) {
    const c = ready(id);
    const r = await adb(c, ['exec-out', 'screencap', '-p'], { timeout: 10_000 });
    if (!r.ok || !isPng(r.out)) throw fail(500, 'The emulator gave no picture.', 'no-picture');
    return r.out;
  }

  return {
    status: (id) => view(id),
    start,
    stop,
    install,
    screen,
    input,
    shot,
    /** The serial of the running emulator for `id` (flutter run -d <serial>), or null. */
    serialOf: (id) => (mine(id) && cur.state === 'ready' ? cur.serial : null),
    /** Anyone's emulator runs or starts now (the device list's one-per-computer). */
    busy: () => !!cur && (cur.state === 'starting' || cur.state === 'ready'),
    /** At the dashboard's start: an emulator a crashed dashboard left behind is ended. */
    begin: () => endLeftover().catch(() => {}),
    /** The last run's emulator still saves its state and ends. */
    stopping: () => !!ending,
    /** How the last end went: { saved, why }, or null before any; saved only when its normal end finished. */
    lastEnd: () => lastEnd,
    /** Whoever started it: it stops at once, without saving (Remove of the set-up), and `why` is said; once it is gone. */
    stopAny: async (why = null) => {
      while (starting) await starting.catch(() => {});
      if (cur) await stopNow(cur, why, { save: false });
      while (ending) await ending.done;
    },
    /** Hoprig's stop: the normal end for CLOSE_MS at most, then its group is ended; never an emulator left running. */
    close: async () => {
      closed = true;
      const by = Date.now() + closeMs;
      if (ending) ending.c.deadline = Math.min(ending.c.deadline, by); // a Stop's end still running: cut short too
      while (starting) await starting.catch(() => {});
      if (cur) stopNow(cur, 'Stopped with Hoprig.', { ms: Math.max(0, by - Date.now()) });
      while (ending) await ending.done;
    },
  };
}

// The one emulator of this computer, for the routes and for the screen viewer.
let one = null;
export const emulator = () => (one ||= makeEmulator());

// The iPhone Simulator of a Mac as a device of Preview's screen (src/preview/screenfeature.mjs): the same seam as the
// Android emulator's (src/preview/emulator.mjs), so the device's screen, its presses and the hub's relay of it work
// unchanged. ONE per computer, Hoprig's own phone `hoprig-iphone` (made on the first Open from the newest iOS runtime
// and iPhone this Xcode has), booted headless (no Simulator window: `simctl boot`), stopped after IDLE_MS unused and at
// Hoprig's stop. It runs on this Mac or on a linked Mac through the same SSH link (src/ios/macexec.mjs).
//
//   status(id)        → { state: 'off' | 'starting' | 'ready' | 'failed', serial (the device's UDID), width, height (in
//                        points, the unit taps take), since, error, note }
//   start(id)         → the status at once (it boots behind it; a start that runs is joined; another project's start
//                        takes the one phone over)
//   stop(id), stopAny(note), stopping() → false (a shutdown is quick)
//   install(id, app), launch(id, bundleId)
//   screen(id)        → refused: the Simulator gives pictures, not video (the page asks with video=0, a picture a second)
//   shot(id)          → a PNG (`simctl io <udid> screenshot` into a file of the Mac, read back: SHOT_LINE)
//   input(id, event)  → taps, swipes, text and the Home key through idb (Meta's iOS tool, MIT licence: `idb ui ...`);
//                        Back and Recents are Android's keys and are refused; without idb a press says what to set up
//
// What a start reads (all JSON from simctl): devices, runtimes and device types. Ready means the device says Booted
// (`simctl bootstatus -b` returned) AND a picture that is not blank came (src/check/blank.mjs) within the boot time: right
// after a first boot a picture may take over its 20 s or come blank, so the start asks again until then.
import { isBlank } from '../check/blank.mjs';
import { localMac } from './macexec.mjs';

export const OWN_DEVICE = 'hoprig-iphone';
export const IDLE_MS = 30 * 60_000;
export const BOOT_MS = 5 * 60_000; // a first boot of a new runtime makes its caches: minutes on a small Mac
export const NO_IDB = 'Taps and typing on the iPhone simulator need idb (Meta\'s tool): Set up this computer, its iPhone kit, says how to get it.';
const KEY = { home: ['ui', 'button', 'HOME'], enter: ['ui', 'key', '40'], delete: ['ui', 'key', '42'] }; // HID usage ids
const UDID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
const SIMCTL = (...a) => ['xcrun', 'simctl', ...a];
// Xcode 27.1 takes `-` as a file name and refuses /dev/stdout, so the picture goes into a folder of the Mac's own
// temporary place, is printed and removed, in one call (a linked Mac too). The UDID is the line's argument ($1). A line
// ended at its time limit ends the picture with it and removes the folder (else the tool holds the output open on).
export const SHOT_LINE = 'd=$(mktemp -d "${TMPDIR:-/tmp}/hoprig-shot.XXXXXX") || exit 1; trap \'kill "$p" 2>/dev/null; rm -f "$d/shot.png"; rmdir "$d"; exit 143\' TERM HUP; xcrun simctl io "$1" screenshot --type=png "$d/shot.png" >&2 & p=$!; wait "$p" && cat "$d/shot.png"; rc=$?; rm -f "$d/shot.png"; rmdir "$d"; exit $rc';
const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });

/** Width and height of a PNG from its header, or null. */
export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const json = (r) => {
  try {
    return r.ok ? JSON.parse(r.out.toString('utf8')) : null;
  } catch {
    return null;
  }
};
const lastLine = (r) => (String(r.err || r.out || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || `exit ${r.code}`).slice(0, 200);
/** "iOS 27.2" → [27, 2], for the newest. */
const versionOf = (s) => String(s || '').replace(/^[^\d]*/, '').split('.').map((n) => Number(n) || 0);
const newer = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
};

/** Hoprig's phone from `simctl list devices --json`, or null: { udid, state, runtime }. */
export function ownDevice(list) {
  for (const [runtime, devs] of Object.entries((list && list.devices) || {})) {
    for (const d of devs || []) if (d && d.name === OWN_DEVICE && d.isAvailable !== false && UDID_RE.test(d.udid)) return { udid: d.udid, state: d.state, runtime };
  }
  return null;
}

/** The newest available iOS runtime that has an iPhone, and the iPhone (the newest plain one, then any): { runtime, type }
 * or null. Xcode 27.1 also lists one-device runtimes of the same version (iOS 27.2 for an iPhone Duo only), in any order. */
export function newestPhone(runtimes, types) {
  const phonesOf = (r) => (Array.isArray(r.supportedDeviceTypes) ? r.supportedDeviceTypes : (types && types.devicetypes) || [])
    .filter((t) => t && /^iPhone \d+/.test(t.name || '') && typeof t.identifier === 'string');
  let rt = null;
  let phones = [];
  for (const r of (runtimes && runtimes.runtimes) || []) {
    if (!r || r.isAvailable === false || r.platform !== 'iOS' || typeof r.identifier !== 'string') continue;
    const p = phonesOf(r);
    if (p.length && (!rt || newer(versionOf(r.version), versionOf(rt.version)))) [rt, phones] = [r, p];
  }
  if (!rt) return null;
  const num = (t) => Number(/^iPhone (\d+)/.exec(t.name)[1]);
  const plain = phones.filter((t) => /^iPhone \d+$/.test(t.name));
  const pick = (plain.length ? plain : phones).reduce((a, b) => (num(b) > num(a) ? b : a));
  return { runtime: rt.identifier, type: pick.identifier, name: pick.name, version: rt.version || null };
}

/** o: { mac (macexec.mjs, default this computer), now, idleMs, bootMs, log } */
export function makeSimulator({ mac = localMac(), now = Date.now, idleMs = IDLE_MS, bootMs = BOOT_MS, log = () => {} } = {}) {
  let cur = null; // { id, udid, state, since, error, width, height, scale, used, booting }
  let note = null;
  let idb = null; // null: not asked yet; true or false
  let idleTimer = null;

  const run = (argv, o) => mac.run(argv, { timeoutMs: 60_000, ...o });
  const status = (id) => {
    if (!cur || cur.id !== id) return { state: 'off', serial: null, width: null, height: null, since: null, error: null, note: cur ? null : note };
    return { state: cur.state, serial: cur.udid, width: cur.width, height: cur.height, since: cur.since, error: cur.error, note: null };
  };
  const idle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (cur && now() - cur.used >= idleMs) stopAny('Stopped after 30 minutes unused.');
      else if (cur) idle();
    }, idleMs);
    idleTimer.unref?.();
  };

  /** `simctl list <what> --json`: right after a first boot it may take over a minute, so it gets the boot time; one that
   * still runs out, or fails (CoreSimulatorService still starting), is said so (and never read as no runtime, which
   * would make a second phone). */
  async function list(what) {
    const r = await run(SIMCTL('list', what, '--json'), { timeoutMs: bootMs });
    if (r.timedOut) throw fail(500, `The iPhone simulator did not start: simctl list ${what} did not answer within ${Math.round(bootMs / 60_000)} minutes.`, 'simctl-slow');
    if (!r.ok) throw fail(500, `The iPhone simulator did not start: simctl list ${what} failed: ${lastLine(r).replace(/\.$/, '')}.`, 'simctl-failed');
    return json(r);
  }

  /** Hoprig's phone, made on the first start: its UDID. */
  async function deviceUdid() {
    const have = ownDevice(await list('devices'));
    if (have) return have.udid;
    const [rts, types] = await Promise.all([list('runtimes'), list('devicetypes')]);
    const p = newestPhone(rts, types);
    if (!p) throw fail(409, 'This Mac has no iOS simulator runtime yet: Set up this computer, its iPhone kit (xcodebuild -downloadPlatform iOS).', 'no-runtime');
    const made = await run(SIMCTL('create', OWN_DEVICE, p.type, p.runtime));
    const udid = made.out.toString('utf8').trim();
    if (!made.ok || !UDID_RE.test(udid)) throw fail(500, `The iPhone simulator could not be made: ${lastLine(made)}.`, 'create-failed');
    log(`made ${OWN_DEVICE} (${p.name}, iOS ${p.version || '?'})`);
    return udid;
  }

  /** Points of the screen: idb's own answer when it is there, else the picture's pixels by the usual scale. */
  async function sizeOf(udid, png) {
    const px = pngSize(png);
    if (await hasIdb()) {
      const d = json(await run(['idb', 'describe', '--json', '--udid', udid]));
      const s = d && d.screen_dimensions;
      if (s && s.width_points > 0 && s.height_points > 0) return { width: s.width_points, height: s.height_points };
    }
    if (!px) return { width: null, height: null };
    const scale = px.width >= 1000 ? 3 : 2; // every iPhone of the last years is 3x; the older small ones 2x
    return { width: Math.round(px.width / scale), height: Math.round(px.height / scale) };
  }

  async function boot(j) {
    try {
      const udid = await deviceUdid();
      if (cur !== j) return;
      j.udid = udid;
      const b = await run(SIMCTL('boot', udid));
      // Booted already (by another tool, or a dashboard that restarted): that is the phone to show.
      if (!b.ok && !/current state: Booted/i.test(`${b.err}`)) throw fail(500, `The iPhone simulator did not start: ${lastLine(b)}.`);
      const s = await run(SIMCTL('bootstatus', udid, '-b'), { timeoutMs: bootMs });
      if (cur !== j) return;
      if (!s.ok) throw fail(500, s.timedOut ? `The iPhone simulator did not finish starting within ${Math.round(bootMs / 60_000)} minutes.` : `The iPhone simulator did not start: ${lastLine(s)}.`);
      // Right after a first boot one picture took two minutes on GitHub's Mac: each may take what is left of the boot time,
      // and one that fails at once or comes blank is asked again two seconds later until then.
      let p = null;
      for (const until = now() + bootMs; ;) {
        p = await picture(udid, Math.max(20_000, until - now()));
        if (cur !== j) return;
        if ((p.png && !isBlank(p.png)) || now() >= until) break;
        if (!p.slow) await new Promise((r) => setTimeout(r, Math.max(0, Math.min(2000, until - now()))));
      }
      if (!p.png) throw fail(500, `The iPhone simulator started, but gave no picture: ${p.why}.`);
      if (isBlank(p.png)) throw fail(500, 'The iPhone simulator started, but its screen stays blank.');
      Object.assign(j, await sizeOf(udid, p.png), { state: 'ready', since: now() });
      log(`ready ${udid}`);
    } catch (e) {
      if (cur === j) Object.assign(j, { state: 'failed', error: String(e.message).slice(0, 300) });
    }
  }

  async function start(id) {
    if (cur && cur.id === id && (cur.state === 'starting' || cur.state === 'ready')) return status(id);
    if (cur && cur.id !== id && cur.udid && cur.state === 'ready') {
      // One phone per computer: another project takes it over, as it is (its app stays installed).
      cur = { ...cur, id, used: now() };
      idle();
      return status(id);
    }
    cur = { id, udid: null, state: 'starting', since: now(), error: null, width: null, height: null, used: now() };
    note = null;
    cur.booting = boot(cur);
    idle();
    return status(id);
  }

  async function stopAny(why = null) {
    const j = cur;
    cur = null;
    note = why;
    clearTimeout(idleTimer);
    if (j && j.udid) await run(SIMCTL('shutdown', j.udid), { timeoutMs: 30_000 });
  }

  /** A picture of the screen: { png } or { png: null, why, slow (it ran into its time limit) }. */
  async function picture(udid, timeoutMs = 20_000) {
    const r = await run(['sh', '-c', SHOT_LINE, 'sh', udid], { timeoutMs });
    if (r.ok && pngSize(r.out)) return { png: r.out };
    return { png: null, why: r.timedOut ? `it took over ${Math.round(timeoutMs / 1000)} seconds` : r.ok ? 'not a PNG' : lastLine(r), slow: r.timedOut };
  }
  async function hasIdb() {
    if (idb !== null) return idb;
    const r = await run(['idb', '--help'], { timeoutMs: 10_000 });
    if (!r.timedOut) idb = r.ok; // a Mac busy with a first boot answered late: no answer, asked again at the next press
    return r.ok;
  }
  const ready = (id) => {
    if (!cur || cur.id !== id || cur.state !== 'ready') throw fail(409, 'The iPhone simulator is not ready.', 'not-ready');
    cur.used = now();
    return cur.udid;
  };
  const ok = async (argv, what) => {
    const r = await run(argv, { timeoutMs: 120_000 });
    if (!r.ok) throw fail(500, `${what}: ${lastLine(r)}.`);
    return true;
  };

  return {
    status,
    start,
    stop: async (id) => {
      if (cur && cur.id === id) await stopAny(null);
      return status(id);
    },
    stopAny,
    stopping: () => false,
    async install(id, app) {
      return ok(SIMCTL('install', ready(id), app), 'The app did not install on the iPhone simulator');
    },
    async launch(id, bundleId) {
      return ok(SIMCTL('launch', ready(id), bundleId), 'The app did not start on the iPhone simulator');
    },
    async screen() {
      throw fail(409, 'The iPhone simulator gives pictures, not video.', 'pictures-only');
    },
    async shot(id) {
      const p = await picture(ready(id));
      if (!p.png) throw fail(500, `The iPhone simulator gave no picture: ${p.why}.`);
      return p.png;
    },
    async input(id, ev) {
      const udid = ready(id);
      if (!(await hasIdb())) throw fail(409, NO_IDB, 'no-idb');
      const u = ['--udid', udid];
      if (ev.type === 'tap') return ok(['idb', 'ui', 'tap', ...u, String(ev.x), String(ev.y)], 'The tap did not reach the iPhone simulator');
      if (ev.type === 'swipe') return ok(['idb', 'ui', 'swipe', ...u, String(ev.x1), String(ev.y1), String(ev.x2), String(ev.y2), '--duration', String(ev.ms / 1000)], 'The swipe did not reach the iPhone simulator');
      if (ev.type === 'text') return ok(['idb', 'ui', 'text', ...u, ev.text], 'The text did not reach the iPhone simulator');
      if (ev.type === 'key' && KEY[ev.key]) return ok(['idb', ...KEY[ev.key], ...u], 'The key did not reach the iPhone simulator');
      throw fail(400, 'An iPhone has no Back or Recents key.', 'no-key');
    },
    begin() {},
    close: () => stopAny(null),
    /** For tests: the boot that runs, if any. */
    booting: () => (cur && cur.booting) || Promise.resolve(),
  };
}

// The screen socket's ids (src/preview/screenfeature.mjs): a preview's id is the Android emulator's, the same id with
// "-ios" the iPhone simulator's, so one project may have both and the socket, the hub's relay and the page stay as they are.
export const IOS_ID = (id) => `${id}-ios`;
/** The two devices behind one seam for the screen socket: the emulator's, and the simulator's by the "-ios" ids. */
export function bothDevices(android, iphone) {
  if (!android && !iphone) return null;
  const of = (id) => {
    const m = /^(.+)-ios$/.exec(String(id));
    return m ? [iphone, m[1]] : [android, id];
  };
  const call = (fn) => async (id, ...a) => {
    const [d, own] = of(id);
    if (!d) throw new Error('no such device here');
    return d[fn](own, ...a);
  };
  return {
    status(id) {
      const [d, own] = of(id);
      return d ? d.status(own) : null;
    },
    screen: call('screen'), input: call('input'), shot: call('shot'),
  };
}

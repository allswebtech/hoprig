// What Hoprig keeps about previews, in <stateDir>/previews.json (never in the project's own repository):
//   { commands: { <real folder>: { run: [words], port: "auto" | "{port}" | number } },   the owner's own confirmed command
//     records:  { <id>: { id, dir, shell, mark, port, kind, text, source, state, why, startedAt, chat } },  what runs
//     devices:  { picks: { <real folder>: { pick, at } },        the device he last opened a mobile app on, per project
//                 measured: { <device>: { readyS, at } } } }      the last measured start of a device on this computer
//                 (the emulator's: { readyS, coldS, warmS, firstPictureS, bad, starts: [true | false, …], at }: emulatorStart)
//     locals:   { <id>: port } }                                the private proxy's own port of each local preview, taken
//                                                               again after a restart when it is free (proxy.mjs local)
// The file is mode 600. A record is rewritten at each change of state, so a restart of the dashboard can pick up a
// preview whose shell is still alive (tmux keeps shells).
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const RECORDS_MAX = 100;
export const PICKS_MAX = 200;
const own = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });

export const previewsFile = () => path.join(stateDir(), 'previews.json');
export const markDir = () => path.join(stateDir(), 'previews');
// The temp folder of each preview's program and APK build (TMPDIR, TMP, TEMP point here): a tool's own temp files (the
// Flutter tool leaves about 117 MB per run when its terminal is ended) go with Stop, never pile up in the system's.
export const tempRoot = () => path.join(markDir(), 'tmp');
export const tempDir = (id) => path.join(tempRoot(), id);

function readAll() {
  try {
    const j = JSON.parse(fs.readFileSync(previewsFile(), 'utf8'));
    const d = isObj(j.devices) ? j.devices : {};
    return { commands: isObj(j.commands) ? j.commands : {}, records: isObj(j.records) ? j.records : {}, devices: { picks: isObj(d.picks) ? d.picks : {}, measured: isObj(d.measured) ? d.measured : {} }, locals: isObj(j.locals) ? j.locals : {} };
  } catch {
    return { commands: {}, records: {}, devices: { picks: {}, measured: {} }, locals: {} };
  }
}
function writeAll(all) {
  try {
    fs.mkdirSync(path.dirname(previewsFile()), { recursive: true });
    const records = Object.fromEntries(Object.entries(all.records).slice(-RECORDS_MAX));
    const locals = Object.fromEntries(Object.entries(all.locals || {}).slice(-RECORDS_MAX));
    fs.writeFileSync(previewsFile(), `${JSON.stringify({ commands: all.commands, records, devices: all.devices, locals }, null, 2)}\n`, { mode: 0o600 });
  } catch {
    /* the state folder cannot be written: the preview runs, and is simply not picked up after a restart */
  }
}

export const store = {
  command(dir) {
    const c = readAll().commands;
    return Object.hasOwn(c, dir) && isObj(c[dir]) && Array.isArray(c[dir].run) ? c[dir] : null;
  },
  setCommand(dir, cmd) {
    const all = readAll();
    if (cmd === null) delete all.commands[dir];
    else Object.defineProperty(all.commands, dir, { value: cmd, enumerable: true, writable: true, configurable: true });
    writeAll(all);
  },
  records: () => Object.values(readAll().records).filter(isObj),
  put(rec) {
    const all = readAll();
    delete all.records[rec.id];
    all.records[rec.id] = rec; // the newest last
    writeAll(all);
  },
  /** His last device for the project in `dir`, or null. */
  pick(dir) {
    const p = readAll().devices.picks;
    return Object.hasOwn(p, dir) && isObj(p[dir]) && typeof p[dir].pick === 'string' ? p[dir].pick : null;
  },
  setPick(dir, pick, at = Date.now()) {
    const all = readAll();
    delete all.devices.picks[dir];
    own(all.devices.picks, dir, { pick, at }); // the newest last
    all.devices.picks = Object.fromEntries(Object.entries(all.devices.picks).slice(-PICKS_MAX));
    writeAll(all);
  },
  /** The last measured start of each device on this computer: { <device>: { readyS, at } }. A Web look timed before
   *  0.4.x counted from the press to its port's first answer, not to the app drawn (a false "about 2 s"): it is dropped. */
  measured: () => {
    const m = { ...readAll().devices.measured };
    if (m.web && !(isObj(m.web) && m.web.drawn === true)) delete m.web;
    return m;
  },
  measure(device, readyS, at = Date.now()) {
    const all = readAll();
    own(all.devices.measured, device, { readyS, at, ...(device === 'web' ? { drawn: true } : {}) });
    writeAll(all);
  },
  /**
   * One start of the Android emulator here (emulator.mjs): ok with its seconds to ready, cold or from its snapshot (warm),
   * or a start that failed or froze. The device list reads readyS (the warm start once there is one), firstPictureS (the
   * warm start: the design's target is for a warm start) and bad (failed starts among the last 10).
   */
  emulatorStart({ ok, readyS = null, warm = false }, at = Date.now()) {
    const all = readAll();
    const was = isObj(all.devices.measured.android) ? all.devices.measured.android : {};
    const starts = [...(Array.isArray(was.starts) ? was.starts : []), ok === true].slice(-10);
    const coldS = ok && !warm ? readyS : was.coldS ?? null;
    const warmS = ok && warm ? readyS : was.warmS ?? null;
    const m = { starts, bad: starts.filter((x) => !x).length, coldS, warmS, at };
    if (warmS ?? coldS) m.readyS = warmS ?? coldS;
    if (warmS) m.firstPictureS = warmS;
    own(all.devices.measured, 'android', m);
    writeAll(all);
  },
  /** The private proxy's last port for the local preview `id`, or null. */
  localPort(id) {
    const v = readAll().locals[id];
    return Number.isInteger(v) && v > 0 && v < 65536 ? v : null;
  },
  setLocalPort(id, port) {
    const all = readAll();
    delete all.locals[id];
    own(all.locals, id, port); // the newest last
    writeAll(all);
  },
  drop(id) {
    const all = readAll();
    delete all.records[id];
    writeAll(all);
  },
};

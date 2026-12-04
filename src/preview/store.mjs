// What Hoprig keeps about previews, in <stateDir>/previews.json (never in the project's own repository):
//   { commands: { <real folder>: { run: [words], port: "auto" | "{port}" | number } },   the owner's own confirmed command
//     records:  { <id>: { id, dir, shell, mark, port, kind, text, source, state, why, startedAt, chat } },  what runs
//     devices:  { picks: { <real folder>: { pick, at } },        the device he last opened a mobile app on, per project
//                 measured: { <device>: { readyS, at } } } }      the last measured start of a device on this computer
//                 (the emulator's: { readyS, coldS, warmS, firstPictureS, bad, starts: [true | false, …], at }: emulatorStart)
//     locals:   { <id>: port },                                 the private proxy's own port of each local preview, taken
//                                                               again after a restart when it is free (proxy.mjs local)
//     recipes:  { <real folder>: recipe },                      how a candidate starts, his own (recipe.mjs cleanRecipe)
//     chats:    { <chat id>: <candidate id> },                  the candidate each chat last picked (the newest 500)
//     standing: { <project folder>: { at } },                   his standing yes for chats starting previews there
//     ran:      { <real folder>: { steps: <hash>, at } } }      the set-up and data steps that ran there once
// A record may also carry: pgid, proc (the wrapper's identity, src/procid.mjs), main { kind, origin }, tunnel { pid, proc,
// log }, envKeys [names], data { kind, name, madeAt }, branch, commit, health, phase, cookies [{ h, host, until }], public.
// Never the value of an environment key: only its name.
// An older file has none of the new keys: it reads as before, and is written back with them empty.
// The file is mode 600. A record is rewritten at each change of state, so a restart of the dashboard can pick up a
// preview whose shell is still alive (tmux keeps shells).
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const RECORDS_MAX = 100;
export const PICKS_MAX = 200;
export const CHATS_MAX = 500;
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
    const o = (k) => (isObj(j[k]) ? j[k] : {});
    return { commands: o('commands'), records: o('records'), devices: { picks: isObj(d.picks) ? d.picks : {}, measured: isObj(d.measured) ? d.measured : {} }, locals: o('locals'), recipes: o('recipes'), chats: o('chats'), standing: o('standing'), ran: o('ran') };
  } catch {
    return { commands: {}, records: {}, devices: { picks: {}, measured: {} }, locals: {}, recipes: {}, chats: {}, standing: {}, ran: {} };
  }
}
function writeAll(all) {
  try {
    fs.mkdirSync(path.dirname(previewsFile()), { recursive: true });
    const records = Object.fromEntries(Object.entries(all.records).slice(-RECORDS_MAX));
    const locals = Object.fromEntries(Object.entries(all.locals || {}).slice(-RECORDS_MAX));
    const chats = Object.fromEntries(Object.entries(all.chats || {}).slice(-CHATS_MAX));
    fs.writeFileSync(previewsFile(), `${JSON.stringify({ commands: all.commands, records, devices: all.devices, locals, recipes: all.recipes || {}, chats, standing: all.standing || {}, ran: all.ran || {} }, null, 2)}\n`, { mode: 0o600 });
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
  /** His own recipe of the folder `dir` (recipe.mjs cleanRecipe), or null. */
  recipe(dir) {
    const r = readAll().recipes;
    return Object.hasOwn(r, dir) && isObj(r[dir]) ? r[dir] : null;
  },
  setRecipe(dir, recipe) {
    const all = readAll();
    delete all.recipes[dir];
    if (recipe !== null) own(all.recipes, dir, recipe);
    writeAll(all);
  },
  /** The candidate id the chat `chat` last picked, or null. */
  pickOf(chat) {
    const c = readAll().chats;
    return Object.hasOwn(c, chat) && typeof c[chat] === 'string' ? c[chat] : null;
  },
  setPickOf(chat, id) {
    const all = readAll();
    delete all.chats[chat];
    if (id !== null) own(all.chats, chat, id); // the newest last
    writeAll(all);
  },
  /** His standing yes for the project folder `dir`: { at }, or null. */
  standing(dir) {
    const s = readAll().standing;
    return Object.hasOwn(s, dir) && isObj(s[dir]) && Number.isFinite(s[dir].at) ? s[dir] : null;
  },
  setStanding(dir, on, at = Date.now()) {
    const all = readAll();
    delete all.standing[dir];
    if (on) own(all.standing, dir, { at });
    writeAll(all);
  },
  /** The hash of the steps that ran once in `dir` (set-up, demo data), or null. */
  ran(dir) {
    const r = readAll().ran;
    return Object.hasOwn(r, dir) && isObj(r[dir]) && typeof r[dir].steps === 'string' ? r[dir].steps : null;
  },
  setRan(dir, steps, at = Date.now()) {
    const all = readAll();
    delete all.ran[dir];
    if (steps !== null) own(all.ran, dir, { steps, at });
    writeAll(all);
  },
  drop(id) {
    const all = readAll();
    delete all.records[id];
    writeAll(all);
  },
};

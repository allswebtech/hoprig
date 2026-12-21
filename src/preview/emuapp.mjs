// The app on the Android emulator (design B, ADDENDUM 2, parts 2 to 4; build list row 17): Open starts the emulator
// (emulator.mjs) and, once it is ready, runs the design's way for Flutter, `flutter run -d <emulator>`, in a terminal
// tab of its own ("android-…", started as a preview starts: runner.mjs launchLine, an array of words, the dashboard's
// secrets taken out, its own process group and temp folder). The tool builds the debug APK, installs it and starts it;
// Reload and Restart are its own keys (r: hot reload, R: hot restart), as the Web look's Reload is, and the words come
// from the tool's own lines, never assumed.
//
//   const a = makeEmuApp({ backend, emulator, madeShell })
//   await a.open(dir, { chat, avd })  -> the view (one that runs is shown, never started twice)
//   a.view(dir)                       -> { state: none | starting | building | running | failed | stopped, emulator,
//                                          line, why, tail, shell, seconds, reload: { how, state, at, line } | null }
//   await a.reload(dir, how)          -> how 'reload' | 'restart': the view with reloaded 'done' | 'failed'
//   await a.stop(dir)                 -> the app's tab ends and the emulator is asked to end, side by side (the emulator
//                                        saves the phone's state and ends behind it: emulator.mjs)
//
// The same for the iPhone simulator of a Mac (kind 'iphone', src/ios/simulator.mjs has the same seam): its tab is
// "iphone-…", `flutter run -d <the simulator's id>` builds and installs the app, and no Java is looked for.
import fs from 'node:fs';
import { showWords } from '../ship/project.mjs';
import { buildEnv, foundJavaHome, javaEnv, progressLine } from './apk.mjs';
import { dropTemp, endGroup, endOf, freeName, homeAsTilde, homes, idOf, launchLine, ownTemp, PROMPT } from './runner.mjs';
import { OWN_AVD } from './emulator.mjs';
import { which } from '../setup/system.mjs';

export const RUNNING = /Flutter run key commands\.|To hot reload changes while running/;
export const RELOADED = /Reloaded \d+ of \d+ librar(?:y|ies) in [\d.,]+\s*m?s\.?/;
export const RESTARTED = /Restarted application in [\d.,]+\s*m?s\.?/;
const RELOAD_FAILED = /Hot (?:reload|restart) (?:failed|was rejected)|Try performing a hot restart instead/;
export const RELOAD_WAIT_MS = 20_000;
export const BUILD_MINUTES = 30;
const TAIL = 40;
const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
// eslint-disable-next-line no-control-regex
const plain = (l) => String(l).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim();

// What a failed run shows: the lines that carry the cause first (Gradle's "What went wrong" and the lines after it, a
// line with error, Exception, JAVA_HOME or FAILURE, each with up to CAUSE_MORE lines of its paragraph), then the last
// lines, SHOWN lines in all. Flutter's telemetry notice and a shell prompt line (user@host:folder$) are never shown.
const SHOWN = 12;
const CAUSE = /What went wrong|\berror|exception|JAVA_HOME|FAILURE/i;
const CAUSE_MORE = 3;
const NOTICE_FROM = /uses Google Analytics to report usage/;
const NOTICE_TO = /policies\.google\.com\/privacy|Privacy Policy/;
const NOTICE_MAX = 25;

// A line of the device's own log as `flutter run` passes it on (logcat: "D/FlutterJNI( 4712): …", "I/flutter ( 4712): …").
const DEVICE_LOG = /^[VDIWEFA]\/[^(\n]{1,100}\(\s*\d+\):/;
/** The building line: the tool's own build progress (apk.mjs progressLine), never a line of the device's log. */
export const buildLine = (lines) => progressLine(lines.filter((l) => !DEVICE_LOG.test(plain(l))));

// The home folder as ~ is the runner's (one rule for a preview's tail and the emulator's lines).
export { homeAsTilde };

/** The lines of a failed run's output to show, at most `max`: the cause first, then the last lines; the home folder as ~. */
export function failLines(raw, max = SHOWN, home = homes()) {
  return pickFailLines(raw, max).map((l) => homeAsTilde(l, home));
}
function pickFailLines(raw, max) {
  const lines = [];
  let notice = 0; // lines into the telemetry notice, 0 when outside it
  for (const l of raw.map(plain)) {
    if (!notice && NOTICE_FROM.test(l)) notice = 1;
    if (notice) {
      notice = NOTICE_TO.test(l) || notice >= NOTICE_MAX ? 0 : notice + 1;
      continue;
    }
    if (!PROMPT.test(l) && !/flutter --disable-analytics/.test(l)) lines.push(l);
  }
  const cause = new Set();
  let more = 0;
  lines.forEach((l, i) => {
    if (!l) more = 0;
    else if (CAUSE.test(l)) {
      cause.add(i);
      more = CAUSE_MORE;
    } else if (more > 0 && !/^\* /.test(l)) {
      cause.add(i);
      more -= 1;
    } else more = 0;
  });
  const said = lines.map((l, i) => i).filter((i) => lines[i]);
  if (said.length <= max) return said.map((i) => lines[i]);
  const first = said.filter((i) => cause.has(i)).slice(0, max);
  const room = max - first.length;
  const last = room > 0 ? said.filter((i) => !cause.has(i)).slice(-room) : [];
  return [...first, ...last].map((i) => lines[i]);
}

/** The words of `flutter run` on the emulator of `serial`. */
export const runWords = (serial) => ['flutter', 'run', '-d', serial];
// A build beside an emulator that boots took all processors of a 4-processor computer, and Android said its system was
// not responding: on Linux and macOS the build runs at a lower priority (nice, its own word, where it is there).
export const NICE = ['nice', '-n', '10'];

// The words and names of each kind of device.
const KINDS = {
  android: { tag: 'emu', tab: 'android', name: 'the Android emulator', on: 'the emulator', java: true },
  iphone: { tag: 'sim', tab: 'iphone', name: 'the iPhone simulator', on: 'the iPhone simulator', java: false },
};

/** o: { backend, emulator, madeShell(chat, name), env(), java() (a Java home, or null), platform, has(command), every (ms),
 *  now(), buildMinutes, reloadWaitMs, kind ('android' | 'iphone') } */
export function makeEmuApp({ backend, emulator, madeShell = () => {}, env = () => process.env, java = foundJavaHome, platform = process.platform, has = (c) => !!which(c), every = 1000, now = Date.now, buildMinutes = BUILD_MINUTES, reloadWaitMs = RELOAD_WAIT_MS, kind = 'android' } = {}) {
  const K = KINDS[kind];
  const jobs = new Map(); // id → { id, dir, chat, avd, state, shell, termId, mark, group, startedAt, line, why, tail, reload, timer }

  const view = (dir) => {
    const id = idOf(dir);
    const j = jobs.get(id);
    const em = emulator.status(id);
    if (!j) return { state: 'none', emulator: em, reload: null };
    return {
      state: j.state, emulator: em, line: j.line || '', why: j.why || null, tail: j.tail || [], shell: j.shell || null,
      command: j.serial ? showWords(runWords(j.serial)) : null, seconds: Math.round((now() - j.startedAt) / 1000), reload: j.reload || null,
    };
  };

  async function screen(j) {
    try {
      const text = await backend.capture(j.termId || j.shell, TAIL * 2);
      const lines = String(text).split('\n').map((l) => l.replace(/\s+$/, ''));
      while (lines.length && !lines[lines.length - 1]) lines.pop();
      return lines.slice(-TAIL);
    } catch {
      return j.tail || [];
    }
  }

  async function endTab(j) {
    if (j.shell) await backend.kill(j.shell).catch(() => {});
    await endGroup(j.group);
    dropTemp(`${K.tag}-${j.id}`);
  }

  async function launch(j, serial) {
    // Gradle gets a Java as the APK build's own way finds one: a dashboard started without JAVA_HOME (a service, a
    // desktop start) still builds with Android Studio's Java. One that JAVA_HOME names already is left as it is.
    const e = env();
    const add = K.java ? await javaEnv(e, java) : {};
    if (j.state !== 'starting') return; // stopped meanwhile: nothing is made
    // No Gradle daemon and no Kotlin daemon outlives the run (apk.mjs buildEnv): Stop leaves no Java process behind.
    const lower = platform !== 'win32' && has('nice') ? NICE : [];
    const { mark, line, group } = launchLine(`${K.tag}-${j.id}`, [...lower, ...runWords(serial)], { ...buildEnv(e), ...add, ...ownTemp(`${K.tag}-${j.id}`) }, e, { group: true });
    const name = await freeName(backend, `${K.tab}-${j.id.slice(0, 6)}`);
    // Stopped while its terminal was made: what was made for this run goes again (the files are a new Open's, if any).
    const dropped = async (tab) => {
      if (tab) await backend.kill(tab).catch(() => {});
      if (jobs.get(j.id) && jobs.get(j.id) !== j) return;
      await endGroup(group);
      fs.rmSync(mark, { force: true });
      dropTemp(`${K.tag}-${j.id}`);
    };
    if (j.state !== 'starting') return dropped(null);
    let made;
    try {
      made = await backend.create({ name, dir: j.dir, argv: line, mark });
    } catch (e) {
      j.state = 'failed';
      j.why = `The terminal could not be made: ${String(e.message).slice(0, 200)}`;
      dropTemp(`${K.tag}-${j.id}`);
      return;
    }
    if (j.state !== 'starting') return dropped(made.name || name);
    if (j.chat) madeShell(j.chat, made.name || name); // archiving the chat ends it too
    Object.assign(j, { serial, shell: made.name || name, termId: made.id, mark, group, state: 'building', built: now(), line: '' }); // the heading says Building
  }

  async function tick(j) {
    if (j.state === 'starting') {
      const em = emulator.status(j.id);
      // An Open during the last run's save: the start seconds count from the end of the save, not from the press.
      if (j.saving && em.state !== 'stopping') {
        j.saving = false;
        j.startedAt = now();
      }
      if (em.state === 'ready') return launch(j, em.serial);
      if (em.state === 'failed' || (em.state === 'off' && !j.waits)) {
        j.state = 'failed';
        j.why = em.error || em.note || (kind === 'iphone' ? 'The iPhone simulator stopped.' : 'The emulator stopped.');
      }
      return undefined;
    }
    if (j.state !== 'building' && j.state !== 'running') return undefined;
    const lines = await screen(j);
    if (!fs.existsSync(j.mark)) {
      const e = endOf(lines);
      j.tail = failLines(e.lines);
      await endGroup(j.group);
      dropTemp(`${K.tag}-${j.id}`);
      if (j.state === 'building') {
        j.state = 'failed';
        j.why = e.exit === null ? 'The app was ended before it started.' : `The app did not start on ${K.on}: exit code ${e.exit}.`;
      } else {
        j.state = 'stopped';
        j.why = e.exit === null ? 'The app was ended.' : `The app ended: exit code ${e.exit}.`;
      }
      return undefined;
    }
    if (!(await backend.list()).some((t) => t.session === j.shell)) {
      j.state = 'failed';
      j.why = 'Its terminal was closed.';
      await endGroup(j.group);
      return undefined;
    }
    if (j.state === 'building') {
      if (RUNNING.test(lines.map(plain).join('\n'))) {
        j.state = 'running';
        j.line = `The app runs on ${K.on}.`;
      } else if (now() - j.built > buildMinutes * 60_000) {
        j.tail = failLines(lines);
        await endTab(j);
        j.state = 'failed';
        j.why = `The app did not start within ${buildMinutes} minutes.`;
      } else j.line = buildLine(lines) || j.line;
    }
    return undefined;
  }

  function watch(j) {
    const next = () => {
      j.timer = setTimeout(() => tick(j).catch(() => {}).finally(() => {
        if (['starting', 'building', 'running'].includes(j.state)) next();
      }), every);
      j.timer.unref?.();
    };
    next();
  }

  async function open(dir, { chat = null, avd = OWN_AVD } = {}) {
    if (kind === 'iphone' && platform !== 'darwin') throw fail(501, 'The iPhone simulator needs a Mac.', 'platform');
    if (process.platform === 'win32') throw fail(501, 'The Android emulator needs Linux or macOS for now.', 'platform');
    const id = idOf(dir);
    const was = jobs.get(id);
    if (was && ['starting', 'building', 'running'].includes(was.state)) return view(dir);
    if (was) clearTimeout(was.timer);
    const j = { id, dir, chat, avd, state: 'starting', startedAt: now(), line: `Starting ${K.name}…`, why: null, tail: [], reload: null };
    if (emulator.stopping && emulator.stopping()) {
      // The last run's emulator still saves the phone's state: the start waits for it behind this answer (the sheet says
      // so), and a start refused then says its own line.
      j.waits = true;
      j.saving = true;
      emulator.start(id, { avd }).then(() => { j.waits = false; }, (e) => {
        j.waits = false;
        if (jobs.get(id) === j && j.state === 'starting') Object.assign(j, { state: 'failed', why: e.message });
      });
    } else await emulator.start(id, { avd }); // refused with its own line when it is not set up, or another phone runs
    jobs.set(id, j);
    watch(j);
    return view(dir);
  }

  async function reload(dir, how) {
    if (how !== 'reload' && how !== 'restart') throw fail(400, 'Reload or Restart');
    const j = jobs.get(idOf(dir));
    if (!j || j.state !== 'running') throw fail(409, `The app is not running on ${K.on}.`, 'not-running');
    if (j.reload && j.reload.state === 'busy') return { ...view(dir), reloaded: 'busy' };
    const done = how === 'reload' ? RELOADED : RESTARTED;
    const base = (await screen(j)).join('\n');
    j.reload = { how, state: 'busy', at: now(), line: null };
    await backend.sendText(j.termId || j.shell, how === 'reload' ? 'r' : 'R');
    const until = Date.now() + reloadWaitMs;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, Math.min(every, 250)));
      const lines = await screen(j);
      const text = lines.join('\n');
      if (text === base) continue;
      // only what the tool said after this press: the lines after its last "Performing hot …" line
      const all = lines.map(plain).filter(Boolean);
      const from = all.findLastIndex((l) => /^Performing hot (?:reload|restart)/.test(l));
      const fresh = from >= 0 ? all.slice(from + 1) : all;
      const hit = [...fresh].reverse().find((l) => done.test(l));
      if (hit) {
        j.reload = { how, state: 'done', at: now(), line: done.exec(hit)[0] };
        return { ...view(dir), reloaded: 'done' };
      }
      const bad = [...fresh].reverse().find((l) => RELOAD_FAILED.test(l));
      if (bad) {
        j.reload = { how, state: 'failed', at: now(), line: bad.slice(0, 200) };
        return { ...view(dir), reloaded: 'failed' };
      }
      if (j.state !== 'running') break;
    }
    j.reload = { how, state: 'failed', at: now(), line: null };
    return { ...view(dir), reloaded: 'failed' };
  }

  async function stop(dir) {
    const id = idOf(dir);
    const j = jobs.get(id);
    if (j) {
      clearTimeout(j.timer);
      j.state = 'stopped';
      jobs.delete(id);
    }
    await Promise.all([j ? endTab(j) : null, emulator.stop(id)]);
    return view(dir);
  }

  return {
    open,
    view,
    reload,
    stop,
    close() {
      for (const j of jobs.values()) clearTimeout(j.timer);
    },
  };
}

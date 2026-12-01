// "Make an APK" for a person's own Android phone (design B, section 8 and ADDENDUM 2, part 4): a debug build of a
// Flutter app, run as a job in a terminal tab of its own ("apk-…"), started the way a preview starts (runner.mjs
// launchLine: an array of words, the dashboard's secrets taken out), on the owner's press only.
//
//   const a = makeApk({ backend, madeShell })
//   await a.start(dir, { chat })  -> the view (a build that runs is shown, never started twice)
//   a.view(dir)                   -> { state: none | building | ready | failed, seconds, line, size, sizeText, name, url,
//                                      until, why, tail }
//   await a.stop(dir)             -> ends a build that runs and removes the built file
//   a.file(id)                    -> { path, name, size } of a ready APK, or null (for the download route)
//
// The command is the design's: `flutter build apk --debug` in the project. When it ends with code 0, the APK Flutter
// wrote (build/app/outputs/flutter-apk/app-debug.apk: a plain file, not a link) is COPIED into Hoprig's state folder
// (<stateDir>/previews/apk/<id>/), so the project's own build folder is never touched again and the file served is
// Hoprig's own. The copy is removed by Stop, by a new build, or KEEP_HOURS after it was made (the life of a preview
// cookie in the design). The link always gives the newest build of the project: /api/preview/apk/<id>/<name>.
import fs from 'node:fs';
import path from 'node:path';
import { showWords } from '../ship/project.mjs';
import { detect } from './detect.mjs';
import { dropTemp, endGroup, endOf, freeName, idOf, launchLine, ownTemp, sweepTemp } from './runner.mjs';
import { markDir, store } from './store.mjs';

export const KEEP_HOURS = 12;
export const BUILD_MINUTES = 30; // a build that has not ended by then is ended (Gradle hung, or asks a question)
export const APK_MAX = 1024 * 1024 * 1024; // a debug APK is tens of MB; anything over a GB is not one
export const BUILT = path.join('build', 'app', 'outputs', 'flutter-apk', 'app-debug.apk');
export const COMMAND = ['flutter', 'build', 'apk', '--debug'];
// Nothing of the build may outlive it. Gradle keeps a daemon of gigabytes for hours, and the Kotlin compiler one of its
// own: both are switched off for this build only, through the environment Flutter's Gradle gets (his own GRADLE_OPTS
// kept first). Proven in the real look: with these two, no Java process of the build was left when it ended.
export const NO_DAEMON = ['-Dorg.gradle.daemon=false', '-Dkotlin.compiler.execution.strategy=in-process'];
export const buildEnv = (env = process.env) => ({ GRADLE_OPTS: [env.GRADLE_OPTS, ...NO_DAEMON].filter((w) => w && String(w).trim()).join(' ') });
const TAIL = 40;

/** The Java home PC setup finds (JAVA_HOME, PATH, Android Studio's own jbr, a JDK of the system), or null. */
export async function foundJavaHome() {
  if (process.platform === 'win32') return null;
  try {
    const [{ sysFacts }, { findJava }] = await Promise.all([import('../pcsetup/detect.mjs'), import('../pcsetup/java.mjs')]);
    const j = await findJava(await sysFacts());
    return j.state === 'ok' ? j.home || null : null;
  } catch {
    return null;
  }
}
/** The JAVA_HOME an Android build gets beside `env` (this build and the emulator's app run): the Java `java()` finds,
 *  so a dashboard started without JAVA_HOME (a service, a desktop start) still builds; one JAVA_HOME names is kept. */
export async function javaEnv(env, java = foundJavaHome) {
  const home = await java().catch(() => null);
  return home && home !== env.JAVA_HOME ? { JAVA_HOME: home } : {};
}
const ID_RE = /^[0-9a-f]{12}$/;

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
export const apkDir = () => path.join(markDir(), 'apk');

/** "142.3 MB", "980 KB". */
export function sizeText(n) {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** The file name the phone saves: the project's name in plain letters, then -debug.apk. */
export const apkName = (dir) => `${path.basename(dir).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 60) || 'app'}-debug.apk`;

/** One progress line from a build's screen: the last line with words in it, without colours and spinners. */
export function progressLine(lines) {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    // eslint-disable-next-line no-control-regex
    const l = String(lines[i]).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[⠀-⣿|/\\-]+\s*$/u, '').trim();
    if (/[A-Za-z]{2}/.test(l) && !/^\$ /.test(l)) return l.slice(0, 140);
  }
  return '';
}

/** o: { backend, madeShell(chat, name), env(), java() (a Java home, or null), every (ms), now(), find(dir) (the words, or
 *  null), buildMinutes } */
export function makeApk({ backend, madeShell = () => {}, env = () => process.env, java = foundJavaHome, every = 1000, now = Date.now, find = null, buildMinutes = BUILD_MINUTES } = {}) {
  const jobs = new Map(); // id → { id, dir, shell, termId, mark, startedAt, state, line, why, tail, timer }

  // The words of the build: a Flutter app that builds for Android. null: not one.
  const command = find || ((dir) => {
    const d = detect(dir, 0);
    return d && d.kind === 'flutter' && fs.existsSync(path.join(dir, 'android')) ? COMMAND : null;
  });

  const metaOf = (id) => {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(apkDir(), id, 'apk.json'), 'utf8'));
      return m && typeof m.name === 'string' && Number.isFinite(m.at) ? m : null;
    } catch {
      return null;
    }
  };
  const remove = (id) => fs.rmSync(path.join(apkDir(), id), { recursive: true, force: true });
  /** The ready APK of `id`, or null: one past its time is removed here. */
  const ready = (id) => {
    const m = metaOf(id);
    if (!m) return null;
    if (now() - m.at > KEEP_HOURS * 3600_000) {
      remove(id);
      return null;
    }
    return m;
  };

  function view(dir) {
    const id = idOf(dir);
    const j = jobs.get(id);
    if (j && j.state === 'building') return { state: 'building', seconds: Math.round((now() - j.startedAt) / 1000), line: j.line || '', command: showWords(COMMAND), shell: j.shell };
    if (j && j.state === 'failed') return { state: 'failed', why: j.why, tail: j.tail, seconds: j.seconds, shell: j.shell };
    const m = ready(id);
    if (!m) return { state: 'none' };
    return { state: 'ready', name: m.name, size: m.size, sizeText: sizeText(m.size), seconds: m.seconds, url: `/api/preview/apk/${id}/${encodeURIComponent(m.name)}`, until: m.at + KEEP_HOURS * 3600_000 };
  }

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

  /** The build ended (its mark is gone): the APK is copied in, or the end is said with its last lines. */
  async function finished(j) {
    clearTimeout(j.timer);
    const e = endOf(await screen(j));
    await endGroup(j.group); // what the build left running (a child it did not wait for) ends with it
    dropTemp(`apk-${j.id}`);
    j.tail = e.lines;
    j.seconds = Math.round((now() - j.startedAt) / 1000);
    const fromProject = path.join(j.dir, BUILT);
    let st = null;
    try {
      st = fs.lstatSync(fromProject);
    } catch { /* not built */ }
    if (e.exit === 0 && st && st.isFile() && st.size > 0 && st.size <= APK_MAX && st.mtimeMs >= j.startedAt - 1000) {
      const to = path.join(apkDir(), j.id);
      fs.mkdirSync(to, { recursive: true, mode: 0o700 });
      const name = apkName(j.dir);
      fs.copyFileSync(fromProject, path.join(to, name));
      fs.writeFileSync(path.join(to, 'apk.json'), `${JSON.stringify({ dir: j.dir, name, size: st.size, seconds: j.seconds, at: now() })}\n`, { mode: 0o600 });
      store.measure('phone', j.seconds); // the APK's measured build time on this computer: the device list shows it
      await backend.kill(j.shell).catch(() => {});
      jobs.delete(j.id);
      return;
    }
    j.state = 'failed';
    j.why = e.exit === null ? 'The APK build was ended before it finished.' : e.exit === 0 ? 'The build ended, but Flutter wrote no APK.' : `The APK did not build: exit code ${e.exit}.`;
  }

  function watch(j) {
    const tick = async () => {
      if (j.state !== 'building') return;
      if (!fs.existsSync(j.mark)) return finished(j);
      if (!(await backend.list()).some((t) => t.session === j.shell)) {
        j.state = 'failed';
        j.why = 'Its terminal was closed.';
        await endGroup(j.group);
        dropTemp(`apk-${j.id}`);
        return undefined;
      }
      if (now() - j.startedAt > buildMinutes * 60_000) {
        j.tail = await screen(j);
        await backend.kill(j.shell).catch(() => {});
        await endGroup(j.group);
        fs.rmSync(j.mark, { force: true });
        dropTemp(`apk-${j.id}`);
        j.state = 'failed';
        j.why = `The APK build did not end within ${buildMinutes} minutes.`;
        return undefined;
      }
      j.line = progressLine(await screen(j));
      return undefined;
    };
    const next = () => {
      j.timer = setTimeout(() => tick().catch(() => {}).finally(() => { if (j.state === 'building') next(); }), every);
      j.timer.unref?.();
    };
    next();
  }

  async function start(dir, { chat = null } = {}) {
    if (process.platform === 'win32') throw fail(501, 'Make an APK needs Linux or macOS for now.', 'platform');
    const id = idOf(dir);
    const was = jobs.get(id);
    if (was && was.state === 'building') return view(dir);
    const argv = command(dir);
    if (!argv) throw fail(409, 'This project is not a Flutter app that builds for Android.', 'not-android');
    if (was) await backend.kill(was.shell).catch(() => {});
    jobs.delete(id);
    remove(id); // a new build replaces the last one: the link gives the newest
    const e = env();
    const { mark, line, group } = launchLine(`apk-${id}`, argv, { ...buildEnv(e), ...(await javaEnv(e, java)), ...ownTemp(`apk-${id}`) }, e, { group: true });
    const name = await freeName(backend, `apk-${id.slice(0, 6)}`);
    let made;
    try {
      made = await backend.create({ name, dir, argv: line, mark });
    } catch (e) {
      fs.rmSync(mark, { force: true });
      dropTemp(`apk-${id}`);
      throw fail(500, `The terminal could not be made: ${String(e.message).slice(0, 200)}`);
    }
    if (chat) madeShell(chat, made.name || name); // archiving the chat ends the build too
    const j = { id, dir, shell: made.name || name, termId: made.id, mark, group, startedAt: now(), state: 'building', line: '', why: null, tail: [] };
    jobs.set(id, j);
    watch(j);
    return view(dir);
  }

  async function stop(dir) {
    const id = idOf(dir);
    const j = jobs.get(id);
    if (j) {
      clearTimeout(j.timer);
      j.state = 'stopped';
      await backend.kill(j.shell).catch(() => {});
      await endGroup(j.group);
      fs.rmSync(j.mark, { force: true });
      jobs.delete(id);
    }
    dropTemp(`apk-${id}`);
    remove(id);
    return view(dir);
  }

  /** At the dashboard's start and every hour: APKs past their time are removed. */
  function sweep() {
    let ids = [];
    try {
      ids = fs.readdirSync(apkDir()).filter((x) => ID_RE.test(x));
    } catch { /* none yet */ }
    for (const id of ids) if (!jobs.has(id) && !ready(id)) remove(id);
  }
  // An APK build's temp folder whose build is not running here (a crash's leftover).
  const sweepTemps = () => sweepTemp((n) => jobs.has(n.slice(4)) && jobs.get(n.slice(4)).state === 'building', (n) => /^apk-[0-9a-f]{12}$/.test(n));
  let sweeper = null;

  return {
    start,
    stop,
    view,
    file(id) {
      if (!ID_RE.test(String(id))) return null;
      const m = ready(id);
      return m ? { path: path.join(apkDir(), id, m.name), name: m.name, size: m.size } : null;
    },
    begin() {
      sweep();
      sweepTemps();
      sweeper = setInterval(sweep, 3600_000);
      sweeper.unref?.();
    },
    close() {
      clearInterval(sweeper);
      for (const j of jobs.values()) clearTimeout(j.timer);
    },
  };
}

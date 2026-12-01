// What is in front on the Android device, for the device's Check (src/check/feature.mjs): read only, it starts
// nothing and presses nothing. The Check says "No problems found" only when the project's own app is in front.
//
//   appPackage(dir)          -> the app's package from the project's Android files (applicationId, namespace, or the
//                               manifest's package), or null
//   parseFront(texts)        -> { focus, focusPkg, anr, stopped, resumed, home } from the device's own answers
//   readFront(serial, o)     -> the same, asked of the device with adb (an array of words each), or null
//   whatIsInFront(front, pkg) -> { kind: 'app' | 'home' | 'other' | 'anr' | 'stopped' | 'shade' | 'unknown', name }
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { withoutSecrets } from '../secretenv.mjs';

const FILE_MAX = 512 * 1024;
const ASK_MS = 8000;
const PKG = '[A-Za-z][\\w]*(?:\\.[A-Za-z][\\w]*)+';
// The words of the three questions; each answer is the device's own text.
export const ASK = {
  window: ['shell', 'dumpsys', 'window'],
  activities: ['shell', 'dumpsys', 'activity', 'activities'],
  home: ['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.HOME'],
};
// Windows of the system itself that cover the app: the lock screen and the notification shade.
const SHADE = new Set(['NotificationShade', 'StatusBar', 'Keyguard']);

const readSmall = (f) => {
  try {
    const st = fs.statSync(f);
    return st.isFile() && st.size <= FILE_MAX ? fs.readFileSync(f, 'utf8') : null;
  } catch {
    return null;
  }
};

/** The app's package from the project's Android files, or null (no Android folder, or no name found). */
export function appPackage(dir) {
  for (const f of ['build.gradle.kts', 'build.gradle']) {
    const t = readSmall(path.join(dir, 'android', 'app', f));
    if (!t) continue;
    const m = t.match(new RegExp(`\\bapplicationId\\s*=?\\s*["'](${PKG})["']`)) || t.match(new RegExp(`\\bnamespace\\s*=?\\s*["'](${PKG})["']`));
    if (m) return m[1];
  }
  const man = readSmall(path.join(dir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'));
  const m = man && man.match(new RegExp(`<manifest[^>]*\\spackage\\s*=\\s*["'](${PKG})["']`));
  return m ? m[1] : null;
}

/**
 * The device's answers -> what is in front. window: `dumpsys window` (its mCurrentFocus line), activities: `dumpsys
 * activity activities` (topResumedActivity, or mResumedActivity on older systems), home: `cmd package resolve-activity`
 * for the home screen (its last line is the launcher's component).
 */
export function parseFront({ window = '', activities = '', home = '' } = {}) {
  const f = String(window).match(/mCurrentFocus=Window\{\S+ u\d+ ([^}\r\n]*)\}/);
  const focus = f ? f[1].trim() : null;
  const anr = focus && focus.match(/^Application Not Responding: (.+)$/);
  const stopped = focus && focus.match(/^Application Error: (.+)$/);
  const focusPkg = focus && !anr && !stopped && focus.includes('/') ? focus.split('/')[0] : null;
  const r = String(activities).match(new RegExp(`(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]\\s*ActivityRecord\\{\\S+ u\\d+ (${PKG})/`));
  const h = String(home).split(/\r?\n/).map((l) => l.trim()).filter((l) => new RegExp(`^${PKG}/`).test(l)).pop();
  return {
    focus,
    focusPkg,
    anr: anr ? anr[1].trim() : null,
    stopped: stopped ? stopped[1].trim() : null,
    resumed: r ? r[1] : null,
    home: h ? h.split('/')[0] : null,
  };
}

/** Is `name` the project's app (also with a suffix such as .debug)? */
const isApp = (name, pkg) => !!pkg && (name === pkg || name.startsWith(`${pkg}.`));

/** What is in front, said by kind: only 'app' lets the Check go on as before; 'unknown' when it cannot tell. */
export function whatIsInFront(front, pkg) {
  if (!front) return { kind: 'unknown', name: null };
  if (front.anr) return { kind: 'anr', name: front.anr };
  if (front.stopped) return { kind: 'stopped', name: front.stopped };
  if (front.focus && SHADE.has(front.focus)) return { kind: 'shade', name: front.focus };
  const name = front.focusPkg || front.resumed;
  if (!name) return { kind: 'unknown', name: null };
  if (isApp(name, pkg)) return { kind: 'app', name };
  if (front.home && name === front.home) return { kind: 'home', name };
  return pkg ? { kind: 'other', name } : { kind: 'unknown', name };
}

/** The Android SDK as PC setup finds it, or null (the emulator's own way). */
export async function sdkHere() {
  const { detectAndroidSdk } = await import('../pcsetup/devplaces.mjs');
  const { sysFacts } = await import('../pcsetup/detect.mjs');
  const a = await detectAndroidSdk(await sysFacts());
  return a.state === 'ok' ? a.sdk : null;
}

/** Ask the device `serial` what is in front (the three questions side by side); null when the device does not say. */
export async function readFront(serial, { sdk, env = process.env } = {}) {
  if (!sdk || typeof serial !== 'string' || !serial) return null;
  const adb = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  const childEnv = { ...withoutSecrets(env), ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
  const ask = (words) => new Promise((resolve) => {
    execFile(adb, ['-s', serial, ...words], { encoding: 'utf8', timeout: ASK_MS, maxBuffer: 16 * 1024 * 1024, env: childEnv, windowsHide: true }, (e, out) => resolve(e ? null : String(out || '')));
  });
  const [window, activities, home] = await Promise.all([ask(ASK.window), ask(ASK.activities), ask(ASK.home)]);
  if (window === null && activities === null) return null;
  return parseFront({ window: window || '', activities: activities || '', home: home || '' });
}

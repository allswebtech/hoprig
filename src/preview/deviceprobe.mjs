// What Hoprig reads before it offers a mobile app's devices (design B, ADDENDUM 2, part 1, "What Hoprig reads first").
// It reads files and asks the system; it starts no device, no build and no emulator, and writes nothing. On a Mac it
// asks Xcode's own tools for their version and runtimes (`xcodebuild -version`, `xcrun simctl list runtimes`), which
// start nothing either.
//
//   readProject(dir, io) -> null (not a mobile app) | { kind, platforms: { android, ios, web }, noWeb: [plugin names] }
//   readComputer(io)     -> { computer: { os, arch, virt, kvm, memFreeGB, cpus, load, diskFreeGB, hub }, have: { … } }
//                           kvm (Linux): 'ok' | 'noaccess' (there, not for this user: the kvm group) | 'none'; have also
//                           says the emulator's parts (adb, sdkmanager, the phone `avd` to start: Hoprig's own first)
//   probeDevices(dir, o) -> { project, computer, have, phones } for chooseDevices (devices.mjs), or { project: null }
//
// Not read here (said in the hand-over): phones connected now (`adb devices` would start adb's own server; the
// cabled-phone lane reads them), and the Windows hypervisor platform (virt is null there: "cannot tell yet").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectAndroidSdk, detectFlutter, sdkManagerAt } from '../pcsetup/devplaces.mjs';
import { OWN_AVD, avdHome } from './emulator.mjs';
import { capture } from '../setup/system.mjs';
import { ignoredByGit } from '../ios/look.mjs';

const FILE_MAX = 512 * 1024;
const PLUGINS_MAX = 200; // direct plugins looked up in the pub cache, at most

/** The real reads: small text files, folder names, a file's mode, the system's numbers. Tests hand in their own. */
export function realIo() {
  return {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    home: os.homedir(),
    read(f) {
      try {
        const st = fs.statSync(f);
        return st.isFile() && st.size <= FILE_MAX ? fs.readFileSync(f, 'utf8') : null;
      } catch {
        return null;
      }
    },
    isDir: (d) => {
      try {
        return fs.statSync(d).isDirectory();
      } catch {
        return false;
      }
    },
    exists: (f) => fs.existsSync(f),
    list: (d) => {
      try {
        return fs.readdirSync(d);
      } catch {
        return [];
      }
    },
    canRW: (f) => {
      try {
        fs.accessSync(f, fs.constants.R_OK | fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    cpus: () => (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length),
    load: () => os.loadavg()[0],
    freeMem: () => os.freemem(),
    run: (argv) => capture(argv, { timeout: 10_000 }), // an array, never a shell string
    diskFree: (d) => {
      try {
        const s = fs.statfsSync(d);
        return s.bavail * s.bsize;
      } catch {
        return null;
      }
    },
  };
}

const json = (text) => {
  try {
    const j = JSON.parse(text);
    return j && typeof j === 'object' ? j : null;
  } catch {
    return null;
  }
};

/**
 * The keys right under a nested key of a YAML file (`flutter` › `plugin` › `platforms`), by indentation: enough for a
 * pubspec, which Flutter writes plainly. [] when the path is not there.
 */
export function yamlKeys(text, want) {
  const out = [];
  const stack = []; // [{ ind, key }]
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const m = /^(\s*)(?:"([^"]+)"|([A-Za-z0-9_.-]+)):(?:\s|$)/.exec(line);
    const ind = /^\s*/.exec(line)[0].length;
    while (stack.length && stack[stack.length - 1].ind >= ind) stack.pop();
    if (!m) continue;
    const key = m[2] || m[3];
    if (stack.length === want.length && stack.every((s, i) => s.key === want[i])) out.push(key);
    stack.push({ ind, key });
  }
  return out;
}

/** The direct plugins of a pubspec.lock: [{ name, version, source }] of `dependency: "direct main"`. */
export function lockedDirect(lock) {
  const out = [];
  let cur = null;
  for (const line of String(lock || '').split(/\r?\n/)) {
    const pkg = /^ {2}([A-Za-z0-9_]+):\s*$/.exec(line);
    if (pkg) {
      cur = { name: pkg[1], version: null, source: null, direct: false };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const v = /^ {4}(dependency|version|source):\s*"?([^"\s]+(?: [^"\s]+)?)"?\s*$/.exec(line);
    if (!v) continue;
    if (v[1] === 'dependency') cur.direct = v[2] === 'direct main';
    else cur[v[1]] = v[2];
  }
  return out.filter((p) => p.direct).map(({ name, version, source }) => ({ name, version, source }));
}

/** The pub cache's folders of hosted packages (PUB_CACHE, else Dart's default place). */
function pubHosted(io) {
  const env = io.env || {};
  const root = env.PUB_CACHE || (io.platform === 'win32' ? path.join(env.LOCALAPPDATA || path.join(io.home, 'AppData', 'Local'), 'Pub', 'Cache') : path.join(io.home, '.pub-cache'));
  return ['pub.dev', 'pub.dartlang.org'].map((h) => path.join(root, 'hosted', h));
}

/**
 * The direct plugins with no web side: each locked package's own pubspec.yaml in the pub cache says its platforms
 * (`flutter.plugin.platforms`); a plugin that lists platforms and not `web` has none. A package not in the cache, or
 * not a plugin, is not named (nothing is fetched).
 */
export function pluginsWithoutWeb(dir, io) {
  const lock = io.read(path.join(dir, 'pubspec.lock'));
  if (!lock) return [];
  const out = [];
  const hosted = pubHosted(io);
  for (const p of lockedDirect(lock).slice(0, PLUGINS_MAX)) {
    if (p.source !== 'hosted' || !p.version || !/^[A-Za-z0-9_]+$/.test(p.name) || !/^[0-9A-Za-z.+-]+$/.test(p.version)) continue;
    const spec = hosted.map((h) => io.read(path.join(h, `${p.name}-${p.version}`, 'pubspec.yaml'))).find((t) => t !== null);
    if (!spec) continue;
    const platforms = yamlKeys(spec, ['flutter', 'plugin', 'platforms']);
    if (platforms.length && !platforms.includes('web')) out.push(p.name);
  }
  return out;
}

/** The project in `dir` as a mobile app, or null (a website, or nothing Hoprig knows). */
export function readProject(dir, io = realIo()) {
  const sub = (n) => io.isDir(path.join(dir, n));
  const pubspec = io.read(path.join(dir, 'pubspec.yaml'));
  if (pubspec !== null && /^flutter:/m.test(pubspec)) {
    // lookIgnored: the app's .gitignore leaves .dart_tool out (where the iPhone look writes its file), or not.
    const lookIgnored = ignoredByGit(io.read(path.join(dir, '.gitignore')) || '');
    return { kind: 'flutter', platforms: { android: sub('android'), ios: sub('ios'), web: sub('web') }, noWeb: pluginsWithoutWeb(dir, io), lookIgnored };
  }
  const pkg = json(io.read(path.join(dir, 'package.json')) || '');
  if (pkg) {
    const deps = { ...(pkg.devDependencies || {}), ...(pkg.dependencies || {}) };
    const rnWeb = Object.hasOwn(deps, 'react-native-web');
    if (Object.hasOwn(deps, 'expo')) {
      const app = json(io.read(path.join(dir, 'app.json')) || '');
      const listed = app && app.expo && Array.isArray(app.expo.platforms) ? app.expo.platforms : null;
      const on = (p) => (listed ? listed.includes(p) : p !== 'web' || rnWeb);
      return { kind: 'expo', platforms: { android: on('android'), ios: on('ios'), web: on('web') }, noWeb: [] };
    }
    if (Object.hasOwn(deps, 'react-native')) return { kind: 'expo', platforms: { android: sub('android'), ios: sub('ios'), web: rnWeb }, noWeb: [] };
  }
  const gradle = ['app/build.gradle', 'app/build.gradle.kts', 'build.gradle', 'build.gradle.kts'].map((f) => io.read(path.join(dir, f)) || '').join('\n');
  if (/com\.android\.application/.test(gradle)) return { kind: 'android', platforms: { android: true, ios: false, web: false }, noWeb: [] };
  if (io.list(dir).some((n) => /\.(xcodeproj|xcworkspace)$/.test(n))) return { kind: 'ios', platforms: { android: false, ios: true, web: false }, noWeb: [] };
  return null;
}

/** Free memory as the system counts it, in GB: Linux MemAvailable, macOS free plus inactive pages, else os.freemem(). */
export async function freeMemGB(io) {
  if (io.platform === 'linux') {
    const m = /^MemAvailable:\s+(\d+) kB/m.exec(io.read('/proc/meminfo') || '');
    if (m) return Number(m[1]) / 1024 / 1024;
  }
  if (io.platform === 'darwin' && io.run) {
    const r = await io.run(['vm_stat']);
    const page = Number((/page size of (\d+) bytes/.exec(r.stdout || '') || [])[1]);
    const pages = (name) => Number((new RegExp(`^Pages ${name}:\\s+(\\d+)`, 'm').exec(r.stdout || '') || [])[1] || 0);
    if (r.ok && page) return ((pages('free') + pages('inactive')) * page) / 1024 ** 3;
  }
  return io.freeMem() / 1024 ** 3;
}

/** Hardware virtualisation usable by this user: true, false, or null when Hoprig cannot tell (Windows). */
export async function virtualisation(io) {
  if (io.platform === 'linux') return io.exists('/dev/kvm') && io.canRW('/dev/kvm');
  if (io.platform === 'darwin') {
    if (io.arch === 'arm64') return true;
    if (!io.run) return null;
    const r = await io.run(['sysctl', '-n', 'kern.hv_support']);
    return r.ok ? r.stdout.trim() === '1' : null;
  }
  return null;
}

const ABI = { x64: 'x86_64', arm64: 'arm64-v8a' };

/** The emulator's phones made here (each has a <name>.ini in the phones' folder): Hoprig's own first, else the first. */
export function phoneOf(io) {
  const names = io.list(avdHome(io.env || {}, io.home)).filter((n) => /\.ini$/.test(n)).map((n) => n.slice(0, -4)).sort();
  return names.includes(OWN_AVD) ? OWN_AVD : names[0] || null;
}

/** What the computer has, for the devices. `sys`: the facts devplaces.mjs reads (sysFacts), for Flutter and the SDK. */
export async function readComputer(io, { sys, hub = false } = {}) {
  const flutter = sys ? await detectFlutter(sys) : { state: 'missing' };
  const android = sys ? await detectAndroidSdk(sys) : { state: 'missing' };
  const sdk = android.state === 'ok' && android.sdk ? android.sdk : null;
  const abi = ABI[io.arch];
  const images = sdk && abi ? io.list(path.join(sdk, 'system-images')).some((api) => io.list(path.join(sdk, 'system-images', api)).some((tag) => io.isDir(path.join(sdk, 'system-images', api, tag, abi)))) : false;
  const env = io.env || {};
  const gradleHome = env.GRADLE_USER_HOME || path.join(io.home, '.gradle');
  let xcode = false;
  let iosRuntime = false;
  if (io.platform === 'darwin' && io.run) {
    xcode = (await io.run(['xcodebuild', '-version'])).ok;
    if (xcode) iosRuntime = /^iOS \d/m.test((await io.run(['xcrun', 'simctl', 'list', 'runtimes'])).stdout || '');
  }
  const disk = io.diskFree(io.home);
  const exe = io.platform === 'win32' ? '.exe' : '';
  return {
    computer: {
      os: io.platform,
      arch: io.arch,
      virt: await virtualisation(io),
      ...(io.platform === 'linux' ? { kvm: !io.exists('/dev/kvm') ? 'none' : io.canRW('/dev/kvm') ? 'ok' : 'noaccess' } : {}),
      memFreeGB: await freeMemGB(io),
      cpus: io.cpus(),
      load: io.load(),
      diskFreeGB: disk === null ? 0 : disk / 1024 ** 3,
      hub,
    },
    have: {
      flutter: flutter.state === 'ok',
      node: true, // Hoprig itself runs on Node.js
      sdk: Boolean(sdk),
      emulator: Boolean(sdk) && (io.exists(path.join(sdk, 'emulator', 'emulator')) || io.exists(path.join(sdk, 'emulator', 'emulator.exe'))),
      image: images,
      adb: Boolean(sdk) && io.exists(path.join(sdk, 'platform-tools', `adb${exe}`)),
      sdkmanager: Boolean(sdk) && (io.exists(sdkManagerAt(sdk)) || io.exists(`${sdkManagerAt(sdk)}.bat`)),
      avd: Boolean(sdk) ? phoneOf(io) : null,
      gradle: io.isDir(path.join(gradleHome, 'caches')),
      xcode,
      iosRuntime,
    },
  };
}

/** A Java the app's Android build can use, as PC setup looks for one (java.mjs): true, false, or null (cannot tell). */
export async function javaHere(sys) {
  try {
    const { findJava } = await import('../pcsetup/java.mjs');
    const j = await findJava(sys);
    return j.state === 'ok' ? true : j.state === 'missing' ? false : null;
  } catch {
    return null;
  }
}

/**
 * The facts of the folder `dir` for chooseDevices. o: { io, sys () (the devplaces facts, or a promise of them), hub
 * () (other computers are linked to this one), java (sys) (a Java is here: javaHere) }. A website reads only its own
 * few files; Java is looked for only for an app built for Android.
 */
export async function probeDevices(dir, o = {}) {
  const io = o.io || realIo();
  const project = readProject(dir, io);
  if (!project) return { project: null };
  const sys = o.sys ? await o.sys() : null;
  const c = await readComputer(io, { sys, hub: o.hub ? Boolean(o.hub()) : false });
  if (sys && project.platforms.android) c.have.java = await (o.java || javaHere)(sys);
  return { project, ...c, phones: [] };
}

// Where a mobile app's preview opens (design B, ADDENDUM 2, part 1): the rows the Preview sheet offers and the one it
// marks Recommended, as ONE pure function of the facts the probe read (deviceprobe.mjs). No file, no program, no clock.
//
//   chooseDevices(facts) -> { mobile: true, rows, away, recommended, nothing, ask }
//     rows:  [{ id, name, state: 'offered' | 'setup', line, press, recommended }]  the list, the Recommended row first
//     away:  [{ id, name, line, ask? }]               behind "Not on this computer (N) ›": why each cannot here
//     recommended: an id, or null; nothing: the one line when no row is marked; ask: what [Ask the chat] puts in the box
//
// facts: {
//   project:  { kind: 'flutter' | 'expo' | 'android' | 'ios', platforms: { android, ios, web }, noWeb: [plugin names],
//               lookIgnored (a Flutter app's .gitignore leaves .dart_tool out: where the iPhone look writes) },
//   computer: { os: 'linux' | 'darwin' | 'win32', arch, virt: true | false | null (cannot tell), kvm (Linux: 'ok' |
//               'noaccess' | 'none'), memFreeGB, cpus, load,
//               diskFreeGB, hub (other computers are linked to this one) },
//   have:     { flutter, node, sdk, emulator, image, adb, sdkmanager, avd (the phone to start, or null), gradle (an Android
//               build ran here once), xcode, iosRuntime, java (false: no Java here for the app's build; null: not told) },
//   phones:   [ids of his phones seen connected now] (none yet: lane 22 reads them),
//   measured: { <device id>: { readyS, firstPictureS, pressMs, bad (stopped or froze in the last 10 starts) } } (the
//             emulator's from store.emulatorStart: readyS and firstPictureS from its warm start, bad from its starts),
//   pick:     his last pick for this project on this computer, or null,
//   opens:    the device ids this version of Hoprig can open (the rest are listed, never Recommended, no button)
// }
//
// Read of the design where it meets the code (said in the hand-over): a device this version cannot open yet is
// treated like one that fails the live test: still listed with its line, never Recommended, and it has no button.
// A device that is not set up says what the set-up would take; the Android emulator's row has [Set up] (its press,
// src/preview/emusetup.mjs) when this version can open it and the SDK's command-line tools are here.

export const DEVICES = ['android', 'iphone', 'web', 'look', 'phone'];
export const NAMES = { android: 'Android emulator', iphone: 'iPhone simulator', web: 'Web look', look: 'iPhone look', phone: 'My own phone' };

// The iPhone look (src/ios/look.mjs): the Web look of a Flutter app built for iPhone, with Flutter's iOS widgets,
// scrolling and text style. Listed only for such an app; never Recommended by a rule of its own (his last pick may be
// it). Its line says the one file it writes before he presses.
export const LOOK_LINE = 'the web version with iPhone widgets and scrolling, not a real iPhone';
export const LOOK_WRITES = 'Open writes .dart_tool/hoprig/iphone_look.dart into the app';
export const LOOK_NOT_IGNORED = 'this app\'s .gitignore does not leave .dart_tool out, so git would see the file';

// The iPhone simulator's set-up is PC setup's iPhone kit (src/pcsetup/kits.mjs): Xcode is never downloaded by Hoprig
// (Apple's download needs an Apple ID, which no tool of Hoprig's asks for), the iOS runtime is.
export const IPHONE_XCODE = 'Needs Xcode: from the App Store, or Xcode.xip from Apple\'s download page in your browser; then Set up this computer, its iPhone kit.';
export const IPHONE_RUNTIME = 'Not on this computer yet: the iOS simulator (about 8 GB, 10 to 30 min) comes with Set up this computer, its iPhone kit.';

/** What each device needs free, and the targets a measured start must meet (part 6, items 1 and 4). */
export const NEED = { android: { memGB: 4, cpus: 4, diskGB: 8 }, iphone: { memGB: 3 } };
export const SPARE_GB = 2; // the dashboard and the session, on top of a device's own need (the live test)
export const TARGET = { firstPictureS: 30, pressMs: 150, bad: 2 };

/** The Android emulator's set-up words (design B, ADDENDUM 2, part 2; the sizes are the design's estimates). */
export const SETUP_PRESS = 'Set up';
export const SETUP_LINE = 'Not set up: about 2 GB to download, 7 GB on disk, about 10 min.';
export const SETUP_SDK_FIRST = 'Not set up: first the Android SDK from PC setup (its Android kit), then about 2 GB to download, 7 GB on disk, about 10 min.';
export const PHONE_ONLY_LINE = 'Not set up: only the phone is made, no download.';
export const NO_JAVA_LINE = 'Needs Java to build the app, and none was found on this computer (Android Studio brings its own).';
export const KVM_GROUP = 'Your user may not use hardware virtualisation (/dev/kvm): add it to the kvm group (one admin step), then open this again.';

const gb = (n) => (Math.round(n * 10) / 10).toString();
const MOBILE = new Set(['flutter', 'expo', 'android', 'ios']);

/** "3 min 10 s", "40 s". */
export function duration(s) {
  const n = Math.round(s);
  if (n < 60) return `${n} s`;
  return `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ''}`;
}

/** A list of names as words: "camera", "camera and push", "camera, push and bluetooth". */
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Slow or unstable here, by its measured numbers: the line that says so, or null (no numbers, or they meet the targets). */
export function slowLine(m) {
  if (!m) return null;
  if (m.firstPictureS > TARGET.firstPictureS) return `Slow on this computer last time: first picture in ${duration(m.firstPictureS)}.`;
  if (m.pressMs > TARGET.pressMs) return `Slow on this computer last time: ${Math.round(m.pressMs)} ms from a press to the screen.`;
  if (m.bad >= TARGET.bad) return `Stopped or froze in ${m.bad} of its last 10 starts here.`;
  return null;
}

/**
 * The live test an emulator or simulator must pass NOW to be Recommended: null when it passes, else the line that says
 * why not. On a hub with 4 processors or fewer (it also serves his other computers) only measured numbers can pass it.
 */
export function liveLine(id, c, m) {
  const need = NEED[id].memGB + SPARE_GB;
  if (c.memFreeGB < need) return `Not recommended now: needs ${need} GB free with Hoprig running, this computer has ${gb(c.memFreeGB)}.`;
  if (c.load >= c.cpus - 1) return `Not recommended now: this computer is busy (load ${gb(c.load)} on ${c.cpus} processors).`;
  if (c.hub && c.cpus <= 4 && !m) return 'Not recommended yet: this computer also serves your other computers, and it was not measured fast here yet.';
  return null;
}

/** One device: { state: 'offered' | 'setup' | 'away', line } before the Recommended rule. */
function judge(id, f) {
  const { project: p, computer: c, have: h } = f;
  const pl = p.platforms || {};
  if (id === 'android') {
    if (!pl.android) return { state: 'away', line: 'This app is not built for Android.' };
    if (c.virt === false && c.kvm === 'noaccess') return { state: 'away', line: KVM_GROUP };
    if (c.virt === false) return { state: 'away', line: 'This computer cannot run it (no hardware virtualisation).' };
    if (c.virt !== true) return { state: 'away', line: 'Hoprig cannot tell yet whether this computer can run it.' };
    if (c.memFreeGB < NEED.android.memGB) return { state: 'away', line: `Needs ${NEED.android.memGB} GB free, this computer has ${gb(c.memFreeGB)}.` };
    if (c.cpus < NEED.android.cpus) return { state: 'away', line: `Needs ${NEED.android.cpus} processors, this computer has ${c.cpus}.` };
    // The app's build needs Java (and so does the set-up's sdkmanager): none here, no Open and no Set up.
    if (h.java === false) return { state: 'setup', line: NO_JAVA_LINE };
    if (h.sdk && h.emulator && h.image && h.adb && h.avd) return { state: 'offered' };
    // Only the phone is missing: it is made from what is there (no download, no 8 GB of disk asked for it).
    const phoneOnly = !!(h.sdk && h.emulator && h.image && h.adb);
    if (!phoneOnly && c.diskFreeGB < NEED.android.diskGB) return { state: 'away', line: `Needs ${NEED.android.diskGB} GB of free disk to be set up, this computer has ${gb(c.diskFreeGB)}.` };
    // Set up on his press (emusetup.mjs) needs sdkmanager: the SDK's command-line tools come from PC setup's Android kit.
    if (!h.sdkmanager) return { state: 'setup', line: SETUP_SDK_FIRST };
    return { state: 'setup', line: phoneOnly ? PHONE_ONLY_LINE : SETUP_LINE, press: SETUP_PRESS };
  }
  if (id === 'iphone') {
    if (c.os !== 'darwin') return { state: 'away', line: 'Needs a Mac (your Mac can, when it is on).' };
    if (!pl.ios) return { state: 'away', line: 'This app is not built for iPhone.' };
    if (!h.xcode) return { state: 'away', line: IPHONE_XCODE };
    if (c.memFreeGB < NEED.iphone.memGB) return { state: 'away', line: `Needs ${NEED.iphone.memGB} GB free, this computer has ${gb(c.memFreeGB)}.` };
    if (h.iosRuntime) return { state: 'offered' };
    return { state: 'setup', line: IPHONE_RUNTIME };
  }
  if (id === 'look') {
    // Only a Flutter app built for iPhone that has a web version: the Web look's own row says the rest.
    if (p.kind !== 'flutter' || !pl.ios || !pl.web) return null;
    if (!h.flutter) return { state: 'setup', line: 'Not on this computer yet: it needs Flutter (about 1 GB, from PC setup).' };
    return { state: 'offered' };
  }
  if (id === 'web') {
    if (p.kind === 'android' || p.kind === 'ios') return { state: 'away', line: 'Native Android or iPhone code has no web look.' };
    if (!pl.web) return { state: 'away', line: 'This app has no web version yet.', ask: 'add-web' };
    if (p.kind === 'flutter' && !h.flutter) return { state: 'setup', line: 'Not on this computer yet: it needs Flutter (about 1 GB, from PC setup).' };
    if (p.kind === 'expo' && !h.node) return { state: 'setup', line: 'Not on this computer yet: it needs Node.js (from PC setup).' };
    return { state: 'offered' };
  }
  // My own phone: the APK on Android; the iPhone app is built on the Mac.
  if (pl.android) {
    if (c.os === 'linux' && c.arch === 'arm64') return { state: 'away', line: 'An APK cannot be built on this computer (Linux on ARM). Your other computers can.' };
    if (p.kind === 'flutter' && !h.flutter) return { state: 'setup', line: 'Not on this computer yet: the APK needs Flutter (about 1 GB, from PC setup).' };
    if (h.sdk) return { state: 'offered', apk: true };
    return { state: 'setup', line: 'Not on this computer yet: the APK needs the Android SDK (from PC setup).' };
  }
  if (pl.ios) return c.os === 'darwin' && h.xcode ? { state: 'offered', apk: false } : { state: 'away', line: 'The iPhone app is built on your Mac.' };
  return { state: 'away', line: 'This app is not built for a phone.' };
}

/** The one line of an offered row: how long its start takes here (measured, or the design's stated figures), and what it is. */
function offeredLine(id, j, f) {
  const m = (f.measured || {})[id];
  const time = m && m.readyS > 0 ? `ready in about ${duration(m.readyS)} (measured here)` : 'not measured here yet';
  const n = f.computer.cpus;
  const firstBuild = !f.have.gradle;
  if (id === 'web') {
    const no = (f.project.noWeb || []).length ? ` · ${andList(f.project.noWeb)} ${f.project.noWeb.length > 1 ? 'do' : 'does'} not work in the web look` : '';
    return `${time} · the web version, in a phone frame${no}`;
  }
  if (id === 'look') {
    const git = f.project.lookIgnored === false ? ` (${LOOK_NOT_IGNORED})` : '';
    return `${time} · ${LOOK_LINE} · ${LOOK_WRITES}${git}`;
  }
  if (id === 'android') {
    if (firstBuild && !m) return `first build about 5 min, uses all ${n} processors, about 1-2 GB download; then about 3 GB and 2 of ${n} processors`;
    return `${time} · about 3 GB and 2 of ${n} processors while it runs`;
  }
  if (id === 'iphone') return `${time} · the iPhone simulator of this Mac`;
  if (j.apk) return `APK for Android · ${firstBuild && !m ? 'first build about 5 min' : time}`;
  return `the iPhone app, built on this Mac · ${time}`;
}

/** What [Ask the chat to add it] and [Ask the chat] put into the message box (never sent by Hoprig). */
export const ADD_WEB = 'Please add a web version to this app, so that Hoprig can show it in a phone frame.';
export const NOTHING_ASK = 'Hoprig cannot open this app on this computer. Please tell me what this computer needs to run it, or how to make a web version of it.';

/** The facts' rows, Recommended first, and the rest behind "Not on this computer ›". */
export function chooseDevices(f) {
  if (!f || !f.project || !MOBILE.has(f.project.kind)) return { mobile: false };
  const opens = new Set(f.opens || []);
  const measured = f.measured || {};
  const js = Object.fromEntries(DEVICES.map((id) => [id, judge(id, f)]).filter(([, j]) => j));
  const heavy = (id) => id === 'android' || id === 'iphone';
  // My own phone opens here only as the APK: the iPhone app is built on the Mac by another lane.
  const opened = (id) => opens.has(id) && (id !== 'phone' || js.phone.apk === true);
  // Why an offered device may not be Recommended: this version cannot open it, it was slow or unstable here, or it
  // fails the live test now. null: it may be.
  const notNow = (id) => {
    if (!opened(id)) return 'Hoprig cannot open it from here yet.';
    if (!heavy(id)) return null;
    return slowLine(measured[id]) || liveLine(id, f.computer, measured[id]);
  };
  const can = (id) => !!js[id] && js[id].state === 'offered' && notNow(id) === null;
  const noWeb = (f.project.noWeb || []).length > 0;
  const rules = [
    () => (f.pick && DEVICES.includes(f.pick) && can(f.pick) ? f.pick : null), // 1. his last pick here
    () => ((f.phones || []).length && can('phone') ? 'phone' : null), // 2. a phone of his is connected
    () => (f.project.kind === 'android' && can('android') ? 'android' : f.project.kind === 'ios' && can('iphone') ? 'iphone' : null), // 3. the kind
    () => (f.computer.os === 'darwin' && can('iphone') ? 'iphone' : null), // 4. on a Mac
    () => (can('android') ? 'android' : null), // 5. elsewhere
    () => (noWeb && can('phone') ? 'phone' : can('web') ? 'web' : null), // 6. the web look (after the APK when plugins have no web side)
    () => (can('phone') ? 'phone' : null), // 7. his own phone
  ];
  let recommended = null;
  for (const r of rules) if ((recommended = r())) break;

  const rows = [];
  const away = [];
  for (const id of DEVICES) {
    const j = js[id];
    if (!j) continue; // not listed for this app (the iPhone look of an app not built for iPhone)
    if (j.state === 'away') {
      away.push({ id, name: NAMES[id], line: j.line, ...(j.ask === 'add-web' ? { ask: ADD_WEB } : {}) });
      continue;
    }
    if (j.state === 'setup') {
      // [Set up] only where this version can open the device once it is set up (the Android emulator's own set-up)
      rows.push({ id, name: NAMES[id], state: 'setup', line: j.line, press: j.press && opens.has(id) ? j.press : null, recommended: false });
      continue;
    }
    const why = notNow(id);
    const line = [id === recommended ? 'Recommended' : null, offeredLine(id, j, f), why].filter(Boolean).join(' · ');
    const press = !opened(id) ? null : id === 'phone' ? 'Get' : 'Open';
    rows.push({ id, name: NAMES[id], state: 'offered', line, press, recommended: id === recommended });
  }
  rows.sort((a, b) => Number(b.recommended) - Number(a.recommended));
  const nothing = recommended ? null : 'Nothing can open this app on this computer.';
  const ask = recommended ? null : NOTHING_ASK;
  return { mobile: true, rows, away, recommended, nothing, ask };
}

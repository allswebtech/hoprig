// A made-up Android SDK for the emulator's tests: `emulator`, `adb`, `sdkmanager` and `avdmanager` as small Node
// programs in the test's own folder (the suite's fake-program way), steered by files in a control folder that the
// test names in FAKE_ANDROID_CTL. Each program writes what it was asked into calls.log, one JSON line per call.
//
//   const a = fakeSdk(root, { parts, phone, folder })  -> { sdk, ctl, env, calls(), set(name, text), png: { blank, drawn } }
//   parts: which parts are there at first: 'tools' (cmdline-tools), 'emulator', 'platform-tools', 'image'
//   phone: a phone made already (its <phone>.ini in the phones' folder, whose path line names its folder `folder`,
//   <phone>.avd unless named)
//
// Control files: booted (sys.boot_completed answers 1), screen.png (what screencap gives), boot-fail (the emulator
// prints its text and ends with 1 at once), record-ms (each screenrecord ends after that many ms), licences
// (sdkmanager --licenses: the licence blocks, separated by a line ===), no-exit (the emulator ignores TERM),
// install-hang (sdkmanager --install puts the parts there, then keeps running: its pid in sdkmanager.pid), avd-hang
// (avdmanager create avd makes the phone, then keeps running), input-ms (JSON, an input command's
// first word -> the ms it takes before it is written to input.log, e.g. {"tap":600}; the console's mouse events are
// written there as ['mouse', x, y, buttons] under the key "mouse"), warm (the emulator says it loaded its quick-boot
// snapshot), end-ms (its normal end, the console's kill or a TERM, takes that long: it saves its state meanwhile;
// each normal end that finished adds a line to saves.log; a start while an emulator of this SDK still lives adds a
// line to overlap.log), anr-wait (with anr: the screen's layout, uiautomator's, shows the dialog's Wait button, and a
// tap on it closes the dialog unless anr-stays is set; with anr-next a second dialog follows the first tap; without it the layout call fails), anr (the window in front
// is a not-responding dialog, over window.txt), console-fail (the console answers KO), window.txt, activities.txt and
// home.txt (what `dumpsys window`, `dumpsys activity activities` and the home screen's resolve-activity answer; without
// the file the call fails; window.txt is there at first: the launcher in front).
//
//   test.after(() => endLeft(box))  -> after the file: what of the sandbox still lives is ended, and the file fails
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { boxProcesses } from '../server/helpers.mjs';

const crc = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
};
const chunk = (kind, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(kind, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(kind, 'latin1'), body])), 0);
  return Buffer.concat([head, body, tail]);
};
/** An RGB PNG of w x h from pixel(x, y) -> [r, g, b]. */
export function png(w, h, pixel) {
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) raw.set(pixel(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export const BLANK = png(40, 80, () => [0, 0, 0]);
export const DRAWN = png(40, 80, (x, y) => (y > 20 && y < 60 && x > 5 && x < 35 ? [30, 120, 220] : [250, 250, 250]));

// The shapes of `dumpsys window`, `dumpsys activity activities` and resolve-activity on a recent system image.
export const WINDOW = (focus) => `WINDOW MANAGER WINDOWS (dumpsys window windows)
  Window #0 Window{5d1c0a2 u0 NavigationBar0}:
    mDisplayId=0 rootTaskId=1 mSession=Session{8e2f1b3 1234:u0a10123} mClient=android.os.BinderProxy@4a3c2d1
  mGlobalConfiguration={1.0 ?mcc0mnc [en_US] ldltr sw411dp w411dp h842dp 420dpi nrml long port finger -keyb/v/h -nav/h winConfig={ mBounds=Rect(0, 0 - 1080, 2400)}}
  mHasPermanentDpad=false
  mTopFocusedDisplayId=0
  mInputMethodWindow=Window{3b9e7f4 u0 InputMethod}
  mCurrentFocus=${focus}
  mFocusedApp=ActivityRecord{7a8b9c0 u0 com.example.counter/.MainActivity t15}
`;
export const ACTIVITIES = (component) => `ACTIVITY MANAGER ACTIVITIES (dumpsys activity activities)
Display #0 (activities from top to bottom):
  * Task{c4d5e6f #15 type=standard A=10150:com.example.counter U=0 visible=true visibleRequested=true mode=fullscreen translucent=false sz=1}
    topResumedActivity=ActivityRecord{2b3c4d5 u0 ${component} t15}
  ResumedActivity: ActivityRecord{2b3c4d5 u0 ${component} t15}
`;
export const HOME = 'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true\ncom.google.android.apps.nexuslauncher/.NexusLauncherActivity\n';

const HEAD = (node) => `#!${node}
const fs = require('node:fs');
const path = require('node:path');
const ctl = process.env.FAKE_ANDROID_CTL;
const has = (n) => fs.existsSync(path.join(ctl, n));
const read = (n) => fs.readFileSync(path.join(ctl, n), 'utf8');
const a = process.argv.slice(2);
fs.appendFileSync(path.join(ctl, 'calls.log'), JSON.stringify({ prog: path.basename(process.argv[1]), args: a }) + '\\n');
`;

const EMULATOR = `
const before = has('emu.pid') ? Number(read('emu.pid')) : 0;
if (before) { try { process.kill(before, 0); fs.appendFileSync(path.join(ctl, 'overlap.log'), 'two at once\\n'); } catch {} }
fs.writeFileSync(path.join(ctl, 'emu.pid'), String(process.pid));
console.log('INFO    | Android emulator version 37.2.13.0');
if (has('boot-fail')) {
  console.log(read('boot-fail'));
  process.exit(1);
}
// A child of its own, as the real emulator has (qemu's helpers): it must go with the group.
const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync(path.join(ctl, 'emu-child.pid'), String(c.pid));
if (has('no-exit')) process.on('SIGTERM', () => console.log('ignoring TERM'));
else process.on('SIGTERM', () => setTimeout(() => { fs.appendFileSync(path.join(ctl, 'saves.log'), 'saved\\n'); process.exit(0); }, has('end-ms') ? Number(read('end-ms')) : 0));
if (has('warm')) console.log("INFO    | Loading snapshot 'default_boot'...\\nINFO    | Successfully loaded snapshot 'default_boot' using 9 ms");
console.log('INFO    | Boot completed in 1 ms');
setInterval(() => {}, 1000);
`;

const ADB = `
const out = (t) => process.stdout.write(t);
if (a[0] === 'devices') { out('List of devices attached\\n'); process.exit(0); }
if (a[0] !== '-s') process.exit(2);
const w = a.slice(2);
const j = w.join(' ');
if (j === 'shell getprop sys.boot_completed') { out(has('booted') ? '1\\n' : '\\n'); process.exit(0); }
if (j === 'exec-out screencap -p') { if (has('screen.png')) out(fs.readFileSync(path.join(ctl, 'screen.png'))); process.exit(0); }
if (j === 'shell dumpsys window') {
  if (has('anr')) { out('  mCurrentFocus=Window{1 u0 Application Not Responding: com.android.systemui}\\n'); process.exit(0); }
  if (!has('window.txt')) process.exit(3);
  out(read('window.txt'));
  process.exit(0);
}
if (j === 'exec-out uiautomator dump /dev/tty') {
  if (!has('anr') || !has('anr-wait')) process.exit(3);
  out('<?xml version="1.0"?><hierarchy rotation="0"><node index="0" text="Wait" resource-id="android:id/aerr_wait" class="android.widget.Button" bounds="[70,1268][1010,1394]" /></hierarchy>UI hierchary dumped to: /dev/tty\\n');
  process.exit(0);
}
if (j === 'shell input tap 540 1331' && has('anr') && has('anr-wait')) { if (has('anr-next')) fs.rmSync(path.join(ctl, 'anr-next')); else if (!has('anr-stays')) fs.rmSync(path.join(ctl, 'anr')); fs.appendFileSync(path.join(ctl, 'input.log'), JSON.stringify(['wait-pressed']) + '\\n'); process.exit(0); }
if (j === 'shell dumpsys activity activities') { if (!has('activities.txt')) process.exit(3); out(read('activities.txt')); process.exit(0); }
if (j.startsWith('shell cmd package resolve-activity')) { if (!has('home.txt')) process.exit(3); out(read('home.txt')); process.exit(0); }
if (j === 'shell wm size') { out('Physical size: 1080x2400\\n'); process.exit(0); }
if (w[0] === 'emu' && has('console-fail')) { out('KO: authentication failed\\r\\n'); process.exit(0); }
if (w[0] === 'emu' && w[1] === 'event' && w[2] === 'mouse') {
  const ms = has('input-ms') ? Number(JSON.parse(read('input-ms')).mouse || 0) : 0;
  setTimeout(() => { fs.appendFileSync(path.join(ctl, 'input.log'), JSON.stringify(['mouse', w[3], w[4], w[6]]) + '\\n'); out('OK\\r\\n'); process.exit(0); }, ms);
  return;
}
if (j === 'emu kill') { try { process.kill(Number(read('emu.pid')), 'SIGTERM'); } catch {} out('OK: killing emulator, bye bye\\n'); process.exit(0); }
if (w[0] === 'install') { out(has('install-fail') ? 'Performing Streamed Install\\nadb: failed to install: INSTALL_FAILED_OLDER_SDK\\n' : 'Performing Streamed Install\\nSuccess\\n'); process.exit(has('install-fail') ? 1 : 0); }
if (w[0] === 'shell' && w[1] === 'input') {
  const ms = has('input-ms') ? Number(JSON.parse(read('input-ms'))[w[2]] || 0) : 0;
  setTimeout(() => { fs.appendFileSync(path.join(ctl, 'input.log'), JSON.stringify(w.slice(2)) + '\\n'); process.exit(0); }, ms);
  return;
}
if (w[0] === 'exec-out' && w[1] === 'screenrecord') {
  const n = (has('records') ? Number(read('records')) : 0) + 1;
  fs.writeFileSync(path.join(ctl, 'records'), String(n));
  out(Buffer.from([0, 0, 0, 1, 0x67, n]));
  const ms = has('record-ms') ? Number(read('record-ms')) : 60000;
  setTimeout(() => process.exit(0), ms);
  setInterval(() => out(Buffer.from([0, 0, 0, 1, 0x65, n])), 20);
  return;
}
process.exit(3);
`;

// sdkmanager: --licenses (asks Review? then each licence's Accept?), --install, --uninstall, --list_installed.
const SDKMANAGER = `
const root = (a.find((x) => x.startsWith('--sdk_root=')) || '').slice(11);
const words = a.filter((x) => !x.startsWith('--sdk_root='));
const dirOf = (p) => path.join(root, ...p.split(';'));
if (words[0] === '--licenses') {
  const blocks = has('licences') ? read('licences').split('\\n===\\n').filter((b) => b.trim()) : [];
  if (!blocks.length) { console.log('All SDK package licenses accepted.'); process.exit(0); }
  const answers = [];
  let i = -1;
  process.stdout.write(blocks.length + ' of ' + blocks.length + ' SDK package licenses not accepted.\\nReview licenses that have not been accepted (y/N)? ');
  let buf = '';
  process.stdin.on('data', (d) => {
    buf += d;
    while (buf.includes('\\n')) {
      const line = buf.slice(0, buf.indexOf('\\n')).trim();
      buf = buf.slice(buf.indexOf('\\n') + 1);
      if (i >= 0) answers.push(line);
      if (i === -1 && line !== 'y') process.exit(0);
      i += 1;
      if (i >= blocks.length) {
        fs.writeFileSync(path.join(ctl, 'answers'), JSON.stringify(answers));
        if (answers.every((x) => x === 'y')) { fs.mkdirSync(path.join(root, 'licenses'), { recursive: true }); fs.writeFileSync(path.join(root, 'licenses', 'android-sdk-license'), 'x'); console.log('\\nAll SDK package licenses accepted'); }
        process.exit(0);
      }
      process.stdout.write('\\n' + (i + 1) + '/' + blocks.length + ': ' + blocks[i] + '\\n---------------------------------------\\nAccept? (y/N): ');
    }
  });
  return;
}
if (words[0] === '--install') {
  if (!fs.existsSync(path.join(root, 'licenses', 'android-sdk-license'))) { console.log('License android-sdk-license not accepted'); process.exit(1); }
  for (const p of words.slice(1)) {
    console.log('[=======                                ] 20% Downloading ' + p + '...');
    fs.mkdirSync(dirOf(p), { recursive: true });
    if (p === 'emulator') fs.copyFileSync(path.join(ctl, 'emulator.prog'), path.join(root, 'emulator', 'emulator'));
    if (p === 'platform-tools') fs.copyFileSync(path.join(ctl, 'adb.prog'), path.join(root, 'platform-tools', 'adb'));
    fs.writeFileSync(path.join(dirOf(p), 'package.xml'), p);
  }
  if (has('install-hang')) { fs.writeFileSync(path.join(ctl, 'sdkmanager.pid'), String(process.pid)); setInterval(() => {}, 1000); return; }
  console.log('[=======================================] 100% Unzipping... ');
  process.exit(0);
}
if (words[0] === '--uninstall') { for (const p of words.slice(1)) fs.rmSync(dirOf(p), { recursive: true, force: true }); process.exit(0); }
process.exit(4);
`;

const AVDMANAGER = `
const home = process.env.ANDROID_AVD_HOME;
if (a[0] === 'create' && a[1] === 'avd') {
  const n = a[a.indexOf('-n') + 1];
  let input = '';
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => {
    fs.writeFileSync(path.join(ctl, 'avd-stdin'), input);
    fs.mkdirSync(path.join(home, n + '.avd'), { recursive: true });
    fs.writeFileSync(path.join(home, n + '.avd', 'config.ini'), 'hw.lcd.width=1080\\n');
    fs.writeFileSync(path.join(home, n + '.ini'), 'path=' + path.join(home, n + '.avd') + '\\n');
    if (has('avd-hang')) { fs.writeFileSync(path.join(ctl, 'avdmanager.pid'), String(process.pid)); setInterval(() => {}, 1000); return; }
    process.exit(0);
  });
  return;
}
if (a[0] === 'delete' && a[1] === 'avd') {
  const n = a[a.indexOf('-n') + 1];
  fs.rmSync(path.join(home, n + '.avd'), { recursive: true, force: true });
  fs.rmSync(path.join(home, n + '.ini'), { force: true });
  process.exit(0);
}
process.exit(5);
`;

/** A made-up SDK under `root`, with `parts` there at first. */
export function fakeSdk(root, { parts = ['tools', 'emulator', 'platform-tools', 'image'], phone = null, folder = null } = {}) {
  const sdk = path.join(root, 'sdk');
  const ctl = path.join(root, 'ctl');
  const avd = path.join(root, 'avd');
  for (const d of [sdk, ctl, avd]) fs.mkdirSync(d, { recursive: true });
  const write = (f, body) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, HEAD(process.execPath) + body, { mode: 0o755 });
  };
  write(path.join(ctl, 'emulator.prog'), EMULATOR);
  write(path.join(ctl, 'adb.prog'), ADB);
  if (parts.includes('tools')) {
    write(path.join(sdk, 'cmdline-tools', 'latest', 'bin', 'sdkmanager'), SDKMANAGER);
    write(path.join(sdk, 'cmdline-tools', 'latest', 'bin', 'avdmanager'), AVDMANAGER);
  }
  if (parts.includes('emulator')) write(path.join(sdk, 'emulator', 'emulator'), EMULATOR);
  if (parts.includes('platform-tools')) write(path.join(sdk, 'platform-tools', 'adb'), ADB);
  fs.writeFileSync(path.join(ctl, 'window.txt'), WINDOW('Window{1 u0 com.android.launcher/.Home}'));
  if (parts.includes('image')) fs.mkdirSync(path.join(sdk, 'system-images', 'android-37', 'google_apis', 'x86_64'), { recursive: true });
  if (phone) {
    const dir = path.join(avd, `${folder || phone}.avd`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.ini'), 'hw.cpu.ncore=2\n');
    fs.writeFileSync(path.join(avd, `${phone}.ini`), `avd.ini.encoding=UTF-8\npath=${dir}\npath.rel=avd/${path.basename(dir)}\n`);
  }
  const set = (name, text = '') => fs.writeFileSync(path.join(ctl, name), text);
  const calls = () => {
    try {
      return fs.readFileSync(path.join(ctl, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  };
  const env = { ...process.env, FAKE_ANDROID_CTL: ctl, ANDROID_AVD_HOME: avd };
  return { sdk, ctl, avd, env, set, calls, read: (n) => fs.readFileSync(path.join(ctl, n), 'utf8'), has: (n) => fs.existsSync(path.join(ctl, n)) };
}

/** Is the process `pid` alive? */
export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * The closing guard of a file that starts made-up programs, for its test.after: every process of the sandbox `box`
 * still alive (a made-up tool, an emulator, a program the test started itself: each carries the sandbox in its
 * environment) is ended with its group, and the file fails with their names. A test ends what it started itself,
 * also when it fails; a leftover here is a leak, caught by the suite instead of by a computer full of them.
 */
export function endLeft(box) {
  try {
    box.cleanup();
  } catch (e) {
    for (const p of boxProcesses(box.root)) {
      const pid = Number.parseInt(p, 10);
      for (const k of [-pid, pid]) try { process.kill(k, 'SIGKILL'); } catch { /* not a group, or gone */ }
    }
    throw e;
  }
}

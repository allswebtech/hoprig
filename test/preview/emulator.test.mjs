// The Android emulator of a mobile preview (src/preview/emulator.mjs), against a made-up SDK (fakeandroid.mjs): a start
// is ready only at boot completed AND a picture that is not blank; a start that never boots ends at its bound with its
// line and leaves no process; one per computer; the 30-minute stop; install; the screen stream starts its recorder
// again when it ends; presses become adb's own input commands, exactly; a picture is a PNG.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { BLANK, DRAWN, WINDOW, alive, endLeft, fakeSdk } from './fakeandroid.mjs';
import { CLOSE_MS, END_MS, INPUT_WAITING, SWITCHES, emulatorCores, inputText, isEmulatorOf, makeEmulator, parseSize, phoneDir, videoSize, whyNot } from '../../src/preview/emulator.mjs';
import { screenStateWords } from '../../src/preview/words.mjs';
import { store } from '../../src/preview/store.mjs';

const box = sandbox('preview-emulator');
test.after(() => endLeft(box));
// The made-up SDK's programs are Node scripts started by their own first line, and the emulator is not opened on
// Windows in this version.
const SKIP = process.platform === 'win32' && 'not on Windows in this version';
const wait = async (fn, ms = 8000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
};
let n = 0;
const make = (o = {}) => {
  const a = fakeSdk(path.join(box.root, `sdk-${(n += 1)}`), { ...(o.parts ? { parts: o.parts } : {}), phone: o.phone === undefined ? 'hoprig-phone' : o.phone, folder: o.folder || null });
  const measured = [];
  const logged = [];
  const e = makeEmulator({ sdk: () => a.sdk, env: () => a.env, avds: () => a.avd, every: 20, bootSeconds: 30, endMs: 3000, free: async () => true, measure: (m) => measured.push(m), group: () => path.join(a.ctl, 'emu.pgid'), cpus: 8, log: (l) => logged.push(l), ...o.opts });
  return { a, e, measured, logged };
};
const booted = async (t, o) => {
  const x = make(o);
  t.after(() => x.e.close());
  x.a.set('booted');
  x.a.set('screen.png', DRAWN);
  await x.e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => x.e.status('p1').state === 'ready'), JSON.stringify(x.e.status('p1')));
  return x;
};

test('the words: why a start failed, the text for adb, the video size, the screen size', { skip: SKIP }, () => {
  assert.equal(whyNot(['ERROR   | x86_64 emulation currently requires hardware acceleration!', 'CPU acceleration status: /dev/kvm is not found']), 'This computer cannot run it (no hardware virtualisation).');
  assert.equal(whyNot(['FATAL | Not enough memory to run the emulator']), 'There is not enough free memory for the emulator. Stop something, or open the Web look.');
  assert.equal(whyNot(['PANIC: Missing emulator engine program for x86 CPU', 'PANIC: Unknown AVD name [hoprig-phone]']), 'This computer has no emulator phone named hoprig-phone.');
  assert.equal(whyNot(['INFO | something odd.'], { seconds: 240 }), 'The emulator did not start within 240 s: INFO | something odd.');
  assert.equal(inputText("it's a b"), "'it'\\''s%sa%sb'");
  assert.throws(() => inputText('नमस्ते'), /plain letters/);
  assert.throws(() => inputText(''), /1 to 500/);
  assert.deepEqual(videoSize(1080, 2400), { width: 576, height: 1280 });
  assert.deepEqual(videoSize(720, 1280), { width: 720, height: 1280 });
  assert.deepEqual(parseSize('Physical size: 1080x2400\nOverride size: 720x1600'), { width: 720, height: 1600 });
  assert.deepEqual(parseSize('Physical size: 1080x2400'), { width: 1080, height: 2400 });
});

test('a start is headless with the switches for speed, and ready only at boot completed AND a picture that is not blank', { skip: SKIP }, async (t) => {
  const { a, e, measured } = make();
  t.after(() => e.close());
  a.set('screen.png', BLANK);
  const s = await e.start('p1', { avd: 'hoprig-phone' });
  assert.equal(s.state, 'starting');
  assert.equal(s.serial, 'emulator-5554');
  const call = () => a.calls().find((c) => c.prog === 'emulator');
  assert.ok(await wait(() => !!call()));
  assert.deepEqual(call().args, ['-avd', 'hoprig-phone', '-port', '5554', ...SWITCHES]);
  for (const w of ['-no-window', '-no-audio', '-no-boot-anim', '-accel', 'on']) assert.ok(call().args.includes(w), w);
  // The looks follow one another: a second call of a kind starts only after the first one was judged, so the test
  // waits for that instead of for a time (a loaded computer starts each made-up adb slower than any fixed wait).
  const asked = (args) => a.calls().filter((c) => c.prog === 'adb' && c.args.join(' ') === `-s emulator-5554 ${args}`).length;
  const getprop = () => asked('shell getprop sys.boot_completed');
  const screencap = () => asked('exec-out screencap -p');
  assert.ok(await wait(() => getprop() >= 2), 'a look that found it not booted');
  assert.equal(e.status('p1').state, 'starting', 'not booted: still starting');
  assert.equal(screencap(), 0, 'not booted: no picture is taken');
  a.set('booted');
  assert.ok(await wait(() => screencap() >= 2), 'a look that took a blank picture');
  assert.equal(e.status('p1').state, 'starting', 'booted but the screen is blank: still starting');
  a.set('screen.png', DRAWN);
  assert.ok(await wait(() => e.status('p1').state === 'ready'));
  const r = e.status('p1');
  assert.deepEqual([r.width, r.height, r.error], [1080, 2400, null]);
  assert.equal(measured.length, 1);
  assert.equal(measured[0].ok, true);
  assert.equal(measured[0].warm, false);
  assert.equal(e.status('other').state, 'off', 'another id sees no emulator of its own');
});

test('a start that never boots ends at its bound with its line, and leaves no process', { skip: SKIP }, async (t) => {
  const { a, e, measured } = make({ opts: { bootSeconds: 1 } });
  t.after(() => e.close());
  await e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => a.has('emu-child.pid')));
  const pid = Number(a.read('emu.pid'));
  const child = Number(a.read('emu-child.pid'));
  assert.ok(await wait(() => e.status('p1').state === 'failed', 6000));
  assert.match(e.status('p1').error, /^The emulator did not start within 1 s: INFO {4}\| Boot completed in 1 ms\.$/);
  assert.ok(await wait(() => !alive(pid) && !alive(child)), 'the emulator and its child are gone');
  assert.deepEqual(measured, [{ ok: false }]);
});

test('a start whose program ends says why in one plain line', { skip: SKIP }, async (t) => {
  const { a, e } = make();
  t.after(() => e.close());
  a.set('boot-fail', 'ERROR   | x86_64 emulation currently requires hardware acceleration!\nCPU acceleration status: /dev/kvm is not found.');
  await e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => e.status('p1').state === 'failed'));
  assert.equal(e.status('p1').error, 'This computer cannot run it (no hardware virtualisation).');
});

test('a start without the emulator says to set it up; a bad phone name is refused', { skip: SKIP }, async (t) => {
  const { e } = make({ parts: ['tools'] });
  t.after(() => e.close());
  await assert.rejects(e.start('p1', { avd: 'hoprig-phone' }), (err) => err.status === 409 && /Press Set up first/.test(err.message));
  await assert.rejects(e.start('p1', { avd: '../x' }), (err) => err.status === 400);
});

test('one per computer: a second start joins it, another project takes it over, another phone is refused', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  const again = await e.start('p1', { avd: 'hoprig-phone' });
  assert.equal(again.state, 'ready');
  assert.equal(a.calls().filter((c) => c.prog === 'emulator').length, 1, 'never a second emulator');
  await assert.rejects(e.start('p2', { avd: 'Medium_Phone' }), (err) => err.status === 409 && /another phone/.test(err.message));
  const taken = await e.start('p2', { avd: 'hoprig-phone' });
  assert.equal(taken.state, 'ready');
  assert.equal(e.status('p1').state, 'off');
  assert.equal(a.calls().filter((c) => c.prog === 'emulator').length, 1);
});

test('Stop uses the emulator\'s own kill (its snapshot), and nothing of it is left', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  const pid = Number(a.read('emu.pid'));
  const child = Number(a.read('emu-child.pid'));
  await e.stop('p1');
  assert.ok(await wait(() => a.calls().some((c) => c.prog === 'adb' && c.args.join(' ') === '-s emulator-5554 emu kill')));
  assert.ok(await wait(() => !alive(pid) && !alive(child)), 'the emulator and its child are gone');
  assert.ok(await wait(() => e.status('p1').state === 'off'));
});

test('an emulator that does not end on its kill is ended with its group', { skip: SKIP }, async (t) => {
  const x = make({ opts: { endMs: 300 } });
  t.after(() => x.e.close());
  x.a.set('no-exit');
  x.a.set('booted');
  x.a.set('screen.png', DRAWN);
  await x.e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => x.e.status('p1').state === 'ready'));
  const pid = Number(x.a.read('emu.pid'));
  await x.e.stop('p1');
  assert.ok(await wait(() => !alive(pid)), 'killed with its group');
});

test('30 minutes unused: it stops by itself and says so; a screen shown keeps it', { skip: SKIP }, async (t) => {
  let clock = 1_000_000;
  const x = make({ opts: { now: () => clock, idleMinutes: 0.0005 } }); // the check runs every second at most
  t.after(() => x.e.close());
  x.a.set('booted');
  x.a.set('screen.png', DRAWN);
  await x.e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => x.e.status('p1').state === 'ready'));
  const stream = x.e.screen('p1');
  stream.resume();
  clock += 60 * 60_000;
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(x.e.status('p1').state, 'ready', 'a screen is shown: in use');
  stream.destroy();
  await new Promise((r) => setTimeout(r, 50)); // its close is told on a later turn: the last use is then
  clock += 60 * 60_000;
  assert.ok(await wait(() => x.e.status('p1').state === 'off', 4000));
  assert.match(x.e.status('p1').note, /^Stopped after \d+ minutes unused\.$/);
});

test('install: adb install -r -t of the APK; a refusal says the tool\'s line', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  const apk = path.join(a.ctl, 'app-debug.apk');
  fs.writeFileSync(apk, 'apk');
  assert.equal(await e.install('p1', apk), true);
  assert.deepEqual(a.calls().find((c) => c.prog === 'adb' && c.args.includes('install')).args, ['-s', 'emulator-5554', 'install', '-r', '-t', apk]);
  a.set('install-fail');
  await assert.rejects(e.install('p1', apk), /did not install on the emulator: adb: failed to install: INSTALL_FAILED_OLDER_SDK\./);
  await assert.rejects(e.install('p1', path.join(a.ctl, 'none.apk')), (err) => err.status === 404);
  await assert.rejects(e.install('p2', apk), (err) => err.status === 409);
});

test('input: a tap is the emulator console\'s touch down and up, the rest adb\'s own input command, in the device\'s pixels', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  await e.input('p1', { type: 'tap', x: 540, y: 1200 });
  await e.input('p1', { type: 'swipe', x1: 500, y1: 2000, x2: 500, y2: 400, ms: 300 });
  for (const key of ['back', 'home', 'recents', 'enter', 'delete']) await e.input('p1', { type: 'key', key });
  await e.input('p1', { type: 'text', text: 'hi there' });
  const lines = a.read('input.log').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines, [
    ['mouse', '540', '1200', '1'], ['mouse', '540', '1200', '0'],
    ['swipe', '500', '2000', '500', '400', '300'],
    ['keyevent', 'KEYCODE_BACK'], ['keyevent', 'KEYCODE_HOME'], ['keyevent', 'KEYCODE_APP_SWITCH'], ['keyevent', 'KEYCODE_ENTER'], ['keyevent', 'KEYCODE_DEL'],
    ['text', "'hi%sthere'"],
  ]);
  await assert.rejects(e.input('p1', { type: 'tap', x: 1080, y: 10 }), (err) => err.status === 400);
  await assert.rejects(e.input('p1', { type: 'tap', x: '1; reboot', y: 10 }), (err) => err.status === 400);
  await assert.rejects(e.input('p1', { type: 'key', key: 'power' }), (err) => err.status === 400);
  await assert.rejects(e.input('p1', { type: 'swipe', x1: 1, y1: 1, x2: 2, y2: 2, ms: 0 }), (err) => err.status === 400);
  await assert.rejects(e.input('p1', { type: 'shell', cmd: 'reboot' }), (err) => err.status === 400);
  assert.equal(a.read('input.log').trim().split('\n').length, 9, 'nothing refused reached adb');
  assert.ok(a.calls().some((c) => c.prog === 'adb' && c.args.join(' ') === '-s emulator-5554 emu event mouse 540 1200 0 1'), 'the console words, exactly');
});

const pressLog = (a) => (a.has('input.log') ? a.read('input.log').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('presses reach the device in the order they came, also when the first takes longer', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('input-ms', JSON.stringify({ mouse: 300 }));
  await Promise.all([
    e.input('p1', { type: 'tap', x: 540, y: 1200 }),
    e.input('p1', { type: 'key', key: 'back' }),
    e.input('p1', { type: 'text', text: 'hi there' }),
    e.input('p1', { type: 'swipe', x1: 500, y1: 2000, x2: 500, y2: 400, ms: 300 }),
  ]);
  assert.deepEqual(pressLog(a), [['mouse', '540', '1200', '1'], ['mouse', '540', '1200', '0'], ['keyevent', 'KEYCODE_BACK'], ['text', "'hi%sthere'"], ['swipe', '500', '2000', '500', '400', '300']]);
});

test('presses waiting are bounded: one more is refused at once and never sent', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('input-ms', JSON.stringify({ mouse: 750 }));
  const taken = [e.input('p1', { type: 'tap', x: 1, y: 1 })];
  for (let i = 0; i < INPUT_WAITING; i += 1) taken.push(e.input('p1', { type: 'key', key: 'delete' }));
  await assert.rejects(e.input('p1', { type: 'key', key: 'enter' }), (err) => err.status === 503 && err.details.code === 'input-busy');
  await Promise.all(taken);
  const lines = pressLog(a);
  assert.equal(lines.length, 2 + INPUT_WAITING);
  assert.ok(!lines.some((l) => l[1] === 'KEYCODE_ENTER'), 'the refused press never reached adb');
});

test('Stop drops the presses still waiting: none reaches the device, nor the one started after', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('input-ms', JSON.stringify({ mouse: 800 }));
  const sent = e.input('p1', { type: 'tap', x: 2, y: 2 });
  const waiting = Promise.allSettled([e.input('p1', { type: 'key', key: 'back' }), e.input('p1', { type: 'key', key: 'home' })]);
  await e.stop('p1');
  for (const r of await waiting) assert.ok(r.status === 'rejected' && r.reason.status === 409, String(r.reason));
  await sent.catch(() => {}); // already at adb when Stop came: it ends by itself
  await e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => e.status('p1').state === 'ready'));
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(pressLog(a), [['mouse', '2', '2', '1']], 'no waiting press went to the device, old or new; nor the lift of the one at the console');
  a.set('input-ms', '{}');
  await e.input('p1', { type: 'key', key: 'enter' });
  assert.deepEqual(pressLog(a), [['mouse', '2', '2', '1'], ['keyevent', 'KEYCODE_ENTER']], 'the new device takes presses');
});

test('the screen: H.264 from the device\'s own recorder, its size known first, started again when it ends', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('record-ms', '150');
  const s = e.screen('p1');
  assert.deepEqual([s.width, s.height, s.deviceWidth, s.deviceHeight], [576, 1280, 1080, 2400]);
  const got = [];
  s.on('data', (d) => got.push(d));
  assert.ok(await wait(() => a.has('records') && Number(a.read('records')) >= 3), 'the recorder was started again');
  const rec = a.calls().find((c) => c.prog === 'adb' && c.args.includes('screenrecord'));
  assert.deepEqual(rec.args, ['-s', 'emulator-5554', 'exec-out', 'screenrecord', '--output-format=h264', '--bit-rate=2000000', '--size=576x1280', '-']);
  const all = Buffer.concat(got);
  assert.ok(all.length > 0);
  assert.deepEqual([...all.subarray(0, 4)], [0, 0, 0, 1], 'Annex-B start code first');
  assert.equal(s.destroyed, false, 'one stream across the recorders');
  s.destroy();
  const was = Number(a.read('records'));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(Number(a.read('records')), was, 'no recorder after the viewer went');
});

test('a picture is the screen as PNG; nothing works on an emulator that is not running', { skip: SKIP }, async (t) => {
  const { e } = await booted(t);
  const png = await e.shot('p1');
  assert.deepEqual(png, DRAWN);
  await e.stop('p1');
  await assert.rejects(e.shot('p1'), (err) => err.status === 409);
  assert.throws(() => e.screen('p1'), (err) => err.status === 409);
  await assert.rejects(e.input('p1', { type: 'key', key: 'back' }), (err) => err.status === 409);
});

test('the measured starts: cold and warm kept, the warm one is the first picture, failed starts counted', { skip: SKIP }, () => {
  store.emulatorStart({ ok: true, readyS: 70, warm: false });
  assert.deepEqual({ ...store.measured().android, at: 0 }, { starts: [true], bad: 0, coldS: 70, warmS: null, readyS: 70, at: 0 });
  store.emulatorStart({ ok: false });
  store.emulatorStart({ ok: true, readyS: 12, warm: true });
  const m = store.measured().android;
  assert.deepEqual([m.coldS, m.warmS, m.readyS, m.firstPictureS, m.bad, m.starts.length], [70, 12, 12, 12, 1, 3]);
});

test('three starts at once whose first fails before its program: one emulator only, and none left after the stop', { skip: SKIP }, async (t) => {
  let looks = 0;
  const x = make({ opts: { free: async () => (looks += 1) > 16 } }); // the first start finds no free port (16 ports)
  t.after(() => x.e.close());
  x.a.set('booted');
  x.a.set('screen.png', DRAWN);
  const r = await Promise.allSettled([x.e.start('p1', { avd: 'hoprig-phone' }), x.e.start('p1', { avd: 'hoprig-phone' }), x.e.start('p1', { avd: 'hoprig-phone' })]);
  assert.equal(r[0].status, 'rejected');
  assert.match(r[0].reason.message, /No free port/);
  assert.ok(await wait(() => x.e.status('p1').state === 'ready'), JSON.stringify(x.e.status('p1')));
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(x.a.calls().filter((c) => c.prog === 'emulator').length, 1, 'never a second emulator');
  const pid = Number(x.a.read('emu.pid'));
  await x.e.close();
  assert.ok(await wait(() => !alive(pid)));
});

test('an emulator that ran and died: the viewer says it stopped, with the status sentence once; a start that did not boot likewise', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  process.kill(Number(a.read('emu.pid')), 'SIGKILL');
  assert.ok(await wait(() => e.status('p1').state === 'failed'));
  const st = e.status('p1');
  assert.match(st.error, /^The emulator stopped: /);
  assert.deepEqual([screenStateWords(st).head, screenStateWords(st).line], ['The device stopped', st.error]);
  const late = make({ opts: { bootSeconds: 1 } });
  t.after(() => late.e.close());
  await late.e.start('p1', { avd: 'hoprig-phone' });
  assert.ok(await wait(() => late.e.status('p1').state === 'failed', 6000));
  const w = screenStateWords(late.e.status('p1'));
  assert.equal(w.head, 'The device did not start');
  assert.match(w.line, /^The emulator did not start within 1 s: /);
  assert.doesNotMatch(w.line, /start: The emulator/);
});

const LINUX = process.platform !== 'linux' && 'the leader is read from /proc here';
test('a leftover is ended only when its leader is the emulator of its phone; another program is never ended', { skip: SKIP || LINUX }, async (t) => {
  const x = make();
  const file = path.join(x.a.ctl, 'emu.pgid');
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-other.pid, 'SIGKILL'); } catch { /* gone */ } });
  fs.writeFileSync(file, `${JSON.stringify({ pgid: other.pid, avd: 'hoprig-phone' })}\n`);
  await x.e.begin();
  assert.ok(alive(other.pid), 'a program of another kind with that number is not ended');
  assert.equal(fs.existsSync(file), false, 'its record is dropped');
  // the SDK's emulator of another phone: not ended either
  const emu = path.join(x.a.sdk, 'emulator', 'emulator');
  const mine = spawn(emu, ['-avd', 'hoprig-phone', '-no-window'], { detached: true, stdio: 'ignore', env: x.a.env });
  t.after(() => { try { process.kill(-mine.pid, 'SIGKILL'); } catch { /* gone */ } });
  assert.ok(await wait(() => x.a.has('emu.pid')));
  fs.writeFileSync(file, `${JSON.stringify({ pgid: mine.pid, avd: 'Medium_Phone' })}\n`);
  await x.e.begin();
  assert.ok(alive(mine.pid), 'another phone in the record: not this one');
  // the emulator of the phone named: ended
  fs.writeFileSync(file, `${JSON.stringify({ pgid: mine.pid, avd: 'hoprig-phone' })}\n`);
  await x.e.begin();
  assert.ok(await wait(() => !alive(mine.pid)), 'the leftover emulator is ended');
  assert.equal(isEmulatorOf(['/sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64', '-avd', 'hoprig-phone', '-port', '5554'], 'hoprig-phone'), true);
  assert.equal(isEmulatorOf(['/usr/bin/sleep', '-avd', 'hoprig-phone'], 'hoprig-phone'), false);
  assert.equal(isEmulatorOf(null, 'hoprig-phone'), false);
});

test('item 1: the phone keeps its state: started with its own quick boot, never with the switch that saves nothing', { skip: SKIP }, () => {
  assert.ok(!SWITCHES.includes('-no-snapshot-save'), 'its state is saved at the normal end');
  assert.ok(!SWITCHES.some((w) => /snapshot/.test(w)), 'no other snapshot switch either');
  assert.deepEqual([END_MS, CLOSE_MS], [60_000, 4000]);
});

test('item 3: Stop frees the sheet at once; the emulator saves its state and ends behind it, its status stopping', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('end-ms', '1500');
  const pid = Number(a.read('emu.pid'));
  const t0 = Date.now();
  const s = await e.stop('p1');
  assert.ok(Date.now() - t0 < 1000, `Stop took ${Date.now() - t0} ms`);
  assert.equal(s.state, 'stopping');
  assert.equal(e.busy(), false, 'the device list is free at once');
  assert.ok(await wait(() => a.calls().some((c) => c.prog === 'adb' && c.args.join(' ').endsWith('emu kill'))), 'its normal end was asked');
  assert.equal(e.status('p1').state, 'stopping', 'it still saves');
  assert.ok(await wait(() => e.status('p1').state === 'off', 6000));
  assert.equal(a.read('saves.log'), 'saved\n', 'its state was saved at its normal end');
  assert.equal(alive(pid), false);
});

test('item 3: past its bound the normal end is cut: its group is ended, a line in the log, no error', { skip: SKIP }, async (t) => {
  const { a, e, logged } = await booted(t, { opts: { endMs: 400 } });
  a.set('end-ms', '6000');
  const pid = Number(a.read('emu.pid'));
  await e.stop('p1');
  assert.ok(await wait(() => e.status('p1').state === 'off', 4000));
  assert.equal(alive(pid), false, 'ended with its group');
  assert.equal(a.has('saves.log'), false, 'the save was cut');
  assert.equal(e.status('p1').error, null);
  assert.ok(logged.some((l) => /did not end within \d+ s of its normal end: its process group is ended/.test(l)), JSON.stringify(logged));
});

test('item 4: Open while the last run still saves waits until it is gone, then starts: one emulator only', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('end-ms', '1500');
  await e.stop('p1');
  const starting = e.start('p1', { avd: 'hoprig-phone' });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(e.status('p1').state, 'stopping', 'the start waits for the old one');
  assert.equal(e.stopping(), true);
  assert.equal(a.calls().filter((c) => c.prog === 'emulator').length, 1, 'not started yet');
  await starting;
  assert.equal(a.read('saves.log'), 'saved\n', 'the old one ended the normal way first');
  assert.ok(await wait(() => e.status('p1').state === 'ready'), JSON.stringify(e.status('p1')));
  assert.equal(a.calls().filter((c) => c.prog === 'emulator').length, 2);
  assert.equal(a.has('overlap.log'), false, 'never two emulators at once');
});

test('item 5: Hoprig stop asks the normal end, waits its own bound, then ends the group; also a Stop still ending', { skip: SKIP }, async (t) => {
  const x = await booted(t, { opts: { closeMs: 500, endMs: 60_000 } });
  x.a.set('end-ms', '8000');
  const pid = Number(x.a.read('emu.pid'));
  let t0 = Date.now();
  await x.e.close();
  assert.ok(Date.now() - t0 < 4000, `close took ${Date.now() - t0} ms`);
  assert.equal(alive(pid), false, 'never an emulator left running');
  assert.ok(x.a.calls().some((c) => c.prog === 'adb' && c.args.join(' ').endsWith('emu kill')), 'its normal end was asked');
  await assert.rejects(x.e.start('p1', { avd: 'hoprig-phone' }), (err) => err.status === 409);
  const y = await booted(t, { opts: { closeMs: 500, endMs: 60_000 } });
  y.a.set('end-ms', '8000');
  const pid2 = Number(y.a.read('emu.pid'));
  await y.e.stop('p1');
  assert.ok(await wait(() => y.a.calls().some((c) => c.prog === 'adb' && c.args.join(' ').endsWith('emu kill'))));
  t0 = Date.now();
  await y.e.close();
  assert.ok(Date.now() - t0 < 4000, `close took ${Date.now() - t0} ms`);
  assert.equal(alive(pid2), false);
  assert.equal(y.a.has('saves.log'), false);
});

for (const [what, set, said] of [
  ['a not-responding dialog whose Wait is not found', (a) => a.set('anr'), /a not-responding dialog was in front and no Wait button was found on it \(the screen's layout could not be read\): ended without saving the phone's state\./],
  ['a not-responding dialog that stays after its Wait', (a) => { a.set('anr'); a.set('anr-wait'); a.set('anr-stays'); }, /a not-responding dialog was in front: its Wait was pressed but the dialog stayed: ended without saving the phone's state\./],
  ['a stopped-app dialog', (a) => a.set('window.txt', WINDOW('Window{4f1e2d3 u0 Application Error: com.example.app}')), /a stopped-app dialog was in front: ended without saving the phone's state\./],
]) {
  test(`item 6: ${what} in front at Stop: ended at once without saving, never in a snapshot`, { skip: SKIP }, async (t) => {
    const { a, e, logged } = await booted(t);
    a.set('end-ms', '3000');
    set(a);
    const pid = Number(a.read('emu.pid'));
    const t0 = Date.now();
    await e.stop('p1');
    assert.ok(await wait(() => e.status('p1').state === 'off', 8000), `${Date.now() - t0} ms`);
    assert.equal(alive(pid), false);
    assert.ok(!a.calls().some((c) => c.prog === 'adb' && c.args.join(' ').endsWith('emu kill')), 'no normal end asked');
    assert.equal(a.has('saves.log'), false, 'nothing saved');
    assert.equal(logged.filter((l) => said.test(l)).length, 1, JSON.stringify(logged));
    assert.equal(e.lastEnd().saved, false, 'what the product reports: not saved');
  });
}

test('item 6: a not-responding dialog whose own Wait closes it: Wait pressed, then the normal end saves without it', { skip: SKIP }, async (t) => {
  const { a, e, logged } = await booted(t);
  a.set('end-ms', '500');
  a.set('anr');
  a.set('anr-wait');
  await e.stop('p1');
  assert.ok(await wait(() => e.status('p1').state === 'off', 6000));
  assert.deepEqual(pressLog(a), [['wait-pressed']], 'the dialog\'s Wait, at the middle of its button');
  assert.equal(a.has('anr'), false);
  assert.ok(a.calls().some((c) => c.prog === 'adb' && c.args.join(' ').endsWith('emu kill')), 'then its normal end');
  assert.equal(a.read('saves.log'), 'saved\n');
  assert.ok(logged.some((l) => /its Wait was pressed and the dialog went: the phone's state is saved/.test(l)), JSON.stringify(logged));
  assert.equal(e.lastEnd().saved, true, 'what the product reports: saved');
});

test('F6: a second not-responding dialog after the first Wait gets its Wait too, then the normal end saves', { skip: SKIP }, async (t) => {
  const { a, e, logged } = await booted(t, { opts: { endMs: 8000 } });
  a.set('end-ms', '200');
  a.set('anr');
  a.set('anr-wait');
  a.set('anr-next');
  await e.stop('p1');
  assert.ok(await wait(() => e.status('p1').state === 'off', 12000));
  assert.deepEqual(pressLog(a), [['wait-pressed'], ['wait-pressed']], 'Wait on each dialog');
  assert.equal(a.read('saves.log'), 'saved\n');
  assert.equal(e.lastEnd().saved, true);
  assert.ok(logged.some((l) => /its Wait was pressed and the dialog went: the phone's state is saved/.test(l)), JSON.stringify(logged));
});

test('E3: the warm flag reads the phone\'s own folder from its .ini path line, not <name>.avd', { skip: SKIP }, async (t) => {
  const { a, e, measured } = make({ phone: 'Big_Phone_API_36', folder: 'Big_Phone' });
  t.after(() => e.close());
  assert.equal(phoneDir(a.avd, 'Big_Phone_API_36'), path.join(a.avd, 'Big_Phone.avd'));
  assert.equal(phoneDir(a.avd, 'Big_Phone'), null, 'the folder\'s name is not the phone\'s');
  fs.mkdirSync(path.join(a.avd, 'Big_Phone.avd', 'snapshots', 'default_boot'), { recursive: true });
  a.set('booted');
  a.set('screen.png', DRAWN);
  await e.start('p1', { avd: 'Big_Phone_API_36' });
  assert.ok(await wait(() => e.status('p1').state === 'ready'));
  assert.deepEqual(measured.map((m) => m.warm), [true], 'its snapshot is in Big_Phone.avd');
});

test('E8: an unknown phone name and a phone without its folder each get a true sentence that offers no press', { skip: SKIP }, async (t) => {
  const { a, e } = make({ phone: 'Big_Phone_API_36', folder: 'Big_Phone' });
  t.after(() => e.close());
  await assert.rejects(e.start('p1', { avd: 'Big_Phone' }), (err) => err.status === 409 && err.message === 'This computer has no emulator phone named Big_Phone.');
  fs.rmSync(path.join(a.avd, 'Big_Phone.avd'), { recursive: true });
  await assert.rejects(e.start('p1', { avd: 'Big_Phone_API_36' }), (err) => err.status === 409 && /^The emulator phone Big_Phone_API_36 is broken: its files are missing\./.test(err.message) && !/Set up|Open/.test(err.message));
  assert.ok(!a.calls().some((c) => c.prog === 'emulator'), 'nothing was started');
  for (const l of [['PANIC: Unknown AVD name [x]'], ['FATAL | system image is missing'], ['ERROR | broken AVD system path']]) assert.doesNotMatch(whyNot(l), /Set up|Press/, l[0]);
});

test('processors: the emulator gets at most half of a computer with 4 or fewer, at least 2; more processors: the phone\'s own', { skip: SKIP }, async (t) => {
  assert.deepEqual([1, 2, 3, 4, 5, 8].map(emulatorCores), [2, 2, 2, 2, null, null]);
  const { a, e } = make({ opts: { cpus: 4 } });
  t.after(() => e.close());
  await e.start('p1', { avd: 'hoprig-phone' });
  const call = () => a.calls().find((c) => c.prog === 'emulator');
  assert.ok(await wait(() => !!call()));
  assert.deepEqual(call().args, ['-avd', 'hoprig-phone', '-port', '5554', ...SWITCHES, '-cores', '2']);
});

test('a tap the console refuses goes through adb\'s input instead', { skip: SKIP }, async (t) => {
  const { a, e } = await booted(t);
  a.set('console-fail');
  await e.input('p1', { type: 'tap', x: 5, y: 6 });
  assert.deepEqual(pressLog(a), [['tap', '5', '6']]);
});

test('E1: the real-run tool waits up to 8 s for the stream\'s first byte, then reads 3 s, and prints the time to it', () => {
  const tool = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'tools', 'emulator-real-run.mjs'), 'utf8');
  assert.match(tool, /first === null && Date\.now\(\) - t3 < 8000/);
  assert.match(tool, /setTimeout\(r, first === null \? 0 : 3000\)/);
  assert.match(tool, /first byte after \$\{/);
});

test('the real-run tool keeps the record of its emulator in its own folder, so a dashboard emulator is never ended', () => {
  const tool = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'tools', 'emulator-real-run.mjs'), 'utf8');
  // Without its own record the start reads and ends the one of the state folder (a dashboard emulator of that phone).
  assert.match(tool, /makeEmulator\(\{[^\n]*group: \(\) => path\.join\(out, 'emulator\.pgid'\)/);
});

test('F3, F5: the real-run tool: a refused start is one line and exit 1; no temporary folder with --out; Stop says what the product reported', () => {
  const tool = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'tools', 'emulator-real-run.mjs'), 'utf8');
  assert.doesNotMatch(tool, /arg\('--out', fs\.mkdtempSync/, 'the default folder is made only when --out is not given');
  assert.match(tool, /const given = arg\('--out', null\);/);
  assert.match(tool, /given \? path\.resolve\(given\) : fs\.mkdtempSync/);
  // the start is caught: its own line, then exit code 1 (no stack trace)
  assert.match(tool, /await e\.start\('real', \{ avd \}\);\n\s*\} catch \(err\) \{\n\s*failed\(`start \$\{i\} was refused: \$\{err\.message\}`\);/);
  // Stop: saved or not, as the product reported it (lastEnd), never assumed
  assert.match(tool, /const end = e\.lastEnd\(\);/);
  assert.match(tool, /end && end\.saved \? 'the emulator saved and was gone' : 'the emulator ended without saving/);
  assert.doesNotMatch(tool, /say\(`Stop answered in \$\{s\.toFixed\(1\)\} s \(the design: about 2 s\); the emulator saved and was gone/);
});

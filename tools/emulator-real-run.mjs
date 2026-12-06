#!/usr/bin/env node
// The REAL Android emulator run of design B's lane 17, for a computer that has hardware virtualisation (the suite's
// own tests use a made-up SDK; the work servers have no /dev/kvm). It uses this computer's own Android SDK and phone,
// starts nothing else, and ends everything it started. Run it through the computer's limit for heavy jobs:
//
//   node tools/emulator-real-run.mjs [--avd NAME] [--out DIR] [--starts N]
//
// What it does, each step printed with its measured time:
//   1. the probe (src/preview/deviceprobe.mjs) of this computer: virtualisation, memory, processors, the SDK's parts
//      and the phone; the emulator row the device list would show for a Flutter app built for Android
//   2. N starts (default 2: a cold one, then one from the snapshot): each until READY (boot completed AND a picture
//      that is not blank), with its seconds, whether it came from the snapshot, and the screen's size
//   3. on the last start: one picture saved (shot.png), a press of Home, the screen's H.264 stream: the time to its
//      first byte (up to 8 s), then 3 s of it (its bytes and whether it starts with an Annex-B start code)
//   4. after every start, Stop: the seconds until it answers (the design: about 2 s) and until the emulator, which saves
//      the phone's state at its normal end, is gone (at most END_MS), and whether it saved, as the product reported it
// It exits 1 when a step fails. It never sets anything up: Set up is the sheet's press.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeDevices } from '../src/preview/deviceprobe.mjs';
import { chooseDevices } from '../src/preview/devices.mjs';
import { END_MS, makeEmulator } from '../src/preview/emulator.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const given = arg('--out', null);
const out = given ? path.resolve(given) : fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-real-run-'));
const starts = Math.max(1, Number(arg('--starts', '2')) || 2);
fs.mkdirSync(out, { recursive: true });
const say = (...x) => console.log(...x);
const failed = (why) => {
  say(`FAILED: ${why}`);
  process.exitCode = 1;
};

// 1. The probe, against a made-up Flutter app that builds for Android (only its two files are read).
const app = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-real-app-'));
fs.writeFileSync(path.join(app, 'pubspec.yaml'), 'name: probe\nflutter:\n  uses-material-design: true\n');
fs.mkdirSync(path.join(app, 'android'));
const { sysFacts } = await import('../src/pcsetup/detect.mjs');
const facts = await probeDevices(app, { sys: () => sysFacts() });
fs.rmSync(app, { recursive: true, force: true });
say('computer:', JSON.stringify(facts.computer));
say('have:', JSON.stringify(facts.have));
const rows = chooseDevices({ ...facts, opens: ['web', 'phone', 'android'] });
const row = rows.rows.find((r) => r.id === 'android') || rows.away.find((r) => r.id === 'android');
say('the emulator row:', JSON.stringify(row));
const avd = arg('--avd', facts.have.avd);
if (!facts.computer.virt || !facts.have.emulator || !facts.have.adb || !avd) {
  failed('this computer cannot run the emulator now (see the row above); nothing was started');
  process.exit();
}

const { detectAndroidSdk } = await import('../src/pcsetup/devplaces.mjs');
const sdk = (await detectAndroidSdk(await sysFacts())).sdk;
const measured = [];
// Its own record of the emulator's group: the state folder's one is the dashboard's, and a start ends what it names.
const e = makeEmulator({ sdk: () => sdk, measure: (m) => measured.push(m), group: () => path.join(out, 'emulator.pgid') });
const stopTimed = async () => {
  const t1 = Date.now();
  await e.stop('real');
  const s = (Date.now() - t1) / 1000;
  while (e.status('real').state === 'stopping' && Date.now() - t1 < END_MS + 5000) await new Promise((r) => setTimeout(r, 100));
  const g = (Date.now() - t1) / 1000;
  // Saved or not, as the product reported it (its log says why when it was not).
  const end = e.lastEnd();
  say(`Stop answered in ${s.toFixed(1)} s (the design: about 2 s); ${end && end.saved ? 'the emulator saved and was gone' : 'the emulator ended without saving the phone\'s state and was gone'} after ${g.toFixed(1)} s`);
  if (s > 3) failed('Stop took more than 3 s to answer');
};
const waitReady = async (ms) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const s = e.status('real');
    if (s.state === 'ready' || s.state === 'failed') return s;
    await new Promise((r) => setTimeout(r, 500));
  }
  return e.status('real');
};
try {
  for (let i = 1; i <= starts; i += 1) {
    const t0 = Date.now();
    try {
      await e.start('real', { avd });
    } catch (err) {
      failed(`start ${i} was refused: ${err.message}`);
      break;
    }
    const s = await waitReady(300_000);
    say(`start ${i}: ${s.state} in ${Math.round((Date.now() - t0) / 1000)} s`, s.error ? `(${s.error})` : '', `screen ${s.width}x${s.height}`, s.state === 'ready' ? `from the snapshot: ${measured.at(-1)?.warm}` : '');
    if (s.state !== 'ready') {
      failed(`start ${i} did not get ready`);
      break;
    }
    if (i < starts) {
      await stopTimed();
      continue;
    }
    const png = await e.shot('real');
    fs.writeFileSync(path.join(out, 'shot.png'), png);
    say(`picture: ${png.length} bytes, ${path.join(out, 'shot.png')}`);
    await e.input('real', { type: 'key', key: 'home' });
    say('pressed Home');
    // The recorder's first byte comes 0.2 to 3 s after it starts on a small computer: up to 8 s for it, then 3 s.
    const t3 = Date.now();
    const stream = e.screen('real');
    let bytes = 0;
    let head = null;
    let first = null;
    stream.on('data', (d) => {
      if (!head) {
        head = d.subarray(0, 4);
        first = Date.now() - t3;
      }
      bytes += d.length;
    });
    while (first === null && Date.now() - t3 < 8000) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, first === null ? 0 : 3000));
    stream.destroy();
    say(`screen stream: ${stream.width}x${stream.height}, first byte after ${first === null ? 'more than 8000' : first} ms, ${bytes} bytes in the 3 s after it, Annex-B start: ${!!head && head[0] === 0 && head[1] === 0 && (head[2] === 1 || (head[2] === 0 && head[3] === 1))}`);
    if (!bytes) failed('the screen stream gave no bytes within 8 s');
    await stopTimed();
  }
} finally {
  await e.close();
}
say('measured:', JSON.stringify(measured));

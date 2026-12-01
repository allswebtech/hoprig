// A tiny H.264 stream made by hand (the work computer has no ffmpeg): Baseline profile, every macroblock of a key
// picture stored as raw samples (I_PCM, so no encoder is needed), and P pictures that skip every macroblock (the same
// picture again). Each key picture is one plain colour, so a test can see which picture a decoder drew last.
// `node test/preview/fixtures/h264.mjs` writes screen.h264 beside this file (the recorded stream of the tests).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const WIDTH = 48;
export const HEIGHT = 80;
// Y, Cb, Cr of each colour (BT.601, limited range) and its RGB for a test's look at a canvas.
export const COLOURS = {
  red: { yuv: [81, 90, 240], rgb: [255, 0, 0] },
  green: { yuv: [145, 54, 34], rgb: [0, 255, 0] },
  blue: { yuv: [41, 240, 110], rgb: [0, 0, 255] },
};

class Bits {
  constructor() {
    this.bytes = [];
    this.cur = 0;
    this.n = 0;
  }
  u(v, count) {
    for (let i = count - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | ((v >> i) & 1);
      if (++this.n === 8) this.#byte();
    }
  }
  ue(v) {
    const x = v + 1;
    const len = Math.floor(Math.log2(x));
    this.u(0, len);
    this.u(x, len + 1);
  }
  se(v) {
    this.ue(v <= 0 ? -2 * v : 2 * v - 1);
  }
  aligned() {
    return this.n === 0;
  }
  align() {
    while (this.n) this.u(0, 1);
  }
  raw(arr) {
    for (const b of arr) this.u(b, 8);
  }
  trailing() {
    this.u(1, 1);
    this.align();
    return this.bytes;
  }
  #byte() {
    this.bytes.push(this.cur);
    this.cur = 0;
    this.n = 0;
  }
}

/** A NAL unit with its 4-byte start code, with emulation prevention over its payload. */
function nal(header, rbsp) {
  const out = [0, 0, 0, 1, header];
  let zeros = 0;
  for (const b of rbsp) {
    if (zeros >= 2 && b <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return Buffer.from(out);
}

function sps() {
  const b = new Bits();
  b.u(66, 8); // Baseline
  b.u(0xc0, 8); // constraint_set0 and 1
  b.u(30, 8); // level 3.0
  b.ue(0); // its id
  b.ue(0); // frame numbers of 4 bits
  b.ue(2); // picture order from the frame number
  b.ue(1); // one reference picture
  b.u(0, 1);
  b.ue(WIDTH / 16 - 1);
  b.ue(HEIGHT / 16 - 1);
  b.u(1, 1); // frames only
  b.u(1, 1);
  b.u(0, 1); // no cropping
  b.u(0, 1); // no VUI
  return nal(0x67, b.trailing());
}

function pps() {
  const b = new Bits();
  b.ue(0);
  b.ue(0);
  b.u(0, 1); // CAVLC
  b.u(0, 1);
  b.ue(0); // one slice group
  b.ue(0);
  b.ue(0);
  b.u(0, 1);
  b.u(0, 2);
  b.se(0);
  b.se(0);
  b.se(0);
  b.u(0, 1); // no deblocking control
  b.u(0, 1);
  b.u(0, 1);
  return nal(0x68, b.trailing());
}

const MBS = (WIDTH / 16) * (HEIGHT / 16);

function keyPicture(colour, idrId) {
  const [y, cb, cr] = COLOURS[colour].yuv;
  const b = new Bits();
  b.ue(0); // first macroblock
  b.ue(7); // I, the whole picture
  b.ue(0); // its picture settings
  b.u(0, 4); // frame number
  b.ue(idrId);
  b.u(0, 1); // no_output_of_prior_pics
  b.u(0, 1); // not long term
  b.se(0); // qp delta
  for (let i = 0; i < MBS; i++) {
    b.ue(25); // I_PCM
    b.align();
    b.raw(new Array(256).fill(y));
    b.raw(new Array(64).fill(cb));
    b.raw(new Array(64).fill(cr));
  }
  return nal(0x65, b.trailing());
}

function samePicture(frameNum) {
  const b = new Bits();
  b.ue(0);
  b.ue(5); // P, the whole picture
  b.ue(0);
  b.u(frameNum % 16, 4);
  b.u(0, 1); // no override of the reference count
  b.u(0, 1); // no list change
  b.u(0, 1); // no adaptive marking
  b.se(0);
  b.ue(MBS); // every macroblock skipped
  return nal(0x41, b.trailing());
}

/**
 * The stream: for each colour a key picture (with the settings before it) and `repeats` P pictures of the same.
 * → { bytes, units: [{ colour, key, bytes }] } (units: the access units as a cutter must find them)
 */
export function makeStream(colours = ['red', 'green', 'blue'], repeats = 2) {
  const units = [];
  colours.forEach((c, i) => {
    units.push({ colour: c, key: true, bytes: Buffer.concat([sps(), pps(), keyPicture(c, i % 2)]) });
    for (let r = 1; r <= repeats; r++) units.push({ colour: c, key: false, bytes: samePicture(r) });
  });
  return { bytes: Buffer.concat(units.map((u) => u.bytes)), units };
}

export const FIXTURE = fileURLToPath(new URL('./screen.h264', import.meta.url));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) fs.writeFileSync(FIXTURE, makeStream().bytes);

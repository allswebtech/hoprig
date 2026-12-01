// Is a picture of a page still blank: one flat colour, nothing drawn yet? Read from the browser's own PNG (lossless,
// so a page that drew nothing is exactly one colour), in plain Node: no image library. It works for any page, also an
// app that draws on a canvas (a Flutter web app), because it looks at the picture, not at the page's elements.
//
//   drawnPixels(png) -> how many pixels differ clearly from the picture's most common colour (null: not a PNG we read)
//   isBlank(png)     -> true when fewer than BLANK_PIXELS differ (a caret or a stray pixel is not a page)
//   changedShare(a, b) -> the share of pixels that differ clearly between two pictures (1 when they cannot be compared)
//   isSteady(a, b)   -> true when at most STEADY_SHARE of the pixels changed (a blinking caret is steady; a moving bar
//                       or a page still drawing its content is not)
import zlib from 'node:zlib';

export const BLANK_PIXELS = 16;
// 0.05 %: 1 pixel in 2000 (about 160 on a phone picture, 650 on a wide one): a caret of 2 x 20 is far below, a loading
// bar's moving piece of 100 x 4 far above.
export const STEADY_SHARE = 0.0005;
const TOLERANCE = 24; // a channel this close to the common colour is the same colour (a soft edge of nothing)
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The pixels of a PNG as { width, height, channels, rows: Buffer } (8 bits, not interlaced), or null. */
export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) return null;
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  const data = [];
  while (at + 8 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const kind = buf.toString('latin1', at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      type = body[9];
      interlace = body[12];
    } else if (kind === 'IDAT') data.push(body);
    else if (kind === 'IEND') break;
    at += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  if (!width || !height || depth !== 8 || !channels || interlace !== 0) return null;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(data));
  } catch {
    return null;
  }
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const v = raw[src + x];
      const a = x >= channels ? rows[out + x - channels] : 0;
      const b = y > 0 ? rows[out - stride + x] : 0;
      const c = x >= channels && y > 0 ? rows[out - stride + x - channels] : 0;
      let p;
      if (f === 0) p = v;
      else if (f === 1) p = v + a;
      else if (f === 2) p = v + b;
      else if (f === 3) p = v + ((a + b) >> 1);
      else if (f === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else return null;
      rows[out + x] = p & 0xff;
    }
  }
  return { width, height, channels, rows };
}

/** How many pixels differ clearly from the most common colour (alpha left out), or null when it cannot be read. */
export function drawnPixels(png) {
  const img = decodePng(png);
  if (!img) return null;
  const { channels, rows } = img;
  const colour = channels >= 3 ? 3 : 1;
  const count = new Map();
  const n = rows.length / channels;
  const key = (i) => (colour === 3 ? (rows[i] << 16) | (rows[i + 1] << 8) | rows[i + 2] : rows[i]);
  for (let i = 0; i < rows.length; i += channels) {
    const k = key(i);
    count.set(k, (count.get(k) || 0) + 1);
  }
  let common = 0;
  let most = -1;
  for (const [k, v] of count) if (v > most) [common, most] = [k, v];
  if (most === n) return 0;
  const parts = colour === 3 ? [(common >> 16) & 255, (common >> 8) & 255, common & 255] : [common];
  let drawn = 0;
  for (let i = 0; i < rows.length; i += channels) {
    for (let c = 0; c < colour; c += 1) {
      if (Math.abs(rows[i + c] - parts[c]) > TOLERANCE) {
        drawn += 1;
        break;
      }
    }
  }
  return drawn;
}

/** Still blank: one flat colour (a picture that cannot be read is not called blank). */
export const isBlank = (png) => {
  const d = drawnPixels(png);
  return d !== null && d < BLANK_PIXELS;
};

/** The share of pixels that differ clearly (a channel over TOLERANCE, alpha left out) between two pictures of one size. */
export function changedShare(a, b) {
  const x = decodePng(a);
  const y = decodePng(b);
  if (!x || !y || x.width !== y.width || x.height !== y.height || x.channels !== y.channels) return 1;
  const { channels } = x;
  const colour = channels >= 3 ? 3 : 1;
  let changed = 0;
  for (let i = 0; i < x.rows.length; i += channels) {
    for (let c = 0; c < colour; c += 1) {
      if (Math.abs(x.rows[i + c] - y.rows[i + c]) > TOLERANCE) {
        changed += 1;
        break;
      }
    }
  }
  return changed / (x.width * x.height);
}

/** The page stands still between the two pictures (see STEADY_SHARE). */
export const isSteady = (a, b) => changedShare(a, b) <= STEADY_SHARE;

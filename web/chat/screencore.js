// The device screen's small rules for the page (design B, ADDENDUM 2, part 3; the viewer is devicescreen.js, the
// framing src/preview/screenwire.mjs). Pure: no page, no socket, no clock.

export const KIND = { video: 1, shot: 2 };
export const LONG_MS = 500; // a press held this long is a long press
export const MOVE_PX = 12; // a press that moved less than this (on the page) is a tap, else a swipe
export const SWIPE_MAX_MS = 5000; // the server's bound for a swipe
export const TEXT_MAX = 200; // the server's bound for one typed piece
export const SHOT_MS = 1000; // the picture way: a picture each second
export const QUEUE_MAX = 6; // pictures waiting in the decoder: more means it falls behind, so a fresh stream is asked
export const MEASURE_MS = 3000; // a press whose picture did not change within this is not counted
// "The picture changed" (E6): small copies of GRID pixels, each the mean of its part of the screen; a change is at
// least CHANGED_CELLS of them CHANGED_PX or more apart (0 to 255), so a video's coding noise does not count. One cell
// is 15 x 15 px of a 1080 x 2400 phone: a counter digit (about 34 x 52 px) changes only a few, so 2 are enough, and a
// blinking text cursor then counts as a change too.
export const GRID = { width: 72, height: 160 };
export const CHANGED_PX = 32;
export const CHANGED_CELLS = 2;
export const PRESSES_KEPT = 20; // the delay shown is the median of the last presses

/** One binary message: { kind, key, bytes } (bytes: the video unit or the PNG), or null. */
export function readBinary(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (b[0] === KIND.video && b.length > 2) return { kind: 'video', key: (b[1] & 1) === 1, bytes: b.subarray(2) };
  if (b[0] === KIND.shot && b.length > 1) return { kind: 'shot', key: false, bytes: b.subarray(1) };
  return null;
}

/**
 * The WebCodecs name of the stream's codec from its sequence settings (the SPS of a key unit): "avc1.42c01e" for
 * Baseline 3.0. null when the unit has none.
 */
export function codecOf(unit) {
  const b = unit;
  for (let i = 0; i + 4 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && (b[i + 3] & 0x1f) === 7 && i + 6 < b.length) {
      const hex = (n) => n.toString(16).padStart(2, '0');
      return `avc1.${hex(b[i + 4])}${hex(b[i + 5])}${hex(b[i + 6])}`;
    }
  }
  return null;
}

/** The largest box of `w` × `h` proportions inside `room` ({ width, height }), centred: { x, y, width, height }. */
export function fitBox(room, w, h) {
  if (!(w > 0) || !(h > 0) || !(room.width > 0) || !(room.height > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  const scale = Math.min(room.width / w, room.height / h);
  const width = w * scale;
  const height = h * scale;
  return { x: (room.width - width) / 2, y: (room.height - height) / 2, width, height };
}

/**
 * A point of the page on the shown picture → the DEVICE's pixels { x, y }, or null outside the picture.
 * rect: the element's box on the page; picture: { width, height } of the picture drawn in it (the stream's own, which
 * may be smaller than the device); device: { width, height } the device's pixels, taken the way the picture is turned
 * (a landscape picture of a device said to be portrait is the device turned).
 */
export function toDevice(clientX, clientY, rect, picture, device) {
  if (!picture || !device || !(device.width > 0) || !(device.height > 0)) return null;
  const box = fitBox(rect, picture.width, picture.height);
  const fx = (clientX - rect.left - box.x) / box.width;
  const fy = (clientY - rect.top - box.y) / box.height;
  if (!(fx >= 0 && fx < 1 && fy >= 0 && fy < 1)) return null;
  const turned = (picture.width > picture.height) !== (device.width > device.height);
  const dw = turned ? device.height : device.width;
  const dh = turned ? device.width : device.height;
  return { x: Math.min(dw - 1, Math.floor(fx * dw)), y: Math.min(dh - 1, Math.floor(fy * dh)) };
}

/**
 * A press from its start and end ({ x, y } on the page and in the device, at ms): the message for the socket. Held in
 * place: a tap, or a long press (a swipe that stays) from LONG_MS; moved: a swipe as long as it took.
 */
export function gesture(down, up) {
  const moved = Math.hypot(up.page.x - down.page.x, up.page.y - down.page.y) >= MOVE_PX;
  const ms = Math.max(1, Math.min(SWIPE_MAX_MS, Math.round(up.at - down.at)));
  if (!moved && ms < LONG_MS) return { t: 'tap', x: down.dev.x, y: down.dev.y };
  if (!moved) return { t: 'swipe', x1: down.dev.x, y1: down.dev.y, x2: down.dev.x, y2: down.dev.y, ms };
  return { t: 'swipe', x1: down.dev.x, y1: down.dev.y, x2: up.dev.x, y2: up.dev.y, ms: Math.max(50, ms) };
}

/** Typed text as pieces the server takes (at most TEXT_MAX characters each, no line breaks: Enter is a key). */
export function textPieces(text) {
  const out = [];
  // eslint-disable-next-line no-control-regex
  const chars = [...String(text || '').replace(/[\u0000-\u001f\u007f]/g, '')];
  for (let i = 0; i < chars.length; i += TEXT_MAX) out.push(chars.slice(i, i + TEXT_MAX).join(''));
  return out;
}

/** A key of the keyboard that is a key of the device: 'enter', 'delete', or null. */
export const deviceKey = (key) => (key === 'Enter' ? 'enter' : key === 'Backspace' ? 'delete' : null);

/** Two small copies of the picture (RGBA byte lists of the same length) differ: a part of the screen changed. */
export function changed(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return false;
  let cells = 0;
  for (let i = 0; i + 3 < a.length; i += 4) {
    const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
    if (d >= CHANGED_PX && ++cells >= CHANGED_CELLS) return true;
  }
  return false;
}

/** The middle of a list of numbers, or null. */
export function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** How long before the n-th try to connect again after a cut (0 the first): 300 ms, then 1 s, then 2 s each time. */
export const againIn = (n) => [300, 1000, 2000][Math.min(n, 2)];

/** The seconds a device has been starting, from its status's `since` (ms of the clock), or 0. */
export const startingFor = (since, now) => (Number(since) > 1e11 ? Math.max(0, Math.round((now - Number(since)) / 1000)) : 0);

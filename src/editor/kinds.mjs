// What a file is by its first bytes, for the editor: a picture the browser shows by itself, a PDF for the browser's
// own viewer, or neither. The name is never trusted for this: a page named .png is not a picture.
const SIGNS = [
  { type: 'image/png', view: 'image', is: (b) => b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a },
  { type: 'image/jpeg', view: 'image', is: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/gif', view: 'image', is: (b) => /^GIF8[79]a/.test(b.toString('latin1', 0, 6)) },
  { type: 'image/webp', view: 'image', is: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
  { type: 'image/bmp', view: 'image', is: (b) => b.length >= 18 && b.toString('latin1', 0, 2) === 'BM' && [12, 40, 52, 56, 108, 124].includes(b.readUInt32LE(14)) },
  { type: 'image/avif', view: 'image', is: (b) => b.toString('latin1', 4, 8) === 'ftyp' && /^avi[fs]$/.test(b.toString('latin1', 8, 12)) },
  { type: 'image/x-icon', view: 'image', is: (b) => b.length >= 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 && b[4] > 0 },
  { type: 'application/pdf', view: 'pdf', is: (b) => b.toString('latin1', 0, 5) === '%PDF-' },
];
/** How many bytes the test reads. */
export const HEAD_BYTES = 32;

/** { type, view: 'image' | 'pdf' } for the first bytes `head` of a file, or null. */
export function kindOf(head) {
  return SIGNS.find((s) => s.is(head)) || null;
}

// The shapes of Desk's contracts, and their one checker. A shape is plain data, so the route list, the local API and
// the transport's records can be read by a person and checked by the same code:
//   'string'        a string of at most 4,000 characters, no control character but tab and newline
//   'string:N'      the same, at most N characters
//   'text'          a message body: at most 65,536 characters, any character but NUL
//   'html'          a mail's cleaned HTML: at most 524,288 characters, any character but NUL
//   'id'            Desk's own id of a row (`<prefix>_<letters, digits, _ or ->`), at most 64 characters
//   'ext'           an id another system gave (a WhatsApp id, a thread): printable, no space, at most 256 characters
//   'phone'         digits only, with the country code, 6 to 15 of them
//   'int', 'ms'     a whole number; 'ms' a time in milliseconds since 1970 (0 or more)
//   'bool'
//   'enum:a|b|c'    one of the words
//   'any'           any JSON value (only where another part fills it; say what in a comment)
//   '<Name>'        a record of `records` by its name (first letter upper case)
//   a trailing '?'  may be missing or null
//   [shape]         an array of that shape (at most 5,000 items)
//   { key: shape }  an object with exactly these keys (an unknown key is refused)
// checkShape returns a copy that holds only the checked keys, so nothing unchecked passes through.

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const ARRAY_MAX = 5000;

export class ShapeError extends Error {
  constructor(where, why) {
    super(`${where}: ${why}`);
    this.name = 'ShapeError';
    this.where = where;
  }
}

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

function checkString(v, where, max) {
  if (typeof v !== 'string') throw new ShapeError(where, 'not a string');
  if (v.length > max) throw new ShapeError(where, `longer than ${max} characters`);
  if (CONTROL.test(v)) throw new ShapeError(where, 'a control character');
  return v;
}

function checkWord(word, v, where, records) {
  const [kind, arg] = word.split(/:(.*)/s);
  switch (kind) {
    case 'string':
      return checkString(v, where, arg ? Number(arg) : 4000);
    case 'text':
      if (typeof v !== 'string') throw new ShapeError(where, 'not a string');
      if (v.length > 65536) throw new ShapeError(where, 'longer than 65536 characters');
      if (v.includes('\u0000')) throw new ShapeError(where, 'a NUL character');
      return v;
    case 'html':
      if (typeof v !== 'string' || v.length > 524_288 || v.includes('\u0000')) throw new ShapeError(where, 'not HTML Inbox takes');
      return v;
    case 'id':
      if (typeof v !== 'string' || !/^[a-z]{1,8}_[A-Za-z0-9_-]{4,55}$/.test(v)) throw new ShapeError(where, 'not an Inbox id');
      return v;
    case 'ext':
      if (typeof v !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(v)) throw new ShapeError(where, 'not an outside id');
      return v;
    case 'phone':
      if (typeof v !== 'string' || !/^[1-9][0-9]{5,14}$/.test(v)) throw new ShapeError(where, 'not a phone number (digits with the country code)');
      return v;
    case 'int':
      if (!Number.isSafeInteger(v)) throw new ShapeError(where, 'not a whole number');
      return v;
    case 'ms':
      if (!Number.isSafeInteger(v) || v < 0) throw new ShapeError(where, 'not a time');
      return v;
    case 'bool':
      if (typeof v !== 'boolean') throw new ShapeError(where, 'not true or false');
      return v;
    case 'enum':
      if (typeof v !== 'string' || !arg.split('|').includes(v)) throw new ShapeError(where, `not one of ${arg}`);
      return v;
    case 'any':
      return JSON.parse(JSON.stringify(v ?? null));
    default:
      if (/^[A-Z]/.test(kind) && records && Object.hasOwn(records, kind)) return checkShape(records[kind], v, where, records);
      throw new Error(`unknown shape word ${word} at ${where}`);
  }
}

/** `value` checked against `shape` (see the header): a clean copy, or a ShapeError that says where. */
export function checkShape(shape, value, where = 'body', records = {}) {
  if (typeof shape === 'string') {
    const optional = shape.endsWith('?');
    if (value === undefined || value === null) {
      if (optional) return null;
      throw new ShapeError(where, 'missing');
    }
    return checkWord(optional ? shape.slice(0, -1) : shape, value, where, records);
  }
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) throw new ShapeError(where, 'not a list');
    if (value.length > ARRAY_MAX) throw new ShapeError(where, `more than ${ARRAY_MAX} items`);
    return value.map((v, i) => checkShape(shape[0], v, `${where}[${i}]`, records));
  }
  if (isPlain(shape)) {
    if (!isPlain(value)) throw new ShapeError(where, 'not an object');
    for (const k of Object.keys(value)) if (!Object.hasOwn(shape, k)) throw new ShapeError(`${where}.${k}`, 'not a known key');
    const out = {};
    for (const [k, s] of Object.entries(shape)) {
      const v = checkShape(s, value[k], `${where}.${k}`, records);
      if (v !== null || value[k] === null) out[k] = v;
    }
    return out;
  }
  throw new Error(`not a shape at ${where}`);
}

/** Every record name a shape uses (for the guards that keep the contracts whole). */
export function shapeNames(shape, out = new Set()) {
  if (typeof shape === 'string') {
    const w = shape.replace(/\?$/, '');
    if (/^[A-Z]/.test(w)) out.add(w);
  } else if (Array.isArray(shape)) shapeNames(shape[0], out);
  else if (shape && typeof shape === 'object') for (const s of Object.values(shape)) shapeNames(s, out);
  return out;
}

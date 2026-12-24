// Tia's acts file (src/assistant/acts.json) says what a work item's `repeat` and `runAt` hold with the very keys and bounds
// the route checks (src/work/repeat.mjs checkRepeat, checkRunAt), as the shared core's contract asks of every object of an
// act's input (strict, bounded). And the public link's act takes no field with one possible value: the call fills it.
import assert from 'node:assert/strict';
import test from 'node:test';

const { REPEAT_KEYS, RUN_AT_KEYS, checkRepeat, checkRunAt } = await import('../../src/work/repeat.mjs');
const { loadActs } = await import('../../src/assistant/acts.mjs');
const { callOf, rowById } = await import('../../src/assistant/catalog.mjs');
const { EFFORTS } = await import('../../src/config.mjs');

const rows = loadActs().rows;
const inputOf = (id) => rows.find((r) => r.id === id).input.properties;

// The subset of JSON Schema an act's input may use (the core's list), enough to say yes or no to a value.
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
function fits(s, v) {
  if (s.anyOf && !s.anyOf.some((x) => fits(x, v))) return false;
  if (s.type && ![].concat(s.type).some((t) => t === typeOf(v) || (t === 'number' && typeof v === 'number'))) return false;
  if (s.enum && !s.enum.includes(v)) return false;
  if (typeof v === 'string' && ((s.maxLength !== undefined && v.length > s.maxLength) || (s.pattern && !new RegExp(s.pattern, 'u').test(v)))) return false;
  if (typeof v === 'number' && ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum))) return false;
  if (Array.isArray(v) && ((s.minItems !== undefined && v.length < s.minItems) || (s.maxItems !== undefined && v.length > s.maxItems) || (s.items && !v.every((x) => fits(s.items, x))))) return false;
  if (typeOf(v) === 'object') {
    if ((s.required || []).some((k) => v[k] === undefined)) return false;
    for (const [k, x] of Object.entries(v)) if (s.properties && s.properties[k] ? !fits(s.properties[k], x) : s.additionalProperties === false) return false;
  }
  return true;
}
const takes = (check, v) => {
  try {
    check(v);
    return true;
  } catch (e) {
    assert.equal(e.status, 400, `${JSON.stringify(v)}: ${e.message}`);
    return false;
  }
};

test('both work acts say repeat and runAt alike, strict, with the keys the route takes', () => {
  const add = inputOf('work.items');
  const edit = inputOf('work.items-write');
  assert.deepEqual(add.repeat, edit.repeat);
  assert.deepEqual(add.runAt, edit.runAt);
  for (const s of [add.repeat, add.runAt]) assert.equal(s.additionalProperties, false);
  assert.deepEqual(Object.keys(add.runAt.properties).sort(), [...RUN_AT_KEYS].sort());
  assert.deepEqual(Object.keys(add.repeat.properties).sort(), [...new Set(Object.values(REPEAT_KEYS).flat())].sort());
  assert.deepEqual(add.repeat.properties.kind.enum, Object.keys(REPEAT_KEYS));
  assert.deepEqual(add.runAt.properties.effort.enum.filter((x) => x !== null), EFFORTS);
});

test('the bounds of runAt are the route\'s: the act and checkRunAt say yes to the same values', () => {
  const s = inputOf('work.items').runAt;
  const t = '07:30';
  const samples = [
    null, { time: t }, { time: '00:00' }, { time: '23:59' }, { time: '24:00' }, { time: '7:30' }, { time: '07:60' }, { time: 730 }, {},
    { time: t, computer: null }, { time: t, computer: '0123456789abcdef' }, { time: t, computer: '0123456789ABCDEF' }, { time: t, computer: '' }, { time: t, computer: 'abc' },
    { time: t, provider: '' }, { time: t, provider: null }, { time: t, provider: 'max' }, { time: t, provider: 'a'.repeat(64) }, { time: t, provider: 'a'.repeat(65) }, { time: t, provider: '-x' }, { time: t, provider: 'a b' },
    { time: t, model: 'sonnet' }, { time: t, model: 'claude-sonnet-5-5' }, { time: t, model: 'opus[1m]' }, { time: t, model: 'x'.repeat(120) }, { time: t, model: 'x'.repeat(121) }, { time: t, model: '-m' }, { time: t, model: '' }, { time: t, model: null },
    ...EFFORTS.map((effort) => ({ time: t, effort })), { time: t, effort: null }, { time: t, effort: 'huge' },
    { time: t, minutes: 1 }, { time: t, minutes: 240 }, { time: t, minutes: 0 }, { time: t, minutes: 241 }, { time: t, minutes: 1.5 }, { time: t, minutes: null },
    { time: t, tell: 'news' }, { time: t, tell: 'always' }, { time: t, tell: null }, { time: t, tell: 'never' },
    { time: t, folder: '.' }, { time: t, folder: 'code/web' }, { time: t, folder: 'a/b/c/d' }, { time: t, folder: null }, { time: t, folder: `${'a'.repeat(100)}/${'b'.repeat(99)}` },
    { time: t, folder: 'a/b/c/d/e' }, { time: t, folder: '' }, { time: t, folder: '../x' }, { time: t, folder: 'code/..' }, { time: t, folder: '/abs' }, { time: t, folder: `${'a'.repeat(100)}/${'b'.repeat(100)}` },
    { time: t, mode: 'bypassPermissions' },
  ];
  for (const v of samples) assert.equal(fits(s, v), takes(checkRunAt, v), JSON.stringify(v));
});

test('the bounds of repeat are the route\'s; which key goes with which kind stays the route\'s own check', () => {
  const s = inputOf('work.items').repeat;
  const samples = [
    null, { kind: 'daily' }, { kind: 'weekly', days: [0, 6] }, { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6] }, { kind: 'weekly', days: [] }, { kind: 'weekly', days: [7] },
    { kind: 'weekly', days: [-1] }, { kind: 'monthly', day: 1 }, { kind: 'monthly', day: 31 }, { kind: 'monthly', day: 0 }, { kind: 'monthly', day: 32 },
    { kind: 'every', days: 2 }, { kind: 'every', days: 365 }, { kind: 'every', days: 1 }, { kind: 'every', days: 366 }, { kind: 'yearly' }, {}, { kind: 'daily', at: 1 },
  ];
  for (const v of samples) assert.equal(fits(s, v), takes(checkRepeat, v), JSON.stringify(v));
});

test('a repeat kind that is a name every object has is refused as an unknown kind', () => {
  for (const kind of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.throws(() => checkRepeat({ kind }), { status: 400, message: /a repeat is "daily", "weekly", "monthly" or "every"/ }, kind);
  }
});

test('the public link\'s act takes no field: its call always turns the link off', () => {
  const row = rowById('addon.public-link');
  assert.deepEqual(row.input, { type: 'object', additionalProperties: false, properties: {} });
  assert.deepEqual(callOf(row, {}), { method: 'POST', path: '/api/public-link', query: null, body: { on: false } });
  assert.throws(() => callOf(row, { on: true }), /unknown field "on"/);
});

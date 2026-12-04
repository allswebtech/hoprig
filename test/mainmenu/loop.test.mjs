// The main menu's loop, driven without a terminal: the bytes of the keys go into one stream, the screen comes out of
// another. Scripted keys to the chosen command words; raw mode is put back on every way out; a lone Esc is told from an
// arrow; what follows the choosing Enter is not read; the same once more in the plain form, with whole lines.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { runMenu } from '../../src/mainmenu/index.mjs';
import { parseChoice } from '../../src/menu.mjs';

const F = {
  folder: '~/shop', sessionNamed: false, enter: 'alpha', sessions: 2, last: '2 h ago', dashboard: 'open', service: true,
  autoOn: false, publicOn: false, opencode: true, update: null, all: ['alpha', 'beta', 'gamma'],
  providers: [{ name: 'alpha', label: 'A', state: 'work' }, { name: 'beta', label: 'B', state: 'limit' }, { name: 'gamma', label: 'C', state: 'work' }],
};
const WAIT = 20;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Write `keys` one by one (a lone Esc is followed by a pause longer than the wait), then end the input if asked. */
async function drive(keys, { raw = true, facts = F, end = false } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const modes = [];
  if (raw) input.setRawMode = (on) => modes.push(on);
  let out = '';
  output.on('data', (b) => { out += b; });
  const done = runMenu({ input, output, facts, raw, cols: 80, rows: 40, wait: WAIT, parseChoice });
  let settled = false;
  done.then(() => { settled = true; });
  for (const k of keys) {
    if (settled) break;
    input.write(k);
    await pause(k === '\x1b' ? WAIT * 4 : 2);
  }
  if (end && !settled) input.end();
  const result = await Promise.race([done, pause(2000).then(() => 'still waiting')]);
  return { result, out, modes, listeners: input.listenerCount('data') };
}
/** The command words the keys choose ('' when the menu was left), with raw mode put back and nothing left reading. */
async function words(keys, o = {}) {
  const d = await drive(keys, o);
  assert.notEqual(d.result, 'still waiting', `the menu ended: ${JSON.stringify(keys)}`);
  if (o.raw !== false) assert.deepEqual(d.modes, [true, false], `raw mode on, then put back: ${JSON.stringify(keys)}`);
  assert.equal(d.listeners, 0, 'nothing reads on');
  return d.result ? d.result.argv.join(' ') : '';
}

test('keys to command words: Enter alone, a number, the arrows, 2c, c, r, a name', async () => {
  assert.deepEqual((await drive(['\r'])).result, { argv: ['alpha'], again: false }, 'Enter alone: the default provider');
  assert.equal(await words(['2', '\r']), 'beta');
  assert.equal(await words(['\x1b[B', '\x1b[B', '\r']), 'gamma');
  assert.equal(await words(['2', 'c', '\r']), 'beta -c');
  assert.equal(await words(['c', '\r']), 'alpha -c', 'c alone: the provider Enter takes');
  assert.equal(await words(['r', '\r']), 'alpha --resume');
  assert.equal(await words(['g', 'a', 'm', 'm', 'a', '\r']), 'gamma', 'a whole name');
  assert.equal(await words(['b', 'e', 't', 'a', 'r', '\r']), 'beta --resume');
  assert.equal(await words(['b', 'e', 't', 'a', '\x7f', 'a', '\r']), 'beta', 'Backspace takes a letter back');
  assert.equal(await words(['\x1b[A', '\x1b[A', '\r']), 'update', 'Up goes round to the end');
});

test('the letters and the screens below: d, h, u, a, p 3, p 4, m 8, g with a name and alone', async () => {
  assert.equal(await words(['d', '\r']), 'link --open');
  assert.equal(await words(['h', '\r']), 'doctor');
  assert.equal(await words(['u', '\r']), 'update');
  assert.deepEqual((await drive(['a', '\r'])).result, { argv: ['add'], again: true }, 'a: add a provider, then the menu again');
  assert.equal(await words(['p', '\r', '3', '\r']), 'auto on');
  assert.equal(await words(['p', '\r', '4', '\r', '2', '\r']), 'rm beta');
  assert.equal(await words(['m', '\r', '8', '\r']), 'help');
  assert.equal(await words(['m', '\r', '\x1b[B', '\r']), 'opencode', 'the mark starts on 1 below');
  assert.equal(await words(['g', '\r', 's', 'h', 'o', 'p', '\r']), 'get shop');
  assert.equal(await words(['g', '\r', '\r']), 'get --list', 'Enter alone lists the projects');
  const odd = await drive(['g', '\r', 'a', ' ', 'b', '\r', '\x03']);
  assert.match(odd.out, /"a b" is not a name, owner\/name or git address\./);
});

test('leaving and going back: Esc below comes back, Esc at the top leaves, q, Ctrl+C, Ctrl+D, the input ending', async () => {
  assert.equal(await words(['p', '\r', '\x1b', 'h', '\r']), 'doctor', 'Esc on Providers comes back to the top');
  assert.equal(await words(['m', '\r', 'q', '\r', 'h', '\r']), 'doctor', 'q, Enter below goes back');
  assert.equal(await words(['\x1b']), '', 'Esc at the top leaves');
  assert.equal(await words(['q', '\r']), '');
  assert.equal(await words(['\x03']), '');
  assert.equal(await words(['\x04']), '');
  assert.equal(await words([], { end: true }), '');
  // An arrow is never taken for Esc, also when its bytes come one by one within the wait.
  const slow = await drive(['\x1b[', 'B', '\r']);
  assert.deepEqual(slow.result.argv, ['beta']);
});

test('text that names nothing says so and the menu stays; the bytes after the choosing Enter are not read', async () => {
  const d = await drive(['x', 'y', '\r', '2', '\r', 'h', '\r']);
  assert.match(d.out, /"xy" is not on the list\./);
  assert.deepEqual(d.result.argv, ['beta']);
  // All in one write: the Enter chooses, what came after it is dropped, never handed on.
  const input = new PassThrough();
  const output = new PassThrough();
  input.setRawMode = () => {};
  const r = runMenu({ input, output, facts: F, raw: true, cols: 80, rows: 40, wait: WAIT, parseChoice });
  input.write('3\rhello\r');
  assert.deepEqual((await r).argv, ['gamma']);
  assert.equal(input.listenerCount('data'), 0);
  assert.equal(input.read(), null, 'nothing is pushed back into the input');
  // Nothing to start: Enter says what to do.
  const none = await drive(['\r', 'q', '\r'], { facts: { ...F, providers: [], enter: null, all: [] } });
  assert.match(none.out, /There is nothing to start on yet: type a to add a provider, or q to quit\./);
  assert.equal(none.result, null, 'q leaves');
});

test('the screen is drawn again in place: cursor up by the lines drawn, cleared below, never the alternate screen', async () => {
  const d = await drive(['\x1b[B', '\x03']);
  assert.match(d.out, /\x1b\[\d+A\r\x1b\[J/, 'up and clear');
  assert.doesNotMatch(d.out, /\x1b\[\?1049h|\x1b\[2J/, 'no alternate screen, no cleared screen');
});

test('the plain form: the same choices with whole lines, no raw mode', async () => {
  const plain = (lines) => words(lines.map((l) => `${l}\n`), { raw: false, end: true });
  assert.equal(await plain(['']), 'alpha', 'an empty line: Enter');
  assert.equal(await plain(['2']), 'beta');
  assert.equal(await plain(['2c']), 'beta -c');
  assert.equal(await plain(['c']), 'alpha -c');
  assert.equal(await plain(['r']), 'alpha --resume');
  assert.equal(await plain(['beta']), 'beta');
  assert.equal(await plain(['d']), 'link --open');
  assert.equal(await plain(['h']), 'doctor');
  assert.equal(await plain(['p', '3']), 'auto on');
  assert.equal(await plain(['m', '8']), 'help');
  assert.equal(await plain(['g', 'shop']), 'get shop');
  assert.equal(await plain(['g', '']), 'get --list');
  assert.equal(await plain(['p', 'q', 'h']), 'doctor', 'q below goes back');
  assert.equal(await plain(['q']), '');
  const d = await drive(['nothing\n', 'q\n'], { raw: false, end: true });
  assert.match(d.out, /"nothing" is not on the list\./);
  assert.match(d.out, /Type a number or a letter, then Enter\. q leaves\./);
  assert.doesNotMatch(d.out, /\x1b/, 'no escape code in the plain form');
  assert.deepEqual(d.modes, []);
});

test('a flag first: the session block only, and a session already named is said once', async () => {
  const asked = { ...F, flags: ['--resume'], sessionNamed: true };
  assert.equal(await words(['\r'], { facts: asked }), 'alpha --resume');
  const d = await drive(['2', 'c', '\r'], { facts: asked });
  assert.deepEqual(d.result.argv, ['beta', '--resume']);
  assert.equal(d.result.say, 'The session is already chosen by the flags you passed.');
  const none = await drive(['2', 'c', '\r'], { facts: { ...F, sessions: 0, last: null } });
  assert.deepEqual([none.result.argv, none.result.say], [['beta'], 'There is no earlier session in this folder; starting a new one.']);
});

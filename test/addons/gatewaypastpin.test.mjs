// `hoprig addons update <id> --version <x>` (DESIGN-doctor-update section 7, mechanism 4): the owner's version instead
// of the one this Hoprig was tested with goes the same way as every update, after one question in a terminal; without a
// terminal it is refused unless --yes is given. Nothing is installed here: the add-on is a stand-in that notes what
// it was asked.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gatewaypastpin');
test.after(() => box.cleanup());
const { pastPin, versionAsked, main } = await import('../../src/addons/cli.mjs');

const addon = { id: 'trouteai', title: 'TRouteAI', ownCopy: true, pin: '1.1.12' };

test('--version and --yes are read; anything else is refused with the usage', () => {
  assert.deepEqual(versionAsked([]), { version: null, yes: false });
  assert.deepEqual(versionAsked(['--version', '1.1.13']), { version: '1.1.13', yes: false });
  assert.deepEqual(versionAsked(['--version=1.2.0-rc.1', '--yes']), { version: '1.2.0-rc.1', yes: true });
  assert.match(versionAsked(['--version', 'latest']).error, /^--version takes a version like 1\.2\.0, not "latest"$/);
  assert.match(versionAsked(['--version']).error, /not ""/);
  assert.match(versionAsked(['--now']).error, /^Unknown word for addons update: "--now"/);
});

test('past the pin: asked once in a terminal; yes goes on, anything else changes nothing', async () => {
  const asked = [];
  const q = (answer) => async (text) => (asked.push(text), answer);
  assert.equal(await pastPin(addon, '1.1.13', { tty: true, question: q('y') }), true);
  assert.equal(asked.length, 1);
  assert.equal(asked[0], 'Install TRouteAI 1.1.13 instead of 1.1.12, the version this Hoprig was tested with? Its database is kept for the way back. [y/N] ');
  assert.equal(await pastPin(addon, '1.1.13', { tty: true, question: q('') }), 'Not done: nothing was changed.');
  assert.equal(await pastPin(addon, '1.1.10', { tty: true, question: q('n') }), 'Not done: nothing was changed.', 'a version below it asks too');
});

test('without a terminal it is refused unless --yes was given; the pin itself needs no question', async () => {
  const never = async () => assert.fail('no question without a terminal');
  assert.match(await pastPin(addon, '1.1.13', { tty: false, question: never }), /^Not done: you asked for TRouteAI 1\.1\.13 instead of 1\.1\.12, the version this Hoprig was tested with\. Run it in a terminal to answer the question, or add --yes\.$/);
  assert.equal(await pastPin(addon, '1.1.13', { tty: false, yes: true, question: never }), true);
  assert.equal(await pastPin(addon, '1.1.12', { tty: false, question: never }), true);
  assert.match(await pastPin({ id: 'x', title: 'X' }, '1.0.0', { tty: false }), /has no copy in Hoprig's own folder/);
});

test('the command: past the pin from a script is refused with exit 1 and runs no update', async () => {
  const errs = [];
  const err = console.error;
  console.error = (t) => errs.push(String(t));
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
  try {
    assert.equal(await main('addons', ['update', 'trouteai', '--version', '1.1.9']), 1, 'an older version than the pin asks too');
    assert.match(errs.join('\n'), /Run it in a terminal to answer the question, or add --yes\./);
    assert.equal(await main('addons', ['update', 'trouteai', '--version', 'x']), 2);
  } finally {
    console.error = err;
  }
});

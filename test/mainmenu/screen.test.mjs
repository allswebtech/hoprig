// The main menu of `hoprig` alone, as lines: the screens of the design from made-up facts, at 80 and at 40 columns,
// never a line longer than the width less one, the same words with and without colour, and a row left out exactly
// when its rule says so.
import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../../src/mainmenu/draw.mjs';
import { screenOf } from '../../src/mainmenu/entries.mjs';

const F = {
  folder: '~/Workspace/projects/shop', sessionNamed: false, enter: 'alpha', sessions: 2, last: '2 h ago', dashboard: 'open', service: true,
  autoOn: false, publicOn: false, opencode: true, update: null, all: ['alpha', 'beta', 'gamma'],
  providers: [{ name: 'alpha', label: 'Claude Max', state: 'work' }, { name: 'beta', label: 'Claude Pro', state: 'limit', back: '5:10 pm' }, { name: 'gamma', label: 'API via gateway', state: 'work' }],
};
const PHONE = { ...F, dashboard: 'service', providers: [F.providers[0], { name: 'beta', label: 'Claude Pro', state: 'signin' }, F.providers[2]] };
const lines = (f, screen, cols, o = {}) => draw(f, { screen, mark: 0 }, { cols, rows: 30, ...o });
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

test('the top screen at 80 columns, a usual day', () => {
  assert.deepEqual(lines(F, 'top', 80), [
    'Hoprig · ~/Workspace/projects/shop',
    '',
    'New session in this folder',
    '> 1  alpha  Claude Max       can work',
    '  2  beta   Claude Pro       at a limit, back 5:10 pm',
    '  3  gamma  API via gateway  can work',
    '  c  Continue the last one (2 h ago)',
    '  r  Choose an earlier session',
    '',
    '  d  Open the dashboard',
    '  p  Providers: add, limits, Auto mode',
    '  g  Get a project',
    '  h  Health check',
    '  u  Update Hoprig',
    '  m  More',
    '',
    'Arrows or a key choose. Enter does it. Esc leaves.',
    '> ',
  ]);
});

test('the top screen at 40 columns, with a sign-in and a stopped dashboard: no label, no empty line', () => {
  assert.deepEqual(lines(PHONE, 'top', 40), [
    'Hoprig · ~/Workspace/projects/shop',
    'New session in this folder',
    '> 1  alpha  can work',
    '  2  beta   needs a sign-in',
    '  3  gamma  can work',
    '  c  Continue the last one (2 h ago)',
    '  r  Choose an earlier session',
    '  d  Start the dashboard',
    '  p  Providers: add, limits, Auto mode',
    '  g  Get a project',
    '  h  Health check',
    '  u  Update Hoprig',
    '  m  More',
    '! beta needs a sign-in: see Providers.',
    '! The dashboard is not running.',
    'Arrows or a key choose. Enter does it.',
    'Esc leaves.',
    '> ',
  ]);
});

test('Providers and More, one level down, at 40 columns', () => {
  assert.deepEqual(lines(PHONE, 'providers', 40), [
    'Providers',
    '> 1  Add a provider',
    '  2  Usage and limits',
    '  3  Auto mode: turn on (it is off)',
    '  4  Remove a provider',
    'beta needs a sign-in. On the dashboard:',
    'Providers, Sign in.',
    'Arrows or a key choose. Enter does it.',
    'Esc goes back.',
    '> ',
  ]);
  assert.deepEqual(lines(F, 'more', 40), [
    'More',
    '> 1  Code in a chat, in the browser',
    '  2  Start OpenCode here',
    '  3  Your tasks today',
    '  4  Bring your projects up to date',
    '  5  Restart the dashboard',
    '  6  Public link: turn on (it is off)',
    '  7  Set up this computer',
    '  8  Every command',
    'Arrows or a key choose. Enter does it.',
    'Esc goes back.',
    '> ',
  ]);
  assert.deepEqual(lines(F, 'get', 40), ['Get a project', 'Its name, owner/name or a git address.', 'Enter alone lists your projects.', 'Project: ']);
  // At 80 columns the lower screens have an empty line after the title and before the hint.
  assert.deepEqual(lines(F, 'providers', 80).slice(0, 3), ['Providers', '', '> 1  Add a provider']);
});

test('no line is longer than the width less one, at 40, 60, 80 and 120 columns, also with a long folder and long names', () => {
  const long = {
    ...PHONE, folder: `~/${'very-long-folder-name/'.repeat(8)}shop`, update: '0.5.1', last: '12 days ago',
    providers: [{ name: 'a-very-long-provider-name-of-32c', label: 'A label that is much too long for one narrow line', state: 'limit', back: 'Nov 18, 9:00 am', about: true }, ...PHONE.providers],
  };
  for (const f of [F, PHONE, long]) {
    for (const s of ['top', 'providers', 'more', 'get', 'remove']) {
      for (const cols of [40, 60, 80, 120]) {
        for (const l of draw(f, { screen: s, mark: 1, typed: 'x'.repeat(100), message: '"x" is not on the list.' }, { cols, rows: 50 })) {
          assert.ok(l.length <= cols - 1, `${s} at ${cols}: ${l.length}: ${l}`);
        }
      }
    }
  }
  assert.match(draw(long, { screen: 'top' }, { cols: 40 })[0], /^Hoprig · …/, 'a long folder is cut from the left');
});

test('the same words with and without colour, and with colour only bold and dim', () => {
  for (const s of ['top', 'providers', 'more']) {
    const plain = lines(PHONE, s, 80);
    const color = lines(PHONE, s, 80, { color: true });
    assert.deepEqual(color.map(strip), plain, s);
    assert.ok(color.join('\n').includes('\x1b[1m'), `${s}: the mark is bold`);
    assert.doesNotMatch(color.join(''), /\x1b\[(?![012]m)[0-9;]*m/, `${s}: no colour but bold and dim`);
  }
  assert.ok(lines(F, 'top', 80).every((l) => !l.includes('\x1b')), 'no escape code without colour');
});

test('a row is there exactly when its rule says so', () => {
  const keys = (f, s = 'top') => screenOf(f, s).items.map((i) => i.key).join(' ');
  assert.equal(keys(F), '1 2 3 c r d p g h u m');
  assert.equal(keys({ ...F, sessions: 1 }), '1 2 3 c d p g h u m', 'one session: no r');
  assert.equal(keys({ ...F, sessions: 0, last: null }), '1 2 3 d p g h u m', 'no session: no c, no r');
  assert.equal(keys({ ...F, providers: [], enter: null, all: [] }), 'd p g h u m', 'no provider at all');
  assert.ok(lines({ ...F, providers: [], enter: null }, 'top', 80).includes('No provider here serves Claude Code yet. Add one with a.'));
  assert.equal(keys(F, 'more'), '1 2 3 4 5 6 7 8');
  assert.deepEqual(screenOf({ ...F, opencode: false, service: false }, 'more').items.map((i) => i.text),
    ['Code in a chat, in the browser', 'Your tasks today', 'Bring your projects up to date', 'Public link: turn on (it is off)', 'Set up this computer', 'Every command'],
    'OpenCode not offered and no service: no rows for them');
  assert.equal(keys({ ...F, all: [] }, 'providers'), '1 2 3', 'nothing to remove');
  // The d entry, by the dashboard's state; the notes, at most one per kind.
  const d = (f) => screenOf(f).items.find((i) => i.key === 'd').text;
  assert.deepEqual(['open', 'phone', 'service', 'terminal'].map((k) => d({ ...F, dashboard: k })),
    ['Open the dashboard', 'Open the dashboard (a link for your phone)', 'Start the dashboard', 'Start the dashboard in this terminal']);
  assert.deepEqual(screenOf(F).notes, [], 'a usual day: no ! line');
  assert.deepEqual(screenOf({ ...PHONE, update: '0.5.1' }).notes, ['! beta needs a sign-in: see Providers.', '! The dashboard is not running.', '! Hoprig 0.5.1 is ready.']);
  assert.equal(screenOf({ ...F, update: '0.5.1' }).items.find((i) => i.key === 'u').text, 'Update Hoprig to 0.5.1');
  // A flag first: only the New session block, under its own title; c and r not when the flag names the session.
  const asked = { ...F, flags: ['-c'], sessionNamed: true };
  assert.equal(keys(asked), '1 2 3 a');
  assert.equal(lines(asked, 'top', 80)[2], 'Start as asked, on:');
  assert.equal(keys({ ...F, flags: ['--model', 'x'] }), '1 2 3 c r a');
  // The states in the Providers page's words; auto first with its order.
  const states = (p) => draw({ ...F, providers: [p] }, { screen: 'top' }, { cols: 80 })[3];
  assert.match(states({ name: 'beta', label: 'x', state: 'limit', back: '5:10 pm', about: true }), /at a limit, back about 5:10 pm$/);
  assert.match(states({ name: 'aa', label: 'x', state: 'cannot' }), /cannot be used$/);
  assert.match(states({ name: 'auto', label: 'alpha → gamma', state: 'auto' }), /auto {2}alpha → gamma {2}moves on at a limit$/);
});

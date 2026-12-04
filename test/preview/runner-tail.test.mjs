// The last lines a stopped preview keeps (src/preview/runner.mjs keptTail): what the sheet shows and Ask the chat to fix
// it puts into the box. The terminal's own prompt is no line of the program, and the home folder is written as ~ (PREVIEW-3).
import assert from 'node:assert/strict';
import test from 'node:test';
import { keptTail } from '../../src/preview/runner.mjs';
import { homeAsTilde } from '../../src/preview/emuapp.mjs';

test('PREVIEW-3: the kept tail drops the shell prompt line and writes the home folder as ~', () => {
  const home = '/home/someone';
  const raw = [
    '> dev',
    '> node server.js',
    '/home/someone/W/broken/server.js:1',
    'Error: Cannot find module ./config.json',
    '    at Object.<anonymous> (/home/someone/W/broken/server.js:1:32)',
    'someone@box-1:/home/someone/W/broken$',
  ];
  assert.deepEqual(keptTail(raw, home), [
    '> dev',
    '> node server.js',
    '~/W/broken/server.js:1',
    'Error: Cannot find module ./config.json',
    '    at Object.<anonymous> (~/W/broken/server.js:1:32)',
  ]);
  assert.deepEqual(keptTail(['user@host:~$ ', 'root@h:/srv# '], home), [], 'a prompt with blanks after it is a prompt too');
  assert.deepEqual(keptTail(['/home/someoneelse/x'], home), ['/home/someoneelse/x'], 'only the whole folder name');
  assert.deepEqual(keptTail(['a line of the program ending in $'], home), ['a line of the program ending in $'], 'a line without user@host: stays');
  assert.equal(homeAsTilde('/home/someone/x', home), '~/x', 'the emulator keeps its own way of writing it');
});

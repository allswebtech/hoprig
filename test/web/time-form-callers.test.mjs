// A9: every page writes a clock time or a date through the one helper (web/timeform.js, taken through lib.js), so
// a time reads "14:02" and a date "Fri 18 Dec" everywhere. No file under web/ formats one by hand; the few real
// exceptions are listed below, each with its reason, and each must still be there (a mended one leaves the list).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const web = join(root, 'web');

const BY_HAND = [
  /\.toLocaleTimeString\(/,
  /\.toLocaleDateString\(/,
  /\.toTimeString\(/,
  /\bget(?:UTC)?(?:Hours|Minutes)\(\)/,
  /\bIntl\.DateTimeFormat\b/,
  /new Date\([^)]*\)\.toLocaleString\(/,
  /\b(?:dateStyle|timeStyle)\s*:/,
  /\[\s*'Jan',\s*'Feb'/,
  /\[\s*'Sun',\s*'Mon'/,
];

// file, a piece of the line, why it may not take the helper.
const CHAT = 'the chat keeps its design (owner\'s word, 16 Dec)';
const ALLOWED = [
  ['web/lib.js', 'export const chatFullTime', `${CHAT}: its time tips`],
  ['web/lib.js', "toLocaleDateString([], { day: 'numeric', month: 'short'", `${CHAT}: its older dates (ago with dates)`],
  ['web/lib.js', "toLocaleDateString([], { day: 'numeric', month: 'long'", `${CHAT}: its day line (dayWords)`],
  ['web/lib.js', "toLocaleDateString([], { weekday: 'short' })", `${CHAT}: until, clockAt and the reset line are the chat's too`],
  ['web/lib.js', "String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes())", `${CHAT}: until and the reset line are the chat's too`],
  ['web/chat/deletes.js', "toLocaleDateString('en-GB'", `${CHAT}: the trash's day`],
  ['web/chat/previewwords.js', 'getHours', `${CHAT}: the preview's build line`],
  ['web/timeform.js', 'getHours', 'the helper itself'],
  ['web/timeform.js', "['Sun', 'Mon'", 'the helper itself'],
  ['web/timeform.js', "['Jan', 'Feb'", 'the helper itself'],
  ['web/login.js', 'toLocaleTimeString', 'the sign-in page loads only what the server gives before sign-in, not lib.js; the same 24-hour form'],
  ['web/automation.js', 'new Intl.DateTimeFormat', 'the next run in the computer\'s own time zone, which the helper does not take; the same form'],
  ['web/automation.js', 'toLocaleDateString', 'the next run\'s day in the computer\'s own time zone; the form of dateOf'],
  ['web/byitself.js', 'new Intl.DateTimeFormat', 'a time in the computer\'s own time zone; the form of timeOf and dateOf'],
  ['web/desk/desk.js', "['Sun', 'Mon'", 'Desk\'s page is its own origin and loads only /desk.js: a copy of the helper, held equal in test/desk/pages-contract.test.mjs'],
  ['web/desk/desk.js', "['Jan', 'Feb'", 'the same copy of the helper in Desk\'s page'],
  ['web/desk/desk.js', 'two(d.getHours())', 'the same copy of the helper in Desk\'s page'],
  ['web/desk/desk.js', 'new Intl.DateTimeFormat().resolvedOptions().timeZone', 'the browser\'s time zone as the default of Desk\'s opening hours, not a time shown'],
  ['web/ship.js', "toLocaleDateString('en-GB', { weekday: 'long' })", 'the day\'s name as the default name of a put-together, not a date shown'],
];

function files(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'vendor' || e.name === 'node_modules' || e.name === 'no-ai') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else if (/\.(?:js|mjs|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('no file under web/ formats a clock time or a date by hand', () => {
  const used = new Set();
  const found = [];
  for (const file of files(web)) {
    const rel = relative(root, file).split('\\').join('/');
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (!BY_HAND.some((re) => re.test(line))) return;
      const ok = ALLOWED.findIndex(([f, has]) => f === rel && line.includes(has));
      if (ok >= 0) used.add(ok);
      else found.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
    });
  }
  assert.deepEqual(found, [], 'write it with timeOf, dateOf, timeAndDate or fullTime from lib.js');
  const stale = ALLOWED.filter((_, i) => !used.has(i)).map(([f, has]) => `${f}: ${has}`);
  assert.deepEqual(stale, [], 'an exception that is no longer there leaves the list');
});

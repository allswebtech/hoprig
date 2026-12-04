// The Preview button and sheet of a chat (web/chat/preview.js, previewwords.js, preview.css): the words, the rules a
// finger needs, and that the head carries the button.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { POLL_MS, addressAction, buttonTitle, checkingWords, failedMessage, joinWords, pictureWords, splitWords, stateWords } from '../../web/chat/previewwords.js';

const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('typed start words are split at spaces, a quoted part stays one word, and they join back', () => {
  assert.deepEqual(splitWords('npm run dev -- --port {port}'), ['npm', 'run', 'dev', '--', '--port', '{port}']);
  assert.deepEqual(splitWords('node "my site.mjs"'), ['node', 'my site.mjs']);
  assert.deepEqual(splitWords('   '), []);
  assert.equal(joinWords(['node', 'my site.mjs']), 'node "my site.mjs"');
  assert.deepEqual(splitWords(joinWords(['a', 'b c', 'd'])), ['a', 'b c', 'd']);
});

test('the status words of each state are plain', () => {
  assert.deepEqual(stateWords({ state: 'starting' }), { head: 'Starting…', tone: 'busy', line: 'First start can take a minute.' });
  // PREVIEW-10: a website that starts says the seconds so far (the state's own count)
  assert.deepEqual(stateWords({ state: 'starting', seconds: 18 }), { head: 'Starting…', tone: 'busy', line: '18 s so far. First start can take a minute.' });
  assert.equal(stateWords({ state: 'starting', seconds: 0 }).line, 'First start can take a minute.');
  assert.equal(stateWords({ state: 'running', address: 'http://x/' }).head, 'Ready');
  assert.equal(stateWords({ state: 'running', address: 'http://x/' }).line, '');
  assert.match(stateWords({ state: 'running', address: null }).line, /not on the computer that runs the site.*You can still Check it\.$/);
  assert.deepEqual(stateWords({ state: 'failed', reason: 'It stopped: exit code 1.' }), { head: 'It did not start', tone: 'bad', line: 'It stopped: exit code 1.' });
  assert.equal(stateWords({ state: 'stopped' }).head, 'Stopped');
  assert.equal(stateWords({ state: 'none' }).head, 'Not running');
});

test('a Flutter app while it builds: what it waits for and about how long here; past that Still building with the seconds; no Open', () => {
  const f = (seconds, about) => stateWords({ state: 'starting', appKind: 'flutter', seconds, about });
  assert.deepEqual(f(3, 39), { head: 'Starting…', tone: 'busy', line: 'Building the app: about 39 s on this computer.' });
  assert.deepEqual(f(58, 39), { head: 'Starting…', tone: 'busy', line: 'Building the app: about 39 s on this computer.' });
  assert.deepEqual(f(60, 39), { head: 'Still building…', tone: 'busy', line: 'Building the app: 1 min so far.' });
  assert.deepEqual(f(5, null), { head: 'Starting…', tone: 'busy', line: 'Building the app. The first start can take a minute.' });
  assert.deepEqual(f(75, null), { head: 'Still building…', tone: 'busy', line: 'Building the app: 1 min 15 s so far.' });
  assert.deepEqual(f(130, 100), { head: 'Starting…', tone: 'busy', line: 'Building the app: about 1 min 40 s on this computer.' });
  // never Ready while it builds, and the sheet offers no Open then (only Stop)
  const sheet = read('chat/preview.js');
  const starting = sheet.slice(sheet.indexOf("} else if (s.state === 'starting') {"), sheet.indexOf("} else if (s.state === 'failed') {"));
  assert.ok(starting.length > 0 && !/Open|s\.open/.test(starting), 'no Open while it starts');
});

test('Ask the chat to fix it puts the command, the reason and the last lines into the box', () => {
  const t = failedMessage({ command: ['npm', 'run', 'dev'], reason: 'It stopped: exit code 1.', tail: ['one', 'two'] });
  assert.equal(t, 'The preview of this project did not start with: npm run dev.\nIt stopped: exit code 1.\nLast lines of its output:\none\ntwo\nPlease find out why and fix it.');
  assert.ok(!failedMessage({ reason: 'x', tail: [] }).includes('Last lines'));
});

test('small words: the button, the wait, a picture', () => {
  assert.equal(buttonTitle({ state: 'running' }), 'Preview: running');
  assert.equal(buttonTitle(null), 'Preview');
  assert.equal(checkingWords(false), 'Checking… phone, tablet, wide (up to a minute)', 'never measured: no made-up number');
  // To the nearest 5 above, never below the time it took: 17.5 s is "about 20", not "about 15".
  assert.equal(checkingWords(false, 61.6), 'Checking… phone, tablet, wide (about 65 seconds here last time)');
  assert.equal(checkingWords(false, 6.9), 'Checking… phone, tablet, wide (about 10 seconds here last time)');
  assert.equal(checkingWords(false, 17.5), 'Checking… phone, tablet, wide (about 20 seconds here last time)');
  assert.equal(checkingWords(false, 15), 'Checking… phone, tablet, wide (about 15 seconds here last time)');
  assert.equal(checkingWords(false, 2), 'Checking… phone, tablet, wide (about 5 seconds here last time)');
  assert.equal(checkingWords(false, 150), 'Checking… phone, tablet, wide (about 3 minutes here last time)');
  assert.equal(checkingWords(true), 'Waiting for the other check…');
  assert.equal(pictureWords({ size: 'phone', theme: 'dark' }), 'Phone · dark');
  assert.equal(pictureWords({ size: 'wide', theme: 'light' }), 'Wide · light');
});

test('a finger: the bar button and the sheet\'s presses are 44 px, and the head holds the button', () => {
  const css = read('chat/preview.css');
  assert.match(css, /@media \(pointer: coarse\) \{ \.chat-pvbtn \{ min-width: 44px; min-height: 44px; \} \}/);
  assert.match(css, /\.pv-actions \.btn \{[^}]*min-height: 44px/);
  assert.match(css, /\.pv-addr \.btn \{[^}]*min-height: 44px/);
  assert.match(css, /\.pv-cmd \{[^}]*min-height: 44px/);
  assert.match(read('index.html'), /href="chat\/preview\.css"/);
  const head = read('chat/header.js');
  assert.match(head, /import \{ createPreview \} from '\.\/preview\.js'/);
  assert.match(head, /tbtns,\n\s+preview && preview\.el,\n\s+moreBtn\)/);
  assert.match(read('chat/page.js'), /preview: \{ id, put: \(t\) => composer\.putBack\(t\), pane: pvPane \}/);
});

test('the sheet never sends anything by itself: Ask the chat to fix it uses putBack, and no word of it says model or tokens', () => {
  const src = read('chat/preview.js');
  assert.doesNotMatch(src, /\/api\/chats\/[^']*\/(send|message)/);
  assert.match(src, /o\.put\(text\)/);
});

test('the sheet shows the project\'s own start words and sends his yes for exactly those to the command route', () => {
  const js = read('chat/preview.js');
  assert.match(js, /s\.ask && s\.ask\.kind === 'confirm'/);
  assert.match(js, /api\('\/api\/preview\/command', \{ dir: a\.dir, seen: a\.seen \}\)/);
  assert.match(js, /'Allow and start'/);
});

test('the address: Open goes to the link the server gives, one press says what is missing, a wait is told', () => {
  assert.equal(stateWords({ state: 'running', address: 'https://x.example.com/', open: '/preview/go/ab' }).line, '');
  const need = { kind: 'setup-domain', words: 'Previews on example.com are not set up yet.', press: 'Set up previews on example.com' };
  assert.deepEqual(stateWords({ state: 'running', address: null, need }), { head: 'Ready', tone: 'ok', line: need.words });
  assert.deepEqual(stateWords({ state: 'running', address: null, making: true }), { head: 'Getting the address…', tone: 'busy', line: '' });
  assert.equal(addressAction('setup-domain'), 'setup-domain');
  assert.equal(addressAction('domain-failed'), 'setup-domain');
  assert.equal(addressAction('random'), 'random');
  assert.equal(addressAction('random-failed'), 'random');
  assert.equal(addressAction('install-tunnel'), 'install-tunnel');
  assert.equal(addressAction('local-failed'), 'local');
  const js = read('chat/preview.js');
  assert.match(js, /href: s\.open/);
  assert.match(js, /api\('\/api\/preview\/address', \{ chat: o\.id, action: addressAction\(s\.need\.kind\) \}\)/);
  assert.match(js, /s\.need\.press/);
  assert.match(js, /s\.note/);
  assert.doesNotMatch(js, /href: s\.address/);
});

test('the close button of every sheet is 44 px', () => {
  assert.match(read('style.css'), /\.sheet-head \.btn\.icon \{[^}]*width: 44px;[^}]*min-height: 44px/);
});

test('the sheet looks again fast while the site starts or the address is made, so Open appears at once', () => {
  assert.ok(POLL_MS <= 400);
  assert.match(read('chat/preview.js'), /\}, POLL_MS\);/);
});

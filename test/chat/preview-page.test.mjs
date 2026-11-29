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
  assert.equal(stateWords({ state: 'running', address: 'http://x/' }).head, 'Ready');
  assert.equal(stateWords({ state: 'running', address: 'http://x/' }).line, '');
  assert.match(stateWords({ state: 'running', address: null }).line, /not on the computer that runs the site.*You can still Check it\.$/);
  assert.deepEqual(stateWords({ state: 'failed', reason: 'It stopped: exit code 1.' }), { head: 'It did not start', tone: 'bad', line: 'It stopped: exit code 1.' });
  assert.equal(stateWords({ state: 'stopped' }).head, 'Stopped');
  assert.equal(stateWords({ state: 'none' }).head, 'Not running');
});

test('Ask the chat to fix it puts the command, the reason and the last lines into the box', () => {
  const t = failedMessage({ command: ['npm', 'run', 'dev'], reason: 'It stopped: exit code 1.', tail: ['one', 'two'] });
  assert.equal(t, 'The preview of this project did not start with: npm run dev.\nIt stopped: exit code 1.\nLast lines of its output:\none\ntwo\nPlease find out why and fix it.');
  assert.ok(!failedMessage({ reason: 'x', tail: [] }).includes('Last lines'));
});

test('small words: the button, the wait, a picture', () => {
  assert.equal(buttonTitle({ state: 'running' }), 'Preview: running');
  assert.equal(buttonTitle(null), 'Preview');
  assert.equal(checkingWords(false), 'Checking… phone, tablet, wide (about 30 seconds)');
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
  assert.match(read('chat/page.js'), /preview: \{ id, put: \(t\) => composer\.putBack\(t\) \}/);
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

// The README's list of a session's states (M4): a chat whose provider refused the sign-in reads Sign-in refused in the
// line above its box (web/chat/words.js chatState, web/chat/stateline.js); Home's list says its own word (web/lib.js stateOf), so the README does
// not claim that word is the same on Home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\n\s*/g, ' ');

test('M4: the README names Sign-in refused for a chat, and only for the line above its box', async () => {
  assert.match(readme, /In the line above a chat's box a provider that refused the sign-in reads \*\*Sign-in refused\*\*/);
  assert.doesNotMatch(readme, /own title line/, 'the title says only the folder and the provider');
  assert.doesNotMatch(readme, /\*\*Sign-in refused\*\*[^.]*the same on Home/, 'not claimed for Home');
  assert.doesNotMatch(readme, /or \*\*Limit reached\*\*, the same on Home, in the list and in notifications\. Home groups/, 'the old sentence, which left the word out');
  const { chatState } = await import('../web/chat/words.js');
  assert.equal(chatState({ status: 'waiting', lastEnd: 'limit', hasMessage: true, limit: { error: 'auth' } }).text, 'Sign-in refused');
  const { statusOf } = await import('../web/chat/stateline.js');
  assert.equal(statusOf({ status: 'waiting', lastEnd: 'limit', hasMessage: true, limit: { error: 'auth' } }).word, 'Sign-in refused', 'the line above the box says it');
});

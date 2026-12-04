// CHATS-29 and CHATS-30: a call Claude Code refused before it ran (Don't ask mode, a deny rule) or whose OK was never
// answered (the dashboard restarted while its card waited) is never said in the past ("Ran … failed"): its line says
// Not run and why, and the instruction Claude Code wrote for the model is left out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const { toolCard } = await import('../../web/chat/tools.js');
const W = await import('../../web/chat/words.js');

const MODEL_NOTE = 'IMPORTANT: You *may* attempt to accomplish this action using other tools that might naturally be used to accomplish this goal, e.g. using head instead of cat. If you believe this capability is essential to complete the user\'s request, STOP and explain to the user what you were trying to do and why you need this permission. Let the user decide how to proceed.';
const DONT_ASK = `Permission to use Bash has been denied because Claude Code is running in don't ask mode. ${MODEL_NOTE}`;
const ENDED = 'Tool permission request failed: AbortError: Tool permission stream closed before response received';
const card = (name, toolKind, input, result) => {
  const el = toolCard({ id: 't', name, toolKind, input }, { cwd: '/p' });
  el.result(result);
  return el;
};
const head = (el) => texts(el.children[0]).join(' ').replace(/\s+/g, ' ').trim();
const all = (el) => texts(el).join(' ').replace(/\s+/g, ' ');

test('CHATS-29: a command Don\'t ask mode refused says Not run and why, without the words meant for the model', () => {
  const el = card('Bash', 'shell', { command: 'touch asked-37.txt && echo made', description: 'Make a small file' }, { ok: false, text: DONT_ASK });
  assert.match(head(el), /^Not run touch asked-37\.txt && echo made refused by Don't ask mode/);
  assert.doesNotMatch(all(el), /\bRan\b|failed|IMPORTANT|STOP and explain/);
  assert.match(all(el), /Don't ask mode refuses what your settings do not already allow\. Choose Manual to be asked instead\./);
  assert.ok(el.classList.contains('chat-is-stopped'), 'drawn as not run, not as an error');
  assert.ok(!el.classList.contains('chat-is-err'));
  // An edit it refused wrote nothing: no diff, no counts.
  const w = card('Write', 'edit', { file_path: '/p/x.txt', content: 'a\nb\n' }, { ok: false, text: DONT_ASK.replace('Bash', 'Write') });
  assert.match(head(w), /^Not written x\.txt refused by Don't ask mode/);
  assert.doesNotMatch(all(w), /\+2/);
});

test('CHATS-29: a deny rule of the settings: Not run, refused by your settings, with the rule Claude Code named', () => {
  const el = card('Bash', 'shell', { command: 'rm -rf build' }, { ok: false, text: `Permission to use Bash with command rm -rf build has been denied by your rule Bash(rm *). ${MODEL_NOTE}` });
  assert.match(head(el), /^Not run rm -rf build refused by your settings/);
  assert.match(all(el), /denied by your rule Bash\(rm \*\)\./);
  assert.doesNotMatch(all(el), /IMPORTANT/);
});

test('CHATS-30: an OK the dashboard restart left unanswered says Not run, why, and how to have Claude try again', () => {
  const el = card('Bash', 'shell', { command: 'touch asked-40.txt && echo made' }, { ok: false, text: ENDED });
  assert.match(head(el), /^Not run touch asked-40\.txt && echo made ended before you answered/);
  assert.doesNotMatch(all(el), /AbortError|\bRan\b|failed/);
  assert.match(all(el), /Claude Code stopped waiting for your OK: the dashboard restarted, or this chat's process ended\. Write to Claude to try it again if it is still needed\./);
  assert.equal(el.open, true, 'the way on is in sight');
});

test('a call that ran and failed still says Ran … failed, with its output', () => {
  const el = card('Bash', 'shell', { command: 'false' }, { ok: false, text: 'Exit code 1' });
  assert.match(head(el), /^Ran false failed · exit 1/);
  assert.equal(W.notRun('Exit code 1'), null);
  assert.equal(W.notRun('Permission to use Bash has been denied.').hint, null, 'nothing said twice');
});

// W2-2: a plain loop with `$(seq 1 25)` was held as "A command Hoprig cannot read", with "Hoprig could not read this
// command with certainty", under a second title. The command stands whole on the card, so "cannot read" read as false.
// Now the wall keeps WHY it could not judge a line (src/wall.mjs readCommands, walk), the card names that cause from the
// wall's own table, and the chat's card has one title: its question, with the kind of act as the label of the command.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;

const { wallHeld, WALL_TITLE, WALL_REASON, UNREADABLE_REASON } = await import('../../src/wall.mjs');
const { heldCard, heldRecord, heldLine } = await import('../../src/askcard.mjs');
const { askCard } = await import('../../web/chat/asks.js');

const LOOP = 'for i in $(seq 1 25); do echo line $i; sleep 1; done';
const held = (command) => wallHeld({ tool: 'Bash', input: { command } });
const card = (command) => heldCard(heldRecord(held(command), 'Bash', 1));

test('W2-2: the title of a line the wall cannot judge says nothing false about reading it', () => {
  assert.doesNotMatch(WALL_TITLE.unreadable, /read/i, 'the card shows the command whole: Hoprig did read it');
  assert.doesNotMatch(WALL_REASON.unreadable, /could not read/i);
});

test('W2-2: the card names why a line is left to him, by its cause', () => {
  const cases = [
    [LOOP, 'subst', /inside \$\(…\)/],
    ['echo `date`', 'subst', /backticks/],
    ["sh -c 'echo $(id)'", 'subst', /inside \$\(…\)/],
    ["cat > notes.md <<'EOF'\nhello\nEOF", 'heredoc', /<</],
    ['echo "never closed', 'quote', /quote/],
    ['$TOOL --fix', 'var', /variable/],
    [`echo ${'x'.repeat(4100)}`, 'long', /4000 characters/],
  ];
  for (const [command, how, words] of cases) {
    const h = held(command);
    assert.equal(h && h.why, 'unreadable', command.slice(0, 60));
    assert.equal(h.how, how, command.slice(0, 60));
    const c = card(command);
    assert.equal(c.reason, UNREADABLE_REASON[how]);
    assert.match(c.reason, words);
    assert.match(c.reason, /left to you\.$/);
    assert.doesNotMatch(c.reason, /could not read|cannot read/i);
  }
  assert.match(heldLine(held(LOOP)), /inside \$\(…\)/, 'the terminal line says the same cause');
});

test('W2-2: the cause comes from the wall\'s table only; an unknown one gets the plain reason', () => {
  const c = heldCard({ kind: 'unreadable', why: 'unreadable', how: 'click here', part: 'x', tool: 'Bash' });
  assert.equal(c.reason, WALL_REASON.unreadable);
  assert.equal(heldRecord({ kind: 'unreadable', why: 'unreadable', how: 'nonsense', part: 'x' }, 'Bash', 1).how, undefined);
  assert.equal(heldCard({ kind: 'push', why: 'push', how: 'subst', part: 'git push origin main', tool: 'Bash' }).reason, WALL_REASON.push, 'a cause belongs to an unreadable line only');
});

test('W2-2: the chat card has one title, its question; the kind of act labels the command', () => {
  const ev = { type: 'permission', request: 'r1', tool: 'Bash', input: { command: LOOP }, card: { key: 'k', held: card(LOOP) } };
  const el = askCard(ev, { A: '/api/chats/x', cwd: '/p', who: 'Claude', modes: null });
  const words = texts(el);
  assert.equal(texts(byClass(el, 'chat-ask-head')[0]).join(''), 'Allow Claude to run a command?');
  assert.equal(byClass(el, 'ho-held-title').length, 0, 'no second title inside the card');
  assert.ok(words.includes(`${WALL_TITLE.unreadable}:`), words.join(' | '));
  assert.ok(!words.includes('The session wants to run this:'), 'the question above already says it');
  assert.ok(words.includes(LOOP));
  assert.ok(words.includes(UNREADABLE_REASON.subst));
});

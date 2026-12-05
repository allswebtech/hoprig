// The help walk of the commands whose first letter is in t-z: test/skill/helpwalk-core.mjs says what it holds and
// why it is walked in parts.
import { test } from 'node:test';
import { walkPart } from './helpwalk-core.mjs';

const walk = walkPart('t-z');
test.after(() => walk.end());

test('the top help is Hoprig\'s, and the dispatch has every command', (t) => walk.top(t.signal));
for (const c of walk.commands) {
  test(`every help form after "hoprig ${c}" and each of its subcommands prints that help and does nothing else`, (t) => walk.command(c, t.signal));
}
test('the walk of part t-z reached every command of the part', () => walk.done());

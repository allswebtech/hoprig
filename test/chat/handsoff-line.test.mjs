// The line Hands-off leaves in a chat (web/chat/timeline.js, case 'handsoff'): with its time, as the session's bar says
// it (web/handsoff.js answeredLines, docs/HANDS-OFF.md: "Answered by Hoprig 12 min ago: …").
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;
const { createTimeline } = await import('../../web/chat/timeline.js');

test('HANDSOFF-10: an answer Hands-off gave in a chat says when, in the head of its line', () => {
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude' });
  const at = Date.now() - 12 * 60_000;
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'go', i: 0 }, { kind: 'handsoff', request: 'r', text: 'npm (Recommended)', because: 'recommended', question: 'Which package manager?', at, i: 1 }], next: 2 });
  const line = byClass(tl.el, 'ho-done').map((n) => texts(n).join('')).join('');
  assert.match(line, /Which package manager\? → Answered by Hoprig 12 min ago: npm \(Recommended\), because the tool recommended it/);
});

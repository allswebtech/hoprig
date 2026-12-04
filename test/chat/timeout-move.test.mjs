// A turn that ended because the provider sent nothing (Claude Code's "Request timed out"): the error box in the chat
// offers Move to another provider (web/chat/timeline.js errorView), so the page gives the timeline the provider menu.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.requestAnimationFrame ||= () => 0;
const { createTimeline } = await import('../../web/chat/timeline.js');

test('LBL-20: the chat page passes the provider menu to the timeline, and the timeout box offers the move', () => {
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  const call = page.slice(page.indexOf('const timeline = createTimeline({'), page.indexOf('});', page.indexOf('const timeline = createTimeline({')));
  assert.match(call, /moveProvider: \(\) => header\.providerMenu\(\)/);
  let moved = 0;
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', moveProvider: () => moved++ });
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'hello', i: 0 }, { kind: 'turn-end', ok: false, error: 'Request timed out. No data arrived for more than 5 minutes.', i: 1 }], next: 2 });
  const move = byClass(tl.el, 'btn').find((b) => texts(b).join('') === 'Move to another provider');
  assert.ok(move, texts(tl.el).join(' | '));
});

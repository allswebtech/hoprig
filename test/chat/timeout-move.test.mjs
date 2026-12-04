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

test('Z1-5: a timeout drawn before the chat\'s state (a fresh page: events come first) names the provider once the state is there', () => {
  let v = null; // the page's state: none yet when the first events are drawn
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude', provider: () => (v ? { profile: v.profile } : null) });
  tl.apply({ reset: true, events: [{ kind: 'user', text: 'hello', i: 0 }, { kind: 'turn-end', ok: false, error: 'Request timed out. No data arrived for more than 5 minutes.', i: 1 }], next: 2 });
  v = { profile: { name: 'planb', label: 'Plan B' }, cwd: '/p' };
  tl.folder('/p'); // the first state (web/chat/page.js state)
  const said = texts(tl.el).join(' | ');
  assert.match(said, /Plan B did not answer for 5 minutes, so Claude stopped waiting\./);
  assert.doesNotMatch(said, /The provider did not answer/);
});

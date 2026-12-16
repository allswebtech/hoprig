// The transcript view is kept per chat in this browser (web/chat/transcript.js keptView, keepView): a chat with no
// choice of its own opens in Normal, the one view for every chat of before is removed once, the newest 300 are kept.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import './fakedom.mjs';

const T = await import('../../web/chat/transcript.js');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function browser(start = {}) {
  const kept = new Map(Object.entries(start));
  globalThis.localStorage = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, x) => kept.set(k, String(x)),
    removeItem: (k) => kept.delete(k),
  };
  return kept;
}

test('a chat set to Verbose opens in Verbose again; another chat and a new one open in Normal', () => {
  browser();
  try {
    assert.equal(T.keptView(A), 'normal', 'no choice: Normal');
    T.keepView(A, 'verbose');
    assert.equal(T.keptView(A), 'verbose');
    assert.equal(T.keptView(B), 'normal', 'the other chat keeps its own view');
    assert.equal(T.keptView('33333333-3333-4333-8333-333333333333'), 'normal', 'a new chat');
    T.keepView(B, 'thinking');
    assert.equal(T.keptView(B), 'thinking');
    assert.equal(T.keptView(A), 'verbose');
    T.keepView(A, 'normal');
    assert.equal(T.keptView(A), 'normal', 'back to Normal');
    T.keepView(B, 'everything');
    assert.equal(T.keptView(B), 'thinking', 'an unknown view changes nothing');
    assert.equal(T.keptView(''), 'normal', 'no chat: Normal');
  } finally {
    delete globalThis.localStorage;
  }
});

test('the old view for every chat (chat.view) is removed once: every chat opens in Normal', () => {
  const kept = browser({ 'chat.view': 'verbose' });
  try {
    assert.equal(T.keptView(A), 'normal');
    assert.equal(T.keptView(B), 'normal');
    assert.equal(kept.has('chat.view'), false, 'gone from this browser');
    T.keepView(A, 'verbose');
    assert.equal(kept.has('chat.view'), false, 'never written again');
    assert.equal(T.keptView(A), 'verbose');
  } finally {
    delete globalThis.localStorage;
  }
});

test('the newest 300 chats are kept: the 301st drops the oldest; a damaged store reads as none', () => {
  const kept = browser();
  try {
    const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    for (let n = 1; n <= 301; n++) T.keepView(id(n), 'verbose');
    assert.equal(T.keptView(id(1)), 'normal', 'the oldest dropped');
    assert.equal(T.keptView(id(2)), 'verbose');
    assert.equal(T.keptView(id(301)), 'verbose');
    assert.equal(JSON.parse(kept.get('chat.views')).length, 300);
    T.keepView(id(2), 'verbose'); // chosen again: the newest now
    for (let n = 302; n <= 600; n++) T.keepView(id(n), 'verbose');
    assert.equal(T.keptView(id(2)), 'verbose', 'a chat chosen again counts as new');
    assert.equal(T.keptView(id(3)), 'normal');
    kept.set('chat.views', '{not json');
    assert.equal(T.keptView(id(2)), 'normal');
    T.keepView(A, 'verbose');
    assert.equal(T.keptView(A), 'verbose', 'written fresh');
  } finally {
    delete globalThis.localStorage;
  }
});

test('no storage (a private window): Normal, and a choice breaks nothing', () => {
  globalThis.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  try {
    assert.equal(T.keptView(A), 'normal');
    assert.doesNotThrow(() => T.keepView(A, 'verbose'));
  } finally {
    delete globalThis.localStorage;
  }
});

test('the timeline applies a view and keeps nothing; the chat page sets the chat\'s kept view and keeps its choice', async () => {
  globalThis.window = globalThis.window || { addEventListener() {} };
  globalThis.requestAnimationFrame ||= () => 0;
  const kept = browser();
  try {
    const { createTimeline } = await import('../../web/chat/timeline.js');
    const scroll = document.createElement('div');
    const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => false, who: () => 'Claude' });
    assert.equal(tl.view(), 'normal');
    tl.setView('verbose');
    assert.equal(tl.view(), 'verbose');
    assert.equal(kept.size, 0, 'set applies only');
    // The page (one per chat): the chat's kept view when it opens, the menu's and the key's choice kept for it.
    const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
    assert.match(page, /timeline\.setView\(keptView\(id\)\)/);
    assert.match(page, /keepView\(id, timeline\.view\(\)\)/);
  } finally {
    delete globalThis.localStorage;
  }
});

test('README: the view is kept for each chat, a chat not set opens in Normal, a view of before for all is not carried', () => {
  const readme = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(readme.includes('**Transcript view** (in the session menu, or Ctrl+Alt+O for the next one, Ctrl+O on a Mac), as in the Claude Code desktop app.'));
  assert.ok(readme.includes('It is kept for each chat in this browser, and a chat you have not set opens in **Normal**; a view chosen in an earlier release for every chat is not carried over, so each chat starts in Normal once.'));
  const keys = fs.readFileSync(new URL('../../web/chat/keys.js', import.meta.url), 'utf8');
  assert.match(keys, /keys: 'Ctrl\+Alt\+O'/);
  assert.match(keys, /mac \? \{ id: 'view', letter: 'O', keys: 'Ctrl\+O'/);
  const tr = fs.readFileSync(new URL('../../web/chat/transcript.js', import.meta.url), 'utf8');
  assert.match(tr, /localStorage\.removeItem\(OLD_KEY\)/);
  assert.match(tr, /return hit \? hit\[1\] : 'normal';/);
});

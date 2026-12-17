// Bring into project in the session rail (web/chat/rail.js, web/chat/bring.js), without a browser: the button beside
// Create PR only for a chat on a branch of its own; a press asks the server first, and a refusal posts nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

async function railFor(cwd, bringAnswer) {
  globalThis.window = globalThis.window || { addEventListener() {} };
  const mm = globalThis.matchMedia;
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
  globalThis.fetch = async (u, init = {}) => {
    asked.push(`${init.method || 'GET'} ${String(u)}`);
    const s = String(u);
    const data = s.endsWith('/changes') ? { git: true, files: 0, added: 0, removed: 0, untracked: 0, list: [] } : s.endsWith('/pr') ? { remote: false, ahead: null, gh: false, pr: null } : s.endsWith('/bring') ? bringAnswer : {};
    return { status: 200, ok: true, json: async () => data };
  };
  const R = await import('../../web/chat/rail.js');
  const rail = R.createRail({ A: '/api/chats/x', view: () => 'normal', computer: () => 'This one', changes() {}, send: async () => {} });
  rail.paint({ cwd, status: 'waiting', engine: { id: 'claude', capabilities: {} }, usage: {} });
  await new Promise((r) => setTimeout(r, 30));
  const card = byClass(rail.el, 'chat-rcard').find((c) => texts(c).join('').startsWith('Changes'));
  return { card, asked, done: () => { globalThis.fetch = realFetch; globalThis.matchMedia = mm; } };
}

test('Bring into project: shown for a chat on a branch of its own, not for one in the project folder', async () => {
  const own = await railFor('/w/shop/.claude/worktrees/chat-ab12cd', { ok: false, error: 'Nothing to bring: main has every commit of this branch already.' });
  try {
    const b = byClass(own.card, 'chat-rail-bring')[0];
    assert.ok(b, 'the button is there');
    assert.equal(texts(b).join(''), 'Bring into project');
    assert.equal(byClass(own.card, 'chat-rail-create').length, 0, 'no remote: no Create PR beside it');
    b.listeners.click({ currentTarget: b });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(own.asked.includes('GET /api/chats/x/bring'), 'the press asks what it would do first');
    assert.ok(!own.asked.some((x) => x.startsWith('POST')), 'a refusal posts nothing');
  } finally {
    own.done();
  }
  const plain = await railFor('/w/shop', {});
  try {
    assert.equal(byClass(plain.card, 'chat-rail-bring').length, 0, 'the project folder itself: no button');
  } finally {
    plain.done();
  }
});

test('Bring into project: the sheet says what goes where and that nothing is pushed; the note names the commit before', async () => {
  const B = await import('../../web/chat/bring.js');
  const q = B.bringQuestion({ commits: 3, branch: 'worktree-chat-ab12cd', into: 'main' });
  assert.equal(q.title, 'Bring 3 commits into main?');
  assert.match(q.text, /worktree-chat-ab12cd goes into main in your project folder\. Nothing is pushed, and Undo/);
  assert.equal(B.bringQuestion({ commits: 1, branch: 'b', into: 'dev' }).title, 'Bring 1 commit into dev?');
  assert.equal(B.broughtWords({ commits: 2, into: 'main', before: '0123456789abcdef0123456789abcdef01234567' }), 'Brought 2 commits into main. Nothing was pushed. Before it: 0123456.');
});

test('Bring into project on a phone: in the menu under This session for a branch of its own, never on a wide screen', async () => {
  const { phoneGroups, sessionTree } = await import('../../web/chat/header.js');
  const own = { cwd: '/w/shop/.claude/worktrees/chat-ab12cd', short: '~/w/shop/.claude/worktrees/chat-ab12cd', engine: { id: 'claude', capabilities: {} } };
  const here = (v) => phoneGroups(v, { view: 'normal' }).flatMap((g) => g.items.map((x) => `${g.title}: ${x.label}`));
  assert.ok(here(own).includes('This session: Bring into project'));
  assert.ok(!here({ ...own, cwd: '/w/shop', short: '~/w/shop' }).some((x) => x.endsWith('Bring into project')), 'the project folder itself: no entry');
  assert.ok(!sessionTree(own, { view: 'normal' }).some((x) => x.value === 'bring'), 'a wide screen has the rail button instead');
});

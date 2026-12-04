// CHATS-4: the phone's pill always names the permission mode, Manual too ("Manual · Auto model"), so the bare word Auto (the
// model and effort) is never read as the mode Auto. CHATS-24: with Haiku chosen, Claude Code itself answers with Sonnet
// in Plan mode (and Opus for opusplan): the pill names the model that answers, and the model's words say why.
import assert from 'node:assert/strict';
import test from 'node:test';
import './fakedom.mjs';

const { pillParts } = await import('../../web/chat/composer.js');
const W = await import('../../web/chat/words.js');

const claude = { engine: { id: 'claude', capabilities: {} } };
const pill = (v) => pillParts({ ...claude, ...v }).map((p) => p.text).join(' · ');

test('CHATS-4: the pill names the mode always, Manual too', () => {
  assert.equal(pill({ permissionMode: 'manual' }), 'Manual · Auto model');
  assert.equal(pill({}), 'Manual · Auto model', 'no mode saved: Claude Code\'s default, Manual');
  assert.equal(pill({ permissionMode: 'manual', liveMode: 'acceptEdits' }), 'Accept edits · Auto model', 'the mode that runs');
  assert.equal(pill({ permissionMode: 'manual', model: 'opus' }), 'Manual · Opus');
  assert.equal(pillParts({ ...claude, permissionMode: 'manual' })[0].tone, '', 'Manual has no colour of its own');
});

test('W1-9: the model part of the pill names itself when it is Auto, so it never reads as the mode Auto', () => {
  assert.equal(pill({ permissionMode: 'manual' }), 'Manual · Auto model');
  assert.equal(pill({ permissionMode: 'auto' }), 'Auto · Auto model', 'the mode Auto and the model told apart');
  assert.equal(pill({ permissionMode: 'manual', model: 'opus' }), 'Manual · Opus', 'a named model needs no word');
});

test('CHATS-24: Haiku in Plan mode: the pill names Sonnet, the model that answers, and the words say why', () => {
  assert.equal(pill({ permissionMode: 'plan', model: 'haiku' }), 'Plan · Sonnet');
  assert.equal(pill({ permissionMode: 'manual', liveMode: 'plan', model: 'haiku' }), 'Plan · Sonnet', 'Claude entered Plan by itself');
  assert.equal(pill({ permissionMode: 'manual', model: 'haiku' }), 'Manual · Haiku');
  assert.equal(pill({ permissionMode: 'plan', model: 'opus' }), 'Plan · Opus');
  assert.equal(W.planModel({ ...claude, permissionMode: 'plan', model: 'haiku' }), 'sonnet');
  assert.equal(W.planModel({ ...claude, permissionMode: 'plan', model: 'opusplan' }), 'opus');
  assert.equal(W.planModel({ ...claude, permissionMode: 'plan', model: 'sonnet' }), null);
  assert.equal(W.planModel({ engine: { id: 'opencode', label: 'OpenCode' }, permissionMode: 'plan', model: 'haiku' }), null, 'only Claude Code does it');
  assert.equal(W.planLine({ ...claude, permissionMode: 'plan', model: 'haiku' }), 'In Plan mode Claude Code answers with Sonnet');
  assert.equal(W.planLine({ ...claude, permissionMode: 'manual', model: 'haiku' }), '');
  const m = W.modelWords({ ...claude, permissionMode: 'plan', model: 'haiku', effort: 'high' });
  assert.equal(m.text, 'Sonnet · High');
  assert.equal(m.said, 'Model: Haiku (in Plan mode Claude Code answers with Sonnet), effort: High');
  assert.equal(W.modelWords({ ...claude, model: 'haiku' }).said, 'Model: Haiku, effort: auto');
});

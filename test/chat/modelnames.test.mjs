// The chat's Model menu and chip name Claude Code's own ids in plain words (web/chat/words.js modelName), as
// Settings' picker does with the catalog's labels (src/models/claude-subscription.json).
import assert from 'node:assert/strict';
import test from 'node:test';

const { modelName } = await import('../../web/chat/words.js');

test('LBL-23: opus[1m], sonnet[1m], fable[1m] and opusplan have plain names; the others are kept', () => {
  assert.equal(modelName('opus[1m]'), 'Opus, 1M window');
  assert.equal(modelName('sonnet[1m]'), 'Sonnet, 1M window');
  assert.equal(modelName('fable[1m]'), 'Fable, 1M window');
  assert.equal(modelName('opusplan'), 'Opus to plan, Sonnet to do the work');
  assert.equal(modelName('opus'), 'Opus');
  assert.equal(modelName('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(modelName(null), 'Auto');
  assert.equal(modelName('gpt-x'), 'gpt-x');
});

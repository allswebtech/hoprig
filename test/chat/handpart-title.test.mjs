// The OK card for a part the lead hands to another provider (mcp__hoprig-parts__hand_part): its title says to whom and
// what kind of work, in the words of src/models/kinds.json, never the tool's name (web/chat/words.js askTitle).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const W = await import('../../web/chat/words.js');
const KINDS = JSON.parse(fs.readFileSync(new URL('../../src/models/kinds.json', import.meta.url), 'utf8')).kinds;

test('CHATREST-8: hand_part asks in words: the provider by its label, the kind as kinds.json says it', () => {
  const label = (n) => ({ planb: 'Plan B' }[n] || n);
  for (const k of KINDS) {
    assert.equal(W.askTitle('mcp__hoprig-parts__hand_part', { provider: 'planb', kind: k.id, brief: 'x' }, 'Claude', label), `Claude wants to hand a part to Plan B: ${k.label.toLowerCase()}`);
  }
  assert.equal(W.askTitle('mcp__hoprig-parts__hand_part', { provider: 'other', kind: 'odd' }), 'Claude wants to hand a part to other');
  assert.doesNotMatch(W.askTitle('mcp__hoprig-parts__hand_part', { provider: 'planb', kind: 'coder' }), /hand_part|hoprig-parts/);
});

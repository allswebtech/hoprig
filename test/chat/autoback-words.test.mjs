// The page's words for the way back (web/chat/words.js): what "Go back now" names before it ends running work, and the
// provider chip while Auto runs as another account.
import assert from 'node:assert/strict';
import test from 'node:test';
import { endedWords, goBackSheet, providerLabel } from '../../web/chat/words.js';

test('the sheet names what it ends by count and title, and what is told to resume', () => {
  const tasks = [{ type: 'agent', title: 'Review lane' }, { type: 'agent', title: 'Build' }, { type: 'shell', title: 'npm run dev' }];
  assert.equal(endedWords(tasks), '2 agents (Review lane, Build) and 1 shell (npm run dev)');
  const s = goBackSheet('Max', tasks);
  assert.equal(s.title, 'Go back to Max now?');
  assert.equal(s.text, 'This ends 2 agents (Review lane, Build) and 1 shell (npm run dev). The agents are told to resume; the shell is not started again.');
  assert.equal(s.ok, 'Go back now');
  assert.equal(goBackSheet('Team', [{ type: 'shell', title: 'watch' }]).text, 'This ends 1 shell (watch). It is not started again.');
  assert.equal(goBackSheet('Team', [{ type: 'agent', title: '' }]).text, 'This ends 1 agent. The agents are told to resume.');
  assert.equal(endedWords([]), 'its background work');
});

test('a move to another provider is not worded as the way back', () => {
  const s = goBackSheet('Key', [{ type: 'shell', title: 'watch' }], false);
  assert.equal(s.title, 'Move to Key now?');
  assert.equal(s.ok, 'Move now');
});

test('the chip says Auto and the account while Auto runs as another one', () => {
  assert.equal(providerLabel({ profile: { label: 'Auto' }, autoAs: 'Plan 2' }), 'Auto · Plan 2');
  assert.equal(providerLabel({ profile: { label: 'Auto' } }), 'Auto');
  assert.equal(providerLabel({ profile: { label: 'Plan 1' } }), 'Plan 1');
  assert.equal(providerLabel(null), '…');
});

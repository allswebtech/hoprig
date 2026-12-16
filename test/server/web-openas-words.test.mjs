// New session's line under the projects names the way to open with the same words as Home's cards: "App" or "Terminal"
// (web/newsession-options.js startLine), never "as a chat".
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.document = { createElement: () => ({}), createElementNS: () => ({}), createTextNode: () => ({}), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
const { startLine } = await import('../../web/newsession-options.js');

test('the line says the way to open as Home says it: App or Terminal, never "as a chat"', () => {
  const uses = { tool: 'Claude Code', provider: 'Claude Max', computer: 'Workstation' };
  assert.equal(startLine({ openAs: 'app', tool: 'claude' }, uses), 'Claude Code · Claude Max · Workstation · App');
  assert.equal(startLine({ openAs: 'terminal', tool: 'claude' }, uses), 'Claude Code · Claude Max · Workstation · Terminal');
  assert.equal(startLine({ openAs: 'terminal', tool: 'opencode' }, { ...uses, tool: 'OpenCode' }), 'OpenCode · Claude Max · Workstation · Terminal');
  assert.doesNotMatch(startLine({ openAs: 'terminal', tool: 'claude' }, uses), /as a chat/);
});

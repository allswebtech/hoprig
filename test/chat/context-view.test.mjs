// What fills the context, drawn in the panel (web/chat/contextview.js): the categories as the coding tool reports them,
// one bar cut into a part per category, a row each with its tokens and its percent of the model's window; what is
// deferred grey and last; where Claude Code compacts in the words of its own /context row; Compact where it can.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

const C = await import('../../web/chat/contextview.js');
// As src/chat/controls.mjs usageNow leaves it for a 1M model with a window of 700000 set by the variable: the model's
// window from a result, the auto-compact window apart, no free space or buffer rows (they are of the auto-compact window).
const u = {
  contextUsed: 195_300, contextWindow: 1_000_000, compactWindow: 700_000, compactSource: 'env',
  contextCategories: [
    { name: 'Messages', tokens: 106_600 }, { name: 'System tools', tokens: 28_000 },
    { name: 'System prompt', tokens: 13_100 }, { name: 'MCP tools (deferred)', tokens: 100_100 },
  ],
};

test('the parts: as the coding tool names them, coloured from the theme, the deferred grey, last and without a percent', () => {
  const f = C.contextFigures(u);
  assert.equal(f.percent, 20);
  assert.equal(f.window, 1_000_000, 'the model\'s window, never the auto-compact window');
  assert.deepEqual(f.parts.map((p) => [p.name, p.percent, p.color]), [
    ['Messages', 10.7, 'var(--accent)'], ['System tools', 2.8, 'var(--warm)'], ['System prompt', 1.3, 'var(--muted)'], ['MCP tools (deferred)', null, 'var(--border-strong)'],
  ]);
  assert.equal(C.contextFigures({}), null, 'a coding tool that does not say its context: nothing');
});

test('the body: "20% used", "195k / 1.0M", one bar of the used parts, a row per part, the auto-compact row, Compact only where offered', () => {
  let compacted = 0;
  const box = { children: C.contextBody(u, { compact: () => compacted++ }).filter(Boolean) };
  const words = box.children.map((n) => texts(n).join('|'));
  assert.equal(words[0], '20% used|195k / 1.0M');
  const bar = box.children[1];
  assert.deepEqual(bar.children.map((s) => [s.attrs.title, s.style.width]), [['Messages', '10.7%'], ['System tools', '2.8%'], ['System prompt', '1.3%']]);
  const rows = byClass(box.children.find((n) => n.className === 'chat-ctx-rows'), 'chat-ctx-name').map((n) => texts(n).join(''));
  assert.deepEqual(rows, ['Messages', 'System tools', 'System prompt', 'MCP tools (deferred)']);
  assert.match(texts(box.children.find((n) => n.className === 'chat-ctx-rows')).join('|'), /MCP tools \(deferred\)\|100k\|—/);
  assert.ok(words.includes('Auto-compact window: 700k tokens.'), words.join(' / '));
  const btn = box.children.find((n) => n.tag === 'button');
  assert.equal(texts(btn).join(''), 'Compact now');
  btn.listeners.click();
  assert.equal(compacted, 1);
  const plain = C.contextBody({ contextUsed: 2000, contextWindow: 200_000 }, { hint: 'Open again for what fills it.' });
  assert.deepEqual(plain.filter(Boolean).map((n) => texts(n).join('|')), ['1% used|2.0k / 200k', '', 'Open again for what fills it.'], 'no categories known: one part, the hint, no Compact, no auto-compact row');
  const auto = C.contextBody({ ...u, compactSource: 'auto' }).filter(Boolean).map((n) => texts(n).join('|'));
  assert.ok(!auto.some((w) => /Auto-compact/.test(w)), 'its window is the model\'s own ("auto"): no row, as in /context');
});

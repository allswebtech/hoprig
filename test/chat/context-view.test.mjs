// What fills the context, drawn in the panel (web/chat/contextview.js): the categories as the coding tool reports them,
// one bar cut into a part per category, a row each with its tokens and its percent of the window; free space and the
// like grey and last; Compact where the coding tool can.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

const C = await import('../../web/chat/contextview.js');
const u = {
  contextUsed: 195_300, contextWindow: 700_000, contextPercent: 27.9,
  contextCategories: [
    { name: 'Free space', tokens: 471_700 }, { name: 'Messages', tokens: 106_600 }, { name: 'System tools', tokens: 28_000 },
    { name: 'System prompt', tokens: 13_100 }, { name: 'Autocompact buffer', tokens: 33_000 }, { name: 'MCP tools (deferred)', tokens: 100_100 },
  ],
};

test('the parts: as the coding tool names them, coloured from the theme, the quiet ones grey and last, the deferred without a percent', () => {
  const f = C.contextFigures(u);
  assert.equal(f.percent, 28);
  assert.deepEqual(f.parts.map((p) => [p.name, p.percent, p.color]), [
    ['Messages', 15.2, 'var(--accent)'], ['System tools', 4, 'var(--warm)'], ['System prompt', 1.9, 'var(--muted)'],
    ['Free space', 67.4, 'var(--border-strong)'], ['Autocompact buffer', 4.7, 'var(--border-strong)'], ['MCP tools (deferred)', null, 'var(--border-strong)'],
  ]);
  assert.equal(C.contextFigures({}), null, 'a coding tool that does not say its context: nothing');
});

test('the body: "28% used", "195k / 700k", one bar of the used parts, a row per part, Compact only where offered', () => {
  let compacted = 0;
  const box = { children: C.contextBody(u, { compact: () => compacted++ }).filter(Boolean) };
  const words = box.children.map((n) => texts(n).join('|'));
  assert.equal(words[0], '28% used|195k / 700k');
  const bar = box.children[1];
  assert.deepEqual(bar.children.map((s) => [s.attrs.title, s.style.width]), [['Messages', '15.2%'], ['System tools', '4%'], ['System prompt', '1.9%']], 'free space is the track, not a part');
  const rows = byClass(box.children.find((n) => n.className === 'chat-ctx-rows'), 'chat-ctx-name').map((n) => texts(n).join(''));
  assert.deepEqual(rows, ['Messages', 'System tools', 'System prompt', 'Free space', 'Autocompact buffer', 'MCP tools (deferred)']);
  assert.match(texts(box.children.find((n) => n.className === 'chat-ctx-rows')).join('|'), /MCP tools \(deferred\)\|100k\|—/);
  const btn = box.children.find((n) => n.tag === 'button');
  assert.equal(texts(btn).join(''), 'Compact now');
  btn.listeners.click();
  assert.equal(compacted, 1);
  const plain = C.contextBody({ contextUsed: 2000, contextWindow: 200_000 }, { hint: 'Open again for what fills it.' });
  assert.deepEqual(plain.filter(Boolean).map((n) => texts(n).join('|')), ['1% used|2.0k / 200k', '', 'Open again for what fills it.'], 'no categories known: one part, the hint, no Compact');
});

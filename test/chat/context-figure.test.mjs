// The Context figure: one answer gives the used part, the window and the percent; never over 100; a result takes
// the window of the main model (not the largest of all that ran); a small record keeps the last figures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { usageNow } from '../../src/chat/controls.mjs';
import * as P from './protocol.mjs';

const chatWith = (context) => ({ session: { contextUsage: async () => context, usage: async () => null }, engine: { capabilities: { usage: true } }, usage: {}, limits: {}, emit() {} });

test('the context answer: the window is the raw one that its percent is measured against, with why it is full', async () => {
  const chat = chatWith({ totalTokens: 505000, maxTokens: 1000000, rawMaxTokens: 348000, percentage: 145, categories: [], overLimit: { kind: 'compaction_window' } });
  await usageNow(chat);
  assert.equal(chat.usage.contextWindow, 348000);
  assert.equal(chat.usage.contextUsed, 505000);
  assert.equal(chat.usage.contextOver, 'compaction_window');
  assert.equal(chat.usageRing.at(-1).source, 'context');
  assert.equal(chat.usageRing.at(-1).rawMax, 348000);
  const plain = chatWith({ totalTokens: 21000, maxTokens: 200000, percentage: 10.5 });
  await usageNow(plain);
  assert.equal(plain.usage.contextWindow, 200000, 'no raw window: the window of the answer');
  assert.equal(plain.usage.contextOver, undefined);
});

test('a result: the window is the main model\'s, not the largest of the models that ran', () => {
  const ev = P.parseLines([
    { type: 'assistant', message: { id: 'm1', model: 'model-main', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 5 } } },
    { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 1, modelUsage: { 'model-main': { contextWindow: 200000 }, 'model-helper': { contextWindow: 1000000 } } },
  ]);
  assert.equal(ev.find((e) => e.kind === 'usage' && e.contextWindow !== undefined).contextWindow, 200000);
  const none = P.parseLines([{ type: 'result', subtype: 'success', total_cost_usd: 1, modelUsage: { a: { contextWindow: 200000 }, b: { contextWindow: 1000000 } } }]);
  assert.equal(none.find((e) => e.kind === 'usage').contextWindow, 1000000, 'no main model seen: the largest, as before');
});

test('the page: the percent is never over 100 and a full context says so', async () => {
  const W = await import('../../web/chat/words.js');
  assert.equal(W.contextPercent({ contextUsed: 505000, contextWindow: 348000 }), 100);
  assert.equal(W.contextPercent({ contextPercent: 145 }), 100);
  assert.equal(W.contextPercent({ contextUsed: 596000, contextWindow: 1000000 }), 60);
  const full = W.ringOf({ usage: { contextUsed: 505000, contextWindow: 348000 } });
  assert.equal(full.text, 'Context full');
  assert.match(full.said, /compacts by itself next/);
  assert.equal(W.ringOf({ usage: { contextUsed: 596000, contextWindow: 1000000 } }).text, 'Context 60%');
});

test('the raw window of a context answer stays: a later result and message do not flip the figure', async () => {
  const chat = chatWith({ totalTokens: 505000, maxTokens: 1000000, rawMaxTokens: 348000, percentage: 145, categories: [] });
  await usageNow(chat);
  assert.equal(chat.usage.contextRaw, 348000);
  const W = await import('../../web/chat/words.js');
  const { hear: feed } = await import('../../src/chat/hear.mjs');
  feed(chat, { kind: 'usage', costTotal: 1, contextWindow: 1000000 });
  assert.equal(chat.usage.contextWindow, 348000, 'a result does not replace the raw window');
  feed(chat, { kind: 'usage', contextUsed: 505500 });
  assert.equal(chat.usage.contextWindow, 348000);
  assert.equal(W.ringOf({ usage: chat.usage }).text, 'Context full', 'the ring says the same as the sheet');
  delete chat.usage.contextRaw; // a new process or another model
  feed(chat, { kind: 'usage', contextWindow: 1000000 });
  assert.equal(chat.usage.contextWindow, 1000000);
});

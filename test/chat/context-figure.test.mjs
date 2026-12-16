// The Context figure, as Claude Code's own status line and desktop app show it: the used part against the MODEL's
// window, which a result names (the main model's, not the largest of all that ran); never over 100. A /context answer
// gives the used part and, apart, the auto-compact window (its maxTokens and rawMaxTokens, read in 2.1.337), never
// shown as the context's window; a small record keeps the last figures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { usageNow } from '../../src/chat/controls.mjs';
import * as P from './protocol.mjs';

const chatWith = (context) => ({ session: { contextUsage: async () => context, usage: async () => null }, engine: { capabilities: { usage: true } }, usage: {}, limits: {}, emit() {} });

// What Claude Code 2.1.337 answers for a 1M model: maxTokens and rawMaxTokens both the auto-compact window, its
// percentage and its rows "Free space" and "Autocompact buffer" of that window.
const answer337 = (o = {}) => ({
  totalTokens: 195300, maxTokens: 400000, rawMaxTokens: 400000, percentage: 49, autocompactSource: 'experiment', isAutoCompactEnabled: true,
  categories: [
    { id: 'messages', name: 'Messages', tokens: 106600, kind: 'used' }, { id: 'free_space', name: 'Free space', tokens: 171700, kind: 'free' },
    { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 33000, kind: 'buffer' }, { name: 'MCP tools (deferred)', tokens: 100100, kind: 'deferred', isDeferred: true },
  ],
  ...o,
});

test('the context answer: the used part, and the auto-compact window apart, never as the context\'s window', async () => {
  const chat = chatWith(answer337());
  chat.usage.contextWindow = 1000000; // from a result: the model's
  await usageNow(chat);
  assert.deepEqual([chat.usage.contextUsed, chat.usage.contextWindow, chat.usage.contextPercent], [195300, 1000000, undefined], 'the model\'s window stays; no percent of the compact window');
  assert.deepEqual([chat.usage.compactWindow, chat.usage.compactSource, chat.usage.compactOn, chat.usage.compactRaise], [400000, 'experiment', true, undefined]);
  assert.deepEqual(chat.usage.contextCategories.map((c) => c.name), ['Messages', 'MCP tools (deferred)'], 'free space and the buffer are of the auto-compact window: left out, by their kind');
  assert.equal(chat.usageRing.at(-1).source, 'context');
  assert.equal(chat.usageRing.at(-1).rawMax, 400000);
  // An older Claude Code: no kind, its rows told by id, else by name; a raise of the window in this conversation; past it
  const old = chatWith({ totalTokens: 505000, maxTokens: 1000000, rawMaxTokens: 348000, percentage: 145, overLimit: { kind: 'compaction_window' }, loadRaise: { fromWindow: 300000, toWindow: 348000 },
    categories: [{ name: 'Free space', tokens: 1 }, { name: 'Autocompact buffer', tokens: 2 }, { id: 'compact_buffer', name: 'Reserve', tokens: 3 }, { name: 'Messages', tokens: 4 }] });
  await usageNow(old);
  assert.equal(old.usage.contextWindow, undefined, 'no result yet: the window is not known, and no compact window stands in for it');
  assert.deepEqual([old.usage.compactWindow, old.usage.compactSource, old.usage.compactRaise, old.usage.contextOver], [348000, undefined, { from: 300000, to: 348000 }, 'compaction_window']);
  assert.deepEqual(old.usage.contextCategories.map((c) => c.name), ['Messages']);
  const plain = chatWith({ totalTokens: 21000, maxTokens: 200000, percentage: 10.5 });
  plain.usage.contextRaw = 348000; // what an older Hoprig kept
  await usageNow(plain);
  assert.deepEqual([plain.usage.compactWindow, plain.usage.contextRaw, plain.usage.contextOver], [undefined, undefined, undefined], 'no raw window: no compact window said');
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

test('the window is the model\'s, from a result: a context answer does not replace it, and the ring says the same as the sheet', async () => {
  const chat = chatWith(answer337());
  const W = await import('../../web/chat/words.js');
  const { hear: feed } = await import('../../src/chat/hear.mjs');
  feed(chat, { kind: 'usage', costTotal: 1, contextWindow: 1000000 });
  await usageNow(chat);
  assert.equal(chat.usage.contextWindow, 1000000);
  assert.equal(W.ringOf({ usage: chat.usage }).text, 'Context 20%');
  feed(chat, { kind: 'usage', contextUsed: 205000 });
  assert.equal(W.ringOf({ usage: chat.usage }).text, 'Context 21%');
  assert.equal(chat.usage.compactWindow, 400000, 'the auto-compact window stays this process\'s');
  chat.usage.contextRaw = 348000; // a record of an older Hoprig: no longer holds a result's window back
  feed(chat, { kind: 'usage', contextWindow: 200000 });
  assert.equal(chat.usage.contextWindow, 200000, 'another model: its window');
});

// The words for the three cases of a 1M model and a 200k model, as the page shows them (src/chat/controls.mjs → words.js).
test('the auto-compact row, in the words of Claude Code\'s own /context', async () => {
  const W = await import('../../web/chat/words.js');
  const row = (o) => W.compactAtWords({ compactWindow: 400000, ...o });
  assert.equal(row({ compactSource: 'experiment' }), 'Auto-compact window: auto (400k tokens)', 'nothing set: Claude Code\'s own default');
  assert.equal(row({ compactSource: 'clientdata' }), 'Auto-compact window: auto (400k tokens)');
  assert.equal(row({ compactWindow: 700000, compactSource: 'env' }), 'Auto-compact window: 700k tokens', 'his line');
  assert.equal(row({ compactWindow: 500000, compactSource: 'settings' }), 'Auto-compact window: 500k tokens');
  assert.equal(row({ compactWindow: 200000, compactSource: 'model-default' }), 'Auto-compact window: 200k tokens', 'a 200k model');
  assert.equal(row({ compactSource: 'unknown-model' }), 'Auto-compact window: 400k tokens (default for an unrecognized model)');
  assert.equal(row({ compactSource: 'env', compactRaise: { from: 300000, to: 348000 } }), 'Auto-compact window: raised from 300k to 348k tokens in this conversation, to fit what loads with every request');
  assert.equal(row({ compactSource: 'auto' }), null, 'the model\'s own window: no row, as in /context');
  assert.equal(W.compactAtWords({}), null);
  assert.equal(W.compactAtWords(null), null);
});

test('another model or another process: what the last /context answer said of the auto-compact window is forgotten', async () => {
  const { applySettings, COMPACT_KEYS } = await import('../../src/chat/controls.mjs');
  const { hear: feed } = await import('../../src/chat/hear.mjs');
  const said = () => ({ contextUsed: 195300, contextWindow: 1000000, contextRaw: 1, compactWindow: 400000, compactSource: 'experiment', compactRaise: { from: 1, to: 2 }, compactOn: true });
  const chat = {
    engine: { capabilities: { liveModel: true } }, session: { alive: true, setModel: async () => {} }, knowSize() {}, modelPicked: () => false,
    model: 'opus', profile: 'api', usage: said(), emit() {}, busy: () => false, stop() {},
  };
  await applySettings(chat, { model: 'sonnet' });
  assert.deepEqual(COMPACT_KEYS.filter((k) => k in chat.usage), [], 'a live model change: the old model\'s window is not kept');
  assert.deepEqual([chat.usage.contextUsed, chat.usage.contextWindow], [195300, 1000000], 'the used part and the model\'s window stay until the next answer');
  // The same value picked again where it was no pick yet: the provider's own model gives way to it, live
  let served = null;
  const again = { ...chat, model: 'opus', modelPickedOn: null, modelPicked: () => false, usage: said(), session: { alive: true, setModel: async (m) => { served = m; } } };
  await applySettings(again, { model: 'opus' });
  assert.equal(served, 'opus', 'sent to the running process');
  assert.deepEqual(COMPACT_KEYS.filter((k) => k in again.usage), [], 'the window of the provider\'s own model is not kept');
  // A process that ends (hear.mjs exited) or is stopped (run.mjs stop) forgets the same keys, by the same list.
  const fs = await import('node:fs');
  for (const f of ['../../src/chat/hear.mjs', '../../src/chat/run.mjs']) assert.match(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), /forgetCompact\(chat\.usage\)/, f);
});

// The same model picked again where the provider's own model ran (the chat's model was no pick on this provider): the
// window a result named was that model's. Where that model is another one, the page shows no window for the pick until
// the next result names its own, also from the kept record after a restart, never the other model's.
test('a re-pick of the same model: the provider\'s own model\'s window is not shown for the pick, at once and after a restart', async () => {
  const { applySettings } = await import('../../src/chat/controls.mjs');
  const { Chat } = await import('../../src/chat/chat.mjs');
  const W = await import('../../web/chat/words.js');
  const records = [];
  const chat = {
    engine: { capabilities: { liveModel: true } }, session: { alive: true, setModel: async () => {} }, knowSize() {}, busy: () => false, stop() {},
    model: 'sonnet', profile: 'api', modelPickedOn: null, modelPicked() { return !!this.model && this.modelPickedOn === this.profile; }, providerModel: () => 'opus',
    usage: { contextUsed: 30000, contextWindow: 1000000 }, modelWindow: { window: 1000000, model: 'sonnet', profile: 'api' },
    emit(e) { records.push(e); }, knownWindow: Chat.prototype.knownWindow, usageView: Chat.prototype.usageView,
  };
  assert.equal(W.ringOf({ usage: chat.usageView() }).text, 'Context 3%', 'before: the provider\'s own model\'s window');
  await applySettings(chat, { model: 'sonnet' });
  assert.equal(chat.modelPicked(), true);
  assert.equal(chat.usageView().contextWindow, undefined, 'the pick: no window of another model');
  assert.equal(W.ringOf({ usage: chat.usageView() }), null, 'the page: not known until the next result');
  assert.equal(chat.modelWindow, null, 'the kept record forgets it too, so a restart does not bring it back');
  assert.ok(records.includes('record'), 'the record is saved');
  // The next result names the pick's window: shown again.
  const { hear: feed } = await import('../../src/chat/hear.mjs');
  feed(chat, { kind: 'usage', contextWindow: 200000 });
  assert.equal(W.ringOf({ usage: chat.usageView() }).text, 'Context 15%');
  assert.deepEqual(chat.modelWindow, { window: 200000, model: 'sonnet', profile: 'api' });
  // A pick of what was already picked changes nothing.
  await applySettings(chat, { model: 'sonnet' });
  assert.equal(chat.usageView().contextWindow, 200000, 'no re-pick: the window stays');
  // The provider's own model is the one picked (it ran already): its window is the pick's, shown at once.
  // The same process goes on with the same model: the auto-compact window its last /context answer named stays too, so
  // the sheet and the panel keep the line (the running tool is asked again when either is opened).
  const same = { ...chat, usage: { contextUsed: 30000, contextWindow: 1000000, compactWindow: 700000, compactSource: 'env', compactOn: true }, modelPickedOn: null, modelWindow: { window: 1000000, model: 'sonnet', profile: 'api' }, providerModel: () => 'sonnet' };
  await applySettings(same, { model: 'sonnet' });
  assert.equal(W.ringOf({ usage: same.usageView() }).text, 'Context 3%', 'the same model ran: its window stays');
  assert.deepEqual(same.modelWindow, { window: 1000000, model: 'sonnet', profile: 'api' });
  assert.equal(W.compactAtWords(same.usageView()), 'Auto-compact window: 700k tokens', 'the same model ran: the auto-compact line stays');
  // Another model ran: its auto-compact window is not the pick's, the line goes until the next answer says the pick's.
  const other = { ...same, usage: { ...same.usage, compactWindow: 700000, compactSource: 'env' }, modelPickedOn: null, providerModel: () => 'opus' };
  await applySettings(other, { model: 'sonnet' });
  assert.equal(W.compactAtWords(other.usageView()), null, 'another model ran: no auto-compact line of it');
});

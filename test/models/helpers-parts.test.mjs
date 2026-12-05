// M5 of helpers on another provider: what the chat shows. Who did what names the provider each helper ran on, from the
// router's note by the id of its record file (agent-<id>.jsonl is the id the router saw in x-claude-code-agent-id); a part
// with no note names none. When the helpers left their provider, ONE line at a turn's end, once per change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('helpers-parts');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { saveRouterSessions } = await import('../../src/routerstate.mjs');
const { partsOf } = await import('../../src/models/parts.mjs');
const { helperNotesOf, helpersMoveLine, noteHelpers, providerLabel } = await import('../../src/models/helpers.mjs');
const { setAutoSwitch } = await import('../../src/autoswitch.mjs');

writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });
writeProfile('kimi', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8271', ANTHROPIC_AUTH_TOKEN: 'sk-' + 'kimi-test-0123456789' } });
writeProfile('paid', { label: 'Paid key', env: { ANTHROPIC_API_KEY: 'sk-' + 'ant-api-test-abcdefghij' } });

const CONV = '11111111-2222-4333-8444-666666666666';
const line = (agent, id, model) => JSON.stringify({ type: 'assistant', attributionAgent: agent, message: { id, model, usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: 'done' }] } });

test('M5: partsOf gives a part the provider of the router\'s note by its record file\'s id; one with no note gives none', () => {
  const dir = path.join(box.root, 'projects', 'shop');
  const sub = path.join(dir, CONV, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(dir, `${CONV}.jsonl`), line(undefined, 'm1', 'claude-opus-5-5'));
  fs.writeFileSync(path.join(sub, 'agent-a845659fc57249597.jsonl'), line('hoprig-coder', 'c1', 'claude-opus-5-5'));
  fs.writeFileSync(path.join(sub, 'agent-b1.jsonl'), line('hoprig-runner', 'r1', 'glm-4.6'));
  const r = partsOf('/unused', CONV, { dir, notes: { a845659fc57249597: 'kimi' } });
  const by = Object.fromEntries(r.parts.map((p) => [p.agent, p.provider]));
  assert.deepEqual(by, { 'hoprig-coder': 'kimi', 'hoprig-runner': undefined });
  assert.ok(!('provider' in partsOf('/unused', CONV, { dir }).parts[0]), 'no note: as before');
});

test('M5: the router\'s note is read by names only; a label is the provider\'s own', () => {
  saveRouterSessions({ [CONV]: { profile: 'max', at: Date.now(), parts: { a1: 'kimi', 'bad id!': 'kimi', a2: '../x' }, helpers: { from: 'kimi', to: 'paid', why: 'limit', until: 1 } } });
  assert.deepEqual(helperNotesOf(CONV), { lead: 'max', parts: { a1: 'kimi' }, helpers: { from: 'kimi', to: 'paid', why: 'limit', until: 1 } });
  assert.deepEqual(helperNotesOf('none'), { lead: null, parts: {}, helpers: null });
  assert.equal(providerLabel('kimi'), 'Kimi');
  assert.equal(providerLabel('gone'), 'gone');
});

test('M5: the line when the helpers left their provider: where they went, or why they stopped', () => {
  const until = new Date(2026, 11, 4, 14, 20).getTime();
  assert.equal(helpersMoveLine({ from: 'kimi', to: 'max', why: 'limit', until }), 'Helpers go on under Max: Kimi reached its limit.');
  assert.equal(helpersMoveLine({ from: 'kimi', to: 'paid', why: 'limit', until }), 'Helpers go on under Paid key (billed by use): Kimi reached its limit.');
  assert.equal(helpersMoveLine({ from: 'kimi', to: null, why: 'limit', until }, { carryOn: false }), 'Helpers stopped: Kimi reached its limit until 14:20, and Carry on with the next provider is off.');
  assert.equal(helpersMoveLine({ from: 'kimi', to: null, why: 'limit', until }, { carryOn: true }), 'Helpers stopped: Kimi reached its limit until 14:20, and no other provider of your order can take them now.');
  assert.equal(helpersMoveLine(null), null);
});

test('M5: at a turn\'s end the chat says a move once per change, never per request, and nothing for a chat without helpers', () => {
  setAutoSwitch({ enabled: false });
  const said = [];
  const c = { lead: true, helpers: { provider: 'kimi' }, conversationId: CONV, push: (e) => said.push(e.text) };
  saveRouterSessions({ [CONV]: { profile: 'max', at: Date.now(), parts: { a1: 'kimi' } } });
  assert.equal(noteHelpers(c), false, 'on their own provider: nothing');
  saveRouterSessions({ [CONV]: { profile: 'max', at: Date.now(), helpers: { from: 'kimi', to: null, why: 'limit', until: null } } });
  assert.equal(noteHelpers(c), true);
  assert.equal(noteHelpers(c), false, 'the same move: once');
  saveRouterSessions({ [CONV]: { profile: 'max', at: Date.now(), helpers: { from: 'kimi', to: 'paid', why: 'limit', until: null } } });
  assert.equal(noteHelpers(c), true, 'a new change: one more line');
  assert.deepEqual(said, ['Helpers stopped: Kimi reached its limit, and Carry on with the next provider is off.', 'Helpers go on under Paid key (billed by use): Kimi reached its limit.']);
  assert.equal(noteHelpers({ ...c, helpers: null }), false);
});

test('M5: the card names the provider after the model, the lead\'s too; one kind on two providers is two rows', async () => {
  globalThis.location ||= { hash: '', search: '', pathname: '/' };
  const { partRows } = await import('../../web/chat/parts.js');
  const coder = (on) => ({ agent: 'hoprig-coder', kind: 'Writing and reviewing code', tier: 'strongest', model: 'claude-opus-5-5', tokens: 15, ...(on ? { on } : {}) });
  const rows = partRows({ lead: { model: 'claude-opus-5-5', tokens: 15, on: 'Max' }, parts: [coder('Kimi'), coder('Kimi'), coder('Paid key'), coder(null)], tiers: [] });
  assert.deepEqual(rows, [
    ['Lead', '15 tokens · claude-opus-5-5 · on Max'],
    ['Writing and reviewing code', '30 tokens · 2 runs · claude-opus-5-5 · on Kimi'],
    ['Writing and reviewing code', '15 tokens · claude-opus-5-5 · on Paid key'],
    ['Writing and reviewing code', '15 tokens · claude-opus-5-5'],
  ]);
  assert.deepEqual(partRows({ lead: { model: 'm', tokens: 1 }, parts: [], tiers: [] }), [['Lead', '1 tokens · m']], 'no provider named: as before');
});

test('Who did what: each helper with the provider it ran on; the lead\'s row names its own only when the helpers run on another', async () => {
  const { liveRoutes } = await import('../../src/chat/live.mjs');
  const { projectDir } = await import('../../src/sessions.mjs');
  const conv = '11111111-2222-4333-8444-777777777777';
  const cwd = path.join(box.root, 'who');
  const sub = path.join(projectDir(cwd), conv, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(projectDir(cwd), `${conv}.jsonl`), line(undefined, 'w1', 'claude-opus-5-5'));
  fs.writeFileSync(path.join(sub, 'agent-c1.jsonl'), line('hoprig-coder', 'w2', 'claude-opus-5-5'));
  fs.writeFileSync(path.join(sub, 'agent-r1.jsonl'), line('hoprig-runner', 'w3', 'claude-sonnet-5-5'));
  const chat = { engine: { id: 'claude' }, conversationId: conv, cwd, profile: 'max', helpers: null };
  const { routes } = liveRoutes({ readJson: async () => ({}), HttpError: Error, onTick: () => () => {} }, { chatOr404: () => chat, bad: (m) => new Error(m), save() {}, remember() {}, choices: () => ({}), folderOf: () => box.root });
  const url = `/api/chats/${conv}/parts`;
  const r = routes.find(([m, re]) => m === 'GET' && re.test(url));
  const who = async () => {
    const o = await r[2]({}, r[1].exec(url));
    return { lead: o.lead && o.lead.on, ...Object.fromEntries(o.parts.map((p) => [p.agent, p.on])) };
  };
  // Helpers on another provider: the router noted kimi for the coder and, after kimi's limit, the paid key for the runner.
  saveRouterSessions({ [conv]: { profile: 'max', at: Date.now(), parts: { c1: 'kimi', r1: 'paid' } } });
  chat.helpers = { provider: 'kimi' };
  assert.deepEqual(await who(), { lead: 'Max', 'hoprig-coder': 'Kimi', 'hoprig-runner': 'Paid key' });
  // Helpers on the chat's own provider (models chosen for them there): no route, no note, so no row names a provider.
  saveRouterSessions({ [conv]: { profile: 'max', at: Date.now() } });
  chat.helpers = { provider: 'max', models: { runner: 'claude-sonnet-5-5' } };
  assert.deepEqual(await who(), { lead: undefined, 'hoprig-coder': undefined, 'hoprig-runner': undefined });
});

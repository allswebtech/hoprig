// A terminal session held at a question of its coding tool before it has started (Claude Code's "trust this folder",
// read from the screen by the deck: askcard.mjs noticeOnScreen) is an item of Needs you on the Operator, as a question
// the hook told is: no hook has written anything yet, so the board takes it from the card. Never one a decision may
// answer: he answers it in the terminal. Made-up providers in a temporary home.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('operator-notice-asks');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { defaultSources } = await import('../../src/operator/sources.mjs');
const { detectAsks } = await import('../../src/operator/detect/asks.mjs');
const { prepared } = await import('../../src/operator/decide-table.mjs');

const NOW = Date.parse('2026-12-05T08:00:00Z');
const notice = { kind: 'notice', notice: { type: 'trust', folder: '/made/up/shop', text: 'Claude Code asks whether you trust this folder.', detail: '', answers: ['Yes, I trust this folder', 'No, exit'], keys: ['1', '2'] }, source: 'screen', tool: '', engine: 'claude', key: 'trust', less: '' };
const card = (extra = {}) => ({ name: 'alpha', kind: 'claude', tool: 'claude', cwd: box.home, profile: { name: 'sub', label: 'Work sign-in' }, status: 'attention', statusAt: NOW - 6 * 60_000, askCard: notice, note: notice.notice.text, ...extra });

async function boardOf(cards) {
  saveConfig({ projectsDir: box.home, autoSwitch: { enabled: false, order: [] } });
  const ctx = { state: async () => ({ sessions: cards, profiles: [{ name: 'sub', label: 'Work sign-in' }] }), config: () => ({ projectsDir: box.home, server: {} }) };
  return { sessions: await defaultSources(ctx, { port: () => null }).sources.sessions() };
}

test('a session held at its tool\'s own question before it started is one item that opens the session', async () => {
  const board = await boardOf([card()]);
  const items = detectAsks(board, { now: NOW });
  assert.equal(items.length, 1, 'one item of Needs you');
  const [it] = items;
  assert.equal(it.kind, 'asks');
  assert.equal(it.subject, 'session alpha');
  assert.ok(it.facts.includes('the session waits for your answer to its question in its terminal'), it.facts.join('|'));
  assert.ok(it.facts.includes('waiting for 6 min'), it.facts.join('|'));
  assert.deepEqual(it.acts.map((a) => [a.id, a.label, a.href]), [['open', 'Open the session', '#/s/alpha']]);
});

test('a decision never answers it: no step is prepared for it, it stays his', async () => {
  const board = await boardOf([card()]);
  const [it] = detectAsks(board, { now: NOW });
  assert.deepEqual(prepared(it, board, { now: NOW, card: () => null }), []);
});

test('a session with no such question, or a card the hook told, adds nothing new', async () => {
  assert.deepEqual(detectAsks(await boardOf([card({ askCard: null, status: 'starting', note: null })]), { now: NOW }), []);
  const told = await boardOf([card({ askCard: { kind: 'permission', tool: 'Bash' }, status: 'attention' })]);
  assert.deepEqual(told.sessions[0].asks, [], 'a hook card comes with its run record\'s own asks, not from the card');
});

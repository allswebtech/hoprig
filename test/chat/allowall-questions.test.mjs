// "Allow everything" answers Claude Code's questions in the App by itself (src/chat/allanswer.mjs, src/chat/asks.mjs
// allAnswers) while the setting is Answer by itself (the default): the option marked "(Recommended)", every marked
// option of a question that takes several, else an answer that leaves the choice to the model. The answer goes back
// the way a click on the card sends it (answers in updatedInput), and the card closes as answered by Hoprig with what was
// chosen. With the setting at Ask me, or the chat not in Allow everything, the card waits as before. Against the stand-in
// Claude Code (fixtures/fake-claude.mjs).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const box = sandbox('allquestions');
test.after(() => box.cleanup());
const POSIX = process.platform === 'win32' ? 'the stand-in is POSIX' : false;

const { Chat } = await import('../../src/chat/chat.mjs');
const { LEFT_TO_IT, answersFor, saidLine } = await import('../../src/chat/allanswer.mjs');

const until = async (what, fn, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};

function newChat(o = {}) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
  const argsFile = path.join(cwd, '..', `${path.basename(cwd)}.args`);
  const c = new Chat({
    id: crypto.randomUUID(), cwd, profile: 'p', command: { command: process.execPath, args: [FAKE] }, hookWaitMs: 400,
    permissionMode: 'allowEverything', allEverything: () => true, allowBypass: () => true, handsOffConfig: () => ({}),
    resolveEnv: async () => ({ ...process.env, FAKE_CLAUDE_ARGS: argsFile }), ...o,
  });
  c.argsFile = argsFile;
  return c;
}
const logged = (c) => fs.readFileSync(c.argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const sentAnswers = (c) => logged(c).filter((x) => x.answer && x.answer.updatedInput).map((x) => x.answer.updatedInput.answers);
const closed = (c) => c.events.filter((e) => e.kind === 'ask-closed');
const ask = (input) => `askjson ${JSON.stringify(input)}`;
const Q = (question, labels, more = {}) => ({ question, header: 'H', multiSelect: false, options: labels.map((label) => ({ label, description: '' })), ...more });

async function answered(c, input) {
  const done = new Promise((r) => c.once('turn', r));
  await c.send(ask(input));
  await done;
  return { sent: sentAnswers(c).at(-1), close: closed(c).at(-1) };
}

test('answersFor: marked, unmarked, two marked where one may be chosen, several marked of a multi-select', () => {
  const a = answersFor({ questions: [
    Q('Which database?', ['SQLite', 'Postgres (Recommended)']),
    Q('Which name?', ['a', 'b']),
    Q('Which port?', ['80 (Recommended)', '8080 (Recommended)']),
    Q('Which checks?', ['lint (Recommended)', 'types', 'tests (Recommended)'], { multiSelect: true }),
    Q('Which theme?', ['light', 'dark (recommended)']),
  ] });
  assert.deepEqual(a.answers, {
    'Which database?': 'Postgres (Recommended)',
    'Which name?': LEFT_TO_IT,
    'Which port?': LEFT_TO_IT,
    'Which checks?': 'lint (Recommended), tests (Recommended)',
    'Which theme?': LEFT_TO_IT, // another wording is no mark (askcard.mjs MARK)
  });
  assert.equal(saidLine(a.lines.slice(0, 2)), 'Which database? → Postgres (Recommended) · Which name? → left to Claude to choose');
  assert.equal(answersFor({}), null);
  assert.equal(answersFor({ questions: [{ options: [] }] }), null);
});

test('a marked option: answered at once with it, as a click sends it; the card closes as answered by Hoprig', { skip: POSIX }, async (t) => {
  const c = newChat();
  t.after(() => c.stopAndWait());
  const { sent, close } = await answered(c, { questions: [Q('Which color?', ['Red', 'Blue (Recommended)'])] });
  assert.deepEqual(sent, { 'Which color?': 'Blue (Recommended)' });
  assert.equal(close.outcome, 'answered-all');
  assert.equal(close.said, 'Which color? → Blue (Recommended)');
  assert.deepEqual(close.answers, { 'Which color?': 'Blue (Recommended)' }, 'the page marks what was chosen');
  assert.equal(c.pending.size, 0, 'nothing waits');
  assert.match(c.events.filter((e) => e.kind === 'text').at(-1).text, /^You chose Blue \(Recommended\)\.$/);
});

test('no option marked: the answer leaves the choice to the model', { skip: POSIX }, async (t) => {
  const c = newChat();
  t.after(() => c.stopAndWait());
  const { sent, close } = await answered(c, { questions: [Q('Which color?', ['Red', 'Blue'])] });
  assert.deepEqual(sent, { 'Which color?': LEFT_TO_IT });
  assert.equal(close.said, 'Which color? → left to Claude to choose');
});

test('a multi-select question takes every marked option', { skip: POSIX }, async (t) => {
  const c = newChat();
  t.after(() => c.stopAndWait());
  const { sent } = await answered(c, { questions: [Q('Which checks?', ['lint (Recommended)', 'types', 'tests (Recommended)'], { multiSelect: true })] });
  assert.deepEqual(sent, { 'Which checks?': 'lint (Recommended), tests (Recommended)' });
});

test('several questions in one call: each answered, in one answer', { skip: POSIX }, async (t) => {
  const c = newChat();
  t.after(() => c.stopAndWait());
  const { sent, close } = await answered(c, { questions: [Q('Which color?', ['Red (Recommended)', 'Blue']), Q('Which size?', ['S', 'M'])] });
  assert.deepEqual(sent, { 'Which color?': 'Red (Recommended)', 'Which size?': LEFT_TO_IT });
  assert.equal(close.said, 'Which color? → Red (Recommended) · Which size? → left to Claude to choose');
  assert.equal(closed(c).length, 1, 'one card, one close');
});

test('the setting at Ask me, Bypass permissions alone, not accepted, a chat of Tia: the card waits for the person', { skip: POSIX }, async (t) => {
  for (const o of [{ allQuestions: () => 'ask' }, { permissionMode: 'bypassPermissions' }, { allEverything: () => false }, { byTia: true }]) {
    const c = newChat(o);
    t.after(() => c.stopAndWait());
    const done = new Promise((r) => c.once('turn', r));
    await c.send(ask({ questions: [Q('Which color?', ['Red', 'Blue (Recommended)'])] }));
    const q = await until('the card', () => c.events.find((e) => e.kind === 'ask' && c.pending.has(e.request)));
    assert.equal(closed(c).length, 0, JSON.stringify(o));
    c.answer(q.request, { allow: true, answers: { 'Which color?': 'Red' } });
    await done;
    assert.equal(closed(c).at(-1).outcome, 'allowed', JSON.stringify(o));
    assert.deepEqual(sentAnswers(c).at(-1), { 'Which color?': 'Red' });
  }
});

test('the setting at auto (said in so many words) answers as the default does', { skip: POSIX }, async (t) => {
  const c = newChat({ allQuestions: () => 'auto' });
  t.after(() => c.stopAndWait());
  const { close } = await answered(c, { questions: [Q('Which color?', ['Red (Recommended)', 'Blue'])] });
  assert.equal(close.outcome, 'answered-all');
});

// The three kinds of work that goes on by itself (src/work/kinds.mjs, web/kinds.js): named by who does the work. A
// closed list: every action a schedule may hold, every `by` a run file may hold and every rule that writes a line of
// Done by Tia has its kind; a value nobody listed has none (never Automation by default). The page's words are the
// server's, letter for letter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FakeElement, texts } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/work', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { KINDS, KIND_IDS, KIND_LISTS, kindName, kindOf, startedByOf } = await import('../../src/work/kinds.mjs');
const { RULE_IDS } = await import('../../src/operator/rules.mjs');

test('K1: three kinds, one name and one sentence each', () => {
  assert.deepEqual(KIND_IDS, ['rule', 'job', 'agent']);
  assert.deepEqual(KIND_IDS.map(kindName), ['Automation', 'AI automation', 'AI agent']);
  assert.equal(KINDS.rule.sentence, 'A fixed rule does the same steps every time. No AI, no tokens.');
  assert.equal(KINDS.job.sentence, 'At a set time or event an AI does the one job you wrote, then stops for your look. Tokens every run.');
  assert.equal(KINDS.agent.sentence, 'You give a goal. The AI chooses its own steps and keeps going inside your limits until it is done or you stop it. The most tokens.');
  assert.equal(kindName('toString'), null);
});

test('K1: the table: a schedule, a run, a Progress unit and a line of Done by Tia', () => {
  for (const type of ['start', 'send', 'alone']) assert.equal(kindOf({ action: { type } }), 'job', type);
  assert.equal(kindOf({ run: { by: 'owner' } }), 'job');
  assert.equal(kindOf({ run: { by: 'schedule' } }), 'job');
  assert.equal(kindOf({ run: { by: 'look' } }), 'job');
  assert.equal(kindOf({ run: { by: 'mission' } }), 'agent');
  assert.equal(kindOf({ unit: { type: 'run', by: 'schedule' } }), 'job');
  assert.equal(kindOf({ unit: { type: 'run', by: 'mission' } }), 'agent');
  assert.equal(kindOf({ unit: { type: 'session' } }), 'agent');
  assert.equal(kindOf({ unit: { type: 'workflow' } }), 'agent');
  assert.equal(kindOf({ line: { by: 'reopen' } }), 'rule');
  assert.equal(kindOf({ line: { by: 'record' } }), 'rule');
  assert.equal(kindOf({ line: { by: 'decide' } }), 'job');
});

test('K1: a closed list: every action cleanSchedule takes and every by a run file may hold has a kind', () => {
  // Read from the code that accepts them, so a new action or a new `by` fails here until it is given its kind.
  const settings = read('src/automation/settings.mjs');
  const body = settings.slice(settings.indexOf('export function cleanSchedule'), settings.indexOf('export function cleanAlone'));
  const actions = [...body.matchAll(/a\.type === '([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(actions)].sort(), ['alone', 'send', 'start'], 'the actions a schedule may hold were read');
  for (const type of actions) assert.ok(['rule', 'job', 'agent'].includes(kindOf({ action: { type } })), `the action ${type} has a kind`);
  const runs = read('src/work/runs.mjs');
  const check = runs.split('\n').find((l) => l.includes("throw bad('has a bad \"by\"')"));
  assert.ok(check, 'the check of a run file\'s by was found');
  const bys = [...check.matchAll(/r\.by !== '([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(bys.sort(), Object.keys(KIND_LISTS.run).sort(), 'every by a run file may hold, and no other');
  for (const by of bys) assert.ok(kindOf({ run: { by } }), `the run by ${by} has a kind`);
  // Every rule of Tia's writes a line by its id; each is code.
  for (const id of RULE_IDS) assert.equal(kindOf({ line: { by: id } }), 'rule', `the rule ${id}`);
  assert.deepEqual(Object.keys(KIND_LISTS.line).sort(), [...RULE_IDS, 'record', 'decide'].sort());
});

test('K1: an unknown value has no kind: it never falls to Automation', () => {
  assert.equal(kindOf({ action: { type: 'command' } }), null);
  assert.equal(kindOf({ run: { by: 'someone' } }), null);
  assert.equal(kindOf({ run: { by: '__proto__' } }), null);
  assert.equal(kindOf({ line: { by: 'toString' } }), null);
  assert.equal(kindOf({ unit: { type: 'run', by: 'x' } }), null);
  assert.equal(kindOf({ unit: { type: 'other' } }), null);
  assert.equal(kindOf(null), null);
  assert.equal(kindOf({}), null);
});

test('K1: who started a Progress unit, in words', () => {
  assert.equal(startedByOf({ type: 'run', by: 'schedule', scheduleLabel: 'Morning check' }), 'the schedule "Morning check"');
  assert.equal(startedByOf({ type: 'run', by: 'schedule', scheduleLabel: null }), 'a schedule');
  assert.equal(startedByOf({ type: 'run', by: 'owner' }), 'you (Do it)');
  assert.equal(startedByOf({ type: 'run', by: 'mission' }), "Tia's team");
  assert.equal(startedByOf({ type: 'session' }), 'you');
  assert.equal(startedByOf({ type: 'run', by: 'x' }), null);
});

test('K1: the page holds the same words, and its badge is the soft badge with the name and the sentence', async () => {
  const web = await import('../../web/kinds.js');
  for (const id of KIND_IDS) {
    assert.equal(web.KINDS[id].name, KINDS[id].name, id);
    assert.equal(web.KINDS[id].sentence, KINDS[id].sentence, id);
  }
  assert.deepEqual(Object.keys(web.KINDS), KIND_IDS);
  const b = web.kindBadge('job');
  assert.ok(b instanceof FakeElement);
  assert.equal(b.tag, 'span');
  assert.deepEqual(b.className.split(' ').sort(), ['badge', 'kind', 'soft']);
  assert.equal(texts(b).join(''), 'AI automation');
  assert.equal(b.getAttribute('title'), KINDS.job.sentence);
  assert.equal(web.kindBadge('nothing'), null, 'no badge for no kind');
  // The page file imports h only (the shared helper as it is), nothing of src/.
  const imports = [...read('web/kinds.js').matchAll(/^import .*$/gm)].map((m) => m[0]);
  assert.deepEqual(imports, ["import { h } from './lib.js';"]);
});

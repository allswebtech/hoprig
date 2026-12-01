// A Work mission's second fix of a task runs one kind of the model table up (src/models/kinds.json): a runner role's fix
// on the coder's model, a coder's on the thinker's, the thinker one effort higher; the task line says so. And no start
// path of the product picks a lower model or effort than the table's kind for a retry without saying it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FAKE, missionHome, standInBox } from './helpers.mjs';

const t = missionHome('mission-stepup');
test.after(() => t.cleanup());
const { saveConfig } = await import('../../src/config.mjs');
const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
const { workStore } = await import('../../src/work/store.mjs');
const { aloneRunner } = await import('../../src/work/alone.mjs');
const { writeProposal } = await import('../../src/work/proposals.mjs');
const { newRunId } = await import('../../src/work/runs.mjs');
const { missionEngine, fixNumber, fixChoice } = await import('../../src/mission/engine.mjs');
const { readMission } = await import('../../src/mission/file.mjs');
const { choiceOf, loadRoles, parseRole, stepUp } = await import('../../src/mission/roles.mjs');

const shop = path.join(t.projects, 'shop');
t.repo(shop, { 'README.md': '# shop\n', 'docs/plans/tasks.json': '{\n  "items": []\n}\n' });
t.arm();
const OK = [process.execPath, '-e', 'process.exit(0)'];
const cfg = {
  work: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' },
  missions: { on: true, projects: { shop: { on: true, test: OK } }, capUsd: 5, providers: ['key'], atOnce: 1 },
};
saveConfig(cfg);
const place = () => resolvePlace(cfg);
const store = () => workStore(place(), { projects: projectNames() });
const verdicts = path.join(t.root, 'verdicts');
const toolLog = path.join(t.root, 'tool.log');
process.env.FAKE_VERDICTS = verdicts;
process.env.FAKE_TOOL_LOG = toolLog;
const runner = aloneRunner({ config: () => cfg, command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }), settings: () => ({ atOnce: 1 }), minuteMs: 600, killGraceMs: 200 });
const planner = {
  async start(c) {
    const rec = { v: 1, id: newRunId(new Date()), place: 'x', goal: c.goal, project: c.project, state: 'working', reason: null };
    writeProposal(rec);
    return { proposal: rec };
  },
};
const logged = [];
// The model ids the provider serves, as the engine reads them (catalog.mjs knownModelsFor: a provider with no list read
// gives the three family names); a test below hands in a list that names Fable.
let served = ['opus', 'sonnet', 'haiku'];
const engine = missionEngine({ log: (x) => logged.push(x), models: () => served,
  config: () => cfg, runner, planner, providers: () => [{ name: 'key', kind: 'api' }], slots: () => 1, machine: () => null, box: () => standInBox,
  reopen: (id) => store().status(id, 'open'), accept: (id) => store().status(id, 'done'), tickMs: 3_600_000, gateWaitMs: 1500, regateMs: 300,
});
test.afterEach(() => assert.deepEqual(logged.splice(0), [], 'the engine logged no failure'));
test.after(async () => {
  await engine.close();
  await runner.close();
});

async function until(id, states, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.tick();
    const m = readMission(place(), id);
    if (m && states.includes(m.state)) return m;
    if (Date.now() > end) return m;
    await new Promise((r) => setTimeout(r, 150));
  }
}
/** One task of role `by`, sent back twice by its reviewer, then passed: the model and effort of each session it had. */
async function twiceSentBack(goal, by) {
  fs.writeFileSync(verdicts, 'FIX Say why in the file\nFIX Still not clear\nPASS\n');
  fs.writeFileSync(toolLog, '');
  const g = await engine.give({ goal, project: 'shop' });
  const ids = [(await store().add({ title: goal, project: 'shop', by, note: 'Files: notes.md' })).item.id];
  await engine.accepts.after(g.proposal.id, { plan: 'site-plan', tasks: ids });
  const m = await until(g.mission.id, ['done', 'waits', 'failed', 'stopped']);
  const calls = fs.readFileSync(toolLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => Array.isArray(c.args));
  const arg = (c, k) => (c.args.includes(k) ? c.args[c.args.indexOf(k) + 1] : null);
  return { m, x: m.tasks[0], sessions: calls.map((c) => ({ review: c.review, model: arg(c, '--model'), effort: arg(c, '--effort') })) };
}

test('a coder role: fix 1 on its own model, fix 2 one kind up (the thinker at high), and the task line says so', async () => {
  const { x, sessions } = await twiceSentBack('Add the price helper', 'developer');
  assert.equal(x.state, 'review', x.why);
  assert.deepEqual(x.runs.map((r) => r.kind), ['work', 'review', 'fix', 'review', 'fix', 'review']);
  const own = sessions.filter((s) => !s.review);
  assert.deepEqual(own, [
    { review: false, model: 'opus', effort: 'medium' },
    { review: false, model: 'opus', effort: 'medium' },
    { review: false, model: 'opus', effort: 'high' },
  ], 'work and fix 1 on the coder of the table, fix 2 on the thinker (Opus here: no provider list names Fable)');
  assert.ok(sessions.filter((s) => s.review).every((s) => s.model === 'opus' && s.effort === 'medium'), 'the reviewer stays on its own kind');
  const m = readMission(place(), (await import('../../src/mission/file.mjs')).listMissions(place()).missions.find((y) => y.tasks[0].id === x.id).id);
  const line = m.line.filter((l) => l.task === x.id).map((l) => l.words);
  assert.ok(line.includes('Fix 2 runs on Opus at high: fix 1 did not pass'), line.join('\n'));
  assert.deepEqual(x.lastFix, { model: 'opus', effort: 'high' }, 'the last fix\'s choice is kept: a later fix steps from it');
  assert.ok(line.some((w) => /^Fix started: developer on work\/.*, key, opus at high effort$/.test(w)), 'the start line names the model actually used');
  assert.equal(line.filter((w) => /^Fix \d runs on/.test(w)).length, 1, 'fix 1 says no step');
  assert.ok(line.includes('Fable is not served here: this runs on Opus at high'), `the fall is said: ${line.join('\n')}`);
  assert.equal(line.filter((w) => /is not served here/.test(w)).length, 1, 'only the stepped fix runs below its kind');
});

test('a provider that serves Fable: fix 2 of a coder role reaches it, on the provider\'s own ids, and no fall is said', async () => {
  served = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'];
  try {
    const { x, sessions } = await twiceSentBack('Add the tax helper', 'developer');
    assert.equal(x.state, 'review', x.why);
    assert.deepEqual(sessions.filter((s) => !s.review).map((s) => `${s.model}/${s.effort}`), ['claude-opus-5-5/medium', 'claude-opus-5-5/medium', 'claude-fable-5/high']);
    const m = readMission(place(), (await import('../../src/mission/file.mjs')).listMissions(place()).missions.find((y) => y.tasks[0].id === x.id).id);
    const line = m.line.filter((l) => l.task === x.id).map((l) => l.words);
    assert.ok(line.includes('Fix 2 runs on claude-fable-5 at high: fix 1 did not pass'), line.join('\n'));
    assert.ok(!line.some((w) => /is not served here/.test(w)), line.join('\n'));
  } finally {
    served = ['opus', 'sonnet', 'haiku'];
  }
});

test('his own model in the settings wins on a provider that serves Fable: no step to another model, no fall said', async () => {
  served = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'];
  cfg.missions.model = 'sonnet';
  saveConfig(cfg);
  try {
    const { x, sessions } = await twiceSentBack('Add the fee helper', 'developer');
    assert.equal(x.state, 'review', x.why);
    assert.deepEqual(sessions.filter((s) => !s.review).map((s) => `${s.model}/${s.effort}`), ['sonnet/medium', 'sonnet/medium', 'sonnet/high']);
    const m = readMission(place(), (await import('../../src/mission/file.mjs')).listMissions(place()).missions.find((y) => y.tasks[0].id === x.id).id);
    assert.ok(!m.line.some((l) => l.task === x.id && /is not served here/.test(l.words)));
  } finally {
    served = ['opus', 'sonnet', 'haiku'];
    cfg.missions.model = null;
    saveConfig(cfg);
  }
});

test('a provider whose map sends every Claude name to another company: the run goes on, and the task line says it once per start', async () => {
  const { writeProfile, deleteProfile } = await import('../../src/profiles.mjs');
  served = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
  writeProfile('key', { models: 'claude-*=other-model-9' });
  try {
    const { x, sessions } = await twiceSentBack('Add the rate helper', 'developer');
    assert.equal(x.state, 'review', x.why);
    assert.deepEqual(sessions.filter((s) => !s.review).map((s) => `${s.model}/${s.effort}`), ['opus/medium', 'opus/medium', 'opus/high'], 'the runs go on as before');
    const m = readMission(place(), (await import('../../src/mission/file.mjs')).listMissions(place()).missions.find((y) => y.tasks[0].id === x.id).id);
    const line = m.line.filter((l) => l.task === x.id).map((l) => l.words);
    // Every start (work, the reviews, fix 1, fix 2) on that provider has the line once, just before its start line.
    const starts = line.map((w, i) => [w, i]).filter(([w]) => /^(Started|Fix started|Review started): /.test(w));
    assert.equal(starts.length, 6, line.join('\n'));
    assert.equal(line.filter((w) => /^No Claude model is served here/.test(w)).length, starts.length, `once per start: ${line.join('\n')}`);
    for (const [w, i] of starts) {
      const effort = / at (\w+) effort$/.exec(w)[1];
      assert.equal(line[i - 1], `No Claude model is served here: this runs on other-model-9 at ${effort}`, `before "${w}"`);
    }
    assert.ok(starts.some(([w]) => / at high effort$/.test(w)), 'the stepped fix says its own effort');
    assert.ok(!line.some((w) => /is not served here: this runs on Opus/.test(w)), 'no Claude fall is claimed where no Claude model is served');
  } finally {
    deleteProfile('key');
    served = ['opus', 'sonnet', 'haiku'];
  }
});

test('a runner role: fix 2 runs on the coder of the table', async () => {
  const { sessions } = await twiceSentBack('Write the about page', 'writer');
  assert.deepEqual(sessions.filter((s) => !s.review).map((s) => `${s.model}/${s.effort}`), ['sonnet/low', 'sonnet/low', 'opus/medium']);
});

test('fix 3 and later step up from the fix before it, never below it; "again" only at the same level', () => {
  const dev = roles.get('developer');
  const first = choiceOf(dev);
  assert.equal(fixChoice(dev, first, null, 1), null, 'fix 1: the role\'s own choice');
  const f2 = fixChoice(dev, first, first, 2);
  assert.deepEqual(f2, { model: 'opus', effort: 'high', stepped: 'kind', kind: 'thinker' });
  const f3 = fixChoice(dev, first, { model: f2.model, effort: f2.effort }, 3);
  assert.deepEqual(f3, { model: 'opus', effort: 'xhigh', stepped: 'effort' }, 'one step above fix 2, not fix 2 again said as a step');
  const f4 = fixChoice(dev, first, { model: f3.model, effort: f3.effort }, 4);
  assert.deepEqual(f4, { model: 'opus', effort: 'max', stepped: 'effort' });
  assert.deepEqual(fixChoice(dev, first, { model: 'opus', effort: 'max' }, 5), { model: 'opus', effort: 'max', stepped: null }, 'the same level: said "again"');
  // A last fix below the role's own choice (the settings changed since): from the role's choice, never lower.
  assert.deepEqual(fixChoice(dev, first, { model: 'haiku', effort: 'low' }, 3), f2);
  // His own model: kept; a last fix on another model is not stepped from.
  assert.deepEqual(fixChoice(dev, { model: 'sonnet', effort: 'medium' }, { model: 'sonnet', effort: 'high' }, 3, { own: true }), { model: 'sonnet', effort: 'xhigh', stepped: 'effort' });
  assert.deepEqual(fixChoice(dev, { model: 'sonnet', effort: 'medium' }, { model: 'opus', effort: 'high' }, 3, { own: true }), { model: 'sonnet', effort: 'high', stepped: 'effort' });
});

test('a fix sent to another provider by a limit steps from the fix before by family, on that provider\'s own ids', async () => {
  const { pickTiers } = await import('../../src/models/tiers.mjs');
  const dev = roles.get('developer');
  const tiers = pickTiers({ models: ['opus', 'sonnet', 'haiku'].map((id) => ({ id })) });
  const first = choiceOf(dev, tiers);
  // Fable on the provider before; this one has none: from its own choice, so the fall is said, never the other id.
  assert.deepEqual(fixChoice(dev, first, { model: 'claude-fable-5-2', effort: 'xhigh' }, 3, { tiers }), { model: 'opus', effort: 'high', stepped: 'kind', kind: 'thinker' });
  // The same family under another id: never below the fix before.
  assert.deepEqual(fixChoice(dev, first, { model: 'claude-opus-5-5', effort: 'xhigh' }, 4, { tiers }), { model: 'opus', effort: 'max', stepped: 'effort' });
});

test('the fix number counts the fixes of the gate and of the reviewer together', () => {
  assert.equal(fixNumber({ fixes: 1, gateFails: 0 }), 1);
  assert.equal(fixNumber({ fixes: 0, gateFails: 1 }), 1, 'a gate that failed after the work: fix 1');
  assert.equal(fixNumber({ fixes: 1, gateFails: 1 }), 2, 'a gate fix, then a reviewer fix: the second fix');
  assert.equal(fixNumber({ fixes: 2, gateFails: 1 }), 3);
});

const roles = loadRoles();
const RANK = ['haiku', 'sonnet', 'opus', 'fable'];
const EFF = ['low', 'medium', 'high', 'xhigh', 'max'];
/** A choice `b` is never below `a`: a higher family, or the same with an effort not lower; `strict`: one of them higher. */
function notLower(a, b, strict = false) {
  const ra = RANK.indexOf(a.model);
  const rb = RANK.indexOf(b.model);
  if (rb !== ra) return rb > ra;
  const ea = EFF.indexOf(a.effort);
  const eb = EFF.indexOf(b.effort);
  return strict ? eb > ea : eb >= ea;
}

test('stepUp: one kind up for every product role, the effort up at the top, never lower', () => {
  for (const name of ['developer', 'tester', 'writer', 'researcher', 'ops']) {
    const role = roles.get(name);
    const from = choiceOf(role);
    const up = stepUp(role, from);
    assert.ok(notLower(from, up, true), `${name}: ${JSON.stringify(from)} → ${JSON.stringify(up)}`);
  }
  const thinkerRole = { ...roles.get('developer'), work: 'unknown' };
  assert.deepEqual(stepUp(thinkerRole, choiceOf(thinkerRole)), { model: 'opus', effort: 'xhigh', stepped: 'effort' }, 'the thinker: its model one effort higher');
  // A provider whose list names Fable: the coder's fix 2 runs on it.
  const tiers = { fast: 'haiku', strong: 'sonnet', strongest: 'opus', top: 'fable', fell: [], efforts: {} };
  assert.deepEqual(stepUp(roles.get('developer'), choiceOf(roles.get('developer'), tiers), { tiers }), { model: 'fable', effort: 'high', stepped: 'kind', kind: 'thinker' });
  // A role file's own override that is above its kind: never down to the table, its effort goes up instead.
  const high = parseRole(fs.readFileSync(new URL('../../roles/developer/ROLE.md', import.meta.url), 'utf8').replace(/^work: code$/m, 'work: code\nmodel-code: fable/high'), 'developer');
  assert.deepEqual(choiceOf(high), { model: 'fable', effort: 'high' });
  assert.deepEqual(stepUp(high, choiceOf(high)), { model: 'fable', effort: 'xhigh', stepped: 'effort' });
  // His own model in the settings: kept; only the effort goes up.
  assert.deepEqual(stepUp(roles.get('writer'), { model: 'haiku', effort: 'low' }, { own: true }), { model: 'haiku', effort: 'medium', stepped: 'effort' });
  // Nothing higher at all: the same choice, said as such.
  assert.deepEqual(stepUp(thinkerRole, { model: 'opus', effort: 'max' }), { model: 'opus', effort: 'max', stepped: null });
});

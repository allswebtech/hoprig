// Never down: no start path of the product picks a lower model or effort than the table's kind (src/models/kinds.json)
// for a start, a retry or a fallback without the line that says it. Walked over every caller of the table: Lead model's
// helpers (tiers.mjs pickTiers, agentsFor, costLine, leadWords; parts on other providers take the same tiers), Work
// missions' run and fix (roles.mjs choiceOf, stepUp), Tia's start (worktool.mjs choiceForKind, choiceAfterBack,
// lowerWords), and the step itself (kindUp), on lists that have every tier, lack some, or hold only one model.
import assert from 'node:assert/strict';
import test from 'node:test';
import { choiceAfterBack, choiceForKind, lowerWords } from '../../src/assistant/worktool.mjs';
import { choiceOf, loadRoles, stepUp } from '../../src/mission/roles.mjs';
import { KINDS, TIERS, agentsFor, costLine, effortFor, kindUp, leadWords, pickTiers, tierOf } from '../../src/models/tiers.mjs';

const EFF = ['low', 'medium', 'high', 'xhigh', 'max'];
const LISTS = {
  all: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'],
  noFable: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
  bare: ['haiku', 'sonnet', 'opus'],
  noSonnet: ['claude-haiku-5-5', 'claude-opus-5-5'],
  noOpus: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  sonnetOnly: ['claude-sonnet-5-5'],
  haikuOnly: ['claude-haiku-5-5'],
};
const view = (ids) => ({ models: ids.map((id) => ({ id, label: '' })) });
const rank = (m) => TIERS.indexOf(tierOf({ id: m }));
const KIND_OF = { mechanical: 'runner', code: 'coder', unknown_cause: 'thinker' };

test('Lead model: each helper runs on its kind\'s tier or higher; lower only where nothing is higher, and the line says it', () => {
  for (const [name, ids] of Object.entries(LISTS)) {
    const tiers = pickTiers(view(ids));
    const agents = agentsFor(tiers);
    const line = costLine(tiers);
    for (const k of KINDS.kinds) {
      const a = agents[`hoprig-${k.id}`];
      assert.equal(a.model, tiers[k.tier], `${name}: the helper takes its tier's pick`);
      if (rank(a.model) < TIERS.indexOf(k.tier)) {
        assert.ok(!ids.some((id) => rank(id) >= TIERS.indexOf(k.tier)), `${name}/${k.id}: lower although a model that high is listed`);
        assert.ok(tiers.fell.some((f) => f.tier === k.tier), `${name}/${k.id}: the fall is kept`);
        const one = new Set(KINDS.kinds.map((x) => tiers[x.tier])).size === 1;
        assert.ok(one ? /every part runs on/.test(line) : line.includes(`it has no ${k.tier} model`) || line.includes(`${KINDS.names.top} is not served here`), `${name}/${k.id}: the line says it: ${line}`);
      }
      if (a.effort && EFF.indexOf(a.effort) < EFF.indexOf(k.effort)) assert.match(line, new RegExp(`no ${k.effort} effort for`), `${name}/${k.id}: a lower effort is said`);
    }
    assert.match(leadWords(tiers), /give the retry to the next helper up .*never a lower one/, `${name}: the lead's retry rule`);
  }
});

test('a provider that lists efforts without the kind\'s own: a lower effort is said on the line', () => {
  const tiers = pickTiers({ models: [{ id: 'claude-sonnet-5-5', label: '', efforts: ['medium'] }, { id: 'claude-opus-5-5', label: '', efforts: ['low', 'max'] }] });
  const line = costLine(tiers);
  for (const k of KINDS.kinds) {
    const e = effortFor(k, tiers);
    if (e && EFF.indexOf(e) < EFF.indexOf(k.effort)) assert.match(line, new RegExp(`no ${k.effort} effort for ${tiers[k.tier]}`), line);
  }
});

test('Work missions: a run on its kind\'s tier; a fix after the first never lower than the run', () => {
  const roles = loadRoles();
  for (const [name, ids] of Object.entries(LISTS)) {
    const tiers = pickTiers(view(ids));
    for (const role of [...roles.values()].filter((r) => r.name !== 'reviewer')) {
      const run = choiceOf(role, tiers);
      const k = KINDS.kinds.find((x) => x.id === { run: 'runner', code: 'coder' }[role.work]);
      assert.equal(run.model, tiers[k.tier], `${name}/${role.name}`);
      const up = stepUp(role, run, { tiers });
      const higher = rank(up.model) > rank(run.model) || (rank(up.model) === rank(run.model) && EFF.indexOf(up.effort) > EFF.indexOf(run.effort));
      const same = up.model === run.model && up.effort === run.effort;
      assert.ok(higher || (same && up.stepped === null), `${name}/${role.name}: ${JSON.stringify(run)} → ${JSON.stringify(up)}`);
    }
  }
  // Without a provider list (the engine today): the bare aliases, and the step is up as well.
  for (const role of roles.values()) {
    const run = choiceOf(role);
    const up = stepUp(role, run);
    assert.ok(rank(up.model) > rank(run.model) || EFF.indexOf(up.effort) > EFF.indexOf(run.effort), role.name);
  }
});

test('the step itself: kindUp is never lower than the kind it starts from, on every list and effort', () => {
  for (const [name, ids] of Object.entries(LISTS)) {
    const tiers = pickTiers(view(ids));
    for (const k of KINDS.kinds) {
      for (const e of EFF) {
        const up = kindUp(k.id, tiers, e);
        const from = tiers[k.tier];
        const ok = rank(up.model) > rank(from) || (up.model === from && EFF.indexOf(up.effort) >= EFF.indexOf(e));
        assert.ok(ok, `${name}/${k.id}@${e}: ${JSON.stringify(up)}`);
        if (up.stepped === null) assert.equal(up.effort, e, 'nothing higher: the same effort, not a lower one');
      }
    }
  }
});

test('Tia: her start on the kind\'s tier, lower only with the card line; a sent-back task never below her kind', () => {
  for (const [name, ids] of Object.entries(LISTS)) {
    for (const kind of Object.keys(KIND_OF)) {
      const k = KINDS.kinds.find((x) => x.id === KIND_OF[kind]);
      const pick = choiceForKind(kind, ids);
      const words = lowerWords(kind, pick);
      if (rank(pick.model) < TIERS.indexOf(k.tier)) {
        assert.ok(!ids.some((id) => rank(id) >= TIERS.indexOf(k.tier)), `${name}/${kind}`);
        assert.equal(words, `${KINDS.names[k.tier]} is not served here: this runs on ${KINDS.names[tierOf({ id: pick.model })]} at ${pick.effort}`);
      } else assert.equal(words, null, `${name}/${kind}: no line when the model is not lower`);
      for (const last of ids.map((id) => ({ model: id, effort: 'medium' }))) {
        const r = choiceAfterBack(pick, last, ids);
        assert.ok(rank(r.model) > rank(pick.model) || (rank(r.model) === rank(pick.model) && EFF.indexOf(r.effort) >= EFF.indexOf(pick.effort)), `${name}/${kind} after ${last.model}: below her kind`);
        assert.ok(rank(r.model) > rank(last.model) || (rank(r.model) === rank(last.model) && EFF.indexOf(r.effort) >= EFF.indexOf(last.effort)), `${name}/${kind} after ${last.model}: below the run sent back`);
      }
    }
  }
});

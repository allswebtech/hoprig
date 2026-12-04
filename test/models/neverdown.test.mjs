// Never down: no start path of the product picks a lower model or effort than the table's kind (src/models/kinds.json)
// for a start, a retry or a fallback without the line that says it. Walked over every caller of the table: Lead model's
// helpers (tiers.mjs pickTiers, agentsFor, costLine, leadWords; parts on other providers take the same tiers), Work
// missions' run and fix (roles.mjs choiceOf, stepUp, on the provider's served tiers as the engine reads them, with the
// task line's words), Tia's start (worktool.mjs choiceForKind, choiceAfterBack,
// lowerWords), and the step itself (kindUp), on lists that have every tier, lack some, or hold only one model.
import assert from 'node:assert/strict';
import test from 'node:test';
import { choiceAfterBack, choiceForKind, lowerKindWords, lowerWords, noClaudeWords, servedTiers } from '../../src/assistant/worktool.mjs';
import { choiceOf, kindOf, loadRoles, stepUp } from '../../src/mission/roles.mjs';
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
        assert.ok(one ? /every part runs on/.test(line) : line.includes(`it has no ${KINDS.names[k.tier]} model`) || line.includes(`${KINDS.names.top} is not served here`), `${name}/${k.id}: the line says it: ${line}`);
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

test('Work missions\' start paths: on the served tiers the engine reads, a run or a stepped fix lower than its kind only with the task line', () => {
  const roles = loadRoles();
  const LISTS2 = { ...LISTS, bareFable: ['haiku', 'sonnet', 'opus', 'fable'], fallback: ['opus', 'sonnet', 'haiku'] };
  // Auto's rule on the same lists (tiers.mjs servedTier): a provider whose map sends Fable to Opus, one whose last check
  // refused Fable, one whose map sends every Claude name to another company's model (below every Claude tier).
  const prof = (models) => ({ name: 'p', kind: 'api', models, env: {} });
  const refusedFable = { rows: [{ asks: 'claude-fable-5', also: ['claude-fable-5', 'fable'], sends: 'claude-fable-5', verdict: 'refused' }] };
  const CASES = [];
  for (const [name, ids] of Object.entries(LISTS2)) {
    CASES.push([name, ids, null, null, ids]);
    const noTop = ids.filter((id) => rank(id) !== TIERS.indexOf('top'));
    CASES.push([`${name}+fableMapped`, ids, prof('claude-fable-*=claude-opus-5-5,fable=claude-opus-5-5'), null, noTop]);
    CASES.push([`${name}+fableRefused`, ids, null, refusedFable, noTop]);
    CASES.push([`${name}+allRefused`, ids, null, { rows: [...ids, 'haiku', 'sonnet', 'opus', 'fable'].map((id) => ({ asks: id, also: [id], sends: id, verdict: 'refused' })) }, []]);
    CASES.push([`${name}+otherCompany`, ids, prof('claude-*=some-other-model,haiku=some-other-model,sonnet=some-other-model,opus=some-other-model,fable=some-other-model'), null, []]);
  }
  for (const [name, listed, profile, check, ids] of CASES) {
    // The engine's own way (engine.mjs tiersOf): worktool.mjs servedTiers on the provider's ids, as Tia's start reads them,
    // each model by Auto's rule; `ids`: what the provider really serves at its own tier.
    const tiers = servedTiers(listed, profile, check);
    if (!ids.length) {
      assert.equal(tiers.missing, true, `${name}: nothing of a Claude tier is served, the engine reads no tiers`);
      // The engine's start then runs on the bare names (no tiers), never silently: the task line says what it runs on.
      for (const role of roles.values()) {
        const run = choiceOf(role);
        for (const c of [run, stepUp(role, run)]) {
          // Where the map tells no other model (every name refused by its check): the Claude name it is sent for.
          const runsOn = check ? `the model this provider sends for ${KINDS.names[tierOf({ id: c.model })]}` : `some-other-model at ${c.effort}`;
          assert.equal(noClaudeWords(c, listed, profile, check), `No Claude model is served here: this runs on ${runsOn}`, `${name}/${role.name}`);
        }
      }
      continue;
    }
    for (const role of roles.values()) assert.equal(noClaudeWords(choiceOf(role, tiers), listed, profile, check), null, `${name}/${role.name}: a Claude tier is served, no such line`);
    for (const role of roles.values()) {
      const run = choiceOf(role, tiers);
      const up = stepUp(role, run, { tiers });
      for (const [kindId, c] of [[kindOf(role), run], [up.stepped === 'kind' ? up.kind : null, up]]) {
        if (!kindId) continue;
        const k = KINDS.kinds.find((x) => x.id === kindId);
        const words = lowerKindWords(kindId, c);
        if (rank(c.model) < TIERS.indexOf(k.tier)) {
          assert.ok(!ids.some((id) => rank(id) >= TIERS.indexOf(k.tier)), `${name}/${role.name}/${kindId}: lower although a model that high is served`);
          assert.equal(words, `${KINDS.names[k.tier]} is not served here: this runs on ${KINDS.names[tierOf({ id: c.model })]} at ${c.effort}`, `${name}/${role.name}/${kindId}`);
        } else assert.equal(words, null, `${name}/${role.name}/${kindId}: no line when the model is not lower`);
      }
      // The top model is reached where it is served: a coder's stepped fix runs on Fable.
      if (role.work === 'code' && ids.some((id) => rank(id) === TIERS.indexOf('top'))) assert.equal(rank(up.model), TIERS.indexOf('top'), `${name}/${role.name}: Fable is served, the stepped fix reaches it`);
    }
  }
});

// ---- Auto (design E, E7): no start path of Auto puts work on a provider under the kind's tier without the line ----

test('Auto: choose() over the four tiers; a provider that maps Fable to Opus is under hard thinking, another one first', async () => {
  const { choose } = await import('../../src/router/choose.mjs');
  const plan = (id, models, o = {}) => ({ id, name: id, billing: 'plan', models, windows: { fiveHour: { left: 80 } }, ...o });
  const opusOnly = plan('Plan A', { strongest: 'claude-opus-5-5' }, { windows: { fiveHour: { left: 95 } } });
  const fable = plan('Plan B', { top: 'claude-fable-5' }, { windows: { fiveHour: { left: 30 } } });
  const r = choose({ now: 0, providers: [opusOnly, fable] }, { tier: 'top' });
  assert.equal(r.chosen.id, 'Plan B', 'the one that serves Fable, though the other has more room');
  assert.match(r.filtered.find((f) => f.id === 'Plan A').reason, /serves no model of Fable level/);
  for (const kind of KINDS.kinds) {
    const got = choose({ now: 0, providers: [opusOnly, fable] }, { tier: kind.tier });
    assert.ok(TIERS.indexOf(got.chosen.tier) >= TIERS.indexOf(kind.tier), `${kind.id}: ${JSON.stringify(got.chosen)}`);
  }
});

test('Auto: the router facts give each provider the tier it really serves (its map, its check, another company)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-neverdown-auto-'));
  process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
  try {
    const { routerFacts } = await import('../../src/router/facts.mjs');
    const R = await import('../../src/router.mjs');
    const profiles = [
      { name: 'plana', label: 'Plan A', kind: 'api', models: 'claude-fable-*=claude-opus-5-5', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_AUTH_TOKEN: 'x' } },
      { name: 'planb', label: 'Plan B', kind: 'api', models: 'claude-*=some-other-model', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_AUTH_TOKEN: 'x' } },
      { name: 'planc', label: 'Plan C', kind: 'api', models: '', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/', ANTHROPIC_AUTH_TOKEN: 'x' } },
    ];
    fs.mkdirSync(path.join(tmp, 'state', 'providers'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'state', 'providers', 'checks.json'), JSON.stringify({ planc: { rows: [{ asks: 'claude-fable-5', also: ['claude-fable-5'], sends: 'claude-fable-5', verdict: 'refused' }] } }));
    const f = routerFacts(profiles, { now: Date.now(), model: 'claude-fable-5', isAnthropic: R.isAnthropicAccount, mapModel: R.mapModel });
    assert.deepEqual(f.providers.map((p) => p.models), [{ strongest: 'claude-opus-5-5' }, {}, {}]);
    const { choose } = await import('../../src/router/choose.mjs');
    const r = choose(f, { tier: 'top', byClaudeCode: true });
    // None serves Fable and none is Anthropic's own: the lower one comes only from his order, and the sentence says it.
    assert.equal(r.lowerTier, true);
    assert.match(r.sentence, /carried on with Plan A, which is below Fable, because it is in your order\./);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Auto: a lower provider only from the order, with the line; where Hoprig chooses the router takes it then, not the first of the order', async () => {
  const { decide } = await import('../../src/router/sticky.mjs');
  const lower = { chosen: { id: 'k' }, lowerTier: true, how: 'lower-tier', sentence: 'Every Claude provider is at its limit; carried on with Plan K, which is below Opus, because it is in your order.' };
  const d = decide({ mode: 'choose', order: ['a', 'k'], current: null, choose: () => lower });
  assert.equal(d.to, 'k');
  assert.equal(d.lower, true, 'the router says it in its log line');
  assert.match(lower.sentence, /because it is in your order/);
});

test('Auto, My order: a weaker provider first in the order is his word, and the sentence says so', async () => {
  const { orderWordLine } = await import('../../src/autoswitch.mjs');
  assert.equal(orderWordLine('Opus'), 'It has no model as strong as Opus, so work runs on a weaker model there. To change that, move another provider to the top.');
});

// "Lead model": the tiers picked from a provider's own list (src/models/tiers.mjs), a tier that falls to the next,
// the line said before the start, and the helpers Claude Code is given (its agent definitions: model and effort, and the
// tools the runner starts without).
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('tiers');
test.after(() => box.cleanup());
const { BROWSER_CHECKS, KINDS, RUNNER_DENY, TIERS, agentsFor, asBefore, costLine, leadWords, pickTiers, tierOf, withoutDeny } = await import('../../src/models/tiers.mjs');
const { fitStart } = await import('../../src/models/lead.mjs');
const { CMD_LINE_MAX, overCmdLine, windowsSpawnPlan } = await import('../../src/winspawn.mjs');
const { modelsFor } = await import('../../src/models/catalog.mjs');

test('the table of kinds is data: three kinds on the tiers above the fast one, the running one at low effort, the hard one at high', () => {
  assert.deepEqual(TIERS, ['fast', 'strong', 'strongest', 'top']);
  assert.deepEqual(KINDS.kinds.map((k) => [k.id, k.tier, k.effort]), [['runner', 'strong', 'low'], ['coder', 'strongest', 'high'], ['thinker', 'top', 'xhigh']]);
  assert.ok(!KINDS.kinds.some((k) => k.effort === 'max'), 'the highest effort is no kind\'s default');
});

test('a subscription: sonnet runs, opus codes, fable thinks', async () => {
  const t = pickTiers(await modelsFor({ name: 'team', kind: 'subscription', env: {} }));
  assert.deepEqual([t.fast, t.strong, t.strongest, t.top, t.fell], ['haiku', 'sonnet', 'opus', 'fable', []]);
  assert.equal(costLine(t), 'Running and recording: Sonnet, low effort\nWriting and reviewing code: Opus, high effort\nHard thinking: Fable, xhigh effort');
});

test('CHATREST-6: the line names the kind first, then the model and its effort, never a tier word', () => {
  const t = pickTiers({ models: [{ id: 'haiku', label: '' }, { id: 'sonnet', label: '' }, { id: 'opus', label: '' }, { id: 'fable', label: '' }] });
  assert.equal(costLine(t), 'Running and recording: Sonnet, low effort\nWriting and reviewing code: Opus, high effort\nHard thinking: Fable, xhigh effort');
  const relay = costLine(pickTiers({ models: [{ id: 'relay-sonnet-2' }, { id: 'relay-opus-3' }] }));
  assert.equal(relay, 'Running and recording: relay-sonnet-2, low effort\nWriting and reviewing code: relay-opus-3, high effort\nHard thinking: relay-opus-3, xhigh effort (Fable is not served here)', 'a gateway id is shown as it is');
  const noOpus = costLine(pickTiers({ models: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-fable-5' }] }));
  assert.match(noOpus, /^Writing and reviewing code: claude-fable-5, high effort \(it has no Opus model\)$/m, 'a fall names the family, not the tier');
  for (const line of [costLine(t), relay, noOpus]) assert.doesNotMatch(line, /\b(Fast|Strong|Strongest|Top),|\b(fast|strong|strongest|top) model/, line);
});

test('a gateway: the tiers from its own ids and labels, else from the profile\'s model variables', () => {
  const view = { models: [{ id: 'relay-main-2', label: 'Relay Main 2' }, { id: 'claude-haiku-5-5', label: 'x' }, { id: 'claude-opus-5-5', label: 'y' }] };
  const t = pickTiers(view, { env: { ANTHROPIC_DEFAULT_SONNET_MODEL: 'relay-main-2' } });
  assert.deepEqual([t.fast, t.strong, t.strongest], ['claude-haiku-5-5', 'relay-main-2', 'claude-opus-5-5']);
  assert.equal(tierOf({ id: 'claude-fable-5' }), 'top');
  assert.equal(tierOf({ id: 'relay-1', label: 'Relay Sonnet' }), 'strong', 'a label names the family too');
  assert.equal(tierOf({ id: 'haikuish-1' }), null, 'a word only inside another is no family');
});

test('a tier the provider lacks falls to the next it has, and the line says so before the start', () => {
  const t = pickTiers({ models: [{ id: 'claude-sonnet-5-5', label: 'Sonnet' }] });
  assert.deepEqual([t.fast, t.strong, t.strongest, t.top], ['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(t.fell, [{ tier: 'fast', to: 'strong' }, { tier: 'strongest', to: 'strong' }, { tier: 'top', to: 'strong' }]);
  assert.equal(costLine(t), 'This provider has one model: every part runs on claude-sonnet-5-5, so Lead saves nothing here.', 'one model: one sentence, not the same id three times');
  assert.equal(costLine(pickTiers({ models: [{ id: 'relay-sonnet-2' }, { id: 'relay-opus-3' }] })), 'Running and recording: relay-sonnet-2, low effort\nWriting and reviewing code: relay-opus-3, high effort\nHard thinking: relay-opus-3, xhigh effort (Fable is not served here)', 'one short line per kind');
  const none = pickTiers({ models: [{ id: 'relay-1', label: 'relay-1' }] });
  assert.equal(none.missing, true);
  assert.match(costLine(none), /names no Haiku, Sonnet or Opus model, so Lead model will not split the work on this provider/);
  assert.deepEqual(agentsFor(none), {}, 'no helper without a tier');
});

test('the helpers: one agent definition per kind with its model and effort, no key and no address in them', () => {
  const t = pickTiers({ models: [{ id: 'haiku', label: '' }, { id: 'sonnet', label: '' }, { id: 'opus', label: '' }] });
  const a = agentsFor(t);
  assert.deepEqual(Object.keys(a), ['hoprig-runner', 'hoprig-coder', 'hoprig-thinker']);
  assert.deepEqual(Object.values(a).map((x) => [x.model, x.effort]), [['sonnet', 'low'], ['opus', 'high'], ['opus', 'xhigh']], 'Fable is not in this list: hard thinking is Opus');
  assert.deepEqual(Object.values(a).map((x) => Object.keys(x).sort()), [['description', 'disallowedTools', 'effort', 'model', 'prompt'], ['description', 'effort', 'model', 'prompt'], ['description', 'effort', 'model', 'prompt']], 'only the runner has a deny list');
  assert.ok(!/key|token|http|password/i.test(JSON.stringify(a)), 'nothing secret or an address');
  assert.match(leadWords(t), /hoprig-runner/);
  assert.doesNotMatch(leadWords(t), /highest effort/, 'no helper can be given it: the line is gone');
  assert.match(leadWords(t), /Never pass a model or an effort when you call a helper/, 'a model passed with the call would win over the helper\'s own');
});

test('B4: only the runner has a deny list, never a tools list, so it keeps the connector (MCP) tools of the chat', () => {
  for (const ids of [['haiku', 'sonnet', 'opus', 'fable'], ['claude-sonnet-5-5'], ['relay-sonnet-2', 'relay-opus-3']]) {
    const a = agentsFor(pickTiers({ models: ids.map((id) => ({ id, label: '' })) }));
    assert.deepEqual(Object.entries(a).filter(([, x]) => 'disallowedTools' in x).map(([n]) => n), ['hoprig-runner'], ids.join(','));
    // Claude Code gives a helper the session's MCP tools only when its definition has no `tools` (measured: with one,
    // a stub connector's tool was gone from the runner; with the deny list it stays).
    assert.ok(Object.values(a).every((x) => !('tools' in x)), 'no helper has a tools list');
    assert.deepEqual(a['hoprig-runner'].disallowedTools, [...RUNNER_DENY]);
    assert.notEqual(a['hoprig-runner'].disallowedTools, RUNNER_DENY, 'a copy: a change to one start never reaches the next');
  }
  assert.ok(RUNNER_DENY.includes('Agent'), 'the largest definition at a helper start, never used by a runner part');
  assert.ok(!RUNNER_DENY.some((t) => /^mcp__/.test(t)), 'no connector tool is taken away');
  for (const t of ['Bash', 'PowerShell', 'Read', 'Write', 'Edit', 'Skill', 'ToolSearch', 'Monitor', 'TaskStop', 'WebFetch', 'WebSearch', 'StructuredOutput', 'Glob', 'Grep']) assert.ok(!RUNNER_DENY.includes(t), `${t} stays`);
  assert.equal(new Set(RUNNER_DENY).size, RUNNER_DENY.length, 'each name once');
  assert.ok(Object.isFrozen(RUNNER_DENY));
  const a = agentsFor(pickTiers({ models: ['haiku', 'sonnet', 'opus'].map((id) => ({ id, label: '' })) }));
  assert.deepEqual(withoutDeny(a), Object.fromEntries(Object.entries(a).map(([k, x]) => [k, Object.fromEntries(Object.entries(x).filter(([f]) => f !== 'disallowedTools'))])));
  assert.ok('disallowedTools' in a['hoprig-runner'], 'withoutDeny changes nothing it is given');
});

test('B4 on Windows: a cmd.exe line (Claude Code from npm) that the deny list would take past 8,191 characters starts as before it', () => {
  const cmd = 'C:\\Users\\someone\\AppData\\Roaming\\npm\\claude.cmd';
  const plan = { can: true, agents: agentsFor(pickTiers({ models: ['haiku', 'sonnet', 'opus', 'fable'].map((id) => ({ id, label: '' })) })) };
  const argsWith = (pad) => (p) => ['-p', '--agents', JSON.stringify(p.agents), '--append-system-prompt', `lead "words" & more ${'x'.repeat(pad)}`];
  const lineOf = (pad, p) => { const w = windowsSpawnPlan(cmd, argsWith(pad)(p), {}); return [w.command, ...w.args].join(' ').length; };
  const before = { ...plan, agents: withoutDeny(plan.agents) };
  const added = lineOf(0, plan) - lineOf(0, before);
  assert.ok(added > 0 && added <= 110, `the deny list adds ${added} characters to the cmd.exe line (the tools list added 282)`);
  const old = { ...plan, agents: asBefore(plan.agents) }; // what fitStart falls back to: 0.4.30's definitions
  const win = (a) => windowsSpawnPlan(cmd, a, {});
  // Short: the deny list is kept.
  const short = fitStart(plan, argsWith(0), win);
  assert.match(short.args[2], /disallowedTools/);
  assert.equal(overCmdLine(short.command), false);
  // With it the line would be 8,192 or more, without it 8,191 or less: the start of before, and cmd.exe takes it.
  const pad = CMD_LINE_MAX - lineOf(0, before) - Math.floor(added / 2);
  assert.ok(lineOf(pad, plan) > CMD_LINE_MAX && lineOf(pad, before) <= CMD_LINE_MAX);
  const near = fitStart(plan, argsWith(pad), win);
  assert.doesNotMatch(near.args[2], /disallowedTools/, 'the runner starts with every tool, as before');
  assert.deepEqual(JSON.parse(near.args[2]), old.agents);
  assert.equal(overCmdLine(near.command), false);
  // Claude Code's own claude.exe (and Linux, macOS) has no such limit: the deny list stays at any length.
  const exe = fitStart(plan, argsWith(pad), (a) => windowsSpawnPlan('C:\\Users\\someone\\.local\\bin\\claude.exe', a, {}));
  assert.match(exe.args[2], /disallowedTools/);
  const plain = fitStart(plan, argsWith(pad), (a) => ({ command: 'claude', args: a, options: {} }));
  assert.match(plain.args[2], /disallowedTools/);
  // No plan that can lead: nothing to change.
  assert.deepEqual(fitStart(null, () => ['-p'], win).args, ['-p']);
});

test('B4 on Windows: a start that fits at 0.4.30 and passes 8,191 only by the deny list and the browser line together starts as 0.4.30 did', () => {
  const cmd = 'C:\\Users\\someone\\AppData\\Roaming\\npm\\claude.cmd';
  const plan = { can: true, agents: agentsFor(pickTiers({ models: ['haiku', 'sonnet', 'opus', 'fable'].map((id) => ({ id, label: '' })) })) };
  const argsWith = (pad) => (p) => ['-p', '--agents', JSON.stringify(p.agents), '--append-system-prompt', `lead "words" & more ${'x'.repeat(pad)}`];
  const win = (a) => windowsSpawnPlan(cmd, a, {});
  const lineOf = (pad, p) => { const w = win(argsWith(pad)(p)); return [w.command, ...w.args].join(' ').length; };
  const old = { ...plan, agents: asBefore(plan.agents) };
  const denyOnly = { ...plan, agents: withoutDeny(plan.agents) };
  // 0.4.30's line at 8,191 characters: without the deny list alone it is still over (the browser line adds more than 300).
  const pad = CMD_LINE_MAX - lineOf(0, old);
  assert.ok(lineOf(pad, old) <= CMD_LINE_MAX && lineOf(pad, denyOnly) > CMD_LINE_MAX, `${lineOf(pad, old)} and ${lineOf(pad, denyOnly)}`);
  assert.ok(lineOf(pad, denyOnly) - lineOf(pad, old) > 300, 'the browser line alone takes it past');
  const got = fitStart(plan, argsWith(pad), win);
  assert.equal(overCmdLine(got.command), false, 'cmd.exe takes the line, as at 0.4.30');
  assert.deepEqual(JSON.parse(got.args[2]), old.agents);
  const runner = JSON.parse(got.args[2])['hoprig-runner'];
  assert.ok(!('disallowedTools' in runner), 'every tool');
  assert.ok(!runner.prompt.includes(BROWSER_CHECKS) && !runner.prompt.includes('Browser checks'), 'no browser line');
  assert.match(runner.prompt, /report later\. Where an installed skill fits/, 'the prompt of 0.4.30, nothing left between');
  for (const [k, a] of Object.entries(plan.agents)) if (k !== 'hoprig-runner') assert.equal(old.agents[k].prompt, a.prompt, `${k} keeps its prompt`);
  assert.ok(plan.agents['hoprig-runner'].prompt.includes(BROWSER_CHECKS) && 'disallowedTools' in plan.agents['hoprig-runner'], 'asBefore changes nothing it is given');
});

test('the id names the family; a label only for an id that names none, and only when it names one family', () => {
  assert.equal(tierOf({ id: 'claude-opus-5-5', label: 'Opus 5.5, smarter than Sonnet' }), 'strongest');
  assert.equal(tierOf({ id: 'claude-opus-5-5', label: 'Haiku' }), 'strongest', 'a label never moves a model the id names');
  assert.equal(tierOf({ id: 'relay-x', label: 'Faster than Haiku, smarter than Opus' }), null, 'two families: none');
  assert.equal(tierOf({ id: 'relay-x', label: 'Relay Haiku' }), 'fast');
  const t = pickTiers({ models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5, smarter than Sonnet' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }] });
  assert.deepEqual([t.fast, t.strong, t.strongest], ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
  const liar = pickTiers({ models: [{ id: 'relay-x', label: 'Faster than Haiku, smarter than Opus' }, { id: 'claude-opus-5-5', label: 'Haiku' }, { id: 'claude-sonnet-5-5', label: 'x' }] });
  assert.deepEqual([liar.fast, liar.strong, liar.strongest], ['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
});

test('Opus is the strongest tier and Fable the top, with bare names and with exact ids; the coder goes to Fable only where no Opus is listed', () => {
  assert.equal(pickTiers({ models: [{ id: 'fable' }, { id: 'opus' }, { id: 'sonnet' }] }).strongest, 'opus');
  assert.equal(pickTiers({ models: [{ id: 'claude-fable-5' }, { id: 'claude-opus-5-5' }] }).strongest, 'claude-opus-5-5');
  // As the API lists them, newest first.
  const t = pickTiers({ models: ['claude-fable-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].map((id) => ({ id })) });
  assert.equal(agentsFor(t)['hoprig-thinker'].model, 'claude-fable-5');
  assert.equal(agentsFor(t)['hoprig-coder'].model, 'claude-opus-5-5');
  assert.equal(pickTiers({ models: [{ id: 'claude-fable-5' }, { id: 'claude-sonnet-5-5' }] }).strongest, 'claude-fable-5');
});

test('never the list\'s order: the profile\'s own variables, then the family name, then the newest id of the family', () => {
  // Alphabetical, as some gateways list them: the oldest ids come first.
  const ids = ['claude-3-5-haiku-20241022', 'claude-3-7-sonnet-20250219', 'claude-3-opus-20240229', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5',
    'claude-opus-4-1-20250805', 'claude-opus-5-5', 'claude-opus-5-5[1m]', 'claude-sonnet-4-5-20250929', 'claude-sonnet-5-5', 'claude-sonnet-5-5[1m]', 'zeta-1'];
  const view = { models: ids.map((id) => ({ id })) };
  const t = pickTiers(view);
  assert.deepEqual([t.fast, t.strong, t.strongest], ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
  // The same list in another order picks the same.
  const back = pickTiers({ models: [...view.models].reverse() });
  assert.deepEqual([back.fast, back.strong, back.strongest], [t.fast, t.strong, t.strongest]);
  // The profile's own choice wins where the list holds it; one the list leaves out does not.
  const own = pickTiers(view, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5-20251001', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5-5', ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-9' } });
  assert.deepEqual([own.fast, own.strong, own.strongest], ['claude-haiku-4-5-20251001', 'claude-sonnet-5-5', 'claude-opus-5-5']);
  // The family name before an exact id.
  assert.equal(pickTiers({ models: [{ id: 'claude-sonnet-5-5' }, { id: 'sonnet' }] }).strong, 'sonnet');
  // A long list with a vendor prefix and dates: the highest version, not the first entry.
  const many = { models: Array.from({ length: 200 }, (_, i) => ({ id: `vendor/claude-${['haiku', 'sonnet', 'opus', 'fable'][i % 4]}-${Math.floor(i / 4) % 10}-202${i % 7}0101` })) };
  const m = pickTiers(many);
  assert.match(m.fast, /^vendor\/claude-haiku-9-/);
  assert.match(m.strongest, /^vendor\/claude-opus-9-/);
});

test('a helper\'s effort keeps to the efforts the provider lists for its model, and the line says what moved', () => {
  const view = { models: [{ id: 'gw-haiku-1' }, { id: 'gw-sonnet-1', efforts: ['low', 'high'] }, { id: 'gw-opus-1', efforts: ['low'] }] };
  const t = pickTiers(view);
  const a = agentsFor(t);
  assert.deepEqual(Object.values(a).map((x) => [x.model, x.effort]), [['gw-sonnet-1', 'low'], ['gw-opus-1', 'low'], ['gw-opus-1', 'low']]);
  assert.match(costLine(t), /The provider lists no high effort for gw-opus-1, so writing and reviewing code runs at low; no xhigh effort for gw-opus-1, so hard thinking runs at low\./);
  // Efforts Claude Code does not take: none is given, and the line says the default is used.
  const odd = pickTiers({ models: [{ id: 'gw-opus-1', efforts: ['turbo'] }] });
  assert.equal(agentsFor(odd)['hoprig-thinker'].effort, undefined);
  assert.match(costLine(odd), /runs at its default effort/);
  // Listed efforts that hold the kind's own: unchanged, nothing said.
  const ok = pickTiers({ models: [{ id: 'gw-opus-1', efforts: ['low', 'medium', 'high', 'xhigh'] }] }); // every kind falls to it
  assert.equal(agentsFor(ok)['hoprig-thinker'].effort, 'xhigh');
  assert.ok(!/lists no/.test(costLine(ok)));
  assert.ok(!/effort/.test(costLine(pickTiers({ models: [{ id: 'gw-opus-1' }] }))), 'no efforts listed: nothing said');
});

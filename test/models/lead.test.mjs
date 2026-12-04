// "Lead model" at a session's start (src/models/lead.mjs): off is exactly the start before the switch came; on, Claude
// Code gets its helpers (one agent definition per kind, with model and effort) and one instruction to the lead.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { SHELL_STANDINS } from '../seal.mjs';

const box = sandbox('lead');
test.after(() => box.cleanup());
const { chatArgs } = await import('../../src/chat/engines/claude-lines.mjs');
const { LEAD_ONLY_CLAUDE, leadArgs, leadPlan, withOthers } = await import('../../src/models/lead.mjs');
const { forgetModels, modelsFor } = await import('../../src/models/catalog.mjs');

const sub = { name: 'team', kind: 'subscription', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-test-abcdefghij' } };
const relay = { name: 'relay', kind: 'api', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8242', ANTHROPIC_AUTH_TOKEN: 'sk-relay-lead-key-0123456789' } };

// The arguments of these starts as e622f62 made them (before Lead): the switch off must give exactly these.
const BEFORE = [
  [{ sessionId: 'S1' }, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--session-id', 'S1']],
  [{ sessionId: 'S1', resume: true, permissionMode: 'manual', effort: 'high', model: 'opus', settings: '/x/s.json' }, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions', '--permission-mode', 'manual', '--settings', '/x/s.json', '--effort', 'high', '--model', 'opus', '--resume', 'S1']],
  [{ sessionId: 'S1', fork: { from: 'S0', at: 'U1' }, permissionMode: 'bypassPermissions', allowBypass: false }, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio', '--resume', 'S0', '--fork-session', '--session-id', 'S1', '--resume-session-at', 'U1']],
];

test('Lead off: the start\'s arguments are exactly those before the switch came', () => {
  for (const [o, want] of BEFORE) {
    assert.deepEqual(chatArgs(o), want);
    assert.deepEqual(chatArgs({ ...o, lead: leadArgs(null) }), want);
    assert.deepEqual(chatArgs({ ...o, lead: leadArgs({ can: false, why: 'x' }) }), want);
  }
});

test('Lead on, a subscription: sonnet runs, opus codes, fable thinks, given as Claude Code\'s own helpers', () => {
  const plan = leadPlan(sub);
  assert.equal(plan.can, true);
  const a = chatArgs({ sessionId: 'S1', model: 'sonnet', lead: leadArgs(plan) });
  const agents = JSON.parse(a[a.indexOf('--agents') + 1]);
  assert.deepEqual(Object.entries(agents).map(([n, x]) => [n, x.model, x.effort]), [['hoprig-runner', 'sonnet', 'low'], ['hoprig-coder', 'opus', 'medium'], ['hoprig-thinker', 'fable', 'high']]);
  assert.match(a[a.indexOf('--append-system-prompt') + 1], /You lead this task/);
  assert.deepEqual(a.slice(-2), ['--session-id', 'S1'], 'the conversation still comes last');
  assert.equal(plan.line, 'Running and recording: Sonnet, low effort\nWriting and reviewing code: Opus, medium effort\nHard thinking: Fable, high effort');
});

test('Lead on a gateway: only its own models, never another provider\'s; nothing asked to decide', async () => {
  forgetModels();
  assert.equal(leadPlan(relay).can, false, 'no list known yet: the fallback\'s family names are not this gateway\'s models');
  assert.equal(leadPlan({ ...relay, env: { ...relay.env, ANTHROPIC_DEFAULT_HAIKU_MODEL: 'relay-small-1' } }).tiers.fast, 'relay-small-1', 'the profile\'s own variables still count');
  const fetchImpl = async () => new Response(JSON.stringify({ data: [{ id: 'relay-sonnet-2' }, { id: 'relay-opus-3' }] }));
  await modelsFor(relay, { fetchImpl });
  const plan = leadPlan(relay);
  assert.equal(plan.can, true);
  assert.deepEqual([plan.tiers.fast, plan.tiers.strong, plan.tiers.strongest], ['relay-sonnet-2', 'relay-sonnet-2', 'relay-opus-3']);
  assert.match(plan.line, /^Running and recording: relay-sonnet-2, low effort$/m);
  assert.match(plan.line, /^Hard thinking: relay-opus-3, high effort \(Fable is not served here\)$/m);
  const all = JSON.stringify(leadArgs(plan));
  assert.ok(!all.includes('sk-relay') && !all.includes('127.0.0.1'), 'no key or address in what the model is given');
  assert.ok(!/haiku|"opus"|"sonnet"/.test(all), 'no model of another provider');
});

test('Lead with another coding tool: off, with one line why', () => {
  const plan = leadPlan(sub, { tool: 'opencode' });
  assert.deepEqual(plan, { can: false, why: LEAD_ONLY_CLAUDE });
  assert.deepEqual(leadArgs(plan), []);
});

test('a chat with Lead on starts Claude Code with its helpers; off, and an old record without the switch, without', { skip: SHELL_STANDINS.skip }, async (t) => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const { Chat } = await import('../../src/chat/chat.mjs');
  const { writeProfile } = await import('../../src/profiles.mjs');
  const FAKE = path.join(import.meta.dirname, '..', 'chat', 'fixtures', 'fake-claude.mjs');
  writeProfile('team', { label: 'Team', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-test-abcdefghij' } });
  const startOf = async (rec, name) => {
    const cwd = fs.realpathSync(fs.mkdtempSync(path.join(box.root, 'proj-')));
    const argsFile = path.join(box.root, `${name}.args`);
    const c = new Chat({ id: crypto.randomUUID(), cwd, profile: 'team', ...rec, command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env, FAKE_CLAUDE_ARGS: argsFile }) });
    t.after(() => c.stopAndWait());
    const done = new Promise((r) => c.once('turn', r));
    await c.send('hello');
    await done;
    return { c, args: fs.readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter(Array.isArray)[0] };
  };
  const on = await startOf({ lead: true }, 'on');
  assert.ok(on.args.includes('--agents'));
  assert.equal(on.c.record().lead, true, 'saved with the chat');
  const off = await startOf({}, 'off');
  assert.ok(!off.args.includes('--agents') && !off.args.includes('--append-system-prompt'));
  assert.equal('lead' in off.c.record(), false, 'off writes nothing new into the record');
  // Turned on while it is idle: the next start has the helpers (they are given at the start only).
  const r = await off.c.setSettings({ lead: true });
  assert.equal(off.c.lead, true);
  assert.equal(typeof r.restart, 'boolean');
});

test('CHATREST-8: reading a part runs without an OK (its own read-only tool, allowed at the start); handing one still asks', async () => {
  const { PART_CATALOG, partClient } = await import('../../src/models/partmcp.mjs');
  const plan = { can: true, agents: {}, words: 'w' };
  const args = leadArgs(withOthers(plan, ['planb'], '/x/parts.json'));
  assert.deepEqual(args.slice(args.indexOf('--allowedTools'), args.indexOf('--allowedTools') + 2), ['--allowedTools', 'mcp__hoprig-parts__part_result']);
  assert.ok(!args.some((a) => /hand_part/.test(a) && a.startsWith('mcp__')), 'a start is never allowed ahead');
  assert.ok(!leadArgs(plan).includes('--allowedTools'), 'without other providers nothing is allowed');
  const tools = JSON.parse(PART_CATALOG.toolsJson);
  assert.deepEqual(tools.map((t) => t.name), ['hand_part', 'part_result']);
  assert.equal(tools[1].annotations.readOnlyHint, true);
  assert.ok(!JSON.stringify(tools[0].inputSchema).includes('"result"'), 'hand_part only starts a part');
  assert.ok(PART_CATALOG.has('part_result') && PART_CATALOG.has('hand_part'));
  assert.match(withOthers(plan, ['planb'], '/x/parts.json').words, /part_result/);
  const fs = await import('node:fs');
  const path = await import('node:path');
  const tokenFile = path.join(box.root, 'p.token');
  fs.writeFileSync(tokenFile, 'hpt_x\n');
  const sent = [];
  const fetchImpl = async (u, o) => (sent.push(JSON.parse(o.body)), { status: 200, json: async () => ({ text: 'ok' }) });
  const c = partClient({ HOPRIG_DASHBOARD_URL: 'http://127.0.0.1:1', HOPRIG_PART_TOKEN_FILE: tokenFile }, fetchImpl);
  await c.call('part_result', { part: 'p_1' });
  await c.call('hand_part', { provider: 'planb', kind: 'runner', brief: 'b', action: 'result' });
  assert.deepEqual(sent.map((b) => b.action), ['result', 'start'], 'the door is told by the tool, never by what the model puts in');
});

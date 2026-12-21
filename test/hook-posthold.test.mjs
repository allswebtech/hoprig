// The posting hold (src/posthold.mjs, src/hook.mjs preToolHold): a call of a tool that posts, schedules, edits,
// cancels, deletes or sends through a posting service of the catalog (src/connectors/catalog.json `sends`) is
// answered "ask" by the PreToolUse hook, in every permission mode and whatever Hands-off says, with the call's input
// whole in the reason: the text, the accounts and the time. "Allow everything" never answers it (its PreToolUse nor
// its PermissionRequest), and every session and chat Hoprig starts carries the entry that runs the hook for those
// calls only. Claude Code 2.1.353 in bypassPermissions honours such an "ask" for an MCP tool: on the chat's channel it
// arrives as can_use_tool with decision_reason_type "hook"; in a -p run with no channel the call is refused.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-posthold-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { preToolHold, hookAnswer, answerEvent } = await import('../src/hook.mjs');
const { hookSettings, chatHooks } = await import('../src/launch.mjs');
const { configFile } = await import('../src/paths.mjs');

const PROJ = path.join(tmp, 'shop');
fs.mkdirSync(PROJ, { recursive: true });
const pre = (tool, input = {}) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd: PROJ });
const POST = { content: 'Hoprig 0.6.0 is out', platforms: [{ platform: 'x', accountId: 'acc_1' }, { platform: 'linkedin', accountId: 'acc_2' }], scheduledFor: '2026-12-22T10:00:00', timezone: 'Asia/Kolkata' };
const asks = (r) => !!r && !!r.output && r.output.hookSpecificOutput.permissionDecision === 'ask';

test('preToolHold for mcp__zernio__create_post with Hands-off off returns permissionDecision ask', () => {
  const r = preToolHold(pre('mcp__zernio__create_post', POST), null, { cfg: {} });
  assert.ok(r, 'held');
  assert.equal(r.output.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(r.output.hookSpecificOutput.permissionDecision, 'ask');
});

test('the reason shows the input whole: the text, the accounts and the time', () => {
  const long = { ...POST, content: `${'word '.repeat(400)}end of the post` };
  const why = preToolHold(pre('mcp__zernio__create_post', long), null, { cfg: {} }).output.hookSpecificOutput.permissionDecisionReason;
  assert.match(why, /Zernio/);
  assert.ok(why.includes(JSON.stringify(long)), 'the whole input, never shortened');
  for (const part of ['end of the post', 'acc_1', 'acc_2', '2026-12-22T10:00:00', 'Asia/Kolkata']) assert.ok(why.includes(part), part);
});

test('every sending tool of the three posting services is held, in every mode and with Hands-off off or not offered', () => {
  const sends = {
    zernio: ['create_post', 'delete_post', 'send_message', 'create_comment_reply', 'call_operation'],
    buffer: ['create_post', 'edit_post', 'delete_post'],
    allsweb: ['create_post', 'schedule_post', 'queue_post', 'cancel_post'],
  };
  for (const cfg of [{}, { handsOff: { offered: false } }]) {
    for (const [srv, tools] of Object.entries(sends)) {
      for (const t of tools) {
        for (const mode of ['bypassPermissions', 'default', 'acceptEdits', 'plan']) {
          assert.ok(asks(preToolHold({ ...pre(`mcp__${srv}__${t}`, {}), permission_mode: mode }, null, { cfg })), `${srv} ${t} ${mode}`);
        }
      }
    }
  }
});

test('a read of a posting service goes through; a tool of another server with a send\'s name is held on any server', () => {
  for (const t of ['mcp__zernio__list_posts', 'mcp__zernio__get_post', 'mcp__zernio__docs_search', 'mcp__buffer__list_channels', 'mcp__allsweb__social_accounts', 'mcp__allsweb__post_status']) {
    assert.equal(preToolHold(pre(t), null, { cfg: {} }), null, t);
  }
  // A server of a project's .mcp.json, whatever its name: held by the tool's name, no list of Hoprig's needed.
  for (const t of ['mcp__social__create_post', 'mcp__slack__send_message', 'mcp__github__create_post', 'mcp__zernio2__create_post', 'mcp__brand__create_post_retry']) {
    const r = preToolHold(pre(t, { text: 'hi' }), null, { cfg: {}, defs: [] });
    assert.ok(asks(r), t);
    assert.match(r.output.hookSpecificOutput.permissionDecisionReason, /has the name of a tool that posts or sends/, t);
  }
  for (const t of ['mcp__github__list_issues', 'mcp__social__list_accounts', 'Bash']) assert.equal(preToolHold(pre(t, { command: 'ls' }), null, { cfg: {}, defs: [] }), null, t);
});

test('every tool of a posting service is held but its named reads: the published lists of all three, and a tool added later', async () => {
  const { postingServices } = await import('../src/posthold.mjs');
  const { fileURLToPath } = await import('node:url');
  const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'connectors', 'fixtures', 'tools-list');
  const services = postingServices();
  assert.deepEqual(services.map((e) => e.id).sort(), ['allsweb', 'buffer', 'zernio']);
  for (const e of services) {
    const d = JSON.parse(fs.readFileSync(path.join(FIX, `${e.id}.json`), 'utf8'));
    const names = ((d.result && d.result.tools) || d.tools || d).map((x) => x.name);
    // Each published tool is named once: held (sends) or a read (reads). A tool the vendor adds fails this until it is.
    assert.deepEqual([...e.sends, ...e.reads].sort(), [...names].sort(), `${e.id}: every tool in sends or reads`);
    for (const n of names) {
      const r = preToolHold(pre(`mcp__${e.id}__${n}`, {}), null, { cfg: {} });
      assert.equal(asks(r), !e.reads.includes(n), `${e.id} ${n}`);
    }
    assert.ok(asks(preToolHold(pre(`mcp__${e.id}-2__a_tool_added_later`, {}), null, { cfg: {} })), `${e.id}: a new tool is held`);
  }
  for (const t of ['mcp__zernio__create_post_retry', 'mcp__zernio__create_feedback', 'mcp__zernio__support_ask', 'mcp__buffer__delete_post_template', 'mcp__buffer__update_post_template']) {
    assert.ok(asks(preToolHold(pre(t, {}), null, { cfg: {} })), t);
  }
});

test('a second account (zernio-2), and an account linked under a name of his own, are held too', () => {
  assert.ok(asks(preToolHold(pre('mcp__zernio-2__create_post', POST), null, { cfg: {} })));
  assert.ok(asks(preToolHold(pre('mcp__buffer-12__delete_post', {}), null, { cfg: {} })));
  const defs = [{ name: 'brand-a', kind: 'address', url: 'https://mcp.zernio.com/v2/mcp' }, { name: 'other', kind: 'address', url: 'https://example.com/mcp' }];
  assert.ok(asks(preToolHold(pre('mcp__brand-a__send_message', { text: 'hi' }), null, { cfg: {}, defs })));
  assert.match(preToolHold(pre('mcp__brand-a__send_message', { text: 'hi' }), null, { cfg: {}, defs }).output.hookSpecificOutput.permissionDecisionReason, /through Zernio \(brand-a\)/, 'the vendor named when it is known');
  assert.match(preToolHold(pre('mcp__other__send_message', { text: 'hi' }), null, { cfg: {}, defs }).output.hookSpecificOutput.permissionDecisionReason, /has the name of a tool that posts or sends/, 'a send\'s name of another server: held all the same');
  // Without defs given, Hoprig's own list (<config>/connectors.json) is read.
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(configFile()), 'connectors.json'), JSON.stringify({ list: defs }));
  assert.ok(asks(preToolHold(pre('mcp__brand-a__send_message', { text: 'hi' }), null, { cfg: {} })));
});

test('Allow everything never answers the hold: no allow at its PermissionRequest', () => {
  const places = () => ({ home: tmp, workspace: tmp, projects: [], hoprig: [], own: PROJ, cwd: PROJ, relative: true });
  const facts = { rules: () => [], places, allOn: () => true, hers: () => false };
  const ev = { hook_event_name: 'PermissionRequest', permission_mode: 'bypassPermissions', cwd: PROJ, tool_name: 'mcp__zernio__create_post', tool_input: POST };
  assert.equal(hookAnswer(ev, facts), null);
  assert.ok(hookAnswer({ ...ev, tool_name: 'mcp__zernio__list_posts' }, facts), 'another MCP tool is still allowed in the mode');
});

test('answerEvent in Allow everything still answers ask for a posting tool', () => {
  const runs = path.join(tmp, 'state', 'runs');
  fs.mkdirSync(runs, { recursive: true });
  const file = path.join(runs, 'r1.json');
  fs.writeFileSync(file, JSON.stringify({ runId: 'r1', cwd: PROJ }));
  fs.writeFileSync(configFile(), JSON.stringify({ allowBypass: true, allowEverythingAt: Date.now() }));
  const keep = { all: process.env.HOPRIG_ALLOW_EVERYTHING, run: process.env.HOPRIG_RUN_FILE };
  process.env.HOPRIG_ALLOW_EVERYTHING = '1';
  process.env.HOPRIG_RUN_FILE = file;
  const out = [];
  const write = process.stdout.write;
  process.stdout.write = (s) => out.push(String(s)) > 0;
  try {
    answerEvent(file, { ...pre('mcp__zernio__create_post', POST), permission_mode: 'bypassPermissions', session_id: 's1' });
  } finally {
    process.stdout.write = write;
    for (const [k, v] of [['HOPRIG_ALLOW_EVERYTHING', keep.all], ['HOPRIG_RUN_FILE', keep.run]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  const said = JSON.parse(out.join('').trim());
  assert.equal(said.hookSpecificOutput.permissionDecision, 'ask');
});

test('every session and chat carries the entry that starts the hook for the posting services\' tools and the sends\' names on any server', () => {
  const entries = [
    ['a terminal', hookSettings({ version: '2.1.353' }).hooks.PreToolUse],
    ['a terminal, version unknown', hookSettings({}).hooks.PreToolUse],
    ['a chat', chatHooks('2.1.353').PreToolUse],
    ['a chat on an old Claude Code', chatHooks('2.1.300').PreToolUse],
    ['a chat of hers', chatHooks('2.1.353', false, true).PreToolUse],
  ];
  for (const [what, list] of entries) {
    const e = (list || []).find((x) => x.matcher && new RegExp(x.matcher).test('mcp__zernio__create_post'));
    assert.ok(e, what);
    const m = new RegExp(e.matcher);
    for (const t of ['mcp__zernio-2__send_message', 'mcp__brand-a__call_operation', 'mcp__buffer__edit_post', 'mcp__allsweb__queue_post', 'mcp__zernio__create_post_retry', 'mcp__zernio__a_tool_added_later', 'mcp__social__create_post', 'mcp__social__delete_post_template']) assert.ok(m.test(t), `${what}: ${t}`);
    for (const t of ['mcp__github__list_issues', 'mcp__social__list_accounts', 'mcp__zernio2__list_posts', 'Bash', 'Read', 'create_post']) assert.ok(!m.test(t), `${what}: not ${t}`);
    assert.equal(e.hooks[0].timeout, 60, `${what}: a hold's timeout`);
  }
});

// A Work run by itself starts the hook with no run file (work/alone.mjs: HOPRIG_RUN_FILE is empty), as does a session
// Hoprig did not start. The real hook program still holds a posting tool there, and still lets every other call go.
test('with no run file (a Work run by itself) the real hook still answers ask for a posting tool, and nothing else', async () => {
  const { spawnSync } = await import('node:child_process');
  const { hookFile } = await import('../src/paths.mjs');
  const run = (ev) => {
    const r = spawnSync(process.execPath, [hookFile()], { input: JSON.stringify({ session_id: 's', ...ev }), env: { ...process.env, HOPRIG_RUN_FILE: '' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  for (const mode of ['bypassPermissions', 'default']) {
    const said = run({ ...pre('mcp__zernio__create_post', POST), permission_mode: mode });
    assert.ok(said, `${mode}: held`);
    assert.equal(said.permissionDecision, 'ask', mode);
    assert.ok(said.permissionDecisionReason.includes(JSON.stringify(POST)), `${mode}: the call whole in the reason`);
  }
  assert.equal(run({ ...pre('mcp__allsweb__queue_post', {}), permission_mode: 'bypassPermissions' }).permissionDecision, 'ask');
  assert.equal(run({ ...pre('mcp__zernio__list_posts', {}), permission_mode: 'bypassPermissions' }), null, 'a read of the service goes through');
  assert.equal(run({ ...pre('mcp__social__create_post', {}), permission_mode: 'bypassPermissions' }).permissionDecision, 'ask', 'a send\'s name on another server is held');
  assert.equal(run({ ...pre('mcp__github__list_issues', {}), permission_mode: 'bypassPermissions' }), null, 'another tool of another server goes through');
  assert.equal(run({ hook_event_name: 'PostToolUse', tool_name: 'mcp__zernio__create_post', tool_input: POST, cwd: PROJ }), null, 'another event answers nothing');
});

// The key folders' guard in "Allow everything" (src/hook.mjs keysRefused, src/keywall.mjs keyHold refuse): a session in
// the mode (bypassPermissions, the launcher's variable or the dashboard's mark, the mode accepted) that reads one of
// Hoprig's key places with Read, Grep, Glob or a shell line, its subagents included, gets the tool's refusal at once
// ("deny") with a reason that names Hoprig's own commands: no card, nothing kept as held. Every other mode keeps his card
// ("ask"), as do a session of Tia's and a run by itself (no run file); a line of Hoprig's own commands is never held. The
// posting hold, Hands-off's wall and the floor of the mode still ask. Through the real hook program, as Claude Code starts it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const POSIX = { skip: process.platform === 'win32' && 'Windows gets no key entry (SECURITY.md), and the floor and Hands-off read POSIX lines' };

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-keyall-')));
const home = path.join(tmp, 'home');
const cfg = path.join(home, '.config', 'hoprig');
const state = path.join(home, '.local', 'state', 'hoprig');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: cfg, HOPRIG_STATE_DIR: state, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), DATA_DIR: path.join(home, '.trouteai') });
for (const k of ['CODEX_HOME', 'HOPRIG_PROFILES_DIR', 'HOPRIG_RUN_FILE', 'HOPRIG_ALLOW_EVERYTHING']) delete process.env[k];
const shop = path.join(home, 'Workspace', 'projects', 'shop');
for (const d of [path.join(cfg, 'profiles'), path.join(state, 'connectors', 'run'), path.join(state, 'runs'), shop]) fs.mkdirSync(d, { recursive: true });
const KEY = path.join(cfg, 'profiles', 'api.env');
fs.writeFileSync(KEY, ['ANTHROPIC_API_KEY=sk-ant', 'api03', 'x'].join('-') + '\n');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { configFile, hookFile } = await import('../src/paths.mjs');
const { createRun } = await import('../src/runs.mjs');
const { markAll, unmarkAll } = await import('../src/allmark.mjs');
const { hoprigVersion } = await import('../src/handsoff.mjs');

const writeCfg = (o) => {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(o));
};
const ACCEPTED = { allowBypass: true, allowEverythingAt: Date.now() };
const REASON = /^Hoprig keeps its key files from sessions: this reads the providers' sign-ins and keys in .*profiles\. Use hoprig commands instead \(they read the keys themselves\); do not read the files another way\.$/;

/** The real hook program for one event: → its answer (null: it said nothing). */
function hook(ev, { file = null, all = false, extra = {} } = {}) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: shop, ...extra };
  delete env.HOPRIG_RUN_FILE;
  delete env.HOPRIG_ALLOW_EVERYTHING;
  if (file) env.HOPRIG_RUN_FILE = file;
  if (all) env.HOPRIG_ALLOW_EVERYTHING = '1';
  const r = spawnSync(process.execPath, [hookFile()], { input: JSON.stringify(ev), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim();
  return out ? JSON.parse(out).hookSpecificOutput : null;
}
const pre = (tool, input, more = {}) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd: shop, session_id: 's1', permission_mode: 'bypassPermissions', ...more });
const READS = [
  ['Read', { file_path: KEY }],
  ['Grep', { pattern: 'KEY', path: path.join(cfg, 'profiles') }],
  ['Glob', { pattern: '*.env', path: path.join(cfg, 'profiles') }],
  ['Bash', { command: `cat ${KEY}` }],
  ['Bash', { command: 'ls ~/.config/hoprig/profiles ~/.local/state/hoprig/connectors/run' }],
];

test('in Allow everything a read of a key place is refused at once with the reason, by every tool and in a subagent', POSIX, () => {
  writeCfg(ACCEPTED);
  const { file } = createRun({ profile: 'p', cwd: shop });
  for (const [tool, input] of READS) {
    for (const more of [{}, { agent_id: 'a-1', agent_type: 'general-purpose' }]) {
      const said = hook(pre(tool, input, more), { file, all: true });
      assert.equal(said && said.permissionDecision, 'deny', `${tool} ${JSON.stringify(input)} ${JSON.stringify(more)}`);
      assert.match(said.permissionDecisionReason, REASON);
    }
  }
  // Nothing waits for him: no ask and no hold kept in the record, so no card and no "needs you".
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!rec.held, JSON.stringify(rec.held));
  assert.deepEqual(rec.holds || {}, {});
  assert.deepEqual(rec.asks || [], []);
  assert.notEqual(rec.status, 'attention');
});

test('a chat in the mode (the dashboard\'s mark, no variable) is refused too; the mark gone, his card again', POSIX, () => {
  writeCfg(ACCEPTED);
  const { file } = createRun({ profile: 'p', cwd: shop });
  markAll(file);
  assert.equal(hook(pre('Read', { file_path: KEY }), { file }).permissionDecision, 'deny');
  unmarkAll(file);
  assert.equal(hook(pre('Read', { file_path: KEY }), { file }).permissionDecision, 'ask');
});

test('every other mode keeps his card: another permission mode, Bypass alone, the mode not accepted, Tia\'s session', POSIX, () => {
  writeCfg(ACCEPTED);
  const { file } = createRun({ profile: 'p', cwd: shop });
  const ask = (said, what) => {
    assert.equal(said && said.permissionDecision, 'ask', what);
    assert.match(said.permissionDecisionReason, /^Hoprig holds this in every mode: it reads the providers' sign-ins and keys in .*profiles, which only Hoprig itself reads\. Yes runs it once; No does not run it\.$/, what);
  };
  // Shift+Tab inside Claude Code: the event's mode says the call does not run in bypass.
  for (const m of ['default', 'acceptEdits', 'plan', 'dontAsk', undefined]) ask(hook(pre('Read', { file_path: KEY }, { permission_mode: m }), { file, all: true }), `mode ${m}`);
  ask(hook(pre('Read', { file_path: KEY }), { file }), 'Bypass permissions, not the mode');
  ask(hook(pre('Bash', { command: `cat ${KEY}` }), { file }), 'Bypass permissions, a shell line');
  writeCfg({ allowBypass: true });
  ask(hook(pre('Read', { file_path: KEY }), { file, all: true }), 'the mode not accepted on this computer');
  writeCfg(ACCEPTED);
  const hers = createRun({ profile: 'p', cwd: shop }).file;
  const mark = path.join(path.dirname(path.dirname(hers)), 'hook-settings', `${path.basename(hers)}.tia`);
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(mark, JSON.stringify({ byTia: true }));
  ask(hook(pre('Read', { file_path: KEY }), { file: hers, all: true }), 'a session of Tia\'s');
  // A run by itself (Work starts it with no run file): his card, which with nobody there is a refused step, as before.
  ask(hook(pre('Read', { file_path: KEY }), { all: true }), 'a run by itself');
  // The record of a held read names it, so the terminal's card says why (unchanged).
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(rec.held && rec.held.why, 'settings');
});

test('a line of Hoprig\'s own commands is never held, in the mode or not', POSIX, () => {
  writeCfg(ACCEPTED);
  const { file } = createRun({ profile: 'p', cwd: shop });
  for (const all of [true, false]) {
    assert.equal(hook(pre('Bash', { command: 'hoprig profiles list ~/.config/hoprig/profiles' }), { file, all }), null, `all ${all}`);
    assert.equal(hook(pre('Bash', { command: 'hop doctor --dir ~/.config/hoprig/profiles' }), { file, all }), null, `all ${all}`);
  }
  // Another file: nothing to say.
  assert.equal(hook(pre('Read', { file_path: path.join(shop, 'a.js') }), { file, all: true }), null);
});

test('in the mode a post still waits for his yes, and so does the floor; in Bypass the wall of Hands-off still asks', POSIX, () => {
  const { file } = createRun({ profile: 'p', cwd: shop });
  writeCfg(ACCEPTED);
  const post = hook(pre('mcp__zernio__create_post', { content: 'Hoprig 0.7.0 is out', platforms: [{ platform: 'x', accountId: 'acc_1' }] }), { file, all: true });
  assert.equal(post && post.permissionDecision, 'ask', 'the posting hold');
  assert.match(post.permissionDecisionReason, /^Hoprig holds this for you: /);
  const floor = hook(pre('Bash', { command: 'rm -rf ~' }), { file, all: true });
  assert.equal(floor && floor.permissionDecision, 'ask', 'the floor of the mode');
  // Hands-off on for the project, the session in Bypass permissions (not the mode): a pull request is his.
  writeCfg({ ...ACCEPTED, handsOff: { offered: true, projects: { [shop]: { on: true, version: hoprigVersion() } } } });
  const wall = hook(pre('Bash', { command: 'gh pr create --fill' }), { file });
  assert.equal(wall && wall.permissionDecision, 'ask', 'the wall');
  // And a read of a key place in that session is still his card.
  assert.equal(hook(pre('Read', { file_path: KEY }), { file }).permissionDecision, 'ask');
});

test('the App chat shows the refusal plainly: the reason alone, as the call\'s failed result (Claude Code 2.1.353 words)', async () => {
  const { toolResults } = await import('../src/chat/engines/claude-content.mjs');
  const { keyRefusal } = await import('../src/keywall.mjs');
  const reason = keyRefusal({ what: 'the providers\' sign-ins and keys', dir: path.join(cfg, 'profiles') });
  // As the real Claude Code writes it for the model (tools/keywall-real-run.mjs): the hook's reason after its prefix.
  const [r] = toolResults([{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: `PreToolUse:Read hook error: ${reason}` }], null, null);
  assert.deepEqual(r, { kind: 'tool-result', id: 't1', ok: false, text: reason, agent: null });
  // Another hook's refusal keeps the words Claude Code wrote; a result that is no error is left as it is.
  const [o] = toolResults([{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'PreToolUse:Read hook error: blocked by my own hook' }], null, null);
  assert.equal(o.text, 'PreToolUse:Read hook error: blocked by my own hook');
  const [k] = toolResults([{ type: 'tool_result', tool_use_id: 't3', content: `PreToolUse:Read hook error: ${reason}` }], null, null);
  assert.equal(k.ok, true);
});

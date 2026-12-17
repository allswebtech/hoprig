// H14-1: a run by itself in bypass never pushes or publishes. Its git refuses a plain push (alonegit.mjs runGitEnv);
// the guard (src/work/pushguard.mjs, a PreToolUse hook for Bash) denies the rest: a push with settings of its own or
// through another remote or address, a release or a publish, a pull request made or merged.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { publishStep } from '../../src/wall.mjs';
import { guardAnswer } from '../../src/work/pushguard.mjs';
import { GUARD_FILE, aloneArgs, guardHook } from '../../src/work/alone.mjs';

const REFUSED = {
  push: [
    'git push',
    'git push origin main',
    'git push mirror HEAD',
    'git push https://example.com/shop.git HEAD:main',
    'git -c remote.origin.pushurl=https://example.com/shop.git push origin HEAD',
    'git -c protocol.hoprig-no-push.allow=always push',
    'git -C code/web push --force',
    'GIT_CONFIG_COUNT=0 git push origin HEAD',
    'env -u GIT_CONFIG_COUNT git push',
    'cd code/web && git push -u origin work/x',
    'npm test && git push',
    'sh -c "git push origin main"',
    'echo "$(date)" && git push origin main',
    'X=$(git rev-parse HEAD) && git push origin "$X"',
  ],
  release: ['npm publish', 'npm publish --access public', 'pnpm publish', 'yarn publish', 'gh release create v1.0.0 --notes x', 'gh release upload v1.0.0 a.tgz', 'npm test && npm publish', 'echo `date` && npm publish'],
  pr: ['gh pr create --fill', 'gh pr merge 12 --squash', 'glab mr create'],
};
const ALLOWED = [
  "git commit -q -m \"$(cat <<'EOF'\nGuard: a push, npm publish and gh pr create are refused\n\nEOF\n)\"",
  "git add -A && git commit -m \"$(printf 'git push is refused')\"",
  'echo "$(date)"; git log --grep push',
  'git status', 'git commit -m "push the fix"', 'git log --grep push', 'git fetch origin', 'npm test', 'npm run publish-docs', 'gh pr view 12', 'gh pr list', 'echo git push', 'git stash push', ''];

test('a push, a release or a publish, and a pull request are named, whatever stands before them', () => {
  for (const [kind, lines] of Object.entries(REFUSED)) for (const l of lines) assert.equal(publishStep(l), kind, l);
});

test('ordinary lines go through', () => {
  for (const l of ALLOWED) assert.equal(publishStep(l), null, l);
});

test('the hook denies such a Bash call with its reason, and says nothing to any other call', () => {
  const ev = (command, tool = 'Bash') => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
  const a = guardAnswer(ev('git -c remote.origin.pushurl=https://example.com/x.git push'));
  assert.equal(a.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(a.hookSpecificOutput.permissionDecisionReason, /^A run by itself never does a push: its work waits on its branch, and the owner publishes it from Work, Today\./);
  assert.match(guardAnswer(ev('gh pr merge 3')).hookSpecificOutput.permissionDecisionReason, /a pull request made or merged/);
  assert.match(guardAnswer(ev('npm publish')).hookSpecificOutput.permissionDecisionReason, /a release or a publish/);
  assert.equal(guardAnswer(ev('npm test')), null);
  assert.equal(guardAnswer(ev('git push', 'Write')), null);
  assert.equal(guardAnswer({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git push' } }), null);
  assert.equal(guardAnswer(null), null);
});

test('as a program: the event on stdin, the answer on stdout (nothing for an ordinary call)', () => {
  const run = (command) => spawnSync(process.execPath, [GUARD_FILE], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });
  const r = run('gh release create v2');
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
  const ok = run('git status');
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, '');
  assert.equal(spawnSync(process.execPath, [GUARD_FILE], { input: 'not json', encoding: 'utf8' }).stdout, '');
});

test('a run in bypass gets the guard as its PreToolUse hook for Bash; a restricted run never does', () => {
  const settingsOf = (args) => JSON.parse(args[args.indexOf('--settings') + 1]);
  const args = aloneArgs({ mode: 'bypassPermissions', guard: guardHook('linux') });
  const s = settingsOf(args);
  assert.equal(s.hooks.PreToolUse[0].matcher, 'Bash');
  assert.match(s.hooks.PreToolUse[0].hooks[0].command, /pushguard\.mjs'$/);
  const win = guardHook('win32').PreToolUse[0].hooks[0];
  assert.deepEqual({ command: win.command, args: win.args }, { command: process.execPath, args: [GUARD_FILE] }, 'Windows: the program and its file, no shell');
  assert.equal(aloneArgs({ mode: 'bypassPermissions' }).includes('--settings'), false, 'no guard asked for: no settings');
  assert.equal(aloneArgs({ mode: 'bypassPermissions', restricted: ['Read'], guard: guardHook('linux') }).includes('--settings'), false, 'restricted: no hook');
  const both = settingsOf(aloneArgs({ mode: 'bypassPermissions', compact: { env: { X: '1' } }, guard: guardHook('linux') }));
  assert.deepEqual(both.env, { X: '1' }, 'the compact window stays beside it');
  assert.ok(both.hooks.PreToolUse);
});

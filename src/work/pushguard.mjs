// The guard of a run by itself in bypass (alone.mjs) against a push or a publish. Its git already refuses a plain push
// (alonegit.mjs runGitEnv); a session that may run anything could still push with settings of its own (`git -c …`, a
// variable that empties git's settings), or publish with another program (gh, npm). Claude Code calls this program as
// the run's PreToolUse hook for Bash, with the call as JSON on stdin: a line that pushes, releases, publishes or makes
// or merges a pull request (wall.mjs publishStep) is denied with a plain reason, and the session goes on without it.
// A guard against such a step by mistake or by a brief, not a wall: a program that pushes by itself is not seen.
// Only node: imports, as the wall's: Claude Code waits for it.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { publishStep } from '../wall.mjs';

const WHAT = { push: 'a push', release: 'a release or a publish', pr: 'a pull request made or merged' };

/** The hook's answer to one event: a deny for a Bash line that pushes or publishes, else null (the call goes on). */
export function guardAnswer(ev) {
  if (!ev || typeof ev !== 'object' || ev.hook_event_name !== 'PreToolUse' || ev.tool_name !== 'Bash') return null;
  const k = publishStep(ev.tool_input && typeof ev.tool_input.command === 'string' ? ev.tool_input.command : '');
  if (!k) return null;
  const why = `A run by itself never does ${WHAT[k]}: its work waits on its branch, and the owner publishes it from Work, Today. Go on without this step and say in your report that it waits for him.`;
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let ev = null;
  try {
    ev = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    /* not an event: nothing to answer */
  }
  const a = guardAnswer(ev);
  if (a) process.stdout.write(`${JSON.stringify(a)}\n`);
}

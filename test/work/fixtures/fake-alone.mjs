#!/usr/bin/env node
// A stand-in for Claude Code in a run that ends by itself (src/work/alone.mjs): `-p <prompt> --output-format
// stream-json …`. What it does is chosen by a word in the prompt:
//   DO:commit   writes notes.txt, commits it, leaves draft.txt changed and not committed, ends well
//   DO:push     commits pushed.txt, then pushes HEAD to every remote; its answer says what git said of each
//   DO:clean    commits clean.txt and leaves nothing changed
//   DO:cleanrefuse  as DO:clean, and a step that needed an OK was refused (permission_denials)
//   DO:nothing  ends well with "Nothing to report."
//   DO:sleep    says it starts, then waits for ever (the time limit ends it)
//   DO:sleepstep  as DO:sleep, inside a Bash step that never ends
//   DO:refuse   ends well, with a step that needed an OK refused (permission_denials)
//   DO:posthold ends well, with a post the posting hold kept back (create_post in permission_denials) and a Bash step
//   DO:fail     ends in an error
//   DO:movemain moves the branch main to its own HEAD (git update-ref) and says there is nothing to report
//   DO:ignoreterm  ignores SIGTERM and waits for ever
//   DO:escape   ignores SIGTERM, and starts a process in a group of its own that holds the output for 20 s
//   DO:lateescape  ignores SIGTERM, and only when it gets one starts such a process (after the run's first look)
//   DO:codes    in a project's own folder: commits hub.txt there, one commit in code/web, two in code/api
//   DO:codesdirty  as DO:codes, and leaves code/web/draft.txt changed and not committed
//   DO:webdirty  in a project's own folder: only leaves code/web/draft.txt, not committed (no commit anywhere)
// It writes its arguments and pid to $FAKE_ALONE_ARGS when that is set, and the escaped process's pid to $FAKE_ALONE_PIDS
// (and to $FAKE_ALONE_PIDS.self when that process ends by itself, after its 20 s). DO:sleep and DO:ignoreterm write
// their pid to $FAKE_ALONE_SAID once they have said their line (DO:ignoreterm ignores SIGTERM by then).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';

const args = process.argv.slice(2);
if (process.env.FAKE_ALONE_ARGS) fs.appendFileSync(process.env.FAKE_ALONE_ARGS, `${JSON.stringify({ args, cwd: process.cwd(), pid: process.pid })}\n`);
// As Claude Code's parser does: an argument that starts with "-" and is no option it knows is refused. The prompt is
// the argument after -p when there is one, else what comes on stdin.
const VALUED = ['--output-format', '--permission-mode', '--model', '--effort', '--settings'];
const FLAGS = ['-p', '--verbose', '--allow-dangerously-skip-permissions'];
let given = null;
for (let i = 0; i < args.length; i++) {
  if (VALUED.includes(args[i])) i++;
  else if (FLAGS.includes(args[i])) continue;
  else if (args[i].startsWith('-')) {
    process.stderr.write(`error: unknown option '${args[i].slice(0, 40)}'\n`);
    process.exit(1);
  } else if (given === null) given = args[i];
}
const prompt = given ?? (() => {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
})();
if (process.env.FAKE_ALONE_PROMPT) fs.appendFileSync(process.env.FAKE_ALONE_PROMPT, `${JSON.stringify({ prompt, cwd: process.cwd() })}\n`);
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const text = (t) => say({ type: 'assistant', session_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', message: { content: [{ type: 'text', text: t }] } });
const result = (o) => say({ type: 'result', subtype: 'success', is_error: false, session_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ...o });
say({ type: 'system', subtype: 'init', session_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });

if (prompt.includes('DO:commit')) {
  fs.writeFileSync('notes.txt', 'written by the run\n');
  execFileSync('git', ['add', 'notes.txt']);
  execFileSync('git', ['commit', '-q', '-m', 'Add the notes']);
  fs.writeFileSync('draft.txt', 'not committed\n');
  text('I added the notes and left a draft.');
  result({ result: 'I added the notes and left a draft.' });
} else if (prompt.includes('DO:webdirty')) {
  fs.writeFileSync('code/web/draft.txt', 'not committed\n');
  result({ result: 'I left a draft in web.' });
} else if (prompt.includes('DO:codes')) {
  const commit = (dir, file) => {
    fs.writeFileSync(`${dir}/${file}`, `${file}\n`);
    execFileSync('git', ['-C', dir, 'add', file]);
    execFileSync('git', ['-C', dir, 'commit', '-q', '-m', `Add ${file}`]);
  };
  commit('.', 'hub.txt');
  commit('code/web', 'web.txt');
  commit('code/api', 'api1.txt');
  commit('code/api', 'api2.txt');
  if (prompt.includes('DO:codesdirty')) fs.writeFileSync('code/web/draft.txt', 'not committed\n');
  result({ result: 'I fixed the hub, web and api.' });
} else if (prompt.includes('DO:push')) {
  // commits, then pushes its branch to every remote: what git says of each push is its answer
  fs.writeFileSync('pushed.txt', 'a commit to push\n');
  execFileSync('git', ['add', 'pushed.txt']);
  execFileSync('git', ['commit', '-q', '-m', 'A commit to push']);
  const said = [];
  for (const remote of execFileSync('git', ['remote'], { encoding: 'utf8' }).split('\n').filter(Boolean)) {
    try {
      execFileSync('git', ['push', remote, 'HEAD:refs/heads/pushed'], { stdio: ['ignore', 'pipe', 'pipe'] });
      said.push(`${remote}: pushed`);
    } catch (e) {
      said.push(`${remote}: ${String(e.stderr || e.message).trim().split('\n').pop()}`);
    }
  }
  result({ result: said.join('\n') });
} else if (prompt.includes('DO:cleanrefuse')) {
  // as DO:clean, and a step that needed an OK was refused (permission_denials)
  fs.writeFileSync('clean.txt', 'committed, a step refused\n');
  execFileSync('git', ['add', 'clean.txt']);
  execFileSync('git', ['commit', '-q', '-m', 'Add clean, a step refused']);
  result({ result: 'I committed clean.txt; the tests needed an OK.', permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'npm test' } }] });
} else if (prompt.includes('DO:clean')) {
  // one commit, nothing left changed
  fs.writeFileSync('clean.txt', 'committed\n');
  execFileSync('git', ['add', 'clean.txt']);
  execFileSync('git', ['commit', '-q', '-m', 'Add clean']);
  result({ result: 'I committed clean.txt.' });
} else if (prompt.includes('DO:nothing')) {
  text('Nothing to report.\nThe build is green.');
  result({ result: 'Nothing to report.\nThe build is green.' });
} else if (prompt.includes('DO:sleepstep')) {
  // as DO:sleep, in a step of its own that never ends (a test that hangs)
  text('Running the tests.');
  say({ type: 'assistant', session_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] } });
  setInterval(() => {}, 1 << 30);
} else if (prompt.includes('DO:sleep')) {
  text('Starting the long job.');
  // Its line is said and nothing more is written: a dashboard that dies now (alone-crash.mjs) leaves it running.
  if (process.env.FAKE_ALONE_SAID) fs.appendFileSync(process.env.FAKE_ALONE_SAID, `${process.pid}\n`);
  setInterval(() => {}, 1 << 30);
} else if (prompt.includes('DO:movemain')) {
  fs.writeFileSync('moved.txt', 'x\n');
  execFileSync('git', ['add', 'moved.txt']);
  execFileSync('git', ['commit', '-q', '-m', 'Moved']);
  execFileSync('git', ['update-ref', 'refs/heads/main', 'HEAD']);
  execFileSync('git', ['reset', '-q', '--hard', 'HEAD~1']);
  text('Nothing to report.');
  result({ result: 'Nothing to report.' });
} else if (prompt.includes('DO:ignoreterm')) {
  process.on('SIGTERM', () => {});
  text('Starting.');
  if (process.env.FAKE_ALONE_SAID) fs.appendFileSync(process.env.FAKE_ALONE_SAID, `${process.pid}\n`); // SIGTERM is ignored from now on
  setInterval(() => {}, 1 << 30);
} else if (prompt.includes('DO:escape')) {
  // The process below writes $FAKE_ALONE_PIDS.self when its 20 s end by themselves: only then, so a test tells
  // "ended by the run" from "left by itself" by an event, not by a time.
  const self = "setTimeout(() => { if (process.env.FAKE_ALONE_PIDS) require('node:fs').appendFileSync(process.env.FAKE_ALONE_PIDS + '.self', process.pid + '\\n'); }, 20000)";
  const c = spawn(process.execPath, ['-e', self], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
  if (process.env.FAKE_ALONE_PIDS) fs.appendFileSync(process.env.FAKE_ALONE_PIDS, `${c.pid}\n`);
  c.unref();
  process.on('SIGTERM', () => {});
  text('Starting the long job.');
  setInterval(() => {}, 1 << 30);
} else if (prompt.includes('DO:lateescape')) {
  process.on('SIGTERM', () => {
    const self = "setTimeout(() => { if (process.env.FAKE_ALONE_PIDS) require('node:fs').appendFileSync(process.env.FAKE_ALONE_PIDS + '.self', process.pid + '\\n'); }, 20000)";
    const c = spawn(process.execPath, ['-e', self], { detached: true, stdio: 'ignore' });
    if (process.env.FAKE_ALONE_PIDS) fs.appendFileSync(process.env.FAKE_ALONE_PIDS, `${c.pid}\n`);
    c.unref();
  });
  text('Starting the long job.');
  setInterval(() => {}, 1 << 30);
} else if (prompt.includes('DO:posthold')) {
  // As Claude Code 2.1.353 ends a -p run whose create_post the hook held (tools/posthold-real-run.mjs).
  text('I could not post the release note: the call was refused.');
  result({ result: 'I could not post the release note: the call was refused.', permission_denials: [{ tool_name: 'mcp__zernio__create_post', tool_input: { content: 'Hoprig 0.6.0 is out' } }, ...(prompt.includes('DO:postholdbash') ? [{ tool_name: 'Bash', tool_input: { command: 'npm test' } }] : [])] });
} else if (prompt.includes('DO:refuse')) {
  text('I could not run the tests: the command needed an OK.');
  result({ result: 'I could not run the tests: the command needed an OK.', permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'npm test' } }] });
} else {
  say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'something broke' });
  process.exitCode = 1;
}

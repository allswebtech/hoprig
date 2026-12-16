// The chat page's words (web/chat/): a tool call in one line, an edit as a small diff, the cost of a turn, the
// permission modes, models and efforts as the chips say them. Plain functions without the page, so the tests run
// them directly.

/**
 * What a failed action says in a toast: the dashboard's own sentence (an ApiError has a status); a fault of the page
 * itself never shows its script message ("Cannot read properties of null").
 */
export const failText = (e) => (e && Number.isInteger(e.status) && e.message ? stop(e) : 'That did not work. Reload the page and try again.');
// The tool-off words (src/chat/tools.mjs) are one sentence the banner ends with a full stop: the toast ends it too.
const stop = (e) => (e.code === 'tool-off' && !/[.!?]$/.test(e.message) ? `${e.message}.` : e.message);

const fileName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
const firstLine = (s) => String(s || '').split('\n').find((l) => l.trim()) || '';
/** Lines of a text as an editor counts them: a last newline ends the last line, it does not start one. */
/**
 * A turn that ended with the coding tool's own error text: the plain line for a kind a person can act on, or null
 * (then the text is shown as it is). The tool's words ("Invalid API key · Please run /login") name a terminal step;
 * the page has its own way, so they go under Details. A usage limit has its own card and never comes here.
 */
export function turnErrorWords(text) {
  const t = String(text || '');
  // A bare 401 is any number in any text (a line count, a port): only the HTTP status counts, in the ways a client
  // prints it ("status 401", "status code 401", "statusCode: 401", "HTTP 401", "HTTP/1.1 401", "401 Unauthorized").
  if (/invalid (x-)?api.?key|run \/login|authentication_error|oauth token|not (logged|signed) in|\b(?:status(?:\s*code)?|HTTP(?:\/[\d.]+)?)\W{0,3}401\b|\b401\W{0,3}unauthorized\b/i.test(t)) {
    return { kind: 'auth', line: 'This provider did not accept the sign-in. Once it is signed in again, send your message once more.' };
  }
  if (/credit balance|insufficient (credit|funds)|billing/i.test(t)) {
    return { kind: 'billing', line: 'This provider has no credit left. Add credit on its own site, or move this chat to another provider.' };
  }
  return null;
}

/**
 * The way on from a refused sign-in, by the chat's provider (`p`: its { name, kind, ownFolder? }, `tool`: the coding
 * tool's id, `remote`: the chat is on another computer): { kind: 'claude-signin' } where this computer's default Claude
 * Code sign-in is the provider (the page's sign-in signs in that one only), else { kind: 'provider', hash } to that
 * provider on Providers of the chat's own computer (an API key or a token is changed there; for a sign-in folder of its
 * own the page says how a terminal session on that provider signs it in).
 */
export function signInWay(p, tool, { remote = false } = {}) {
  if (p && p.kind === 'login' && (!tool || tool === 'claude') && !p.ownFolder && !remote) return { kind: 'claude-signin' };
  return { kind: 'provider', hash: p && p.name && p.kind !== 'auto' ? `#/providers/${encodeURIComponent(p.name)}` : '#/providers' };
}

export const lineCount = (s) => (s ? String(s).replace(/\n$/, '').split('\n').length : 0);

/** What an edit changes: { added, removed } lines, the way the diff below shows it. */
export function editCounts(input = {}) {
  const pairs = Array.isArray(input.edits) ? input.edits : [input];
  let added = 0;
  let removed = 0;
  for (const e of pairs) {
    const d = lineDiff(e.old_string || '', e.new_string || '');
    added += d.filter((x) => x[0] === '+').length;
    removed += d.filter((x) => x[0] === '-').length;
  }
  return { added, removed };
}

/**
 * A small line diff of one replacement: the lines both sides share at the start and at the end are context (two of
 * each are kept), everything between is removed and added. [[mark, text]], mark " ", "-" or "+".
 */
export function lineDiff(before, after, context = 2) {
  const a = String(before).split('\n');
  const b = String(after).split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return [
    ...a.slice(Math.max(0, p - context), p).map((t) => [' ', t]),
    ...a.slice(p, a.length - s).map((t) => ['-', t]),
    ...b.slice(p, b.length - s).map((t) => ['+', t]),
    ...a.slice(a.length - s, a.length - s + context).map((t) => [' ', t]),
  ];
}

// A call's verb by its state: [done, running, waiting for the owner's OK, refused by the owner]. A call is never
// said in the past before it ran ("Wrote" while it still asks to write).
const VERBS = {
  Bash: ['Ran', 'Running', 'Wants to run', 'Not run'],
  BashBg: ['Started', 'Starting', 'Wants to start', 'Not started'],
  BashOutput: ['Read the output of', 'Reading the output of', 'Wants to read the output of', 'Not read'],
  KillShell: ['Stopped', 'Stopping', 'Wants to stop', 'Not stopped'],
  Read: ['Read', 'Reading', 'Wants to read', 'Not read'],
  Write: ['Wrote', 'Writing', 'Wants to write', 'Not written'],
  Edit: ['Edited', 'Editing', 'Wants to change', 'Not changed'],
  Glob: ['Looked for files', 'Looking for files', 'Wants to look for files', 'Not looked for'],
  Grep: ['Searched for', 'Searching for', 'Wants to search for', 'Not searched'],
  ToolSearch: ['Looked for a tool', 'Looking for a tool', 'Wants to look for a tool', 'Not looked for'],
  WebFetch: ['Read the page', 'Reading the page', 'Wants to read the page', 'Not read'],
  WebSearch: ['Searched the web for', 'Searching the web for', 'Wants to search the web for', 'Not searched'],
  Agent: ['Asked an agent', 'Asking an agent', 'Wants to ask an agent', 'Not asked'],
  AgentBg: ['Started a background agent', 'Starting a background agent', 'Wants to start a background agent', 'Not started'],
  SendMessage: ['Wrote to an agent', 'Writing to an agent', 'Wants to write to an agent', 'Not sent'],
  Workflow: ['Ran a workflow', 'Running a workflow', 'Wants to run a workflow', 'Not run'],
  Monitor: ['Watches', 'Watching', 'Wants to watch', 'Not watched'],
  TaskCreate: ['Added a task', 'Adding a task', 'Wants to add a task', 'Not added'],
  TaskUpdate: ['Updated task', 'Updating task', 'Wants to update task', 'Not updated'],
  TodoWrite: ['Updated the to-do list', 'Updating the to-do list', 'Wants to update the to-do list', 'Not updated'],
  Skill: ['Used the skill', 'Using the skill', 'Wants to use the skill', 'Not used'],
  AskUserQuestion: ['Asked you', 'Asks you', 'Asks you', 'Not answered'],
  EnterPlanMode: ['Started to plan', 'Starting to plan', 'Wants to plan', 'Not planned'],
  ExitPlanMode: ['Made a plan', 'Has a plan', 'Has a plan for you to approve', 'Kept planning'],
  // The findings of /code-review (findings.js): the call is the whole review.
  ReportFindings: ['Code review', 'Code review', 'Wants to report a code review', 'Not reported'],
};
VERBS.MultiEdit = VERBS.Edit;
VERBS.NotebookEdit = VERBS.Edit;
VERBS.Task = VERBS.Agent;
const STATES = { done: 0, running: 1, asking: 2, refused: 3, stopped: 4 };

const DONT_ASK_HINT = 'Don\'t ask mode refuses what your settings do not already allow. Choose Manual to be asked instead.';
const ENDED_HINT = 'Claude Code stopped waiting for your OK: the dashboard restarted, or this chat\'s process ended. Write to Claude to try it again if it is still needed.';
/**
 * A failed call's result that says it never ran (CHATS-29, CHATS-30): Claude Code refused it before it ran (Don't ask
 * mode, a deny rule of the settings), or its OK was never answered (the dashboard restarted while the card waited).
 * → { why (after "Not run" on its line), hint (a sentence under it, or null) }, or null for a call that ran. Claude
 * Code's instruction to the model after its own sentence ("IMPORTANT: You *may* …") is never shown.
 */
export function notRun(text) {
  const t = String(text || '').trim();
  if (/^Tool permission request failed\b/.test(t)) {
    return /stream closed|AbortError/.test(t) ? { why: 'ended before you answered', hint: ENDED_HINT } : { why: 'the OK failed', hint: t.slice(0, 400) };
  }
  if (!/^Permission to use [\s\S]{1,300}? has been denied\b/.test(t)) return null;
  if (/because Claude Code is running in don't ask mode/.test(t)) return { why: 'refused by Don\'t ask mode', hint: DONT_ASK_HINT };
  const own = t.split(/\s+IMPORTANT:/)[0].trim().slice(0, 400);
  const plain = /^Permission to use [^.]{1,300} has been denied\.?$/.test(own); // says nothing the line does not
  return { why: /denied by your rule|covers it/.test(own) ? 'refused by your settings' : 'refused', hint: plain ? null : own };
}

/**
 * One line for a tool call: { verb, detail, mono } — "Ran" + its command, "Edited" + the file and +/- lines, …
 * `state`: done (default), running, asking (waits for the owner's OK), refused (he said no), stopped (Stop came
 * before it ran: "Did not write", never in the past) or failed (only for a change of a file, which is one step: "Could
 * not write"; nothing was written).
 */
export function toolLine(name, input = {}, state = 'done') {
  if (state === 'stopped' || state === 'failed') {
    // "Wants to write" → "Did not write" (stopped) or "Could not write" (it failed: a rule refused it, the file was
    // not there); a verb without "Wants to" ("Asks you") says it as refused ("Not answered").
    const line = toolLine(name, input, 'asking');
    const m = /^Wants to (.+)$/.exec(line.verb);
    return { ...line, verb: m ? `${state === 'stopped' ? 'Did not' : 'Could not'} ${m[1]}` : toolLine(name, input, 'refused').verb };
  }
  const i = input && typeof input === 'object' ? input : {};
  const n = STATES[state] ?? 0;
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return { verb: [mcp[2].replace(/_/g, ' '), `Using ${mcp[2].replace(/_/g, ' ')}`, `Wants to use ${mcp[2].replace(/_/g, ' ')}`, 'Not used'][n], detail: mcp[1], mono: false };
  const key = (name === 'Bash' && i.run_in_background) ? 'BashBg' : ((name === 'Agent' || name === 'Task') && i.run_in_background) ? 'AgentBg' : name;
  const verbs = VERBS[key];
  const verb = verbs ? verbs[n] : [name, name, `Wants to use ${name}`, 'Not used'][n];
  const line = (detail, mono) => ({ verb, detail, mono });
  switch (name) {
    case 'Bash': return line(firstLine(i.command), true);
    case 'BashOutput': return line(i.bash_id || i.shell_id || '', true);
    case 'KillShell': return line(i.shell_id || '', true);
    case 'Read': return line(fileName(i.file_path), true);
    case 'Write': {
      const n = lineCount(i.content);
      return line(`${fileName(i.file_path)} · ${n} line${n === 1 ? '' : 's'}`, true);
    }
    case 'Edit':
    case 'MultiEdit': {
      const c = editCounts(i);
      return line(`${fileName(i.file_path)} · +${c.added} −${c.removed}`, true);
    }
    case 'NotebookEdit': return line(fileName(i.notebook_path), true);
    case 'Glob':
    case 'Grep': return line(i.pattern || '', true);
    case 'ToolSearch': return line(i.query || '', false);
    case 'WebFetch': return line(i.url || '', false);
    case 'WebSearch': return line(i.query || '', false);
    case 'Task':
    case 'Agent': return line(i.description || '', false);
    case 'SendMessage': return line(i.to || '', false);
    case 'Workflow': return line(i.name || '', false);
    case 'Monitor': return line(i.description || firstLine(i.command), false);
    case 'TaskCreate': return line(i.subject || '', false);
    case 'TaskUpdate': return line(`#${i.taskId ?? '?'}${i.status ? ` · ${i.status.replace(/_/g, ' ')}` : ''}`, false);
    case 'TodoWrite': return line('', false);
    case 'Skill': return line(i.skill || i.name || '', false);
    case 'AskUserQuestion': return line((i.questions && i.questions[0] && i.questions[0].question) || '', false);
    case 'EnterPlanMode':
    case 'ExitPlanMode': return line('', false);
    case 'ReportFindings': {
      const n = Array.isArray(i.findings) ? i.findings.length : 0;
      return line(n ? `${n} finding${n === 1 ? '' : 's'}` : 'no findings', false);
    }
    default: {
      const first = Object.values(i).find((x) => typeof x === 'string');
      return line(first ? firstLine(first) : '', false);
    }
  }
}

const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const TODOS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);
/**
 * The line of a run of tool calls (toolgroup.js), as Claude Code's collapsed tool line: what was done by kind, in a
 * fixed order ("Read 4 files, searched 2 times, ran 3 commands, edited 2 files +31 −4, fetched 1 page, called github 3
 * times, updated the to-do list"), then what runs now ("· running npm test"). `bad`: the calls that failed and the ones
 * that never ran ("· 1 failed · 1 not run"), said apart in the error colour. calls: [{ id, name, input, fate (ok |
 * failed | notrun, null while it runs or waits for an OK), runs, counts ({ added, removed } or null) }], oldest first.
 */
export function groupWords(calls) {
  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const times = (n) => (n === 1 ? 'once' : `${n} times`);
  const done = calls.filter((c) => c.fate === 'ok' || c.fate === 'failed');
  const of = (test) => done.filter((c) => test(String(c.name || '')));
  const files = (list) => new Set(list.map((c) => (c.input && (c.input.file_path || c.input.notebook_path)) || c.id || c)).size;
  const parts = [];
  const known = new Set();
  const say = (list, words) => {
    if (!list.length) return;
    for (const c of list) known.add(c);
    parts.push(words(list));
  };
  say(of((n) => n === 'Read'), (l) => `read ${many(files(l), 'file')}`);
  say(of((n) => n === 'Grep' || n === 'Glob' || n === 'ToolSearch'), (l) => `searched ${times(l.length)}`);
  say(of((n) => n === 'Bash'), (l) => `ran ${many(l.length, 'command')}`);
  say(of((n) => EDITS.has(n)), (l) => {
    const c = l.map((x) => x.counts).filter(Boolean);
    const plus = c.reduce((s, x) => s + x.added, 0);
    const minus = c.reduce((s, x) => s + x.removed, 0);
    return `edited ${many(files(l), 'file')}${c.length ? ` +${plus} −${minus}` : ''}`;
  });
  say(of((n) => n === 'WebFetch'), (l) => `fetched ${many(l.length, 'page')}`);
  say(of((n) => n === 'WebSearch'), (l) => `searched the web ${times(l.length)}`);
  const servers = [...new Set(of((n) => /^mcp__.+?__/.test(n)).map((c) => /^mcp__(.+?)__/.exec(c.name)[1]))];
  for (const s of servers) say(of((n) => n.startsWith(`mcp__${s}__`)), (l) => `called ${s} ${times(l.length)}`);
  say(of((n) => n === 'Skill'), (l) => `used ${many(l.length, 'skill')}`);
  say(of((n) => TODOS.has(n)), () => 'updated the to-do list');
  const rest = done.filter((c) => !known.has(c)).length;
  if (rest) parts.push(`used ${many(rest, parts.length ? 'other tool' : 'tool')}`);
  // What runs now: the newest call that runs, in the words of its own line.
  const running = calls.filter((c) => c.runs);
  const now = running.at(-1);
  if (now) {
    const mcp = /^mcp__(.+?)__/.exec(String(now.name || ''));
    const l = mcp ? null : toolLine(now.name, now.input || {}, 'running');
    const what = mcp ? `calling ${mcp[1]}` : `${l.verb.toLowerCase()}${l.detail ? ` ${l.detail}` : ''}`;
    parts.push(`${parts.length ? '· ' : ''}${what}${running.length > 1 ? ` and ${running.length - 1} more` : ''}`);
  }
  const text = parts.join(', ').replace(/, · /, ' · ');
  const failed = calls.filter((c) => c.fate === 'failed').length;
  const never = calls.filter((c) => c.fate === 'notrun').length;
  return {
    line: text ? `${text[0].toUpperCase()}${text.slice(1)}` : '',
    bad: [failed ? `· ${failed} failed` : '', never ? `· ${never} not run` : ''].filter(Boolean).join(' '),
  };
}

// The items of a grant's text (src/chat/engines/claude-lines.mjs sessionGrant): "Tool", "Tool(rule)", "the folder
// <path>" and "all edits", joined by ", ". A rule may hold ", " itself: a comma splits only where a next item starts.
export const grantItems = (text) => String(text || '').split(/,\s*(?=[A-Za-z_][\w-]*(?:\(|,|$)|the folder |all edits(?:,|$))/).map((x) => x.trim()).filter(Boolean);

/**
 * What "Allow in this chat" covers, in words: Claude Code's rules ("Bash(npm view *)", "WebFetch(domain:x.org)")
 * as a person reads them. Only the rule's own part is allowed, which may be a part of a longer command.
 */
export function ruleWords(text) {
  return grantItems(text).map((r) => {
    let m;
    if ((m = /^Bash\((.+?)(?::\*| \*)\)$/.exec(r))) return `commands that start with “${m[1]}”`;
    if ((m = /^Bash\((.+)\)$/.exec(r))) return `the command “${m[1]}”`;
    if (r === 'Bash') return 'every command';
    if ((m = /^WebFetch\(domain:(.+)\)$/.exec(r))) return `pages on ${m[1]}`;
    if ((m = /^(Read|Edit|Write)\((.+)\)$/.exec(r))) return `${m[1] === 'Read' ? 'reading' : 'changing'} ${m[2]}`;
    if ((m = /^mcp__(.+?)__(.+)$/.exec(r))) return `${m[2].replace(/_/g, ' ')} of ${m[1]}`;
    if (r === 'all edits') return 'every edit of a file';
    return r;
  }).join(', ');
}

/**
 * Under an OK card: what "Allow in this chat" adds, in words. Claude Code suggests a rule for each part of a command
 * that still asks (`ls x; exit 2` gives Bash(exit 2)): then the sentence says it covers only that part.
 */
export function alwaysWords(ev, who = 'Claude') {
  // Another coding tool's own patterns ("ls *"), which cover each part of a command it asked for.
  if (who !== 'Claude') return ev.alwaysText ? `“Allow in this session” also lets ${who} do what matches this again in this session without asking: ${ev.alwaysText}.` : '';
  const what = ruleWords(ev.alwaysText);
  if (!what) return '';
  const cmd = ev.tool === 'Bash' && ev.input && typeof ev.input.command === 'string' ? ev.input.command.trim() : '';
  const part = !!cmd && /[;&|\n]/.test(cmd) && !grantItems(ev.alwaysText).includes(`Bash(${cmd})`);
  // The third answer's reach, said here too: a phone never shows the button's title.
  const project = ev.canProject ? ` “Always allow in this project” does it for every session in this folder${ev.projectText && ev.projectText !== ev.alwaysText ? ` (${ruleWords(ev.projectText)})` : ''}, and Claude Code keeps it in .claude/settings.local.json.` : '';
  return `“Allow in this session” also lets Claude do this again in this session without asking: ${what}.${part ? ' That is only part of this command.' : ''}${project}`;
}

/** What the coding tool (`who`: "Claude", "OpenCode") asks to do, as the head of the OK card. */
// The kinds of work a lead hands to another provider, in the words of src/models/kinds.json (its labels, lower case).
const PART_KINDS = { runner: 'running and recording', coder: 'writing and reviewing code', thinker: 'hard thinking' };
/** `label(name)`: a provider's label for its name (the card passes the page's list), else the name itself. */
export function askTitle(tool, input = {}, who = 'Claude', label = (n) => n) {
  switch (tool) {
    case 'mcp__hoprig-parts__hand_part': {
      // A part handed to another provider (CHATREST-8): to whom, and what kind of work, never the tool's name.
      const to = typeof input.provider === 'string' && input.provider ? label(input.provider) || input.provider : 'another provider';
      const kind = Object.hasOwn(PART_KINDS, input.kind) ? PART_KINDS[input.kind] : '';
      return `${who} wants to hand a part to ${to}${kind ? `: ${kind}` : ''}`;
    }
    case 'Bash': return `${who} wants to run a command`;
    case 'Write': return `${who} wants to write ${fileName(input.file_path)}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': return `${who} wants to change ${fileName(input.file_path || input.notebook_path)}`;
    case 'WebFetch': return `${who} wants to read a web page`;
    case 'AskUserQuestion': return `${who} asks you`;
    case 'ExitPlanMode': return `${who} has a plan`;
    default: return `${who} wants to use ${toolLine(tool, input).verb}`;
  }
}

// A cent or more in cents; what rounds to a cent is one (a difference of two sums is 0.0099999…, not "$0.0100").
export const money = (n) => (n >= 0.00995 ? `$${n.toFixed(2)}` : n > 0 ? `$${n.toFixed(4)}` : '$0');
/** US dollars cut, never rounded up (a cost or a saving read from records): to cents from $1, else to four places. */
export function moneyCut(n) {
  const places = n >= 1 ? 2 : 4;
  const f = 10 ** places;
  const cut = Math.floor(n * f + 1e-9) / f;
  // A cost that was reported is never shown as nothing.
  return n > 0 && cut === 0 ? 'less than $0.0001' : `$${cut.toFixed(places)}`;
}
export const kilo = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));
/** less than 1 s, 4 s, 1 min 5 s, 2 h 3 min */
export function took(ms) {
  if (ms < 1000) return 'less than 1 s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  return `${Math.floor(s / 3600)} h${Math.floor(s / 60) % 60 ? ` ${Math.floor(s / 60) % 60} min` : ''}`;
}

/**
 * The line under a finished turn, as Claude Code reported it: { cost ("$0.04", or ""), rest ("19k tokens in · 140
 * out · 9 s") }. Both empty for a command Claude Code answered by itself (/cost): it used nothing.
 */
export function turnParts(ev) {
  const u = ev.usage || {};
  if (!ev.turnCostUsd && !(u.input || u.output || u.cacheRead || u.cacheWrite)) return { cost: '', rest: '' };
  const parts = [];
  if (ev.usage) {
    const input = (ev.usage.input || 0) + (ev.usage.cacheRead || 0) + (ev.usage.cacheWrite || 0);
    if (input || ev.usage.output) parts.push(`${kilo(input)} tokens in · ${kilo(ev.usage.output || 0)} out`);
  }
  if (Number.isFinite(ev.durationMs)) parts.push(`${Math.max(1, Math.round(ev.durationMs / 1000))} s`);
  return { cost: Number.isFinite(ev.turnCostUsd) ? money(ev.turnCostUsd) : '', rest: parts.join(' · ') };
}
/** The same in one line: "$0.04 · 19k tokens in · 140 out · 9 s". */
export function turnLine(ev) {
  const { cost, rest } = turnParts(ev);
  return [cost, rest].filter(Boolean).join(' · ');
}

// One "@name" with the blanks after it: @"a name with spaces" (no line break inside) or @ and all up to a blank. A
// name has one reading at every place, so the scan below never goes back.
const END_NAME = /@(?:"([^"\n]+)"(?![^\s@])|(\S+))\s*/y;

/**
 * The "@name" words that end `s` after a blank line: { index (of that "\n\n"), paths }, or null. One pass over the
 * text: the regular expression this replaces went back and forth over a long "@!@!@…" for minutes. A later blank
 * line inside names that failed fails at the same place, so the next try starts after it.
 */
function endNames(s) {
  for (let from = s.indexOf('\n\n@'); from !== -1;) {
    const paths = [];
    let at = from + 2;
    END_NAME.lastIndex = at;
    for (let n; (n = END_NAME.exec(s));) {
      paths.push(n[1] || n[2]);
      at = END_NAME.lastIndex;
    }
    if (at === s.length) return { index: from, paths };
    from = s.indexOf('\n\n@', at);
  }
  return null;
}

/**
 * The owner's message as its bubble shows it. The files sent with it are named at its end for the coding tool
 * ("@.uploads/…"); they go out of the text, and each is a chip below. A message read back from the conversation, or
 * one from an older computer, names an upload only there: it becomes a chip by its name. An "@file" the owner wrote
 * at the end himself stays his words. → { text, files }
 */
// A new project's first message (src/pcsetup/newprojectstart.mjs START_MARK): Hoprig wrote it for the AI, so the
// chat folds it and shows his brief, the part after its brief line, as he wrote it. → { full, brief } or null.
// The mark may carry the project's folder name ("<!-- hoprig:new-project shop -->"). → { full, brief, name } or null.
const START_MARK = /^<!-- hoprig:new-project(?: ([\w.-]{1,80}))? -->\n/;
export function startFold(text) {
  const s = String(text || '');
  const m = START_MARK.exec(s);
  if (!m) return null;
  const full = s.slice(m[0].length);
  const at = full.indexOf('\n----- my brief -----\n');
  return { full, brief: at >= 0 ? full.slice(at + '\n----- my brief -----\n'.length) : '', name: m[1] || '' };
}

export function ownMessageView(text, files = []) {
  const s = String(text || '');
  const m = endNames(s);
  if (!m) return { text: s, files };
  const paths = m.paths;
  const uploads = paths.filter((p) => /(?:^|\/)\.uploads\//.test(p));
  if (!files.some((f) => f.type === 'file') && uploads.length !== paths.length) return { text: s, files };
  const named = new Set(files.map((f) => f.name));
  const more = uploads.map((p) => p.split('/').pop()).filter((n) => n && !named.has(n)).map((name) => ({ type: 'file', name, mime: '' }));
  return { text: s.slice(0, m.index), files: [...files, ...more] };
}

/**
 * The transcript views, in the words of the desktop app's session menu (Transcript view). Thinking is offered once
 * the session has thinking to show.
 */
export const VIEWS = [
  { id: 'normal', label: 'Normal', sub: 'Tool calls collapsed into summaries, with full text responses' },
  { id: 'thinking', label: 'Thinking', sub: 'Tool calls collapsed into summaries, plus Claude\'s thinking' },
  { id: 'verbose', label: 'Verbose', sub: 'Every tool call, file read and step, plus Claude\'s thinking' },
];
export const viewOk = (id) => VIEWS.some((x) => x.id === id);
/**
 * The views the menu offers: Thinking only when there is thinking to show (or it is the view now). `who`: the coding
 * tool as a sentence names it (toolWord): an OpenCode session's thinking is not Claude's.
 */
export const viewChoices = (now, thought, who = 'Claude') => VIEWS.filter((x) => x.id !== 'thinking' || thought || now === 'thinking')
  .map((x) => ({ ...x, sub: x.sub.replace('Claude\'s thinking', `${who}'s thinking`) }));
/**
 * Whether dollars are said for this chat's turns: only on a provider billed by use (an API key or a gateway). A
 * subscription's sign-in is not billed per turn, so its dollar figures mislead; a provider not known says none.
 */
export const billed = (v) => !!(v && v.profile && (v.profile.kind === 'api' || v.profile.kind === 'openai'));

// ---------- the composer's chips ----------

/**
 * The permission modes as the chip and its menu say them: Claude Code's own names (its desktop app's mode selector,
 * and "don't ask", which only its terminal has). `danger`: runs anything (the chip is marked).
 */
export const MODE = {
  manual: { chip: 'Manual', sub: 'Asks before editing files or running commands' },
  acceptEdits: { chip: 'Accept edits', sub: 'Accepts file edits and common file commands; asks before other commands' },
  plan: { chip: 'Plan', sub: 'Explores, then proposes a plan without editing your code' },
  auto: { chip: 'Auto', sub: 'Runs without routine prompts; a background check reviews risky actions' },
  dontAsk: { chip: 'Don\'t ask', sub: 'Anything not already allowed is refused' },
  bypassPermissions: { chip: 'Bypass permissions', sub: 'Runs without permission prompts; still stops before a risky delete or a command Hoprig cannot judge', danger: true },
  // Hoprig's own mode beyond Bypass (src/bypassgate.mjs ALL): drawn stronger than Bypass (`strong`).
  allowEverything: { chip: 'Allow everything', sub: 'Nothing is held, also not what Hands-off holds, except a delete of your whole home, workspace or disk. It is for work you watch or trust.', danger: true, strong: true },
};
/** The mode menu in the desktop app's order; what it does not offer (don't ask) waits under "More modes". */
export const MODE_MENU = ['manual', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'allowEverything'];
export const MODE_RARE = ['dontAsk'];
/**
 * The menu's two parts for the modes the chat offers (`modes`, the server's list in any order): { main, rare }. A mode
 * this page does not know (a newer server's) goes to the end of the main part.
 */
export function modeMenu(modes = Object.keys(MODE)) {
  const main = [...MODE_MENU.filter((m) => modes.includes(m)), ...modes.filter((m) => !MODE_MENU.includes(m) && !MODE_RARE.includes(m))];
  return { main, rare: MODE_RARE.filter((m) => modes.includes(m)) };
}
/**
 * A plan's first two answers, as Claude Code words them: approve and go on in auto mode ("Yes, auto-accept edits"
 * where the chat does not offer auto mode), or approve and review each edit. `modes`: the chat's (null: an older
 * computer that did not say, whose Claude Code had auto mode). → [{ label, mode }]
 */
export function planAnswers(modes) {
  const auto = !Array.isArray(modes) || modes.includes('auto');
  return [
    auto ? { label: 'Yes, and use auto mode', mode: 'auto' } : { label: 'Yes, auto-accept edits', mode: 'acceptEdits' },
    { label: 'Yes, manually approve edits', mode: 'manual' },
  ];
}
/**
 * The modes a plan's answers may switch to: the chat's, but for Claude Code auto mode only once the session showed it
 * has it (`autoMode`: it ran in auto mode). Its mode list always names auto, yet auto mode needs a model and settings
 * that allow it; until then "Yes, auto-accept edits" is the first answer, which works everywhere. → [modes] or null
 */
export function planModes(v) {
  const modes = v && v.choices && Array.isArray(v.choices.modes) ? v.choices.modes : null;
  if (!modes) return null;
  const claude = !(v.engine && v.engine.id && v.engine.id !== 'claude');
  return claude && v.autoMode !== true ? modes.filter((m) => m !== 'auto') : modes;
}
/**
 * What a look's answer (events and state in one, stream.js) says before its state is applied: the first look draws
 * the events first. Its coding tool (the events are drawn in its words) and its modes (a plan that waits is drawn
 * with the answers it has: planModes). An older computer's answer without them changes nothing. → the state to draw with
 */
export function beforeState(v, r) {
  let w = v;
  if (r.engine && !(w && w.engine)) w = { ...(w || {}), engine: r.engine };
  if (r.choices && !(w && w.choices)) w = { ...(w || {}), choices: r.choices, autoMode: r.autoMode };
  return w;
}
/** The order Shift+Tab goes through, as in Claude Code: after plan bypass first, auto last (don't ask is only in the menu). */
export const MODE_CYCLE = ['manual', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];
export function nextMode(now, modes = Object.keys(MODE)) {
  const ring = MODE_CYCLE.filter((m) => modes.includes(m));
  const i = ring.indexOf(now || 'manual');
  return ring[(i + 1) % ring.length];
}
/**
 * The mode the chat runs in: what the running process says, else what is set (null: Claude Code's default, Manual).
 * A mode set that the process takes only at its next start (modeLater) is shown at once, so Shift+Tab goes on from it.
 */
// Allow everything runs in Claude Code's bypassPermissions (the process says that): the chip keeps what the owner chose.
export const modeOf = (v) => (v.modeLater ? v.modeLater : v.liveMode ? (v.liveMode === 'default' ? 'manual' : v.liveMode === 'bypassPermissions' && v.permissionMode === 'allowEverything' ? 'allowEverything' : v.liveMode) : v.permissionMode || 'manual');
export const modeChip = (m) => (MODE[m] ? MODE[m].chip : m ? m : MODE.manual.chip);
/**
 * A mode as the chip and menu say it: Claude Code's name (one word for one mode, in every coding tool's chat), and
 * what it does in the chat's coding tool's own words where it has them (what its modes do differs), else Claude Code's.
 */
export const modeInfo = (v, m) => {
  const own = v && v.choices && v.choices.modeWords && v.choices.modeWords[m];
  if (!own) return MODE[m] || null;
  return MODE[m] ? { ...own, chip: MODE[m].chip } : own;
};
/** The message box's placeholder. o: { readOnly, fine (a mouse), width (of the box, px; 0 or unknown: wide) } */
/**
 * The box's placeholder: what to do, with nothing a person in a browser does not have (no key of a terminal: the keys
 * are in the shortcut sheet). While Claude works a message is sent, as in the desktop app: read after the current step.
 */
export function boxWords(v, { readOnly = false, touch = false } = {}) {
  const who = toolWord(v);
  if (v.toolOff) return `${who} is off on this computer`;
  if (readOnly) return 'Read only while the terminal runs this conversation';
  // A touch screen has no Esc key and little width: one short line.
  if (touch) return `Message ${who}`;
  if (turnRuns(v)) return `Message ${who}: read after this step`;
  return `Message ${who} · / for commands · @ for files`;
}
/** How the page names the chat's coding tool in a sentence: "Claude" for Claude Code, else the tool's name. */
export const toolWord = (v) => (v && v.engine && v.engine.id && v.engine.id !== 'claude' ? v.engine.label || v.engine.id : 'Claude');
/** What the chat's coding tool can do (its engine's capabilities; before the first state: nothing extra). */
export const caps = (v) => (v && v.engine && v.engine.capabilities) || {};
/**
 * Whether the chat offers Compact: not while it is read only (a terminal runs the conversation or its coding tool is
 * off: a compact is a message to the coding tool), and not where its coding tool says it cannot (absent: an older
 * dashboard's Claude Code, which can).
 */
export const canCompact = (v) => caps(v).compact !== false && !(v && (v.terminal || v.toolOff));

const MODEL_NAMES = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' };
/** "Opus", "Opus 5.5" for a Claude model's id, or the model's own id for one the dashboard does not name. */
export const modelName = (m) => {
  if (MODEL_NAMES[m]) return MODEL_NAMES[m];
  if (!m) return 'Auto';
  // Claude Code's own names in a subscription's menu (src/models/claude-subscription.json), in plain words (LBL-23).
  if (m === 'opusplan') return 'Opus to plan, Sonnet to do the work';
  const wide = /^(opus|sonnet|haiku|fable)\[1m\]$/.exec(String(m));
  if (wide) return `${MODEL_NAMES[wide[1]]}, 1M window`;
  const id = String(m).replace(/^claude-/, '');
  const x = /^(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/.exec(id);
  return x ? `${MODEL_NAMES[x[1]]} ${x[2]}${x[3] ? `.${x[3]}` : ''}` : id;
};
/** The line under a model of the chat's menu: a saved model the provider's list leaves out says so (choices.notListed). */
export const modelSub = (m, choices) => (choices && Array.isArray(choices.notListed) && choices.notListed.includes(m) ? 'Not in this provider\'s list' : '');
export const EFFORT_NAMES = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
export const effortName = (e) => EFFORT_NAMES[e] || (e ? e : 'Auto');

/** A path in the chat's folder as the owner reads it: relative to the folder, else as it is. */
export function inFolder(p, cwd) {
  const s = String(p || '');
  const base = String(cwd || '').replace(/\/+$/, '');
  return base && s.startsWith(`${base}/`) ? s.slice(base.length + 1) : s;
}

/** The plan's limits in a few words: "5 h 42% · week 10%". */
const WINDOWS = { five_hour: '5 h', seven_day: 'week', seven_day_opus: 'week Opus', seven_day_sonnet: 'week Sonnet' };
/**
 * Whether the chat's provider has plan limits to show (a Claude subscription or sign-in, in a chat of Claude Code): a
 * gateway, an API key, Auto mode or another coding tool has none, whatever the coding tool reports through it.
 */
export const hasPlan = (v) => !(v && v.engine && v.engine.id && v.engine.id !== 'claude')
  && !(v && v.profile && v.profile.kind && v.profile.kind !== 'subscription' && v.profile.kind !== 'login');

/**
 * A window the plan still counts in: its percent known, and its reset time not passed (after it the window is back near
 * 0 until the coding tool says more; an old percent would read as used). now: a clock, for a test.
 */
const current = (x, now) => x && Number.isFinite(x.percent) && !(Number.isFinite(x.resetsAt) && x.resetsAt <= now);

export function limitsLine(limits, now = Date.now()) {
  return Object.entries(limits || {})
    .filter(([, x]) => current(x, now))
    .map(([w, x]) => `${WINDOWS[w] || w.replace(/_/g, ' ')} ${Math.round(x.percent)}%`)
    .join(' · ');
}

/** The plan's windows as the ring's sheet names them, the fullest first: [{ window, name, percent, resetsAt }]. */
const WINDOW_NAMES = { five_hour: '5-hour limit', seven_day: 'Weekly limit', seven_day_opus: 'Weekly limit, Opus', seven_day_sonnet: 'Weekly limit, Sonnet' };
export function planWindows(limits, now = Date.now()) {
  return Object.entries(limits || {}).filter(([, x]) => current(x, now))
    .map(([w, x]) => ({ window: w, name: WINDOW_NAMES[w] || w.replace(/_/g, ' '), percent: Math.round(x.percent), resetsAt: x.resetsAt }))
    .sort((a, b) => b.percent - a.percent);
}

/** "Context" in plain words: its tooltip and its accessible name, wherever the label stands. */
export const CONTEXT_SAID = 'Context: how full the chat\'s memory is';

/**
 * What the usage ring shows, as the desktop app's: the plan's usage (its fullest window) where the session's provider
 * reports it (a Claude subscription), else the context this conversation fills (a gateway, a key billed by use, another
 * coding tool). The words always say which. → { kind: 'plan' | 'context', percent, text, said } or null (nothing known)
 */
export function ringOf(v) {
  const plan = hasPlan(v) ? planWindows(v && v.limits)[0] : null;
  if (plan) return { kind: 'plan', percent: plan.percent, text: `Plan ${plan.percent}%`, said: `Plan usage ${plan.percent}% (${plan.name})` };
  const p = contextPercent(v && v.usage);
  if (p === null) return null;
  if (p >= 100) return { kind: 'context', percent: 100, text: 'Context full', said: `${CONTEXT_SAID}. ${CONTEXT_FULL}` };
  return { kind: 'context', percent: p, text: `Context ${p}%`, said: `${CONTEXT_SAID} (${p}%)` };
}

/**
 * The model control's words, as the desktop app's model picker shows them: the model and its effort ("Sonnet · High";
 * no effort chosen: the model alone). Another tool's ultracode is its model's highest effort: said so, not a choice it
 * overrides. → { text, said (for a screen reader) }
 */
export function modelWords(v) {
  const pm = planModel(v);
  const model = pm ? modelName(pm) : v && v.model ? modelName(v.model) : 'Auto';
  const over = v && v.ultracode && toolWord(v) !== 'Claude';
  // No effort chosen: the model alone ("Auto", "Sonnet"), short enough for a phone's row; its title and name say "effort: auto".
  const effort = over ? 'Highest' : v && v.effort ? effortName(v.effort) : '';
  const named = pm ? `${modelName(v.model)} (${planLine(v).replace(/^In/, 'in')})` : model;
  return { text: effort ? `${model} · ${effort}` : model, said: `Model: ${named}, effort: ${over ? 'highest (ultracode)' : v && v.effort ? effortName(v.effort) : 'auto'}` };
}

/**
 * The model that answers in Plan mode where Claude Code itself takes another one (CHATS-24): with the setting "haiku"
 * it answers with Sonnet in Plan mode, with "opusplan" with Opus (Claude Code 2.1.333; seen at a stand-in provider).
 * `mode`: the mode to ask about (default: the one the chat runs in). → the model's alias, or null
 */
export function planModel(v, mode = v ? modeOf(v) : null) {
  if (!v || toolWord(v) !== 'Claude' || mode !== 'plan') return null;
  return v.model === 'haiku' ? 'sonnet' : v.model === 'opusplan' || v.model === 'opusplan[1m]' ? 'opus' : null;
}
/** The words for it: "In Plan mode Claude Code answers with Sonnet", or '' where the model chosen answers. */
export const planLine = (v, mode) => {
  const m = planModel(v, mode);
  return m ? `In Plan mode Claude Code answers with ${modelName(m)}` : '';
};

/** Context used, in percent: 0 to 100, never more (null when not known). Past the window it is full, and says so. */
export function contextPercent(u) {
  if (!u) return null;
  let p = null;
  if (Number.isFinite(u.contextPercent)) p = Math.round(u.contextPercent);
  else if (Number.isFinite(u.contextUsed) && Number.isFinite(u.contextWindow) && u.contextWindow > 0) p = Math.round((u.contextUsed / u.contextWindow) * 100);
  return p === null ? null : Math.max(0, Math.min(100, p));
}

export const CONTEXT_FULL = 'Full: Claude compacts by itself next';

/**
 * Where Claude Code compacts, in the words of its own /context row "Auto-compact window" (read in 2.1.337): shown, as
 * there, unless the window is the model's own ("auto"). u: the chat's usage (compactWindow, compactSource,
 * compactRaise from src/chat/controls.mjs). → 'Auto-compact window: auto (400k tokens)' or null.
 */
export function compactAtWords(u) {
  if (!u || !Number.isFinite(u.compactWindow) || u.compactWindow <= 0 || u.compactSource === 'auto') return null;
  const r = u.compactRaise;
  const n = kilo(u.compactWindow);
  const v = r && Number.isFinite(r.from) && Number.isFinite(r.to) ? `raised from ${kilo(r.from)} to ${kilo(r.to)} tokens in this conversation, to fit what loads with every request`
    : u.compactSource === 'experiment' || u.compactSource === 'clientdata' ? `auto (${n} tokens)`
      : u.compactSource === 'unknown-model' ? `${n} tokens (default for an unrecognized model)` : `${n} tokens`;
  return `Auto-compact window: ${v}`;
}
/** The exit code a shell's result names ("Exit code 2"), or null. */
export const exitCode = (text) => {
  const m = /(?:^|\n)\s*(?:Exit code|exit code:?|exited with code)\s+(-?\d+)/i.exec(String(text || ''));
  return m ? Number(m[1]) : null;
};

/**
 * What the page of a session that is not open any more says: moved to its terminal (`was.terminal`), else archived
 * (the session menu's Archive) or moved to the Terminal. One word for one act: Archive, not "closed".
 */
export const goneWords = (was) => (was && was.deleted ? 'This session was deleted: it is in the trash. Put it back from there within 30 days.'
  : was && was.terminal ? 'This session moved to the Terminal: the conversation goes on there.' : 'This session is not open in the App any more: it was archived, or moved to the Terminal.');

/**
 * What the chat is doing, as one key and one phrase, the same words as Home's list (web/lib.js stateOf): the title bar,
 * the session list and the conversation all say it with these. Keys: working, background, attention, finished, ready,
 * error, limit, stopped (the owner's Stop: the words stay Finished), terminal, ended, starting.
 */
const ASK_STATE = { question: 'Needs your answer', plan: 'Needs your approval', mcp: 'Needs your answer' };
export function chatState(v) {
  if (!v) return { key: 'ready', text: 'Ready' };
  if (v.terminal) return { key: 'terminal', text: 'Terminal' };
  const working = v.status === 'working';
  // A provider that refused the sign-in reached no limit: it says so (LBL-21); the card over the box says what to do.
  if (!working && v.limit && v.limit.error === 'auth') return { key: 'limit', text: 'Sign-in refused' };
  if (!working && (v.limit || v.lastEnd === 'limit')) return { key: 'limit', text: 'Limit reached' };
  if (v.status === 'attention') return { key: 'attention', text: ASK_STATE[v.asking] || 'Needs your OK' };
  if (working) return turnRuns(v) ? { key: 'working', text: 'Working' } : { key: 'background', text: 'Working in the background' };
  if (v.status === 'ended') return { key: 'ended', text: 'Ended' };
  if (v.status === 'starting') return { key: 'starting', text: 'Starting' };
  if (v.lastError || v.endedInError || v.lastEnd === 'error') return { key: 'error', text: 'Stopped with an error' };
  const said = v.hasMessage !== false;
  if (v.toolOff || v.lastEnd === 'stopped') return { key: 'stopped', text: said ? 'Waits for your message' : 'Ready' };
  return said ? { key: 'finished', text: 'Waits for your message' } : { key: 'ready', text: 'Ready' };
}

/**
 * The living line: what Claude does now, while a turn runs; null when nothing runs, and while an OK, a question or a
 * plan waits (the card is the status then). → { step (thinking | running | writing | compacting | retrying), word ("Running"),
 * detail (the command, for Running), text (word and detail as one phrase) }. o.runs(toolId): false for a call that waits
 * for an OK, was refused or went to the background: it does not run.
 */
export function liveWords(v, o = {}) {
  if (!v || v.status !== 'working' || !turnRuns(v) || v.terminal || v.toolOff) return null;
  const mine = (v.live || []).filter((b) => !b.agent);
  const tool = mine.find((b) => b.kind === 'tool' && b.written && (b.command || b.title) && (!o.runs || o.runs(b.id) !== false));
  if (tool) return { step: 'running', word: 'Running', detail: tool.command || tool.title, text: `Running: ${tool.command || tool.title}` };
  if (v.activity === 'compacting') return { step: 'compacting', word: 'Compacting the conversation', detail: '', text: 'Compacting the conversation' };
  if (v.activity === 'retrying') return { step: 'retrying', word: 'Retrying: the provider did not answer', detail: '', text: 'Retrying: the provider did not answer' };
  if (mine.some((b) => b.kind === 'text')) return { step: 'writing', word: 'Writing', detail: '', text: 'Writing' };
  return { step: 'thinking', word: 'Thinking', detail: '', text: 'Thinking' };
}

/** A turn runs (Stop and Esc end it; a message is queued). A chat of an older computer says only "working". */
export const turnRuns = (v) => !!(v && (v.turn !== undefined ? v.turn : v.working));

/** A screen that is touched, not pointed at: no keyboard hints there (Enter makes a new line). Asked each time. */
export const touchScreen = () => typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: coarse)').matches);

/** After Stop: the messages sent while Claude worked are back in the box; only files to attach again are said. */
export const backWords = (n, files) => `${n === 1 ? 'The message you sent is' : 'The messages you sent are'} back in the box; attach ${files === 1 ? 'its file' : 'their files'} again`;

const KIND_WORDS = { agent: 'agent', workflow: 'workflow', shell: 'shell', monitor: 'monitor', task: 'task' };
/** "2 agents (Review lane, Build) and 1 shell (npm run dev)": what a move to another provider would end, by kind and title. */
export function endedWords(tasks) {
  const by = new Map();
  for (const t of tasks || []) {
    const k = KIND_WORDS[t.type] || 'task';
    by.set(k, [...(by.get(k) || []), String(t.title || '').trim()]);
  }
  const parts = [...by].map(([k, titles]) => `${titles.length} ${k}${titles.length === 1 ? '' : 's'}${titles.filter(Boolean).length ? ` (${titles.filter(Boolean).join(', ')})` : ''}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || 'its background work';
}
/** The sheet before "Go back now" ends running work: the words, and whether anything is told to resume. */
export function goBackSheet(label, tasks, way = true) {
  const resumes = (tasks || []).some((t) => t.type === 'agent' || t.type === 'workflow');
  const shells = (tasks || []).some((t) => t.type !== 'agent' && t.type !== 'workflow');
  return {
    title: way ? `Go back to ${label} now?` : `Move to ${label} now?`,
    text: `This ends ${endedWords(tasks)}.${resumes ? ' The agents are told to resume' : ''}${resumes && shells ? '; the shell is named, to be run again if needed' : shells ? ' It is named, to be run again if needed' : ''}.`,
    ok: way ? 'Go back now' : 'Move now',
  };
}
/** The provider chip: "Auto · Plan 2" while Auto's process runs as another account, else the provider's own name. */
export const providerLabel = (v) => (v && v.profile ? (v.autoAs ? `${v.profile.label} · ${v.autoAs}` : v.profile.label) : '…');

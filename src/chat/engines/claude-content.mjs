// What Claude Code's user lines hold (stream-json and its transcript alike): the owner's own words and pictures, a
// command he typed and what it printed, the results of tool calls (also one the owner stopped or said no to), and
// the to-do list followed from its tool calls. Used by claude-parse.mjs (live) and claude-transcript.mjs (read back).
import { clipDiff, clipText, plainText, withoutNotes } from '../events.mjs';

const str = (x, max = 300) => (typeof x === 'string' ? x.slice(0, max) : null);

// Turns Claude Code writes as if the user said them: command wrappers, reminders, hook output, task notifications.
const MACHINE_TURN = /^\s*(<(command-|local-command|system-reminder|bash-|user-memory|task-notification)|Caveat:)/;
const LOCAL_OUT = /<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>/;
export const INTERRUPTED = /^\[Request interrupted by user/;

export const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((c) => c && c.type === 'text').map((c) => c.text).join('\n') : '');

/** The owner's own words and pictures in a user message, or null when it is machine-made. */
export function ownMessage(content) {
  const text = withoutNotes(textOf(content));
  if (MACHINE_TURN.test(text) || INTERRUPTED.test(text)) return null;
  const attachments = (Array.isArray(content) ? content : []).filter((c) => c && (c.type === 'image' || c.type === 'document'))
    .map((c) => ({ type: c.type === 'image' ? 'image' : 'file', name: str(c.title, 200) || '', mime: str(c.source && c.source.media_type, 100) || '' }));
  if (!text.trim() && !attachments.length) return null;
  return { text, attachments };
}
/** What a local command answered, as the notice the page shows in a box of its own. */
export const localNotice = (text) => ({ kind: 'notice', level: 'info', local: true, text: clipText(String(text).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').trim(), 4000), agent: null });
// A command the owner typed, as Claude Code keeps it in the transcript.
const COMMAND = /^\s*<command-name>\/?([^<]{1,100})<\/command-name>/;
const ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
/** The command line the owner typed ("/model sonnet") from Claude Code's wrapper, or null. */
export function typedCommand(content) {
  const text = textOf(content);
  const m = COMMAND.exec(text);
  if (!m) return null;
  const args = (ARGS.exec(text) || [])[1];
  return `/${m[1].trim()}${args && args.trim() ? ` ${args.trim()}` : ''}`;
}
/** What a local command printed (/cost, /model …), or null. */
export const localOutput = (content) => {
  const m = LOCAL_OUT.exec(textOf(content));
  return m ? clipText(m[1].replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').trim(), 4000) : null;
};

const resultText = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c) => (c && c.type === 'text' ? c.text : c && c.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n');
};

// A tool call that did not run, in the words Claude Code writes for the model: the owner stopped the turn (or said
// no in a terminal), or said no on the chat's card (asks.mjs writes that sentence, with his reason; for a plan, "keep
// planning" with his note).
const STOPPED_RESULT = /^\s*(<tool_use_error>)?\s*The user doesn't want to (proceed with this tool use|take this action)/;
const DENIED_RESULT = /(?:The user said no to this \S+ call in the dashboard|The user wants to keep planning)(?:: ([\s\S]*?))?\. (?:Do not do it another way|Change the plan and present it again)/;
// A read of Hoprig's key files refused in Allow everything (keywall.mjs keyRefusal, whose words start so): Claude Code
// 2.1.353 writes the hook's reason after "PreToolUse:<tool> hook error: ", which reads as a fault. The chat shows the
// reason alone. Only Hoprig's own words: another hook's refusal keeps the text Claude Code wrote.
const KEY_REFUSED = /^\s*PreToolUse:[A-Za-z0-9_]+ hook error: (Hoprig keeps its key files from sessions: [\s\S]*)$/;

/** The tool-result events of one user message (tool_use_result: what Claude Code adds, an edit's patch among it). */
export function toolResults(content, extra, agent) {
  const out = [];
  for (const c of Array.isArray(content) ? content : []) {
    if (!c || c.type !== 'tool_result') continue;
    const text = resultText(c.content);
    const id = String(c.tool_use_id || '');
    // Not run: no text written for the model, only what the owner did (and why, where he said it).
    if (c.is_error === true && STOPPED_RESULT.test(text)) {
      out.push({ kind: 'tool-result', id, ok: false, stopped: true, text: '', agent });
      continue;
    }
    const no = c.is_error === true ? DENIED_RESULT.exec(text) : null;
    if (no) {
      out.push({ kind: 'tool-result', id, ok: false, denied: true, text: no[1] ? plainText(no[1], 1000) : '', agent });
      continue;
    }
    const key = c.is_error === true ? KEY_REFUSED.exec(text) : null;
    if (key) {
      out.push({ kind: 'tool-result', id, ok: false, text: clipText(key[1].trim()), agent });
      continue;
    }
    const diff = extra && typeof extra === 'object' ? clipDiff(extra.structuredPatch) : null;
    out.push({ kind: 'tool-result', id, ok: c.is_error !== true, text: clipText(text), ...(diff ? { diff } : {}), agent });
  }
  return out;
}

// ---------- a background task's end ----------
//
// Claude Code 2.1.347 (seen on the real binary against a stand-in Messages API) says a background task ended twice:
// live as a system/task_notification line { task_id, tool_use_id, status: completed | failed | killed, summary,
// summary_is_report (an agent: summary is its report) }, and in the transcript as a user line (turnOrigin
// task_notification) that starts the turn it goes on with:
//   <task-notification><task-id>…</task-id><tool-use-id>…</tool-use-id><output-file>…</output-file>
//   <status>completed</status><summary>Background command "npm test" completed (exit code 0)</summary>
//   [<result>an agent's report</result><usage>…</usage>]</task-notification>
// A Monitor that fired (its task did not end) is only in the transcript, with no status and no tool-use-id:
//   <task-notification><task-id>…</task-id><summary>Monitor event: "Watch ticks"</summary><event>tick 1</event></task-notification>
// Both become one `task-ended` event (taskEnded), the same live and read back.

const NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const tagOf = (text, name) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return m ? m[1] : null;
};
/**
 * The task notifications of a user line of the transcript: [{ taskId, toolId, status, summary, event }], or null. Its
 * summary is always Claude Code's own words (an agent's report is in <result>, which the agent's card has).
 */
export function taskNotifications(content) {
  const text = textOf(content);
  if (!/^\s*<task-notification>/.test(text)) return null;
  const out = [];
  for (const [, body] of text.matchAll(NOTIFICATION)) {
    const taskId = plainText(tagOf(body, 'task-id'), 100);
    if (!taskId) continue;
    out.push({ taskId, toolId: plainText(tagOf(body, 'tool-use-id'), 100) || null, status: plainText(tagOf(body, 'status'), 30) || null, summary: tagOf(body, 'summary'), event: tagOf(body, 'event') });
  }
  return out;
}

// What a task is, by the tool that started it, else by Claude Code's own words for it.
const END_TYPES = { Bash: 'shell', Monitor: 'monitor', Agent: 'agent', Task: 'agent', Workflow: 'workflow' };
const SAID = /^(Background command|Agent|Monitor event:|Monitor|Workflow) "(.{1,400}?)"(?= |$)/;
const SAID_TYPES = { 'Background command': 'shell', Agent: 'agent', 'Monitor event:': 'monitor', Monitor: 'monitor', Workflow: 'workflow' };
const END_STATUS = { completed: 'completed', failed: 'failed', error: 'failed', killed: 'stopped', stopped: 'stopped', cancelled: 'stopped' };

/**
 * One `task-ended` event: { kind, taskId, toolId, type: agent | shell | monitor | workflow | other, status: completed |
 * failed | stopped | event (a Monitor fired: its task goes on), title, summary, agent: null }. call: { name, title } of the
 * tool call that started it, where known; task: { title, type } from its task_started (live). The title is the call's
 * (the same words its card has), else the task's, else the name Claude Code quotes in its summary. summary: the event's
 * text for a Monitor that fired, Claude Code's short words otherwise, never an agent's report (its card has that).
 */
export function taskEnded({ taskId, toolId = null, status = null, summary = null, event = null, report = false, call = null, task = null }) {
  const said = !report && typeof summary === 'string' ? SAID.exec(summary.trim()) : null;
  const type = (call && END_TYPES[call.name]) || (task && task.type) || (said && SAID_TYPES[said[1]]) || 'other';
  const fired = typeof event === 'string';
  return {
    kind: 'task-ended', taskId: String(taskId), toolId: toolId ? String(toolId) : null, type,
    status: fired ? 'event' : END_STATUS[status] || 'completed',
    title: plainText((call && call.title) || (task && task.title) || (said && said[2]) || '', 200),
    summary: fired ? plainText(event, 300) || null : type === 'agent' || report ? null : plainText(summary, 300) || null,
    agent: null,
  };
}
/** The task a background call's result names (Bash: backgroundTaskId, Agent: agentId, Monitor: taskId), or null. */
export const resultTask = (extra) => {
  if (!extra || typeof extra !== 'object') return null;
  const id = [extra.backgroundTaskId, extra.agentId, extra.taskId].find((x) => typeof x === 'string' && x);
  return id ? id.slice(0, 100) : null;
};

// ---------- the to-do list ----------

/**
 * The to-do list Claude keeps, followed from its tool calls: TaskCreate / TaskUpdate (Claude Code 2.1.3xx) and
 * TodoWrite (older versions). `t` is { list: [{ id, content, status, activeForm }], creating: Map }. Returns true when
 * the list changed.
 */
export function todoStep(t, ev) {
  if (ev.kind === 'tool') {
    const i = ev.full || ev.input || {};
    if (ev.name === 'TodoWrite' && Array.isArray(i.todos)) {
      t.list = i.todos.slice(0, 100).map((x, n) => ({ id: String(n + 1), content: String(x.content || ''), status: String(x.status || 'pending'), activeForm: String(x.activeForm || '') }));
      return true;
    }
    if (ev.name === 'TaskCreate' && i.subject) t.creating.set(ev.id, { content: String(i.subject), activeForm: String(i.activeForm || '') });
    if (ev.name === 'TaskUpdate' && i.taskId !== undefined) {
      const it = t.list.find((x) => x.id === String(i.taskId));
      if (!it) return false;
      if (i.status === 'deleted') t.list = t.list.filter((x) => x !== it);
      else {
        if (i.status) it.status = String(i.status);
        if (i.subject) it.content = String(i.subject);
        if (i.activeForm) it.activeForm = String(i.activeForm);
      }
      return true;
    }
    return false;
  }
  if (ev.kind === 'tool-result' && t.creating.has(ev.id)) {
    const c = t.creating.get(ev.id);
    t.creating.delete(ev.id);
    const m = /^Task #(\S+) created/.exec(ev.text || '');
    if (!ev.ok || !m) return false;
    t.list.push({ id: m[1], status: 'pending', ...c });
    if (t.list.length > 100) t.list.shift();
    return true;
  }
  return false;
}

export const newTodos = () => ({ list: [], creating: new Map() });

/** The events of `events` that todoStep reads in the main conversation: all that is kept for the to-do list. */
export function todoEvents(events) {
  const creates = new Set();
  return events.filter((e) => {
    if (e.agent) return false;
    if (e.kind === 'tool-result') return creates.has(e.id);
    if (e.kind !== 'tool' || !(e.name === 'TodoWrite' || e.name === 'TaskCreate' || e.name === 'TaskUpdate')) return false;
    if (e.name === 'TaskCreate') creates.add(e.id);
    return true;
  });
}

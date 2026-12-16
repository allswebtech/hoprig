// The one event model of a coding chat: every engine (src/chat/engines/) turns what its coding tool says into these
// events, and the page draws them. Each event is { kind, at, agent, … }: `agent` is null for the main conversation,
// else the id of the tool call that started the subagent the event belongs to (so the page nests it there).
//
// Kept in the chat's numbered list (and rebuilt from the transcript):
//   user          { text, attachments: [{ type: "image" | "file", name, mime }], messageId, clientId?, by? }   clientId: the phone app's own key for the message; by 'hoprig': Hoprig's own (its compact)
//   text          { blockId, text, model? }               model: of a reply of the main conversation
//   thinking      { blockId, text, durationMs }
//   tool          { id, name, title, toolKind, input }    toolKind: edit shell read search web agent workflow plan
//                                                           question todo other
//   tool-result   { id, ok, text, diff?: [{ oldStart, oldLines, newStart, newLines, lines }] }
//   ask           { request, toolId, type: permission | question | plan, tool, title, description, input, plan?,
//                   why, canAlways, always, alwaysText, canProject }   a tool call waits for the owner
//                 type: mcp { server, title, message, mode: form | url, url, fields }   an MCP server asks him
//                   (src/chat/mcpask.mjs: its words are the server's, shown as plain text; only he answers it)
//   ask-closed    { request, outcome: allowed | allowed-always | allowed-project | allowed-all (Allow everything) | denied | cancelled | hoprig (allowed by the hook)
//                   | mcp-accepted | mcp-declined }
//   allowed       { tool, what, folder?, by?, toolId? }   allowed by Hoprig in bypass mode (the hook: src/chat/asks.mjs), by
//                                                           'all': by Allow everything; toolId: the call it let through
//   turn-start    { auto, messageId? }                    auto: the coding tool went on by itself (a task ended)
//   task-ended    { taskId, toolId, type, status, title, summary }   a background task ended (status completed | failed
//                   | stopped), or a Monitor fired (status event, summary: what it saw): claude-content.mjs taskEnded
//   turn-end      { ok, subtype, error, turnCostUsd, usage, durationMs, stopped }
//   session-changed { id, reason: clear | compact | fork, by?, … }   by 'hoprig': the compact Hoprig sent before a move
//   notice        { level, text, local? }                local: what the coding tool answered by itself (/cost)
// Live only (sent to a page that streams, folded into the state, never numbered):
//   text-delta, thinking-delta { blockId, text, tokens? } · tool-start { id, name, title } · tool-progress { id, elapsedS }
// Engine to chat only (the chat keeps them as its state): session, status, mode, settings, usage, limits, title, task,
//   tasks-running, todos, queue-state, exit.

const TEXT_MAX = 4000; // a tool's result as shown; the whole of it stays in the transcript
const INPUT_MAX = 8000; // one string of a tool's input (an edit's text)

export function clipText(s, max = TEXT_MAX) {
  const t = String(s ?? '');
  return t.length > max ? `${t.slice(0, max)}\n… (${t.length - max} more characters)` : t;
}

/** A tool's input with long strings and lists cut, for the page. */
export function clipInput(v, depth = 0) {
  if (typeof v === 'string') return clipText(v, INPUT_MAX);
  if (v && typeof v === 'object' && depth > 4) return '…'; // lists too: a deeply nested input must not overflow the stack
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => clipInput(x, depth + 1));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, 40)) out[k] = clipInput(x, depth + 1);
    return out;
  }
  return v;
}

/** Text of a coding tool or a hook for the page: no escape sequences or other control characters, one line, cut. */
export const plainText = (s, max) => (typeof s === 'string' ? s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '');

/**
 * What Hoprig tells the coding tool beside the person's next message (the person put a file back from the diff pane):
 * sent after the person's words in one marked part, never shown as theirs, never a message of its own that starts a turn.
 */
const NOTE = /\s*<hoprig-note>[\s\S]*?<\/hoprig-note>\s*$/;
export const withNotes = (text, notes) => (notes && notes.length ? `${text}\n\n<hoprig-note>${notes.join(' ')}</hoprig-note>` : text);
/** The person's own words of a message the coding tool kept: Hoprig's marked part taken off. */
export const withoutNotes = (text) => (typeof text === 'string' ? text.replace(NOTE, '') : text);

const DIFF_HUNKS = 50;
const DIFF_LINES = 2000;
/** A unified diff as hunks ({ oldStart, oldLines, newStart, newLines, lines: ["-a", "+b", " c"] }), cut for the page. */
export function clipDiff(hunks) {
  if (!Array.isArray(hunks) || !hunks.length) return null;
  const out = [];
  let left = DIFF_LINES;
  for (const h of hunks.slice(0, DIFF_HUNKS)) {
    if (!h || !Array.isArray(h.lines) || left <= 0) break;
    const lines = h.lines.filter((l) => typeof l === 'string').slice(0, left).map((l) => (l.length > 2000 ? `${l.slice(0, 2000)}…` : l));
    left -= lines.length;
    const n = (x) => (Number.isFinite(x) ? x : 0);
    out.push({ oldStart: n(h.oldStart), oldLines: n(h.oldLines), newStart: n(h.newStart), newLines: n(h.newLines), lines });
  }
  return out.length ? out : null;
}

export const oneLine = (s, max) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const ASK_VERBS = { Bash: 'run', Write: 'write', Edit: 'change', MultiEdit: 'change', NotebookEdit: 'change', WebFetch: 'read the page', WebSearch: 'search the web for' };
/**
 * An OK the chat waits for, in one line for a card (Home, Tia's card, a notification): what it is really about, the
 * command or the file (relative to the chat's folder), never only the model's own label of it. Uses the page's words.
 * `who`: the coding tool as the line names it.
 */
export function askNote(ask, cwd, who = 'Claude') {
  if (ask.type === 'question') return `${who} asks you a question`;
  // The server's own words stay out of the note: Home, notifications and Tia read it.
  if (ask.type === 'mcp') return 'An MCP server asks you a question';
  if (ask.type === 'plan') return `${who} has a plan for you to approve`;
  if (ask.known === false) return `${who} wants to use ${oneLine(ask.subject, 300)}`; // its subject: the tool's name and its input
  const base = String(cwd || '').replace(/\/+$/, '');
  let s = String(ask.subject || '');
  if (base && s.startsWith(`${base}/`)) s = s.slice(base.length + 1);
  const verb = ASK_VERBS[ask.tool] || `use ${ask.title || ask.tool}`;
  return `${who} wants to ${verb}${s ? `: ${oneLine(s, 300)}` : ''}${ask.description && ask.tool === 'Bash' ? ` (${oneLine(ask.description, 120)})` : ''}`;
}

// A table's rule ("| --- | :-: |"), read on the trimmed line: no two runs of blanks stand side by side in it, so a
// line of many blanks is read in one pass (with them, 50,000 blanks took the server seconds).
const TABLE_RULE = /^\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|?$/;

/**
 * A reply written in Markdown as one plain line, for a card's preview (Home, Workspace, Tia): no heading, list or
 * quote marks, no fences, `code`, **bold** or _italic_ marks, a link as its words, a table row as its cells.
 */
export function previewText(md, max = 300) {
  const lines = [];
  // Only what the preview can show is read: lines until it is full, each with its runs of blanks made one (the
  // preview shows them so; an indent of four or more stays four, which is all the patterns tell apart), and up to a
  // length that leaves room for the marks and a link's address. The bold and italic patterns below take time in the
  // square of a line's length, and a reply may hold a line of tens of thousands of characters.
  const room = Math.max(2000, max * 8);
  let have = 0;
  for (let l of String(md || '').replace(/\r\n?/g, '\n').split('\n')) {
    if (have > max) break;
    const indent = l.length - l.trimStart().length;
    l = (l.slice(0, Math.min(indent, 4)) + l.slice(indent).replace(/\s+/g, ' ')).slice(0, room);
    if (/^\s*(```|~~~)/.test(l) || TABLE_RULE.test(l.trim()) || /^\s*([-*_]\s*){3,}$/.test(l)) continue;
    l = l.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^\s*(>\s*)+/, '').replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, '');
    if (/^\s*\|.*\|\s*$/.test(l)) l = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).filter(Boolean).join(' · ');
    l = l.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1').replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2').replace(/(^|[\s(])[*_](?=\S)(.+?)(?<=\S)[*_](?=$|[\s).,;:!?])/g, '$1$2');
    lines.push(l);
    have += oneLine(l, Infinity).length;
  }
  return oneLine(lines.join(' '), max);
}

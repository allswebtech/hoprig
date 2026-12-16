// A background task's end in the conversation (the `task-ended` event, src/chat/engines/claude-content.mjs taskEnded):
// one quiet line where it happened, the same live and after a reload, as Claude Code's own completion notices stand in
// the conversation and close the open row. "Agent Review the diff finished", "Command npm test failed", "Watch deploy
// log fired: <what it saw>". A press on the line goes to the call that started the task.
import { h } from '../lib.js';

const KIND = { agent: 'Agent', shell: 'Command', monitor: 'Watch', workflow: 'Workflow' };
const ENDED = { completed: 'finished', failed: 'failed', stopped: 'was stopped' };

/** The line's words: "Agent Review the diff finished". who: the coding tool's name, for a task of no known kind. */
export function taskEndedWords(ev, who = '') {
  const title = String(ev.title || '').trim();
  const kind = KIND[ev.type];
  const name = kind ? `${kind}${title ? ` ${title}` : ''}` : title ? `Background task ${title}` : `A background task${who ? ` of ${who}` : ''}`;
  if (ev.status === 'event') return `${name} fired${ev.summary ? `: ${ev.summary}` : ''}`;
  if (ev.type === 'monitor' && ev.status === 'completed') return `${name} ended`;
  return `${name} ${ENDED[ev.status] || 'ended'}`;
}

/**
 * The line of a `task-ended` event. o: { who (the coding tool's name, or a function that gives it), jump (toolId) →
 * shows the call's card }. Without a call to go to (an older record, a watch whose call is not known) it is plain text.
 */
export function taskEndedLine(ev, { who = '', jump = null } = {}) {
  const words = taskEndedWords(ev, typeof who === 'function' ? who() : who);
  const failed = ev.status === 'failed';
  // Claude Code's own words (the exit code) as the tip, where the line does not say them already.
  const tip = ev.status !== 'event' && ev.summary ? ev.summary : null;
  const body = ev.toolId && typeof jump === 'function'
    ? h('button.chat-taskend-go', { type: 'button', title: tip, onclick: () => jump(ev.toolId) }, words)
    : h('span', { title: tip }, words);
  return h(`p.chat-item.chat-note.chat-taskend${failed ? '.chat-is-err' : ''}`, { role: 'status', dataset: { task: ev.taskId || '', status: ev.status || '' } }, body);
}

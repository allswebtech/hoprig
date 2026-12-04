// The chat's STATUS, in one line right above the box: the words the title's status said (words.js chatState: Working,
// Working in the background, Needs your answer, Limit reached …) while there is something to say, now said only here;
// the title keeps the folder and the provider. What the coding tool does at this moment (Thinking, Running · 14 s) is another thing: the
// living line at the end of the conversation says it (statusline.js), so the two never say the same.
// One row in the bubble grey with a dot: it breathes while the chat works (the side panel's dot, tasks.css
// chat-run-dot), stands still in amber while it waits for you and in red after a limit, a refused sign-in or an error.
// At rest (Finished, also after a Stop, Ended, Terminal, Ready) there is no line: the answer stands there, the step
// line is gone and the send button is back, so it would say nothing new. Background tasks that run on while the chat
// rests keep it ("Working in the background"). The running background tasks are counted at
// its end (a press opens them); a waiting status is a press that brings the card into view. Painted from the chat's
// state alone, so a reload or a second device shows the same at once. A screen reader hears each new status once (a
// polite region outside the part that hides).
import { fill, h } from '../lib.js';
import { icon } from '../icons.js';
import { runningTasks } from './taskview.js';
import { chatState } from './words.js';

const TONE = { working: 'work', background: 'work', starting: 'work', attention: 'wait', limit: 'stop', error: 'stop' };

/**
 * The status of a chat as the line shows it: null at rest (Finished, also after a Stop, Ended, Terminal, Ready) and
 * for a chat not known yet → { key and word (chatState's), tone (work | wait | stop), dot (breathe | steady), go
 * ('ask': a press brings you to the waiting card, else null) }.
 */
export function statusOf(v) {
  if (!v) return null;
  const s = chatState(v);
  const tone = TONE[s.key];
  if (!tone) return null; // at rest (Finished, after a Stop, Ended, Terminal, Ready): nothing to say, no line
  return { key: s.key, word: s.text, tone, dot: tone === 'work' ? 'breathe' : 'steady', go: tone === 'wait' ? 'ask' : null };
}

/** The count of running background tasks: "2 background tasks", or "2 tasks" where the word already says "in the background". */
export const countWords = (n, bgOnly) => `${n} ${bgOnly ? '' : 'background '}task${n === 1 ? '' : 's'}`;

/** What a press on a waiting status shows, for a screen reader. */
const GO_WORD = { 'Needs your answer': 'Show the question', 'Needs your approval': 'Show the plan' };

/** o: { ask() (bring the waiting card into view), tasks() (open Background tasks) } → { el, paint(v) → whether it shows } */
export function createStateLine(o = {}) {
  const say = h('span.chat-sr.chat-sl-say', { role: 'status', 'aria-live': 'polite' });
  const word = h('span.chat-sl-word', { 'aria-hidden': 'true' });
  const dot = h('span.chat-sl-dot.chat-run-dot', { 'aria-hidden': 'true' });
  const chev = h('span.chat-sl-chev', { 'aria-hidden': 'true' }, icon('chevronRight', { size: 14 }));
  const go = h('button.chat-sl-go', { type: 'button', onclick: () => o.ask && o.ask() }, dot, h('span.chat-sl-text', word), chev);
  const n = h('span.chat-sl-n');
  const nword = h('span.chat-sl-nword'); // " background tasks": a phone shows the sign and the number only
  const tasks = h('button.chat-sl-tasks', { type: 'button', onclick: () => o.tasks && o.tasks() },
    h('span.chat-sl-sep', { 'aria-hidden': 'true' }, '·'), icon('grid', { size: 14 }), n, nword, icon('chevronRight', { size: 14 }));
  const row = h('div.chat-stateline', go, tasks);
  row.hidden = true;
  tasks.hidden = true;
  const el = h('div.chat-slslot', say, row);
  let saidNow = null; // the word shown: filled again only when it changes (a screen reader hears each fill)
  return {
    el,
    paint(v) {
      const s = statusOf(v);
      row.hidden = !s;
      if (!s) {
        for (const k of ['tone', 'key']) delete row.dataset[k];
        if (saidNow !== null) fill(say);
        saidNow = null;
        return false;
      }
      Object.assign(row.dataset, { tone: s.tone, key: s.key });
      if (s.word !== saidNow) {
        fill(word, (saidNow = s.word));
        fill(say, s.word);
      }
      dot.className = `chat-sl-dot chat-run-dot${s.dot === 'breathe' ? ' is-running' : ''}`;
      go.disabled = !s.go;
      if (s.go) go.setAttribute('aria-label', `${s.word}. ${GO_WORD[s.word] || 'Show what waits'}`);
      else go.removeAttribute('aria-label');
      const on = runningTasks(Array.isArray(v.tasks) ? v.tasks : []).length;
      tasks.hidden = !on;
      if (on) {
        const all = countWords(on, s.key === 'background');
        fill(n, String(on));
        fill(nword, all.slice(String(on).length));
        tasks.setAttribute('aria-label', `${all}. Open Background tasks`);
      }
      return true;
    },
  };
}

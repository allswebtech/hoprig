// A run of tool calls as one line, as Claude Code's collapsed tool group: "Read 5 files, ran 2 commands · 1 failed".
// A run is the tool cards and thinking blocks of one container (a turn, or an agent's steps) with nothing else between
// them: anything else drawn there (a reply, a notice, an ask card, a task's end) closes it. An agent, a workflow, a
// question, a plan and a code review stay rows of their own (their Stop, their report, their answer, their findings). A run of one call is that
// call's own row, as before.
// The transcript view decides the rest (chat-cards.css): Normal folds a group to its line and hides its thinking;
// Thinking folds it too and shows its thinking under the line; Verbose has no line and every call open. A press on the
// line opens the group, each call as its own line and a failed one open; a change of view folds it again. Grouping
// happens as items are added (place), never by walking the list, so a chat read back and a live one group the same.
import { icon } from '../icons.js';
import { add, fill, h } from '../lib.js';
import { groupWords } from './words.js';

const OWN_ROW = new Set(['Agent', 'Task', 'Workflow', 'AskUserQuestion', 'ExitPlanMode', 'ReportFindings']);
const isCard = (el) => !!el && typeof el.kindOf === 'function';
/** Whether a drawn item joins a run: a tool card that is not a row of its own, or a thinking block. */
export const joinsRun = (el) => (isCard(el) ? !OWN_ROW.has(el.call().name) : !!el && el.kind === 'thinking');
const lastOf = (box) => box.children[box.children.length - 1] || null;
// What changes a card's line: the group says it again after each.
const CHANGES = ['finish', 'result', 'progress', 'task', 'answered', 'quiet'];

/** view(): the transcript view now. → { place(box, el), all(), clear(), reveal(card), outer(el) } */
export function toolGroups({ view }) {
  const made = new Set();

  function group() {
    const words = h('span.chat-group-words');
    const bad = h('span.chat-group-said'); // "· 1 failed": beside the words, never cut with them
    const end = h('span.chat-tool-end');
    const line = h('button.chat-group-line', { type: 'button', 'aria-expanded': 'false' },
      h('span.chat-tool-state', { 'aria-hidden': 'true' }, icon('stack', { size: 16 })), words, bad, end,
      h('span.chat-tool-chev', { 'aria-hidden': 'true' }, icon('chevronRight', { size: 14 })));
    line.hidden = true;
    const body = h('div.chat-group-body');
    const el = h('div.chat-toolgroup', line, body);
    el.body = body;
    const cards = () => [...body.children].filter(isCard);
    let tick = null;
    const stop = () => {
      clearInterval(tick);
      tick = null;
    };
    // The seconds of the newest call that runs, ticking as the status line's do.
    const seconds = () => {
      if (tick && !el.isConnected) return stop();
      const now = cards().filter((c) => c.runs()).at(-1);
      fill(end, now && Number.isFinite(now.since) ? `${Math.max(0, Math.round((Date.now() - now.since) / 1000))} s` : '');
      if (!now) stop();
    };
    el.paint = () => {
      const all = cards();
      const many = all.length > 1;
      if (many) el.dataset.many = '1';
      else delete el.dataset.many;
      line.hidden = !many || view() === 'verbose';
      if (!many) return stop();
      const w = groupWords(all.map((c) => ({ ...c.call(), fate: c.fate(), runs: c.runs(), counts: c.counts() })));
      fill(words, w.line);
      fill(bad, w.bad);
      const runs = all.some((c) => c.runs());
      if (runs) line.dataset.runs = '1';
      else delete line.dataset.runs;
      seconds();
      if (runs && !tick && typeof setInterval === 'function') {
        tick = setInterval(seconds, 1000);
        tick?.unref?.();
      }
    };
    /** Open (each call as its own line, a failed one open) or folded to the line. */
    el.openUp = (on) => {
      if (on) el.dataset.open = '1';
      else delete el.dataset.open;
      line.setAttribute('aria-expanded', on ? 'true' : 'false');
      if (on) for (const c of cards()) if (c.fate() === 'failed' && !c.dataset.touched) c.open = true;
    };
    line.addEventListener('click', () => el.openUp(el.dataset.open !== '1'));
    /** The transcript view changed: folded again (Verbose shows every call without the line). */
    el.applyView = () => {
      el.openUp(false);
      el.paint();
    };
    el.changed = (card) => {
      if (el.dataset.open === '1' && card.fate() === 'failed' && !card.dataset.touched) card.open = true;
      el.paint();
    };
    return el;
  }

  function join(g, card) {
    card.since = Date.now();
    for (const m of CHANGES) {
      const f = card[m];
      if (typeof f !== 'function') continue;
      card[m] = (...a) => {
        const r = f.apply(card, a);
        if (m === 'progress' && Number.isFinite(a[0])) card.since = Date.now() - a[0] * 1000;
        g.changed(card);
        return r;
      };
    }
  }

  return {
    /** Puts `el` into `box`: an item of a run joins the box's open group (or starts one); anything else closes it. */
    place(box, el) {
      if (!joinsRun(el)) return add(box, el);
      let g = box.runGroup;
      if (!g || lastOf(box) !== g) {
        g = group();
        box.runGroup = g;
        made.add(g);
        add(box, g);
      }
      add(g.body, el);
      if (isCard(el)) join(g, el);
      g.paint();
      return el;
    },
    /** Every group drawn (the transcript view folds them on a change). */
    all: () => [...made],
    clear: () => made.clear(),
    /** The group a card is in opens (a jump to the card). */
    reveal(card) {
      const g = card && card.closest ? card.closest('.chat-toolgroup') : null;
      if (g && g.openUp && g.dataset.many === '1') g.openUp(true);
    },
    /** The item of the conversation `el` stands in: its group, else itself. */
    outer(el) {
      const g = el && el.closest ? el.closest('.chat-toolgroup') : null;
      return g || el;
    },
  };
}

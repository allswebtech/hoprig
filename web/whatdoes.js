// "What should do the work?": the one question Add schedule (Work → Schedules) asks before anything new that runs by
// itself, with one card per kind (web/kinds.js), each leading to the form of today: Automation to Add task with
// Repeats on, AI automation to New schedule, AI agent to Give Tia a goal. Give Tia a goal on Team, Repeats on a task and
// Do it stay direct: who presses them has already chosen.
import { icon } from './icons.js';
import { api, h, openSheet } from './lib.js';
import { KINDS } from './kinds.js';

export const CARDS = Object.freeze({
  rule: 'A fixed rule, no AI: a task that comes back every day, on some days, monthly or every few days. Costs nothing; it only puts the task in your list.',
  job: 'At a set time an AI does one job you write and stops for your look. Tokens every run; it ends at its time limit and works in its own copy of the project.',
  agent: 'Give Tia a goal: she plans it, you accept the plan, her team does the tasks and checks them. The most tokens; inside your spend cap per day; Stop at any time.',
});
const ICONS = { rule: 'refresh', job: 'clock', agent: 'sparkle' };
export const TEAM_OFF = 'Off now: the next step turns her on.';

/** The question. → 'rule' | 'job' | 'agent', or null (closed). */
export async function whatDoesSheet() {
  // Whether her team is on (Work → Team's master switch); not known: nothing is said about it.
  const on = await api('/api/work/missions').then((d) => !!(d && d.settings && d.settings.on), () => null);
  // The rows of a choice sheet (lib.js chooseSheet), each read whole: a card's sentence is what the choice means.
  const card = (id) => h('button.choice.wd-card', { type: 'button', onclick: () => close(id) },
    h('span.choice-icon', icon(ICONS[id])),
    h('span.choice-main', h('span.choice-label', KINDS[id].name), h('span.choice-sub', id === 'agent' && on === false ? `${CARDS[id]} ${TEAM_OFF}` : CARDS[id])),
    h('span.choice-end', icon('chevronRight')));
  let close = () => {};
  return openSheet({ title: 'What should do the work?' }, (done) => {
    close = done;
    return h('div.choice-list', Object.keys(CARDS).map(card));
  });
}

/** Ask, then open the form of the answer: `open` { rule(), job(), agent() }. `ask`: the question (a stand-in in tests). */
export async function addByKind(open, ask = whatDoesSheet) {
  const k = await ask();
  return k && open[k] ? open[k]() : null;
}

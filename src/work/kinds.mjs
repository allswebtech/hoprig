// The three kinds of work that goes on without a press for each step, named by WHO DOES THE WORK, never by what starts
// it (every kind has a fixed trigger):
//   rule   Automation: a fixed rule does the same steps every time; no model is asked.
//   job    AI automation: at a set time or event an AI does the one job written for it, then stops for his look.
//   agent  AI agent: given a goal, the AI chooses its own steps and keeps going inside its limits.
// One name and one sentence each, written once here; web/kinds.js holds the same words for the page (the page never
// imports src/), and test/work/kinds.test.mjs keeps the two equal. "Schedule", "rule", "mission" and "Tia" are names
// of things, never of a kind.
export const KINDS = Object.freeze({
  rule: Object.freeze({ name: 'Automation', sentence: 'A fixed rule does the same steps every time. No AI, no tokens.' }),
  job: Object.freeze({ name: 'AI automation', sentence: 'At a set time or event an AI does the one job you wrote, then stops for your look. Tokens every run.' }),
  agent: Object.freeze({ name: 'AI agent', sentence: 'You give a goal. The AI chooses its own steps and keeps going inside your limits until it is done or you stop it. The most tokens.' }),
});
export const KIND_IDS = Object.freeze(Object.keys(KINDS));

// The closed lists: every value the product writes has its kind here, and nothing falls to a kind by default (an
// unknown value is null: no kind shown, and the test of the closed list fails).
// A schedule's action (src/automation/settings.mjs cleanSchedule): all three put a model to work.
const ACTIONS = Object.freeze({ start: 'job', send: 'job', alone: 'job' });
// A run file's `by` (src/work/runs.mjs): Do it by his press and a schedule's run are one written job; a mission's run
// is the team's work toward a goal; a look is Tia's one read-only job for an item nobody can explain.
const RUNS = Object.freeze({ owner: 'job', schedule: 'job', mission: 'agent', look: 'job' });
// A line of Done by Tia (src/operator): one of her rules (code, src/operator/rules.mjs), the rule about her own record,
// or Tia decides (one short model call).
const LINES = Object.freeze({ limit: 'rule', gateway: 'rule', link: 'rule', leftover: 'rule', reopen: 'rule', clean: 'rule', elsewhere: 'rule', record: 'rule', decide: 'job' });

export const KIND_LISTS = Object.freeze({ action: ACTIONS, run: RUNS, line: LINES });

const own = (list, key) => (typeof key === 'string' && Object.hasOwn(list, key) ? list[key] : null);

/**
 * The kind of a thing that acts by itself → 'rule' | 'job' | 'agent', or null (not one of the closed lists).
 *   { action: { type } }   a schedule's action
 *   { run: { by } }        a run file
 *   { unit: { type, by } } a Progress unit (src/work/pulse.mjs): a run by its `by`; a session or a workflow is the
 *                          person's own AI agent at work
 *   { line: { by } }       a line of Done by Tia
 */
export function kindOf(thing) {
  if (!thing || typeof thing !== 'object') return null;
  if (thing.action) return own(ACTIONS, thing.action.type);
  if (thing.run) return own(RUNS, thing.run.by);
  if (thing.line) return own(LINES, thing.line.by);
  if (thing.unit) {
    const u = thing.unit;
    if (u.type === 'run') return own(RUNS, u.by);
    if (u.type === 'session' || u.type === 'workflow') return 'agent';
  }
  return null;
}

/** The kind's name ("AI automation"), or null. */
export const kindName = (id) => (Object.hasOwn(KINDS, String(id)) ? KINDS[id].name : null);

/**
 * Who started a Progress unit, in words: `the schedule "Morning check"`, "a schedule", "you (Do it)", "Tia's team", "a
 * look of Tia's", "you" (a session or a workflow of his). Null where it is not known.
 */
export function startedByOf(u) {
  if (!u || typeof u !== 'object') return null;
  if (u.type === 'run') {
    if (u.by === 'schedule') return u.scheduleLabel ? `the schedule "${u.scheduleLabel}"` : 'a schedule';
    if (u.by === 'owner') return 'you (Do it)';
    if (u.by === 'mission') return "Tia's team";
    if (u.by === 'look') return "a look of Tia's";
    return null;
  }
  if (u.type === 'session' || u.type === 'workflow') return 'you';
  return null;
}

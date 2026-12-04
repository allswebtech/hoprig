// The model menu of the chat's box (the model chip, /model and its key), as the desktop app's model picker: the models
// one line each with a check at the one chosen, Auto first; past six models the rest behind More models; then ONE row
// Effort with the level now at its right. Effort is a step (menu.js): its note, Auto and the coding tool's levels, and
// under a hairline the switches for how hard the session works, Ultracode and Lead model. No "Default" or
// "Recommended" badge: the chat's state names no model or effort as the default, so none would be true.
import { caps, effortName, modelName, modelSub, toolWord } from './words.js';

/** The models shown in the menu itself; more go behind More models. */
export const MAIN_MODELS = 6;

/** What effort does, in the same words wherever the page explains it. */
export const EFFORT_NOTE = 'Higher effort gives more thorough answers, but takes longer and uses your plan\'s limits or money faster.';

/** The Effort row's word: the level now ("Highest" while another tool's ultracode decides it). */
export const effortNow = (v) => (v && v.ultracode && toolWord(v) !== 'Claude' ? 'Highest' : v && v.effort ? effortName(v.effort) : 'Auto');

/** What the two switches do, in the model menu and in This session on a phone: one sentence for one switch. */
export const LEAD_SAID = 'Hands parts to faster and stronger models';
export const ultraSaid = (claude) => `${claude ? 'Plans the work out to agents' : 'The model thinks as hard as it can'}; uses more of your plan or money`;

/**
 * The model menu's sections for chat state `v`. ultra(on), lead(on): turn the switch (→ false when it failed); lead
 * null: this chat has no Lead model. Picks are 'model:<id>' and 'effort:<level>' ('model:' and 'effort:' for Auto).
 */
export function modelMenu(v, { ultra, lead }) {
  const claude = toolWord(v) === 'Claude';
  const ch = v.choices;
  const cur = v.model || null;
  const first = ch.models[0]; // another tool's Auto: the provider's own model, else this one
  const model = (m) => ({ value: `model:${m}`, label: modelName(m), sub: modelSub(m, ch), current: m === cur });
  const auto = { value: 'model:', label: 'Auto', sub: claude ? 'Claude Code\'s own model; each agent gets the model its task needs' : `The provider's own model when it names one, else the first it lists${first ? ` (${modelName(first)})` : ''}`, current: !cur };
  const shown = ch.models.slice(0, ch.models.length > MAIN_MODELS ? MAIN_MODELS : ch.models.length);
  const rest = ch.models.slice(shown.length);
  // Another tool's ultracode is its model's highest effort: while it is on, it decides, not this choice.
  const over = !claude && v.ultracode;
  const efforts = [{ value: 'effort:', label: 'Auto', sub: claude ? 'Claude Code\'s own effort; each agent gets the effort its task needs' : 'The model\'s own default', current: !v.effort },
    ...ch.efforts.map((e) => ({ value: `effort:${e}`, label: effortName(e), current: e === v.effort }))];
  const switches = [
    caps(v).ultracode ? { value: 'ultra', label: 'Ultracode', sub: ultraSaid(claude), toggle: true, on: !!v.ultracode, act: ultra } : null,
    lead ? { value: 'lead', label: 'Lead model', sub: LEAD_SAID, toggle: true, on: !!v.lead, act: lead } : null,
  ].filter(Boolean);
  return {
    label: 'Model and effort', title: 'Model and effort', checkEnd: true,
    subtitle: 'Changes at once, in this session. A new model reads the conversation again, which costs more once.',
    sections: [
      { items: [auto, ...shown.map(model)] },
      rest.length ? { items: [{ value: 'more', label: 'More models', end: rest.includes(cur) ? modelName(cur) : '', step: { label: 'More models', sections: [{ items: rest.map(model) }] } }] } : null,
      { items: [{ value: 'effort', label: 'Effort', end: effortNow(v), step: {
        label: 'Effort',
        note: over ? `Ultracode is on: the highest effort, whatever is chosen here. ${EFFORT_NOTE}` : EFFORT_NOTE,
        sections: [{ items: efforts }, { items: switches }],
      } }] },
    ],
  };
}

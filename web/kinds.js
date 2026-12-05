// The three kinds of work that goes on by itself, as the page names them: the same words as src/work/kinds.mjs (the
// page never imports src/; test/work/kinds.test.mjs keeps the two equal). A thing that acts by itself carries its
// kind as the soft badge, its sentence as the badge's title.
import { h } from './lib.js';

export const KINDS = Object.freeze({
  rule: Object.freeze({ name: 'Automation', sentence: 'A fixed rule does the same steps every time. No AI, no tokens.' }),
  job: Object.freeze({ name: 'AI automation', sentence: 'At a set time or event an AI does the one job you wrote, then stops for your look. Tokens every run.' }),
  agent: Object.freeze({ name: 'AI agent', sentence: 'You give a goal. The AI chooses its own steps and keeps going inside your limits until it is done or you stop it. The most tokens.' }),
});

/** The kind's badge ('rule' | 'job' | 'agent'), or null for no kind. */
export function kindBadge(id) {
  if (!Object.hasOwn(KINDS, String(id))) return null;
  return h('span.badge.soft.kind', { title: KINDS[id].sentence }, KINDS[id].name);
}

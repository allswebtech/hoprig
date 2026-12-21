// "Allow everything" answers the coding tool's questions too, while its setting says so (Settings → New sessions,
// Questions in Allow everything: Answer by itself, the default, or Ask me). The answer is the one a person's click on the
// card gives (web/chat/asks.js: question → the chosen labels joined by ", "), so Claude Code reads no difference:
//   - a question with one option marked as Claude Code tells its model to mark it (askcard.mjs MARK, " (Recommended)" at
//     the end of the label): that option;
//   - a question that allows several answers: every option so marked;
//   - no option marked (or two marked where only one may be chosen): an own answer that leaves the choice to the model,
//     as a person writes one in "Or write your own answer" (LEFT_TO_IT).
// Only Claude Code's AskUserQuestion: a plan to approve, an MCP server's question and OpenCode's questions (which mark no
// option) still come to the person, and so does a question with the header Publish (the posts skill's one card before
// anything goes out, skills/posts/SKILL.md), whatever it marks. asks.mjs decides when (the chat in Allow everything, the
// setting on).
import { MARK } from '../askcard.mjs';

/** The own answer that leaves the choice to the model, word for word what it reads. */
export const LEFT_TO_IT = 'The owner left this choice to you: pick the option you would recommend from what you know, say in one line which one and why, and go on.';
/** The setting's values: absent is the default. */
export const ANSWER_BY_ITSELF = 'auto';
export const ASK_ME = 'ask';

const marked = (o) => !!o && typeof o.label === 'string' && o.label.length > MARK.length && o.label.endsWith(MARK);

/** The header of a question that is never answered by itself: a post going out (any case, spaces around it). */
export const OWNERS_HEADER = 'publish';
const ownersOnly = (q) => !!q && typeof q.header === 'string' && q.header.trim().toLowerCase() === OWNERS_HEADER;

/**
 * The answers for AskUserQuestion's input (the tool's own, whole): { answers (question → answer, as the card sends),
 * lines ([{ question, answer, left }]: what the chat says was chosen; `left` where the choice went to the model) }, or
 * null when the input holds no question to answer, or a question whose header is Publish (the owner's alone).
 */
export function answersFor(input) {
  const qs = input && Array.isArray(input.questions) ? input.questions.filter((q) => q && typeof q.question === 'string' && q.question) : [];
  if (!qs.length || qs.some(ownersOnly)) return null;
  const answers = {};
  const lines = [];
  for (const q of qs) {
    const opts = Array.isArray(q.options) ? q.options : [];
    const picks = opts.filter(marked).map((o) => o.label);
    const ok = q.multiSelect === true ? picks.length > 0 : picks.length === 1;
    const answer = ok ? picks.join(', ') : LEFT_TO_IT;
    answers[q.question] = answer;
    lines.push({ question: q.question.slice(0, 300), answer: ok ? answer.slice(0, 300) : '', left: !ok });
  }
  return { answers, lines };
}

/** The chat's line for what was chosen, `who` the coding tool ("Claude"): "Which color? → Blue (Recommended)". */
export const saidLine = (lines, who = 'Claude') => lines.map((l) => `${l.question} → ${l.left ? `left to ${who} to choose` : l.answer}`).join(' · ').slice(0, 900);

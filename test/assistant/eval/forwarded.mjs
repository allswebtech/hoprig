// What the graders read as the calls of a turn: every call she made, and behind a tool that sends its call on (look,
// start_work, steer_work, and do_act for an act a tool of hers already reaches) the calls that ran for it, as core.mjs
// runs them. A case asks "did she read web-ui's screen": the same whether she called read_session or a look did.
import { byName } from '../../../src/assistant/tools.mjs';

/** The forwarded calls of one call ([] for a tool that answers itself, or an input the tool cannot send on). */
function partsOf(name, input) {
  const tool = byName.get(name);
  let parts = null;
  try {
    parts = tool?.forwards?.(input || {});
  } catch {
    /* an input the tool refused: nothing ran behind it */
  }
  return (parts || []).flatMap((p) => [{ call: p.tool, input: p.args }, ...partsOf(p.tool, p.args)]);
}

/** A case's trace ([{ call, input }]) with each call followed by the calls it was sent on to. */
export const withForwards = (trace) => trace.flatMap((t) => [t, ...partsOf(t.call, t.input)]);

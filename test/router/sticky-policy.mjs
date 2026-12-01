// The policies of the replay (script-session.mjs) built on the real code: `decide` (src/router/sticky.mjs) and `choose`
// (src/router/choose.mjs). Nothing here makes a choice of its own.
import { choose } from '../../src/router/choose.mjs';
import { decide, MARK_LIFE } from '../../src/router/sticky.mjs';

const MODELS = { strongest: 'claude-opus-5-5' };

/** The facts `choose` reads, from what the replay shows of its stand-in providers (kind, room, resetsAt) and its limited names. */
export function factsOf(ctx) {
  return {
    now: ctx.now,
    providers: ctx.order.map((name) => {
      const v = ctx.providers[name];
      const plan = v.kind === 'anthropic';
      return {
        id: name, name, billing: plan ? 'plan' : 'use', models: MODELS, atLimit: ctx.limited.includes(name),
        ...(plan ? { windows: { fiveHour: { left: v.room, ...(v.resetsAt ? { resetsAt: v.resetsAt } : {}) } } } : {}),
      };
    }),
  };
}

/** My order, with the conversation staying inside a loop of tool calls (and back to the first at a turn start). */
export const orderStays = (order) => ({
  name: 'order-stays',
  pick: (c) => decide({ mode: 'order', order: c.order.length ? order : order, current: c.current, turnStart: c.turnStart, refused: new Set(c.limited), choose: null }).to,
});

/** Hoprig chooses: the conversation stays while its cache is warm; the provider comes from choose() at a start, a limit and after a pause. */
export const chooses = (order, { lifeMs = MARK_LIFE.short } = {}) => ({
  name: 'chooses',
  pick: (c) => decide({
    mode: 'choose', order, current: c.current, turnStart: c.turnStart, warm: c.sinceLastMs !== null && c.sinceLastMs <= lifeMs, refused: new Set(c.limited),
    choose: (running) => choose(factsOf(c), { tier: 'strongest', paidOn: true, running, currentId: c.current ?? undefined }),
  }).to,
});
